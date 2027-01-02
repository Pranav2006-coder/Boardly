import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPointerPressure,
  isMiddleButtonPointer,
  isPrimaryPointer,
  isPrimaryPointerButton,
  pressureWidth,
  toCanvasPoint,
} from '../src/utils/pointer.js';
import {
  CURSOR_STALE_MS,
  createCursorThrottle,
  filterEntriesByKeys,
  mergeRemoteCursor,
  pruneStaleEntries,
  removeRemoteCursor,
} from '../src/utils/cursor.js';
import {
  MAX_DRAFT_POINTS,
  applyElementPatchPayload,
  makeElementId,
  normalizeDraftStroke,
  removeElementById,
  upsertBoardElement,
} from '../src/utils/elements.js';
import {
  ACK_TIMEOUT_MS,
  MAX_ACK_RETRIES,
  SOCKET_RECONNECT_OPTIONS,
  applyPendingOperations,
  connectionStatusLabel,
  isRetryableSyncResult,
} from '../src/utils/sync.js';

function makeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    get now() {
      return now;
    },
    set now(value) {
      now = value;
    },
    setTimer(fn, delay) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { at: now + delay, fn });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    pending() {
      return timers.size;
    },
    runDue() {
      for (const [id, timer] of Array.from(timers.entries())) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
  };
}

test('1. Canvas coordinates are correct with zoom, pan and different canvas positions', () => {
  const rect = { left: 10, top: 20 };
  const point = toCanvasPoint({ clientX: 300, clientY: 250 }, rect, { x: 100, y: 50 }, 2);
  assert.equal(point.x, 95);
  assert.equal(point.y, 90);

  const zoomedOut = toCanvasPoint({ clientX: 60, clientY: 30 }, rect, { x: -20, y: 40 }, 0.5);
  assert.equal(zoomedOut.x, 140);
  assert.equal(zoomedOut.y, -60);

  // Same conversion is used for drawing and ghost cursors at every zoom.
  const cursorPoint = toCanvasPoint({ clientX: 300, clientY: 250 }, rect, { x: 100, y: 50 }, 2);
  assert.deepEqual(cursorPoint, point);

  assert.ok(Number.isNaN(toCanvasPoint({ clientX: 'x', clientY: 2 }, rect).x));
  assert.ok(Number.isNaN(toCanvasPoint(null, rect).x));
});

test('2. Single primary pointer rules block extra pointers and right-click drawing', () => {
  assert.equal(isPrimaryPointer({ isPrimary: true, pointerId: 1 }), true);
  assert.equal(isPrimaryPointer({ isPrimary: false, pointerId: 1 }), false);
  assert.equal(isPrimaryPointer({ isPrimary: true, pointerId: 2 }, 1), false);
  assert.equal(isPrimaryPointer({ isPrimary: true, pointerId: 1 }, 1), true);

  assert.equal(isPrimaryPointerButton({ pointerType: 'mouse', button: 0 }), true);
  assert.equal(isPrimaryPointerButton({ pointerType: 'mouse', button: 2 }), false);
  assert.equal(isPrimaryPointerButton({ pointerType: 'mouse', button: 1 }), false);
  assert.equal(isPrimaryPointerButton({ pointerType: 'touch', button: 0 }), true);
  assert.equal(isPrimaryPointerButton({ pointerType: 'pen', button: 0 }), true);

  assert.equal(isMiddleButtonPointer({ pointerType: 'mouse', button: 1 }), true);
  assert.equal(isMiddleButtonPointer({ pointerType: 'touch', button: 1 }), false);
});

test('3. Stylus pressure is optional, clamped and affects width without breaking normal strokes', () => {
  assert.equal(getPointerPressure({ pointerType: 'mouse', pressure: 0.5 }), null);
  assert.equal(getPointerPressure({ pointerType: 'touch', pressure: 0.8 }), null);
  assert.equal(getPointerPressure({ pointerType: 'pen', pressure: 0.65 }), 0.65);
  assert.equal(getPointerPressure({ pointerType: 'pen', pressure: 1.5 }), 1);
  assert.equal(getPointerPressure({ pointerType: 'pen', pressure: 0 }), 0.5);

  assert.equal(pressureWidth(4, 0.5), 4);
  assert.ok(pressureWidth(4, 0.1) < 4);
  assert.ok(pressureWidth(4, 1) > 4);
  assert.equal(pressureWidth(4, null), 4);
  assert.ok(pressureWidth(0.1, 0.1) >= 1);
});

