import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_LIMIT,
  applyPatches,
  createPatch,
  diffPatches,
  isEditableTarget,
  jumpToEntry,
  makeEntry,
  mergeRestoredHistory,
  recordEntry,
  sanitizeHistoryStack,
  replacementPatches,
  resolveHistoryShortcut,
  stepRedo,
  stepUndo,
} from '../src/utils/history.js';

const ids = (list) => list.map((e) => e.id);

function record(undo, redo, label, patches) {
  const entry = makeEntry(label, patches);
  const next = recordEntry(undo, redo, entry, HISTORY_LIMIT);
  return {
    entry,
    undo: next.undoStack,
    redo: next.redoStack,
    undoStack: next.undoStack,
    redoStack: next.redoStack,
  };
}

test('1. Create element → Undo → element disappears', () => {
  const sticky = { id: 'e1', type: 'sticky', x: 16, y: 16, data: { text: 'Hi' } };
  let state = { undo: [], redo: [] };
  state = record(state.undo, state.redo, 'Add sticky note', diffPatches([], [sticky]));
  assert.equal(applyPatches([sticky], state.undo[0].patches, 'after').length, 1);

  const step = stepUndo(state.undo, state.redo);
  const afterUndo = applyPatches([sticky], step.entry.patches, 'before');
  assert.deepEqual(afterUndo, []);
});

test('2. Undo → Redo → element returns', () => {
  const sticky = { id: 'e1', type: 'sticky', x: 16, y: 16, data: { text: 'Hi' } };
  const first = record([], [], 'Add sticky note', diffPatches([], [sticky]));
  const undo = stepUndo(first.undoStack, first.redoStack);
  const undone = applyPatches([sticky], undo.entry.patches, 'before');
  assert.deepEqual(undone, []);

  const redo = stepRedo(undo.undoStack, undo.redoStack);
  const redone = applyPatches(undone, redo.entry.patches, 'after');
  assert.deepEqual(ids(redone), ['e1']);
  assert.equal(redone[0].data.text, 'Hi');
});

test('3. Add multiple elements → multiple Undo operations work in correct order', () => {
  const e1 = { id: 'e1', type: 'rect', x: 0, y: 0, width: 10, height: 10 };
  const e2 = { id: 'e2', type: 'circle', x: 50, y: 50, radius: 5 };
  const e3 = { id: 'e3', type: 'text', x: 90, y: 90, text: 'A' };

  let s = { undo: [], redo: [] };
  s = record(s.undo, s.redo, 'Add rectangle', diffPatches([], [e1]));
  s = record(s.undo, s.redo, 'Add circle', diffPatches([e1], [e1, e2]));
  s = record(s.undo, s.redo, 'Add text', diffPatches([e1, e2], [e1, e2, e3]));
  let elements = [e1, e2, e3];

  const order = [];
  for (let i = 0; i < 3; i += 1) {
    const step = stepUndo(s.undo, s.redo);
    order.push(step.entry.label);
    elements = applyPatches(elements, step.entry.patches, 'before');
    s = { undo: step.undoStack, redo: step.redoStack };
    if (i === 0) assert.deepEqual(ids(elements), ['e1', 'e2']);
    if (i === 1) assert.deepEqual(ids(elements), ['e1']);
    if (i === 2) assert.deepEqual(ids(elements), []);
  }
  assert.deepEqual(order, ['Add text', 'Add circle', 'Add rectangle']);
  assert.equal(s.undo.length, 0);
  assert.equal(s.redo.length, 3);
});

test('4. Undo → create new action → Redo is cleared', () => {
  const e1 = { id: 'e1', type: 'rect', x: 0, y: 0, width: 10, height: 10 };
  const e2 = { id: 'e2', type: 'rect', x: 20, y: 20, width: 10, height: 10 };
  let s = record([], [], 'Add rectangle', diffPatches([], [e1]));
  s = record(s.undo, s.redo, 'Add rectangle', diffPatches([e1], [e1, e2]));

  const undo = stepUndo(s.undo, s.redo);
  s = { undo: undo.undoStack, redo: undo.redoStack };
  assert.equal(s.redo.length, 1);

  const third = { id: 'e3', type: 'text', x: 40, y: 40, text: 'New' };
  const next = record(s.undo, s.redo, 'Add text', diffPatches([e1], [e1, third]));
  assert.deepEqual(next.undoStack.map((e) => e.label), ['Add rectangle', 'Add text']);
  assert.equal(next.redoStack.length, 0);
});

