/**
 * backgroundTests.js — Boardly whiteboard background tests
 *
 * Covers:
 *   - changing background colour and persisting it in MongoDB
 *   - changing background pattern and persisting it
 *   - refresh (GET board) restores the background
 *   - real-time sync between two collaborators (board_background event)
 *   - viewers and outsiders cannot change the background (403)
 *   - background undo/redo through the history API restores the background
 *   - existing canvas elements stay unchanged when the background changes
 *   - invalid colour/pattern input is rejected (400)
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as ioClient } from 'socket.io-client';
import authRoutes from '../src/routes/authRoutes.js';
import boardRoutes from '../src/routes/boardRoutes.js';
import { initializeSocketIO } from '../src/sockets/SocketManager.js';

const PORT = 5103;
const BASE_URL = `http://localhost:${PORT}`;

let mongod;
let server;
let ioServer;

async function startServer() {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '4mb' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/boards', boardRoutes);

  server = createServer(app);
  ioServer = new Server(server, { cors: { origin: '*' } });
  initializeSocketIO(ioServer);
  app.set('io', ioServer);
  await new Promise((resolve) => server.listen(PORT, resolve));
}

async function stopServer() {
  if (ioServer) ioServer.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongod) {
    await mongoose.disconnect();
    await mongod.stop();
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
  const res = await http('POST', '/api/auth/register', { name, email, password: 'pass1234' });
  assert.equal(res.status, 201, `${name} registration should return 201`);
  return { token: res.body.token, id: res.body.user.id, email };
}

function connectClient(token) {
  return new Promise((resolve, reject) => {
    const client = ioClient(BASE_URL, {
      transports: ['websocket'],
      reconnection: false,
      auth: token ? { token } : {},
    });
    client.on('connect', () => resolve(client));
    client.on('connect_error', (err) => {
      client.close();
      reject(err);
    });
  });
}

function joinBoard(client, boardId, userName) {
  return new Promise((resolve) => {
    client.emit('join_board', { boardId, userName, avatarColor: '#7F1D3F' }, resolve);
  });
}

function waitForEvent(client, event, predicate = () => true, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off(event, handler);
      reject(new Error(`Timed out waiting for socket event: ${event}`));
    }, timeoutMs);
    const handler = (payload) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      client.off(event, handler);
      resolve(payload);
    };
    client.on(event, handler);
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

async function run() {
  await startServer();
  const clients = [];
  try {
    console.log('\n═══ Boardly Background Customization Tests ═══');

    const A = await register('Background Owner', 'bg.owner@test.boardly');
    const B = await register('Background Editor', 'bg.editor@test.boardly');
    const C = await register('Background Viewer', 'bg.viewer@test.boardly');
    const D = await register('Background Outsider', 'bg.outsider@test.boardly');

    const boardRes = await http(
      'POST',
      '/api/boards',
      { title: 'Background Test Board', defaultRole: 'viewer', isPublic: false },
      A.token
    );
    assert.equal(boardRes.status, 201);
    const boardId = boardRes.body.board._id;
    assert.equal(boardRes.body.board.backgroundColor, '#ffffff');

    assert.equal(
      (
        await http(
          'POST',
          `/api/boards/${boardId}/collaborators`,
          { email: B.email, role: 'editor' },
          A.token
        )
      ).status,
      200
    );
    assert.equal(
      (
        await http(
          'POST',
          `/api/boards/${boardId}/collaborators`,
          { email: C.email, role: 'viewer' },
          A.token
        )
      ).status,
      200
    );

    const socketA = await connectClient(A.token);
    const socketB = await connectClient(B.token);
    clients.push(socketA, socketB);
    assert.equal((await joinBoard(socketA, boardId, 'Background Owner')).success, true);
    assert.equal((await joinBoard(socketB, boardId, 'Background Editor')).success, true);

    const getBoard = (token = A.token) => http('GET', `/api/boards/${boardId}`, null, token);
    const getElements = async () => {
      const res = await getBoard();
      assert.equal(res.status, 200);
      return (res.body.elements || []).map((doc) => ({
        id: doc.elementId,
        data: doc.data,
      }));
    };
    const patchBg = (body, token = A.token) =>
      http('PATCH', `/api/boards/${boardId}/background`, body, token);
    const putHistory = (body, token = A.token) =>
      http('PUT', `/api/boards/${boardId}/history`, body, token);
    const getHistory = (token = A.token) => http('GET', `/api/boards/${boardId}/history`, null, token);

    // Seed canvas elements so we can verify the background never touches them.
    const element = {
      id: 'bg-sticky-1',
      type: 'sticky',
      x: 48,
      y: 64,
      color: '#FFF8F0',
      data: { tag: 'Note', text: 'Do not move me' },
    };
    const rect = {
      id: 'bg-rect-1',
      type: 'rect',
      x: 240,
      y: 80,
      width: 160,
      height: 90,
      stroke: '#7F1D3F',
    };
    const applyRes = await http(
      'POST',
      `/api/boards/${boardId}/elements/apply`,
      { upserts: [element, rect], deletes: [], sourceClientId: 'setup-client' },
      A.token
    );
    assert.equal(applyRes.status, 200);
    const initialElements = await getElements();
    assert.equal(initialElements.length, 2);

    let previous = { type: 'solid', color: '#ffffff', pattern: 'plain' };

    await step('Change background colour → persists in MongoDB and syncs to collaborator', async () => {
      const onA = waitForEvent(socketA, 'board_background', (p) => p.boardId === boardId);
      const onB = waitForEvent(socketB, 'board_background', (p) => p.boardId === boardId);
      const res = await patchBg({
        backgroundColor: '#E0F2FE',
        backgroundType: 'solid',
        backgroundPattern: 'plain',
        sourceClientId: 'client-owner',
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.deepEqual(res.body.background, {
        type: 'solid',
        color: '#e0f2fe',
        pattern: 'plain',
      });

      const [payloadA, payloadB] = await Promise.all([onA, onB]);
      assert.equal(payloadA.sourceClientId, 'client-owner');
      assert.equal(payloadB.sourceClientId, 'client-owner');
      assert.deepEqual(payloadB.background, {
        type: 'solid',
        color: '#e0f2fe',
        pattern: 'plain',
      });

      // Simulated refresh: GET returns the saved colour.
      const detail = await getBoard();
      assert.equal(detail.body.board.backgroundColor, '#e0f2fe');
      assert.equal(detail.body.board.backgroundType, 'solid');
      assert.equal(detail.body.board.backgroundPattern, 'plain');
      assert.equal(detail.body.board.background.color, '#e0f2fe');
      previous = res.body.background;
    });

    await step('Change background pattern and colour → persists and syncs in real time', async () => {
      const onA = waitForEvent(socketA, 'board_background', (p) => p.boardId === boardId);
      const res = await patchBg(
        {
          backgroundColor: '#FDE7EF',
          backgroundType: 'pattern',
          backgroundPattern: 'dots',
          sourceClientId: 'client-editor',
        },
        B.token
      );
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.background, {
        type: 'pattern',
        color: '#fde7ef',
        pattern: 'dots',
      });

      const payloadA = await onA;
      assert.equal(payloadA.sourceClientId, 'client-editor');
      assert.deepEqual(payloadA.background, res.body.background);

      const detail = await getBoard(B.token);
      assert.equal(detail.body.board.backgroundColor, '#fde7ef');
      assert.equal(detail.body.board.backgroundType, 'pattern');
      assert.equal(detail.body.board.backgroundPattern, 'dots');
      assert.equal(detail.body.board.gridType, 'dots');
      assert.deepEqual(detail.body.board.background, res.body.background);
    });

    await step('Grid and lines patterns persist and restore after refresh', async () => {
      let res = await patchBg({
        backgroundColor: '#DCfCE7',
        backgroundType: 'pattern',
        backgroundPattern: 'grid',
      });
      assert.equal(res.status, 200);
      let detail = await getBoard();
      assert.equal(detail.body.board.backgroundPattern, 'grid');
      assert.equal(detail.body.board.background.pattern, 'grid');

      res = await patchBg({
        backgroundColor: '#DCfCE7',
        backgroundType: 'pattern',
        backgroundPattern: 'lines',
      });
      assert.equal(res.status, 200);
      detail = await getBoard();
      assert.equal(detail.body.board.backgroundPattern, 'lines');
      assert.deepEqual(detail.body.board.background, {
        type: 'pattern',
        color: '#dcfce7',
        pattern: 'lines',
      });
    });

    await step('Viewers and outsiders cannot modify the background (403), but can read it', async () => {
      const before = (await getBoard()).body.board.background;
      const viewerRes = await patchBg({ backgroundColor: '#111111', backgroundPattern: 'plain' }, C.token);
      assert.equal(viewerRes.status, 403);
      assert.ok(viewerRes.body.error.toLowerCase().includes('access denied'));

      const outsiderRes = await patchBg({ backgroundColor: '#111111' }, D.token);
      assert.equal(outsiderRes.status, 403);

      const unauth = await http('PATCH', `/api/boards/${boardId}/background`, {
        backgroundColor: '#111111',
      });
      assert.equal(unauth.status, 401);

      const after = (await getBoard()).body.board.background;
      assert.deepEqual(after, before);

      // Viewer still sees the selected background when loading the board.
      const viewerBoard = await getBoard(C.token);
      assert.equal(viewerBoard.status, 200);
      assert.deepEqual(viewerBoard.body.board.background, before);
    });

    await step('Invalid background colour, pattern or type is rejected (400)', async () => {
      assert.equal((await patchBg({ backgroundColor: 'red' })).status, 400);
      assert.equal((await patchBg({ backgroundColor: '#12345' })).status, 400);
      assert.equal((await patchBg({ backgroundPattern: 'checker' })).status, 400);
      assert.equal((await patchBg({ backgroundType: 'gradient' })).status, 400);
      assert.equal((await patchBg({ sourceClientId: 'nothing-else' })).status, 400);
    });

    await step('Background changes create history entries that persist and undo/redo restores them', async () => {
      const baseBg = { type: 'pattern', color: '#dcfce7', pattern: 'lines' };
      const newBg = { type: 'pattern', color: '#ede9fe', pattern: 'grid' };
      const entry = {
        id: 'bg-history-entry-1',
        label: 'Change background',
        timestamp: 1700000001000,
        patches: [
          {
            id: '__board_background__',
            before: baseBg,
            after: newBg,
          },
        ],
      };

      // Apply the new background and save the matching history entry.
      let res = await patchBg({
        backgroundColor: newBg.color,
        backgroundType: newBg.type,
        backgroundPattern: newBg.pattern,
      });
      assert.equal(res.status, 200);
      res = await putHistory({ undo: [entry], redo: [] });
      assert.equal(res.status, 200);

      // Refresh: history restores with the background patch intact.
      let saved = await getHistory();
      assert.equal(saved.status, 200);
      assert.equal(saved.body.history.undo.length, 1);
      assert.equal(saved.body.history.undo[0].label, 'Change background');
      assert.equal(saved.body.history.undo[0].patches[0].id, '__board_background__');
      assert.deepEqual(saved.body.history.undo[0].patches[0].before, baseBg);
      assert.deepEqual(saved.body.history.undo[0].patches[0].after, newBg);

      // Undo: restore the previous background and move the entry to redo.
      res = await patchBg({
        backgroundColor: baseBg.color,
        backgroundType: baseBg.type,
        backgroundPattern: baseBg.pattern,
      });
      assert.equal(res.status, 200);
      res = await putHistory({ undo: [], redo: [entry] });
      assert.equal(res.status, 200);
      let detail = await getBoard();
      assert.deepEqual(detail.body.board.background, baseBg);
      saved = await getHistory();
      assert.equal(saved.body.history.redo.length, 1);

      // Redo: apply the new background again and move the entry back to undo.
      res = await patchBg({
        backgroundColor: newBg.color,
        backgroundType: newBg.type,
        backgroundPattern: newBg.pattern,
      });
      assert.equal(res.status, 200);
      res = await putHistory({ undo: [entry], redo: [] });
      assert.equal(res.status, 200);
      detail = await getBoard();
      assert.deepEqual(detail.body.board.background, newBg);
    });

    await step('Background changes never modify, delete or move existing canvas elements', async () => {
      const currentElements = await getElements();
      assert.equal(currentElements.length, initialElements.length);
      assert.deepEqual(
        currentElements.map((e) => e.id).sort(),
        initialElements.map((e) => e.id).sort()
      );
      const beforeSticky = initialElements.find((e) => e.id === 'bg-sticky-1');
      const afterSticky = currentElements.find((e) => e.id === 'bg-sticky-1');
      assert.deepEqual(afterSticky.data, beforeSticky.data);
      const beforeRect = initialElements.find((e) => e.id === 'bg-rect-1');
      const afterRect = currentElements.find((e) => e.id === 'bg-rect-1');
      assert.deepEqual(afterRect.data, beforeRect.data);
      void previous;
    });

    await step('Background reset returns to default white plain and persists', async () => {
      const res = await patchBg({
        backgroundColor: '#ffffff',
        backgroundType: 'solid',
        backgroundPattern: 'plain',
      });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.background, {
        type: 'solid',
        color: '#ffffff',
        pattern: 'plain',
      });
      const detail = await getBoard();
      assert.deepEqual(detail.body.board.background, res.body.background);
    });
  } finally {
    clients.forEach((c) => c.disconnect());
    await stopServer();
  }
}

run()
  .then(() => {
    console.log(`\n═══ Background tests passed (${passed} checks) ═══\n`);
    process.exit(0);
  })
  .catch((err) => {
    console.error('\nBackground test failed:', err);
    process.exit(1);
  });