test('4. Cursor throttle sends the first and latest move, skips unchanged points and cleans timers', () => {
  const clock = makeClock();
  const sent = [];
  const throttle = createCursorThrottle({
    intervalMs: 40,
    send: (position) => sent.push(position),
    now: () => clock.now,
    setTimer: (fn, delay) => clock.setTimer(fn, delay),
    clearTimer: (id) => clock.clearTimer(id),
  });

  clock.now = 1000;
  assert.equal(throttle.push({ x: 1, y: 1 }), true);
  assert.deepEqual(sent, [{ x: 1, y: 1 }]);

  // Rapid moves collapse into one trailing update.
  clock.now = 1010;
  assert.equal(throttle.push({ x: 2, y: 2 }), false);
  clock.now = 1020;
  assert.equal(throttle.push({ x: 3, y: 3 }), false);
  assert.equal(clock.pending(), 1);
  assert.equal(sent.length, 1);

  // Moving back to the last sent position drops the older queued point.
  assert.equal(throttle.push({ x: 1, y: 1 }), false);
  assert.equal(clock.pending(), 0);
  assert.equal(sent.length, 1);

  // Unchanged position is not sent.
  clock.now = 1100;
  assert.equal(throttle.push({ x: 1, y: 1 }), false);
  assert.equal(sent.length, 1);

  // First move after the interval is sent at once, then trailing latest arrives.
  assert.equal(throttle.push({ x: 4, y: 4 }), true);
  clock.now = 1110;
  throttle.push({ x: 5, y: 5 });
  clock.now = 1140;
  clock.runDue();
  assert.deepEqual(sent[sent.length - 1], { x: 5, y: 5 });
  assert.equal(clock.pending(), 0);

  // flush sends a queued position now and clears the timer.
  clock.now = 1200;
  throttle.push({ x: 6, y: 6 });
  clock.now = 1210;
  throttle.push({ x: 7, y: 7 });
  assert.equal(throttle.isPending(), true);
  assert.equal(throttle.flush(), true);
  assert.deepEqual(sent[sent.length - 1], { x: 7, y: 7 });
  assert.equal(throttle.isPending(), false);
  assert.equal(clock.pending(), 0);

  // dispose cleans the timer and stops all later sends.
  clock.now = 1300;
  throttle.push({ x: 8, y: 8 });
  clock.now = 1310;
  throttle.push({ x: 9, y: 9 });
  const countBeforeDispose = sent.length;
  throttle.dispose();
  assert.equal(clock.pending(), 0);
  clock.now = 1400;
  assert.equal(throttle.push({ x: 10, y: 10 }), false);
  assert.equal(sent.length, countBeforeDispose);

  // Invalid positions are ignored.
  const second = createCursorThrottle({
    send: (position) => sent.push(position),
    now: () => clock.now,
    setTimer: (fn, delay) => clock.setTimer(fn, delay),
    clearTimer: (id) => clock.clearTimer(id),
  });
  assert.equal(second.push({ x: NaN, y: 1 }), false);
  second.dispose();
});

