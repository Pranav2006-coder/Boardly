/**
 * historyTests.js — Boardly Undo/Redo history persistence + collaboration tests
 *
 * Covers the server side of the history feature:
 *   - element batch apply (upsert + soft-delete) persists to MongoDB
 *   - undo/redo style changes survive a "refresh" (GET board)
 *   - applying a template then undoing restores the previous canvas
 *   - two connected collaborators receive board_patched updates
 *   - a viewer and a non-member cannot apply history changes (403)
 *
 * Run: node tests/historyTests.js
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
import templateRoutes from '../src/routes/templateRoutes.js';
import { ensureSystemTemplates } from '../src/controllers/templateController.js';
import { initializeSocketIO } from '../src/sockets/SocketManager.js';

const PORT = 5102;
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
  app.use('/api/templates', templateRoutes);

  server = createServer(app);
  ioServer = new Server(server, { cors: { origin: '*' } });
  initializeSocketIO(ioServer);
  app.set('io', ioServer);
  await new Promise((resolve) => server.listen(PORT, resolve));
  await ensureSystemTemplates();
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
  const res = await http('POST', '/api/auth/register', {
    name,
    email,
    password: 'pass1234',
  });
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

const fullElements = (docs) =>
  (docs || []).map((doc) => {
    if (doc.elementId && doc.data && typeof doc.data === 'object' && doc.data.id) {
      return { ...doc.data, id: doc.elementId };
    }
    return doc.data && typeof doc.data === 'object' ? { ...doc.data, id: doc.elementId || doc.id } : doc;
  });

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
    console.log('\n═══ Boardly History Persistence + Collaboration Tests ═══');

    const A = await register('History Owner', 'history.owner@test.boardly');
    const B = await register('History Editor', 'history.editor@test.boardly');
    const C = await register('History Viewer', 'history.viewer@test.boardly');
    const D = await register('History Outsider', 'history.outsider@test.boardly');

    const boardRes = await http(
      'POST',
      '/api/boards',
      { title: 'History Test Board', defaultRole: 'viewer', isPublic: false },
      A.token
    );
    assert.equal(boardRes.status, 201);
    const boardId = boardRes.body.board._id;
    const boardCode = boardRes.body.board.roomCode;

    // Add B as editor and C as viewer.
    const addB = await http(
      'POST',
      `/api/boards/${boardId}/collaborators`,
      { email: B.email, role: 'editor' },
      A.token
    );
    assert.equal(addB.status, 200);
    const addC = await http(
      'POST',
      `/api/boards/${boardId}/collaborators`,
      { email: C.email, role: 'viewer' },
      A.token
    );
    assert.equal(addC.status, 200);

    // Two connected collaborators (owner A and editor B).
    const socketA = await connectClient(A.token);
    const socketB = await connectClient(B.token);
    clients.push(socketA, socketB);
    const joinA = await joinBoard(socketA, boardId, 'History Owner');
    const joinB = await joinBoard(socketB, boardId, 'History Editor');
    assert.equal(joinA.success, true);
    assert.equal(joinB.success, true);
    assert.equal(joinA.userRole, 'owner');
    assert.equal(joinB.userRole, 'editor');

    const apply = (body, token = A.token) =>
      http('POST', `/api/boards/${boardId}/elements/apply`, body, token);
    const getElements = async () => {
      const res = await http('GET', `/api/boards/${boardId}`, null, A.token);
      assert.equal(res.status, 200);
      return fullElements(res.body.elements);
    };
    const getHistory = (id = boardId, token = A.token) =>
      http('GET', `/api/boards/${id}/history`, null, token);
    const putHistory = (id, body, token = A.token) =>
      http('PUT', `/api/boards/${id}/history`, body, token);
    const entry = (id, label, patch, timestamp) => ({
      id,
      label,
      timestamp,
      patches: [patch],
    });

    const sticky1 = {
      id: 'hist-sticky-1',
      type: 'sticky',
      x: 32,
      y: 48,
      color: '#FFF8F0',
      data: { tag: 'Note', text: 'First note', author: 'A' },
    };
    const rect2 = {
      id: 'hist-rect-2',
      type: 'rect',
      x: 200,
      y: 100,
      width: 180,
      height: 90,
      stroke: '#7F1D3F',
      fill: '#FDECEF15',
    };
    const text3 = { id: 'hist-text-3', type: 'text', x: 500, y: 90, text: 'Hello', fontSize: 16 };
    const stroke4 = {
      id: 'hist-stroke-4',
      type: 'stroke',
      color: '#111111',
      width: 3,
      points: [{ x: 10, y: 10 }, { x: 30, y: 40 }, { x: 80, y: 55 }],
    };

    await step('Create element via apply → persists and both collaborators get board_patched', async () => {
      const onA = waitForEvent(socketA, 'board_patched', (p) => p.boardId === boardId);
      const onB = waitForEvent(socketB, 'board_patched', (p) => p.boardId === boardId);
      const res = await apply({
        upserts: [sticky1],
        deletes: [],
        sourceClientId: 'client-owner-1',
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      const [pa, pb] = await Promise.all([onA, onB]);
      assert.equal(pa.sourceClientId, 'client-owner-1');
      assert.equal(pb.sourceClientId, 'client-owner-1');
      assert.ok(pb.upserts.some((e) => e.id === 'hist-sticky-1'));

      const saved = await getElements(); // simulates a refresh
      assert.equal(saved.length, 1);
      assert.equal(saved[0].id, 'hist-sticky-1');
      assert.equal(saved[0].data.text, 'First note');
      assert.equal(saved[0].x, 32);
    });

    let stacks = { undo: [], redo: [] };

    await step('Undo (soft-delete) removes the element and persists', async () => {
      // Frontend would send deletes: [id]
      const onB = waitForEvent(socketB, 'board_patched');
      const res = await apply({ upserts: [], deletes: ['hist-sticky-1'], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      const payload = await onB;
      assert.deepEqual(payload.deletes, ['hist-sticky-1']);
      assert.equal((await getElements()).length, 0);
      stacks = { undo: [], redo: ['hist-sticky-1'] };
    });

    await step('Redo (upsert again) restores the element and persists', async () => {
      const onB = waitForEvent(socketB, 'board_patched');
      const res = await apply({ upserts: [sticky1], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      await onB;
      const saved = await getElements();
      assert.equal(saved.length, 1);
      assert.equal(saved[0].id, 'hist-sticky-1');
      // One DB row per element (no duplicate from redo).
      assert.equal(new Set(saved.map((e) => e.id)).size, 1);
    });

    await step('Add multiple elements → undo in reverse order → redo in order', async () => {
      let res = await apply({ upserts: [rect2, text3], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      assert.equal((await getElements()).length, 3);

      // Undo text3
      res = await apply({ upserts: [], deletes: ['hist-text-3'], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      assert.deepEqual((await getElements()).map((e) => e.id).sort(), ['hist-rect-2', 'hist-sticky-1']);

      // Undo rect2
      res = await apply({ upserts: [], deletes: ['hist-rect-2'], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      assert.deepEqual((await getElements()).map((e) => e.id), ['hist-sticky-1']);

      // Redo rect2 then text3
      res = await apply({ upserts: [rect2], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      res = await apply({ upserts: [text3], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      assert.deepEqual((await getElements()).map((e) => e.id).sort(), [
        'hist-rect-2',
        'hist-sticky-1',
        'hist-text-3',
      ]);
    });

    await step('Move / edit / draw changes persist and undo restores previous values', async () => {
      const moved = { ...sticky1, x: 320, y: 240, data: { ...sticky1.data, text: 'Edited note' } };
      let res = await apply({ upserts: [moved], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      let saved = await getElements();
      let currentSticky = saved.find((e) => e.id === 'hist-sticky-1');
      assert.equal(currentSticky.x, 320);
      assert.equal(currentSticky.y, 240);
      assert.equal(currentSticky.data.text, 'Edited note');

      // Undo move/edit → previous sticky values.
      res = await apply({ upserts: [sticky1], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      saved = await getElements();
      currentSticky = saved.find((e) => e.id === 'hist-sticky-1');
      assert.equal(currentSticky.x, 32);
      assert.equal(currentSticky.y, 48);
      assert.equal(currentSticky.data.text, 'First note');

      // Redo move/edit.
      res = await apply({ upserts: [moved], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);

      // Draw a stroke, then undo it.
      res = await apply({ upserts: [stroke4], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      assert.ok((await getElements()).some((e) => e.id === 'hist-stroke-4'));
      res = await apply({ upserts: [], deletes: ['hist-stroke-4'], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      assert.ok(!(await getElements()).some((e) => e.id === 'hist-stroke-4'));
      // Other elements are untouched by the stroke undo.
      assert.equal((await getElements()).length, 3);
    });

    await step('Apply template → undo restores the previous canvas (MongoDB)', async () => {
      const list = await http('GET', '/api/templates', null, A.token);
      const kanban = list.body.sections.system.find((t) => t.slug === 'kanban-board');
      assert.ok(kanban, 'Kanban system template must exist');

      const beforeCanvas = await getElements();
      assert.ok(beforeCanvas.length >= 3);

      const onReplaced = waitForEvent(socketB, 'board_replaced', (p) => p.boardId === boardId);
      const applied = await http(
        'POST',
        `/api/templates/${kanban.id}/apply`,
        { boardId },
        A.token
      );
      assert.equal(applied.status, 200);
      const replacedPayload = await onReplaced;
      const templateIds = replacedPayload.elements.map((e) => e.id);

      const afterApply = await getElements();
      assert.equal(afterApply.length, kanban.elements.length);

      // Undo of template apply = restore previous elements, remove template ones.
      const onPatched = waitForEvent(socketB, 'board_patched', (p) => p.boardId === boardId);
      const undoRes = await apply({
        upserts: beforeCanvas,
        deletes: templateIds,
        sourceClientId: 'client-owner-1',
      });
      assert.equal(undoRes.status, 200);
      await onPatched;

      const restored = await getElements();
      assert.deepEqual(
        restored.map((e) => e.id).sort(),
        beforeCanvas.map((e) => e.id).sort(),
        'Undo of template apply must restore the previous canvas'
      );
      const restoredSticky = restored.find((e) => e.id === 'hist-sticky-1');
      assert.equal(restoredSticky.data.text, 'Edited note');
      assert.equal(restoredSticky.x, 320);

      // Redo of template apply = load template elements again.
      const redoRes = await apply({
        upserts: replacedPayload.elements,
        deletes: beforeCanvas.map((e) => e.id),
        sourceClientId: 'client-owner-1',
      });
      assert.equal(redoRes.status, 200);
      const redone = await getElements();
      assert.equal(redone.length, kanban.elements.length);
      assert.ok(redone.every((e) => templateIds.includes(e.id)));
    });

    await step('Viewer and non-member cannot modify canvas through history apply (403)', async () => {
      const before = await getElements();
      const viewerRes = await apply(
        { upserts: [{ ...sticky1, id: 'viewer-hack', data: { text: 'Hacked' } }], deletes: before.map((e) => e.id) },
        C.token
      );
      assert.equal(viewerRes.status, 403);
      assert.ok(
        viewerRes.body.error.toLowerCase().includes('access denied'),
        'Viewer must get an access denied error'
      );

      const outsiderRes = await apply(
        { upserts: [{ ...sticky1, id: 'outsider-hack' }], deletes: [] },
        D.token
      );
      assert.equal(outsiderRes.status, 403);

      const after = await getElements();
      assert.deepEqual(after.map((e) => e.id).sort(), before.map((e) => e.id).sort());
      assert.ok(!after.some((e) => e.id === 'viewer-hack' || e.id === 'outsider-hack'));
    });

    await step('History stacks persist to MongoDB and restore after refresh, including undo and redo', async () => {
      const el = {
        id: 'hist-persist-1',
        type: 'sticky',
        x: 12,
        y: 24,
        data: { tag: 'Note', text: 'Persist me' },
      };
      const createEntry = entry(
        'entry-create-persist',
        'Add sticky note',
        { id: el.id, before: null, after: el },
        1700000000123
      );

      // New action: add element and save the history stack.
      let res = await apply({ upserts: [el], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      res = await putHistory(boardId, { undo: [createEntry], redo: [] });
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);

      // Simulated refresh: GET returns the saved stack with label and timestamp.
      let saved = await getHistory();
      assert.equal(saved.status, 200);
      assert.equal(saved.body.history.undo.length, 1);
      assert.equal(saved.body.history.redo.length, 0);
      assert.equal(saved.body.history.undo[0].label, 'Add sticky note');
      assert.equal(saved.body.history.undo[0].timestamp, 1700000000123);
      assert.equal(saved.body.history.undo[0].patches[0].before, null);
      assert.equal(saved.body.history.undo[0].patches[0].after.id, 'hist-persist-1');

      // Undo after reload: delete the element and move the entry to redo.
      res = await apply({ upserts: [], deletes: [el.id], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      res = await putHistory(boardId, { undo: [], redo: [createEntry] });
      assert.equal(res.status, 200);
      saved = await getHistory();
      assert.equal(saved.body.history.undo.length, 0);
      assert.equal(saved.body.history.redo.length, 1);
      assert.equal(saved.body.history.redo[0].patches[0].after.id, 'hist-persist-1');
      assert.ok(!(await getElements()).some((e) => e.id === el.id));

      // Redo after reload: restore the element and move the entry back to undo.
      res = await apply({ upserts: [el], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      res = await putHistory(boardId, { undo: [createEntry], redo: [] });
      assert.equal(res.status, 200);
      saved = await getHistory();
      assert.equal(saved.body.history.undo.length, 1);
      assert.equal(saved.body.history.redo.length, 0);
      assert.ok((await getElements()).some((e) => e.id === el.id));

      // New action after restored undo clears redo on the server too.
      const nextEntry = entry(
        'entry-move-persist',
        'Move sticky note',
        { id: el.id, before: el, after: { ...el, x: 200 } },
        1700000000999
      );
      res = await putHistory(boardId, { undo: [createEntry, nextEntry], redo: [] });
      assert.equal(res.status, 200);
      saved = await getHistory();
      assert.equal(saved.body.history.undo.length, 2);
      assert.equal(saved.body.history.undo[1].label, 'Move sticky note');
      assert.equal(saved.body.history.redo.length, 0);
    });

    await step('History is isolated per board and per user', async () => {
      const board2 = await http(
        'POST',
        '/api/boards',
        { title: 'Second History Board', defaultRole: 'viewer', isPublic: false },
        A.token
      );
      assert.equal(board2.status, 201);
      const board2Id = board2.body.board._id;

      const board1Before = (await getHistory()).body.history;
      assert.ok(board1Before.undo.length >= 2);

      const board2Entry = entry(
        'entry-board-2',
        'Board 2 action',
        { id: 'board2-rect', before: null, after: { id: 'board2-rect', type: 'rect', x: 0, y: 0 } },
        1700000002000
      );
      let res = await putHistory(board2Id, { undo: [board2Entry], redo: [] });
      assert.equal(res.status, 200);

      // Board 2 history has only Board 2 actions.
      const board2History = await getHistory(board2Id);
      assert.equal(board2History.status, 200);
      assert.deepEqual(
        board2History.body.history.undo.map((e) => e.label),
        ['Board 2 action']
      );
      assert.equal((await getHistory()).body.history.undo.length, board1Before.undo.length);
      assert.ok(
        (await getHistory()).body.history.undo.every((e) => e.id !== 'entry-board-2')
      );

      // Board 2 has no canvas elements from Board 1 actions.
      const board2Details = await http('GET', `/api/boards/${board2Id}`, null, A.token);
      assert.equal(board2Details.status, 200);
      assert.equal((board2Details.body.elements || []).length, 0);

      // Editor B has a separate history stack for Board 1.
      const bBefore = await getHistory(boardId, B.token);
      assert.equal(bBefore.status, 200);
      assert.equal(bBefore.body.history.undo.length, 0);

      const bEntry = entry(
        'entry-editor-b',
        'Editor B action',
        { id: 'hist-persist-1', before: null, after: { id: 'hist-persist-1', type: 'sticky' } },
        1700000003000
      );
      res = await putHistory(boardId, { undo: [bEntry], redo: [] }, B.token);
      assert.equal(res.status, 200);

      // A's history is unchanged by B's save. B sees only own stack.
      assert.deepEqual((await getHistory()).body.history.undo.map((e) => e.id), board1Before.undo.map((e) => e.id));
      const bAfter = await getHistory(boardId, B.token);
      assert.deepEqual(bAfter.body.history.undo.map((e) => e.id), ['entry-editor-b']);
      assert.equal(bAfter.body.history.undo[0].label, 'Editor B action');
    });

    await step('History keeps the 100-action limit and drops malformed entries', async () => {
      const boardRes = await http(
        'POST',
        '/api/boards',
        { title: 'Limit History Board', defaultRole: 'viewer', isPublic: false },
        A.token
      );
      assert.equal(boardRes.status, 201);
      const limitBoardId = boardRes.body.board._id;

      const many = [];
      for (let i = 0; i < 130; i += 1) {
        many.push(
          entry(
            `limit-entry-${i}`,
            `Action ${i}`,
            { id: `el-${i}`, before: null, after: { id: `el-${i}`, type: 'rect', x: i } },
            1700000000000 + i
          )
        );
      }
      // Add bad entries that the server must drop.
      many.push({ id: 'bad-1', label: 'No patches', timestamp: 1, patches: [] });
      many.push({ id: 'bad-2', label: 'Bad patch', timestamp: 1, patches: [{ id: '', before: null, after: null }] });

      let res = await putHistory(limitBoardId, { undo: many, redo: [] });
      assert.equal(res.status, 200);
      const saved = await getHistory(limitBoardId);
      assert.equal(saved.body.history.undo.length, 100);
      assert.equal(saved.body.history.undo[0].id, 'limit-entry-30');
      assert.equal(saved.body.history.undo[0].label, 'Action 30');
      assert.equal(saved.body.history.undo[99].id, 'limit-entry-129');
      assert.equal(saved.body.history.undo[99].timestamp, 1700000000129);
      assert.ok(saved.body.history.undo.every((e) => e.patches.length > 0));

      // New action saved with an empty redo stack clears stored redo.
      res = await putHistory(limitBoardId, { undo: saved.body.history.undo, redo: [] });
      assert.equal(res.status, 200);
      assert.equal((await getHistory(limitBoardId)).body.history.redo.length, 0);
      // Reject non-array stacks.
      res = await putHistory(limitBoardId, { undo: 'nope', redo: [] });
      assert.equal(res.status, 400);
    });

    await step('Only owners and editors can save history; viewers and outsiders get 403', async () => {
      const body = {
        undo: [entry('entry-perm', 'Permission check', { id: 'perm-el', before: null, after: { id: 'perm-el', type: 'rect' } }, 1700000004000)],
        redo: [],
      };
      const viewerRes = await putHistory(boardId, body, C.token);
      assert.equal(viewerRes.status, 403);
      assert.ok(viewerRes.body.error.toLowerCase().includes('access denied'));

      const outsiderRes = await putHistory(boardId, body, D.token);
      assert.equal(outsiderRes.status, 403);

      const unauth = await http('PUT', `/api/boards/${boardId}/history`, body, null);
      assert.equal(unauth.status, 401);

      // Viewer can read, but the failed saves did not change the stored history.
      const viewerRead = await getHistory(boardId, C.token);
      assert.equal(viewerRead.status, 200);
      assert.equal(viewerRead.body.history.undo.length, 0);

      // Editor B and owner A can save.
      const editorRes = await putHistory(boardId, { undo: body.undo, redo: [] }, B.token);
      assert.equal(editorRes.status, 200);
      const ownerRes = await putHistory(boardId, { undo: body.undo, redo: [] }, A.token);
      assert.equal(ownerRes.status, 200);
      assert.equal(ownerRes.body.history.undo[0].label, 'Permission check');
    });

    await step('Saving history does not overwrite another user\'s canvas changes or history', async () => {
      const beforeElements = await getElements();
      const bHistoryBefore = (await getHistory(boardId, B.token)).body.history.undo;

      // A adds an element and saves A's history.
      const el = {
        id: 'hist-collab-1',
        type: 'text',
        x: 90,
        y: 40,
        text: 'From A',
        fontSize: 16,
      };
      let res = await apply({ upserts: [el], deletes: [], sourceClientId: 'client-owner-1' });
      assert.equal(res.status, 200);
      const aEntry = entry(
        'entry-collab-a',
        'Add text',
        { id: el.id, before: null, after: el },
        1700000005000
      );
      res = await putHistory(boardId, { undo: [aEntry], redo: [] }, A.token);
      assert.equal(res.status, 200);

      // B's saved history and B's ability to save are unchanged.
      assert.deepEqual(
        (await getHistory(boardId, B.token)).body.history.undo.map((e) => e.id),
        bHistoryBefore.map((e) => e.id)
      );
      res = await putHistory(boardId, { undo: bHistoryBefore, redo: [] }, B.token);
      assert.equal(res.status, 200);

      // Canvas contains both A's element and all earlier elements.
      const afterElements = await getElements();
      assert.ok(afterElements.some((e) => e.id === 'hist-collab-1'));
      beforeElements.forEach((e) => {
        assert.ok(afterElements.some((x) => x.id === e.id), `Element ${e.id} must remain`);
      });
      // A's history still has A's own entry, not B's.
      const aHistory = (await getHistory(boardId, A.token)).body.history;
      assert.ok(aHistory.undo.some((e) => e.id === 'entry-collab-a'));
      assert.ok(!aHistory.undo.some((e) => e.id === 'entry-collab-b'));
    });

    await step('Final board state after all changes is correct on refresh (GET)', async () => {
      const final = await getElements();
      assert.ok(final.length > 0);
      assert.ok(final.every((e) => e.id && e.type));
      // Board settings and ownership did not change.
      const detail = await http('GET', `/api/boards/${boardId}`, null, A.token);
      assert.equal(detail.body.board.title, 'History Test Board');
      assert.equal(detail.body.userRole, 'owner');

      // Invalid body is rejected safely.
      const bad = await apply({ upserts: 'not-an-array' });
      assert.equal(bad.status, 400);

      // Join code unchanged.
      const join = await http('POST', '/api/boards/join', { code: boardCode }, B.token);
      assert.equal(join.status, 200);
      assert.equal(join.body.role, 'editor');
    });

    void stacks;
  } finally {
    clients.forEach((c) => c.disconnect());
    await stopServer();
  }
}

run()
  .then(() => {
    console.log(`\n═══ History tests passed (${passed} checks) ═══\n`);
    process.exit(0);
  })
  .catch((err) => {
    console.error('\nHistory test failed:', err);
    process.exit(1);
  });
