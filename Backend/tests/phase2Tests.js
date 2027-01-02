/**
 * phase2Tests.js — Socket.IO reliability and live collaboration tests.
 *
 * Covers:
 *   1. Live draft relay for editors, blocked for viewers and isolated rooms
 *   2. Element sync (strokes, shapes, lines, arrows, curves), stable IDs,
 *      duplicate-safe upserts and MongoDB persistence
 *   3. Cursor throttling, identity/colour, unchanged-position skipping and
 *      cleanup on disconnect
 *   4. Reconnection, room rejoin, hydration of missed elements and viewer lock
 *   5. Invalid payload handling without locking an editor to view-only
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { io as ClientIO } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { initializeSocketIO } from '../src/sockets/SocketManager.js';
import authRoutes from '../src/routes/authRoutes.js';
import boardRoutes from '../src/routes/boardRoutes.js';
import { BoardElement } from '../src/models/BoardElement.js';

const PORT = 5107;
const BASE_URL = `http://localhost:${PORT}`;

let mongod;
let httpServer;
let ioServer;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function startServer() {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '4mb' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/boards', boardRoutes);

  httpServer = createServer(app);
  const { Server: SocketServer } = await import('socket.io');
  ioServer = new SocketServer(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'], credentials: true },
  });
  initializeSocketIO(ioServer);
  await new Promise((resolve) => httpServer.listen(PORT, resolve));
}

async function stopServer() {
  if (ioServer) {
    ioServer.close();
    ioServer = null;
  }
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
    httpServer = null;
  }
  if (mongoose.connection.readyState === 1) {
    await mongoose.disconnect();
  }
  if (mongod) {
    await mongod.stop();
    mongod = null;
  }
}

async function http(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json };
}

async function register(name, email) {
  const res = await http('POST', '/api/auth/register', {
    name,
    email,
    password: 'pass1234',
  });
  assert.equal(res.status, 201, `${name} registration should return 201`);
  return { token: res.body.token, id: res.body.user.id, email, name };
}

function connectClient(token, options = {}) {
  return new Promise((resolve, reject) => {
    const client = ClientIO(BASE_URL, {
      transports: ['websocket'],
      reconnection: false,
      auth: token ? { token } : {},
      ...options,
    });
    const timer = setTimeout(() => {
      client.close();
      reject(new Error('Socket connection timed out'));
    }, 3000);
    client.once('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once('connect_error', (err) => {
      clearTimeout(timer);
      client.close();
      reject(err);
    });
  });
}

function waitForConnect(client, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Reconnect timed out')), timeout);
    client.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function waitForDisconnect(client, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Disconnect timed out')), timeout);
    client.once('disconnect', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function joinSocket(client, boardId, userName, avatarColor, role) {
  return new Promise((resolve) => {
    client.emit(
      'join_board',
      { boardId, userName, avatarColor, role },
      resolve
    );
  });
}

function emitAck(client, event, payload) {
  return new Promise((resolve) => {
    client.emit(event, payload, resolve);
  });
}

function waitForEvent(socket, event, predicate = () => true, timeout = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}`));
    }, timeout);
    const handler = (payload) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

let passed = 0;
async function step(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✔ ${name}`);
  } catch (err) {
    console.error(`  ✖ ${name}`);
    throw err;
  }
}

const sockets = [];
function track(socket) {
  sockets.push(socket);
  return socket;
}

async function main() {
  await startServer();
  try {
    console.log('\n═══ Phase 2 Tests: live drawing, cursors, socket reliability ═══');

    const owner = await register('Owner Two', 'owner@phase2.test');
    const editor = await register('Editor Two', 'editor@phase2.test');
    const viewer = await register('Viewer Two', 'viewer@phase2.test');
    const outsider = await register('Outsider Two', 'outsider@phase2.test');

    const boardRes = await http(
      'POST',
      '/api/boards',
      { title: 'Phase 2 Board', isPublic: true, defaultRole: 'viewer' },
      owner.token
    );
    assert.equal(boardRes.status, 201);
    const boardId = boardRes.body.board._id;
    const roomCode = boardRes.body.board.roomCode;

    assert.equal(
      (await http('POST', '/api/boards/join', { code: roomCode }, editor.token)).status,
      200
    );
    assert.equal(
      (await http('POST', '/api/boards/join', { code: roomCode }, viewer.token)).status,
      200
    );
    const promote = await http(
      'PATCH',
      `/api/boards/${boardId}/members`,
      { memberId: editor.id, role: 'editor' },
      owner.token
    );
    assert.equal(promote.status, 200);

    // Separate board for cross-room isolation.
    const otherBoardRes = await http(
      'POST',
      '/api/boards',
      { title: 'Other Board Phase 2', isPublic: true, defaultRole: 'editor' },
      outsider.token
    );
    const otherBoardId = otherBoardRes.body.board._id;

    const ownerSocket = track(await connectClient(owner.token));
    const editorSocket = track(await connectClient(editor.token));
    const viewerSocket = track(await connectClient(viewer.token));
    const outsiderSocket = track(await connectClient(outsider.token));

    await step('Sockets join with server-verified roles and a unique active list', async () => {
      const ownerJoin = await joinSocket(ownerSocket, boardId, 'Owner Two', '#111111', 'viewer');
      const editorJoin = await joinSocket(editorSocket, boardId, 'Editor Two', '#222222', 'viewer');
      const viewerJoin = await joinSocket(viewerSocket, boardId, 'Viewer Two', '#333333', 'editor');
      assert.equal(ownerJoin.success, true);
      assert.equal(ownerJoin.userRole, 'owner');
      assert.equal(editorJoin.success, true);
      assert.equal(editorJoin.userRole, 'editor');
      assert.equal(viewerJoin.success, true);
      assert.equal(viewerJoin.userRole, 'viewer');
      const outsiderJoin = await joinSocket(outsiderSocket, otherBoardId, 'Outsider Two', '#444444');
      assert.equal(outsiderJoin.success, true);

      // Rejoin the same socket; active users must not contain duplicate socket IDs.
      const rejoin = await joinSocket(ownerSocket, boardId, 'Owner Two', '#111111');
      assert.equal(rejoin.success, true);
      const ids = rejoin.activeUsers.map((u) => u.socketId);
      assert.equal(new Set(ids).size, ids.length, 'No duplicate sockets in active users');
    });

    const liveId = 'stroke-live-1';

    await step('Editor drafts relay live to collaborators, not viewers or other rooms', async () => {
      const editorDraft = waitForEvent(editorSocket, 'element_draft', (p) => p.draft?.id === liveId);
      const viewerDraft = waitForEvent(viewerSocket, 'element_draft', (p) => p.draft?.id === liveId);
      const outsiderDraft = waitForEvent(
        outsiderSocket,
        'element_draft',
        (p) => p.draft?.id === liveId,
        300
      ).catch(() => null);

      ownerSocket.emit('element_draft', {
        boardId,
        draft: {
          id: liveId,
          type: 'stroke',
          color: '#7F1D3F',
          width: 4,
          points: [
            { x: 1, y: 2 },
            { x: 10, y: 12, pressure: 0.7 },
          ],
        },
      });

      const receivedByEditor = await editorDraft;
      const receivedByViewer = await viewerDraft;
      assert.equal(receivedByEditor.socketId, ownerSocket.id);
      assert.equal(receivedByViewer.draft.type, 'stroke');
      assert.equal(receivedByEditor.draft.points[1].pressure, 0.7);
      assert.equal(await outsiderDraft, null, 'Draft must not leak to another board room');

      // Viewer cannot send drafts.
      let viewerBroadcast = 0;
      const onViewerDraft = (p) => {
        if (p.draft?.id === 'viewer-draft') viewerBroadcast += 1;
      };
      editorSocket.on('element_draft', onViewerDraft);
      viewerSocket.emit('element_draft', {
        boardId,
        draft: { id: 'viewer-draft', type: 'stroke', points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] },
      });
      await sleep(120);
      editorSocket.off('element_draft', onViewerDraft);
      assert.equal(viewerBroadcast, 0, 'Viewer drafts must not be broadcast');

      // Malformed drafts are ignored.
      let malformedBroadcast = 0;
      const onMalformed = (p) => {
        if (p.draft?.id === 'bad-draft') malformedBroadcast += 1;
      };
      editorSocket.on('element_draft', onMalformed);
      ownerSocket.emit('element_draft', {
        boardId,
        draft: { id: 'bad-draft', type: 'stroke', points: [{ x: 'bad', y: 0 }] },
      });
      await sleep(100);
      editorSocket.off('element_draft', onMalformed);
      assert.equal(malformedBroadcast, 0, 'Malformed drafts must be ignored');

      const draftEnd = waitForEvent(editorSocket, 'element_draft_end', (p) => p.elementId === liveId);
      ownerSocket.emit('element_draft_end', { boardId, elementId: liveId });
      assert.equal((await draftEnd).socketId, ownerSocket.id);
    });

    await step('Strokes, shapes, lines, arrows and curves sync once with stable IDs and persist', async () => {
      const finalStroke = {
        id: 'stroke-shared-1',
        type: 'stroke',
        color: '#7F1D3F',
        width: 3,
        dashed: false,
        points: [
          { x: 5, y: 5 },
          { x: 40, y: 30 },
        ],
      };
      const strokeBroadcast = waitForEvent(
        editorSocket,
        'element_created',
        (el) => el.id === finalStroke.id
      );
      const createAck = await emitAck(ownerSocket, 'element_created', {
        boardId,
        element: finalStroke,
        opId: 'p2-create-stroke',
      });
      assert.equal(createAck.success, true);
      const receivedStroke = await strokeBroadcast;
      assert.equal(receivedStroke.id, finalStroke.id);
      assert.deepEqual(receivedStroke.points, finalStroke.points);

      // Sending the same ID again updates the same database row (no duplicate).
      const updateBroadcast = waitForEvent(
        editorSocket,
        'element_created',
        (el) => el.id === finalStroke.id && el.points?.length === 3
      );
      const updateAck = await emitAck(ownerSocket, 'element_created', {
        boardId,
        element: { ...finalStroke, points: [...finalStroke.points, { x: 70, y: 60 }] },
        opId: 'p2-update-stroke',
      });
      assert.equal(updateAck.success, true);
      await updateBroadcast;
      assert.equal(
        await BoardElement.countDocuments({ elementId: finalStroke.id }),
        1,
        'Same element ID must not create duplicate rows'
      );
      const savedStroke = await BoardElement.findOne({ elementId: finalStroke.id });
      assert.equal(savedStroke.data.points.length, 3);

      const elements = [
        { id: 'rect-p2', type: 'rect', x: 10, y: 20, width: 100, height: 50, stroke: '#111111', strokeWidth: 2 },
        { id: 'line-p2', type: 'line', data: { path: 'M 0 0 L 50 50', stroke: '#111111', strokeWidth: 2 } },
        { id: 'arrow-p2', type: 'arrow', data: { path: 'M 0 0 L 60 0', stroke: '#111111', strokeWidth: 2, hasArrow: true } },
        { id: 'curve-p2', type: 'curve', data: { path: 'M 0 0 L 30 40', stroke: '#222222', strokeWidth: 3 } },
      ];
      for (const element of elements) {
        const broadcast = waitForEvent(
          editorSocket,
          'element_created',
          (el) => el.id === element.id
        );
        const ack = await emitAck(ownerSocket, 'element_created', { boardId, element });
        assert.equal(ack.success, true, `${element.type} should save`);
        const received = await broadcast;
        assert.equal(received.id, element.id);
        assert.equal(received.type, element.type);
        const saved = await BoardElement.findOne({ boardId, elementId: element.id });
        assert.ok(saved, `${element.type} should persist in MongoDB`);
        assert.equal(saved.data.type, element.type);
      }

      // Another board has none of these elements (data isolation).
      assert.equal(await BoardElement.countDocuments({ boardId: otherBoardId }), 0);
    });

    let cursorOwner;
    let cursorWatcher;

    await step('Cursor broadcasts are throttled, keep name/colour and clean up on disconnect', async () => {
      cursorOwner = track(await connectClient(owner.token));
      cursorWatcher = track(await connectClient(editor.token));
      assert.equal(
        (await joinSocket(cursorOwner, boardId, 'Alice Cursor', '#112233')).success,
        true
      );
      assert.equal(
        (await joinSocket(cursorWatcher, boardId, 'Bob Cursor', '#445566')).success,
        true
      );
      const events = [];
      cursorWatcher.on('cursor_moved', (payload) => {
        if (payload.socketId === cursorOwner.id) events.push(payload);
      });

      for (let i = 1; i <= 12; i += 1) {
        cursorOwner.emit('cursor_move', { boardId, x: i, y: i });
      }
      await sleep(150);
      assert.ok(events.length >= 1, 'At least one cursor update must arrive');
      assert.ok(events.length <= 3, `Expected throttled burst, got ${events.length} events`);
      const last = events[events.length - 1];
      assert.equal(last.x, 12);
      assert.equal(last.y, 12);
      assert.equal(last.userName, 'Alice Cursor');
      assert.equal(last.avatarColor, '#112233');

      const countAfterBurst = events.length;
      cursorOwner.emit('cursor_move', { boardId, x: 12, y: 12 });
      cursorOwner.emit('cursor_move', { boardId, x: 12, y: 12 });
      await sleep(100);
      assert.equal(events.length, countAfterBurst, 'Unchanged positions must not be sent');

      for (let x = 20; x <= 24; x += 1) {
        cursorOwner.emit('cursor_move', { boardId, x, y: x });
      }
      await sleep(120);
      assert.ok(events.length <= countAfterBurst + 2);
      assert.equal(events[events.length - 1].x, 24, 'Latest cursor position must arrive');

      const cursorOwnerSocketId = cursorOwner.id;
      const leftEvent = waitForEvent(
        cursorWatcher,
        'user_left',
        (p) => p.socketId === cursorOwnerSocketId
      );
      const usersChanged = waitForEvent(
        cursorWatcher,
        'active_users_changed',
        (users) => !users.some((u) => u.socketId === cursorOwnerSocketId)
      );
      cursorOwner.disconnect();
      await leftEvent;
      const remaining = await usersChanged;
      assert.ok(remaining.every((u) => u.socketId !== cursorOwnerSocketId));
    });

    await step('Reconnect rejoins the same board, hydrates missed elements and keeps viewer view-only', async () => {
      const reconnectingEditor = track(
        await connectClient(editor.token, {
          reconnection: true,
          reconnectionDelay: 50,
          reconnectionDelayMax: 100,
          randomizationFactor: 0,
        })
      );
      const firstJoin = await joinSocket(
        reconnectingEditor,
        boardId,
        'Editor Reconnect',
        '#778899'
      );
      assert.equal(firstJoin.success, true);
      const oldSocketId = reconnectingEditor.id;

      const disconnected = waitForDisconnect(reconnectingEditor);
      reconnectingEditor.io.engine.close();
      await disconnected;

      // Another editor saves an element while the client is offline.
      const offlineElement = {
        id: 'offline-rect',
        type: 'rect',
        x: 30,
        y: 40,
        width: 70,
        height: 30,
        stroke: '#111111',
      };
      const offlineAck = await emitAck(ownerSocket, 'element_created', {
        boardId,
        element: offlineElement,
      });
      assert.equal(offlineAck.success, true);

      await waitForConnect(reconnectingEditor);
      assert.notEqual(reconnectingEditor.id, oldSocketId, 'Reconnect gets a new socket ID');
      await sleep(100);
      const secondJoin = await joinSocket(
        reconnectingEditor,
        boardId,
        'Editor Reconnect',
        '#778899'
      );
      assert.equal(secondJoin.success, true);
      assert.equal(secondJoin.userRole, 'editor');
      assert.ok(
        secondJoin.elements.some((el) => el.elementId === 'offline-rect'),
        'Missed element must be hydrated after reconnect'
      );
      const activeIds = secondJoin.activeUsers.map((u) => u.socketId);
      assert.ok(activeIds.includes(reconnectingEditor.id));
      assert.equal(new Set(activeIds).size, activeIds.length);

      const editorAfterReconnect = waitForEvent(
        ownerSocket,
        'element_created',
        (el) => el.id === 'after-reconnect-stroke'
      );
      const afterAck = await emitAck(reconnectingEditor, 'element_created', {
        boardId,
        element: {
          id: 'after-reconnect-stroke',
          type: 'stroke',
          color: '#111111',
          width: 2,
          points: [{ x: 0, y: 0 }, { x: 9, y: 9 }],
        },
      });
      assert.equal(afterAck.success, true);
      await editorAfterReconnect;

      // Viewer reconnects and is still denied edits.
      const reconnectingViewer = track(
        await connectClient(viewer.token, {
          reconnection: true,
          reconnectionDelay: 50,
          reconnectionDelayMax: 100,
          randomizationFactor: 0,
        })
      );
      const viewerJoin = await joinSocket(reconnectingViewer, boardId, 'Viewer Reconnect', '#AAAAAA');
      assert.equal(viewerJoin.userRole, 'viewer');
      const viewerGone = waitForDisconnect(reconnectingViewer);
      reconnectingViewer.io.engine.close();
      await viewerGone;
      await waitForConnect(reconnectingViewer);
      await sleep(100);
      const viewerRejoin = await joinSocket(
        reconnectingViewer,
        boardId,
        'Viewer Reconnect',
        '#AAAAAA'
      );
      assert.equal(viewerRejoin.success, true);
      assert.equal(viewerRejoin.userRole, 'viewer');
      const deniedAck = await emitAck(reconnectingViewer, 'element_created', {
        boardId,
        element: {
          id: 'viewer-after-reconnect',
          type: 'rect',
          x: 0,
          y: 0,
          width: 10,
          height: 10,
        },
      });
      assert.equal(deniedAck.success, false);
      assert.equal(deniedAck.error, 'permission_denied');
      assert.equal(await BoardElement.countDocuments({ elementId: 'viewer-after-reconnect' }), 0);
      reconnectingViewer.disconnect();
    });

    await step('Invalid payloads return an error acknowledgement without locking editors', async () => {
      let permissionDenied = 0;
      const onDenied = () => {
        permissionDenied += 1;
      };
      ownerSocket.on('permission_denied', onDenied);
      const badAck = await emitAck(ownerSocket, 'element_created', {
        boardId,
        element: { id: 'bad-stroke', type: 'stroke', points: [{ x: 1, y: 1 }] },
        opId: 'bad-op',
      });
      assert.equal(badAck.success, false);
      assert.equal(badAck.error, 'invalid_payload');
      await sleep(80);
      ownerSocket.off('permission_denied', onDenied);
      assert.equal(permissionDenied, 0, 'Validation errors must not emit permission_denied');
      assert.equal(await BoardElement.countDocuments({ elementId: 'bad-stroke' }), 0);

      const validAck = await emitAck(ownerSocket, 'element_created', {
        boardId,
        element: {
          id: 'still-editor-rect',
          type: 'rect',
          x: 0,
          y: 0,
          width: 10,
          height: 10,
        },
      });
      assert.equal(validAck.success, true, 'Owner remains an editor after a bad payload');
    });
  } finally {
    sockets.forEach((socket) => {
      try {
        socket.disconnect();
      } catch {
        // already closed
      }
    });
    await stopServer();
  }
  console.log(`\n═══ Phase 2 tests passed (${passed} checks) ═══\n`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\nPhase 2 tests failed:', err);
    process.exit(1);
  });