test('5. Ghost cursor merge avoids rerenders and cleanup removes left or stale users', () => {
  const empty = {};
  const first = mergeRemoteCursor(empty, {
    socketId: 's1',
    x: 10,
    y: 20,
    userName: 'Alice',
    avatarColor: '#112233',
  });
  assert.equal(first.s1.userName, 'Alice');
  assert.equal(first.s1.avatarColor, '#112233');

  const same = mergeRemoteCursor(first, {
    socketId: 's1',
    x: 10,
    y: 20,
    userName: 'Alice',
    avatarColor: '#112233',
  });
  assert.equal(same, first, 'Same cursor data must keep the same state object');

  const moved = mergeRemoteCursor(first, {
    socketId: 's1',
    x: 11,
    y: 20,
    userName: 'Alice',
    avatarColor: '#112233',
  });
  assert.notEqual(moved, first);
  assert.equal(moved.s1.x, 11);
  assert.equal(mergeRemoteCursor(first, { socketId: 's1', x: NaN, y: 1 }), first);

  const withTwo = mergeRemoteCursor(first, {
    socketId: 's2',
    x: 30,
    y: 40,
    userName: 'Bob',
    avatarColor: '#445566',
  });
  assert.deepEqual(removeRemoteCursor(withTwo, 's1'), { s2: withTwo.s2 });
  assert.equal(removeRemoteCursor(withTwo, 'missing'), withTwo);

  // Disconnect / active user list cleanup.
  assert.deepEqual(filterEntriesByKeys(withTwo, new Set(['s2'])), { s2: withTwo.s2 });
  assert.equal(filterEntriesByKeys(withTwo, new Set(['s1', 's2'])), withTwo);
  assert.deepEqual(filterEntriesByKeys(withTwo, new Set()), {});

  // Stale cursor fallback cleanup.
  const now = 100000;
  const seen = new Map([
    ['s1', now - 1000],
    ['s2', now - CURSOR_STALE_MS - 1],
  ]);
  const pruned = pruneStaleEntries(withTwo, seen, now, CURSOR_STALE_MS);
  assert.deepEqual(Object.keys(pruned), ['s1']);
  const freshSeen = new Map([
    ['s1', now],
    ['s2', now],
  ]);
  assert.equal(pruneStaleEntries(withTwo, freshSeen, now, CURSOR_STALE_MS), withTwo);
});

test('6. Element IDs are unique, sync upserts dedupe and draft data is sanitized', () => {
  const idA = makeElementId('stroke', 1000, () => 0.1);
  const idB = makeElementId('stroke', 1000, () => 0.9);
  assert.notEqual(idA, idB);
  assert.ok(idA.startsWith('stroke-1000-'));
  assert.ok(makeElementId('bad prefix!', 5, () => 0.5).startsWith('badprefix-5-'));

  const list = [
    { id: 'a', type: 'rect', x: 0, y: 0 },
    { id: 'b', type: 'rect', x: 10, y: 10 },
  ];
  const upserted = upsertBoardElement(list, { id: 'a', type: 'rect', x: 50, y: 50 });
  assert.equal(upserted.length, 2, 'Upsert must not duplicate an existing ID');
  assert.equal(upserted[0].x, 50);
  assert.equal(upserted[1].id, 'b');
  assert.equal(upsertBoardElement(list, { id: 'c', type: 'circle' }).length, 3);
  assert.equal(upsertBoardElement(list, null), list);
  assert.equal(removeElementById(list, 'missing'), list);
  assert.deepEqual(removeElementById(list, 'a').map((el) => el.id), ['b']);

  const draft = normalizeDraftStroke({
    id: 'draft-1',
    type: 'stroke',
    color: '#111111',
    width: 999,
    points: [
      { x: 1, y: 2, pressure: 2 },
      { x: 'bad', y: 5 },
      { x: 3, y: 4 },
    ],
  });
  assert.equal(draft.width, 64);
  assert.equal(draft.points.length, 2);
  assert.equal(draft.points[0].pressure, 1);
  assert.equal(normalizeDraftStroke({ id: 'x', type: 'rect', points: [{ x: 1, y: 1 }] }), null);
  assert.equal(normalizeDraftStroke({ id: '', points: [{ x: 1, y: 1 }] }), null);
  assert.equal(normalizeDraftStroke({ id: 'x', points: [] }), null);

  const many = Array.from({ length: MAX_DRAFT_POINTS + 25 }, (_, i) => ({ x: i, y: i }));
  const trimmed = normalizeDraftStroke({ id: 'long', points: many });
  assert.equal(trimmed.points.length, MAX_DRAFT_POINTS);
  assert.equal(trimmed.points[0].x, 25, 'Keep the newest draft points');
});