test('5. Move element → Undo restores previous position', () => {
  const before = { id: 'e1', type: 'sticky', x: 16, y: 16, data: { text: 'Move me' } };
  const after = { ...before, x: 160, y: 96 };
  const entry = makeEntry('Move sticky note', diffPatches([before], [after], ['e1']));
  const moved = applyPatches([before], entry.patches, 'after');
  assert.equal(moved[0].x, 160);
  const restored = applyPatches(moved, entry.patches, 'before');
  assert.equal(restored[0].x, 16);
  assert.equal(restored[0].y, 16);
});

test('6. Edit sticky note → Undo restores previous text', () => {
  const before = { id: 'e1', type: 'sticky', x: 0, y: 0, data: { text: 'Old' } };
  const after = { id: 'e1', type: 'sticky', x: 0, y: 0, data: { text: 'New' } };
  const entry = makeEntry('Edit sticky note', diffPatches([before], [after], ['e1']));
  const edited = applyPatches([before], entry.patches, 'after');
  assert.equal(edited[0].data.text, 'New');
  const restored = applyPatches(edited, entry.patches, 'before');
  assert.equal(restored[0].data.text, 'Old');
});

test('7. Delete element → Undo restores it', () => {
  const note = { id: 'e1', type: 'sticky', x: 10, y: 10, data: { text: 'Keep' } };
  const entry = makeEntry('Delete sticky note', diffPatches([note], [], ['e1']));
  const deleted = applyPatches([note], entry.patches, 'after');
  assert.deepEqual(deleted, []);
  const restored = applyPatches(deleted, entry.patches, 'before');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].data.text, 'Keep');
});

test('8. Draw stroke → Undo removes complete stroke', () => {
  const stroke = {
    id: 'stroke-1',
    type: 'stroke',
    color: '#111111',
    width: 3,
    points: [{ x: 0, y: 0 }, { x: 5, y: 8 }, { x: 20, y: 12 }],
  };
  // Many pointer moves create ONE element, so there is ONE patch.
  const entry = makeEntry('Draw stroke', diffPatches([], [stroke]));
  assert.equal(entry.patches.length, 1);
  const drawn = applyPatches([], entry.patches, 'after');
  assert.equal(drawn.length, 1);
  const undone = applyPatches(drawn, entry.patches, 'before');
  assert.deepEqual(undone, []);
});

test('9. Apply template → Undo restores previous canvas', () => {
  const previous = [
    { id: 'old-1', type: 'sticky', x: 0, y: 0, data: { text: 'Old note' } },
    { id: 'old-2', type: 'rect', x: 100, y: 100, width: 50, height: 50 },
  ];
  const template = [
    { id: 'tpl-1', type: 'rect', x: 0, y: 0, width: 200, height: 100 },
    { id: 'tpl-2', type: 'text', x: 10, y: 10, text: 'New board' },
  ];
  const patches = replacementPatches(previous, template);
  const entry = makeEntry('Apply template: Kanban Board', patches);
  const replaced = applyPatches(previous, entry.patches, 'after');
  assert.deepEqual(ids(replaced), ['tpl-1', 'tpl-2']);

  const restored = applyPatches(replaced, entry.patches, 'before');
  assert.deepEqual(ids(restored), ['old-1', 'old-2']);
  assert.equal(restored[0].data.text, 'Old note');

  const redone = applyPatches(restored, entry.patches, 'after');
  assert.deepEqual(ids(redone), ['tpl-1', 'tpl-2']);
});

test('10. History limit trims old entries and identical patches are not recorded', () => {
  const el = { id: 'e1', type: 'rect', x: 0, y: 0, width: 10, height: 10 };
  assert.equal(createPatch('e1', el, { ...el }), null, 'No patch for identical state');
  assert.equal(makeEntry('Nothing', []), null, 'No entry for empty patches');

  let s = { undo: [], redo: [] };
  for (let i = 0; i < HISTORY_LIMIT + 15; i += 1) {
    const moved = { ...el, x: i };
    s = record(s.undo, s.redo, 'Move shape', diffPatches([{ ...el, x: i - 1 }], [moved], ['e1']));
  }
  assert.equal(s.undo.length, HISTORY_LIMIT);
});

test('11. Selecting a history entry restores that canvas state and fills Redo', () => {
  const e1 = { id: 'e1', type: 'rect', x: 0, y: 0, width: 10, height: 10 };
  const e2 = { id: 'e2', type: 'rect', x: 20, y: 0, width: 10, height: 10 };
  const e3 = { id: 'e3', type: 'rect', x: 40, y: 0, width: 10, height: 10 };
  let s = record([], [], 'Add rectangle', diffPatches([], [e1]));
  s = record(s.undo, s.redo, 'Add rectangle', diffPatches([e1], [e1, e2]));
  s = record(s.undo, s.redo, 'Add rectangle', diffPatches([e1, e2], [e1, e2, e3]));

  // Jump to state right after entry index 0 (only e1).
  const jump = jumpToEntry(s.undo, s.redo, 0);
  let elements = [e1, e2, e3];
  for (let i = jump.entriesUndone.length - 1; i >= 0; i -= 1) {
    elements = applyPatches(elements, jump.entriesUndone[i].patches, 'before');
  }
  assert.deepEqual(ids(elements), ['e1']);
  assert.equal(jump.undoStack.length, 1);
  assert.equal(jump.redoStack.length, 2);

  // Redo the first undone entry (Add e2), then the second (Add e3).
  let redo = stepRedo(jump.undoStack, jump.redoStack);
  elements = applyPatches(elements, redo.entry.patches, 'after');
  assert.deepEqual(ids(elements), ['e1', 'e2']);
  redo = stepRedo(redo.undoStack, redo.redoStack);
  elements = applyPatches(elements, redo.entry.patches, 'after');
  assert.deepEqual(ids(elements), ['e1', 'e2', 'e3']);
});

test('12. Keyboard shortcuts work for Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y', () => {
  const base = { target: { tagName: 'BODY' }, altKey: false, shiftKey: false };
  assert.equal(resolveHistoryShortcut({ ...base, key: 'z', ctrlKey: true }), 'undo');
  assert.equal(resolveHistoryShortcut({ ...base, key: 'Z', metaKey: true }), 'undo');
  assert.equal(resolveHistoryShortcut({ ...base, key: 'z', ctrlKey: true, shiftKey: true }), 'redo');
  assert.equal(resolveHistoryShortcut({ ...base, key: 'z', metaKey: true, shiftKey: true }), 'redo');
  assert.equal(resolveHistoryShortcut({ ...base, key: 'y', ctrlKey: true }), 'redo');
  assert.equal(resolveHistoryShortcut({ ...base, key: 'y', metaKey: true }), 'redo');
  assert.equal(resolveHistoryShortcut({ ...base, key: 'z', ctrlKey: false }), null);
  assert.equal(resolveHistoryShortcut({ ...base, key: 'z', ctrlKey: true, altKey: true }), null);
  assert.equal(resolveHistoryShortcut({ ...base, key: 'y', ctrlKey: true, shiftKey: true }), null);
});

test('13. Keyboard shortcuts do not interfere with text editing', () => {
  const editableTargets = [
    { tagName: 'INPUT' },
    { tagName: 'TEXTAREA' },
    { tagName: 'SELECT' },
    { tagName: 'DIV', isContentEditable: true },
    { tagName: 'DIV', closest: () => ({}) },
  ];
  for (const target of editableTargets) {
    assert.equal(isEditableTarget(target), true);
    assert.equal(
      resolveHistoryShortcut({ key: 'z', ctrlKey: true, target, altKey: false, shiftKey: false }),
      null
    );
    assert.equal(
      resolveHistoryShortcut({ key: 'y', metaKey: true, target, altKey: false, shiftKey: false }),
      null
    );
  }
  assert.equal(isEditableTarget({ tagName: 'BODY' }), false);
  assert.equal(isEditableTarget({ tagName: 'DIV', closest: () => null }), false);
});