test('7. Patch payloads and pending offline operations merge safely over newer server state', () => {
  const current = [
    { id: 'old', type: 'rect', x: 0, y: 0, width: 10, height: 10 },
    { id: 'keep', type: 'rect', x: 20, y: 20, width: 10, height: 10 },
  ];
  const patched = applyElementPatchPayload(current, {
    deletes: ['old'],
    upserts: [
      { id: 'keep', type: 'rect', x: 25, y: 25, width: 10, height: 10 },
      { id: 'new', type: 'circle', x: 5, y: 5, radius: 5 },
    ],
  });
  assert.deepEqual(patched.map((el) => el.id), ['keep', 'new']);
  assert.equal(patched[0].x, 25);

  const serverElements = [
    { id: 'server-new', type: 'rect', x: 1, y: 1, width: 5, height: 5 },
    { id: 'shared', type: 'rect', x: 2, y: 2, width: 5, height: 5 },
  ];
  const pending = new Map([
    [
      'op1',
      {
        event: 'element_created',
        payload: {
          element: {
            id: 'offline-stroke',
            type: 'stroke',
            points: [{ x: 0, y: 0 }, { x: 4, y: 4 }],
          },
        },
      },
    ],
    [
      'op2',
      {
        event: 'element_updated',
        payload: { element: { id: 'shared', type: 'rect', x: 9, y: 9, width: 5, height: 5 } },
      },
    ],
    ['op3', { event: 'element_deleted', payload: { elementId: 'server-new' } }],
    ['op4', { event: 'element_created', payload: { element: { id: 'handled' } }, handled: true }],
  ]);
  const merged = applyPendingOperations(serverElements, pending);
  assert.deepEqual(merged.map((el) => el.id), ['shared', 'offline-stroke']);
  assert.equal(merged[0].x, 9);
  assert.equal(serverElements.length, 2, 'Server list must not be mutated');

  // Server data that arrived while offline is kept unless a pending op changed it.
  const onlyOffline = applyPendingOperations(serverElements, [
    pending.get('op1'),
  ]);
  assert.deepEqual(onlyOffline.map((el) => el.id), ['server-new', 'shared', 'offline-stroke']);
  assert.deepEqual(
    applyPendingOperations(serverElements, [{ event: 'clear_board', payload: {} }]),
    []
  );
});

test('8. Retry policy, reconnect options, sync labels and ack timeouts are configured', () => {
  assert.equal(isRetryableSyncResult(null), true);
  assert.equal(isRetryableSyncResult({ success: false, error: 'timeout' }), true);
  assert.equal(isRetryableSyncResult({ success: false, error: 'server_error' }), true);
  assert.equal(isRetryableSyncResult({ success: false, error: 'socket_error' }), true);
  assert.equal(isRetryableSyncResult({ success: false, error: 'permission_denied' }), false);
  assert.equal(isRetryableSyncResult({ success: false, error: 'invalid_payload' }), false);
  assert.equal(isRetryableSyncResult({ success: true }), false);

  assert.equal(SOCKET_RECONNECT_OPTIONS.autoConnect, false);
  assert.equal(SOCKET_RECONNECT_OPTIONS.reconnection, true);
  assert.equal(SOCKET_RECONNECT_OPTIONS.reconnectionAttempts, Infinity);
  assert.ok(SOCKET_RECONNECT_OPTIONS.reconnectionDelay > 0);
  assert.ok(SOCKET_RECONNECT_OPTIONS.reconnectionDelayMax >= SOCKET_RECONNECT_OPTIONS.reconnectionDelay);
  assert.ok(ACK_TIMEOUT_MS >= 1000);
  assert.ok(MAX_ACK_RETRIES >= 1);

  assert.equal(connectionStatusLabel('connected'), 'Live sync');
  assert.equal(connectionStatusLabel('connecting'), 'Connecting');
  assert.equal(connectionStatusLabel('reconnecting'), 'Reconnecting');
  assert.equal(connectionStatusLabel('offline'), 'Offline');
});