test('14. Refresh restores Undo/Redo stacks with labels and timestamps', () => {
  const el = { id: 'e1', type: 'sticky', x: 0, y: 0, data: { text: 'Hi' } };
  const created = makeEntry('Add sticky note', diffPatches([], [el]));
  const remote = {
    undo: [
      {
        id: 'saved-1',
        label: 'Add sticky note',
        timestamp: 1700000000123,
        patches: created.patches,
      },
    ],
    redo: [],
  };
  const restored = mergeRestoredHistory({ undo: [], redo: [] }, remote, HISTORY_LIMIT);
  assert.equal(restored.undo.length, 1);
  assert.equal(restored.undo[0].label, 'Add sticky note');
  assert.equal(restored.undo[0].timestamp, 1700000000123);
  assert.equal(restored.redo.length, 0);

  // Undo and redo work on the restored stack.
  const undone = stepUndo(restored.undo, restored.redo);
  assert.equal(applyPatches([el], undone.entry.patches, 'before').length, 0);
  assert.equal(undone.redoStack.length, 1);
  const redone = stepRedo(undone.undoStack, undone.redoStack);
  assert.equal(applyPatches([], redone.entry.patches, 'after').length, 1);
  assert.equal(redone.undoStack.length, 1);

  // A reload while Redo is available restores both stacks.
  const restoredWithRedo = mergeRestoredHistory(
    { undo: [], redo: [] },
    { undo: [], redo: restored.undo },
    HISTORY_LIMIT
  );
  assert.equal(restoredWithRedo.undo.length, 0);
  assert.equal(restoredWithRedo.redo.length, 1);
});

test('15. New action after restoring history clears Redo and local actions never mix with other boards', () => {
  const e1 = { id: 'e1', type: 'rect', x: 0, y: 0, width: 10, height: 10 };
  const e2 = { id: 'e2', type: 'rect', x: 20, y: 0, width: 10, height: 10 };
  const first = record([], [], 'Add rectangle', diffPatches([], [e1]));
  const restored = mergeRestoredHistory(
    { undo: [], redo: [] },
    { undo: first.undo, redo: [first.undo[0]] },
    HISTORY_LIMIT
  );
  assert.equal(restored.undo.length, 1);
  assert.equal(restored.redo.length, 1);

  const next = record(restored.undo, restored.redo, 'Add rectangle', diffPatches([e1], [e1, e2]));
  assert.equal(next.undo.length, 2);
  assert.equal(next.redo.length, 0, 'A new action must clear Redo');

  // Local actions taken before the server history arrives are kept as newer.
  const localEntry = makeEntry('Add rectangle', diffPatches([], [e1]));
  const local = { undo: [localEntry], redo: [] };
  const remoteEntry = makeEntry('Other action', diffPatches([], [e2]));
  const merged = mergeRestoredHistory(
    local,
    { undo: [remoteEntry], redo: [remoteEntry] },
    HISTORY_LIMIT
  );
  assert.deepEqual(ids(merged.undo.map((e) => e.patches[0].after)), ['e2', 'e1']);
  assert.equal(merged.redo.length, 0);
});

test('16. Restored stacks drop bad entries and keep the 100-action limit', () => {
  const stack = [];
  for (let i = 0; i < 130; i += 1) {
    stack.push({
      id: `e-${i}`,
      label: `Action ${i}`,
      timestamp: 1700000000000 + i,
      patches: [{ id: `el-${i}`, before: null, after: { id: `el-${i}`, type: 'rect' } }],
    });
  }
  stack.push({ id: 'bad-1', label: 'Bad', timestamp: 1, patches: [] });
  stack.push({ id: 'bad-2', label: 'Bad', timestamp: 1, patches: [{ id: '', before: null, after: null }] });
  const clean = sanitizeHistoryStack(stack, HISTORY_LIMIT);
  assert.equal(clean.length, HISTORY_LIMIT);
  assert.equal(clean[0].id, 'e-30');
  assert.equal(clean[99].id, 'e-129');
  assert.equal(clean[99].timestamp, 1700000000129);
  assert.ok(clean.every((entry) => entry.patches.length > 0));
});
