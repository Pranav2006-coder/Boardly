/**
 * phase1Tests.js — Regression tests for Phase 1 fixes.
 *
 * Covers:
 *   1. Viewer role in board list responses and socket permission_denied acks
 *   2. Private board room-code policy
 *   3. Email invitation acceptance on private boards (registered and new users)
 *   4. Socket element deletion persistence and broadcast (eraser server path)
 *
 * Brevo HTTP calls are mocked. No real email is sent.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as ClientIO } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { config } from '../src/config/env.js';
import { initializeSocketIO } from '../src/sockets/SocketManager.js';
import authRoutes from '../src/routes/authRoutes.js';
import boardRoutes from '../src/routes/boardRoutes.js';
import invitationRoutes from '../src/routes/invitationRoutes.js';
import { Room } from '../src/models/Room.js';
import { BoardElement } from '../src/models/BoardElement.js';
import { Invitation } from '../src/models/Invitation.js';
import { memoryStore, createUser } from '../src/store/dataStore.js';

const PORT = 5106;
const BASE_URL = `http://localhost:${PORT}`;

const TEST_BREVO = {
  apiKey: 'phase1-test-key-not-real',
  senderEmail: 'sender@test.boardly',
  senderName: 'Boardly Phase 1 Test',
};

const originalConfig = {
  brevo: { ...config.brevo },
  clientUrl: config.clientUrl,
};

const realFetch = globalThis.fetch.bind(globalThis);
let brevoCalls = [];

function installFetchMock() {
  globalThis.fetch = async (url, options = {}) => {
    const target = typeof url === 'string' ? url : url?.url || String(url);
    if (target.startsWith('https://api.brevo.com/')) {
      const body = options.body ? JSON.parse(options.body) : null;
      brevoCalls.push({ url: target, method: options.method || 'GET', body });
      return new Response(JSON.stringify({ messageId: `phase1-${brevoCalls.length}@brevo` }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      });
    }
    return realFetch(url, options);
  };
}

function restoreFetch() {
  globalThis.fetch = realFetch;
}

let mongod;
let httpServer;
let ioServer;

async function startServer() {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '4mb' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/boards', boardRoutes);
  app.use('/api/invitations', invitationRoutes);

  httpServer = createServer(app);
  // Socket.IO server setup matches server.js
  const { Server: SocketServer } = await import('socket.io');
  ioServer = new SocketServer(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'], credentials: true },
  });
  initializeSocketIO(ioServer);

  await new Promise((resolve) => httpServer.listen(PORT, resolve));
}

async function stopHttpServer() {
  if (ioServer) {
    ioServer.close();
    ioServer = null;
  }
  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
    httpServer = null;
  }
}

async function http(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await realFetch(`${BASE_URL}${path}`, {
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

function connectClient(token) {
  return new Promise((resolve, reject) => {
    const client = ClientIO(BASE_URL, {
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

function joinSocket(client, boardId) {
  return new Promise((resolve) => {
    client.emit('join_board', { boardId, role: 'editor' }, resolve);
  });
}

function emitAck(client, event, payload) {
  return new Promise((resolve) => {
    client.emit(event, payload, resolve);
  });
}

function extractInviteToken(email) {
  const normalized = email.toLowerCase();
  const call = [...brevoCalls]
    .reverse()
    .find(
      (item) =>
        Array.isArray(item.body?.to) &&
        item.body.to.some((to) => to.email === normalized) &&
        /invited you/i.test(item.body?.subject || '')
    );
  if (!call) return null;
  const source = `${call.body.htmlContent || ''}\n${call.body.textContent || ''}`;
  const match = source.match(/\/accept-invitation\?token=([a-f0-9]{64})/i);
  return match ? match[1] : null;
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

async function runMongoTests() {
  console.log('\n═══ Phase 1 Tests: MongoDB mode ═══');

  const owner = await register('Phase One Owner', 'owner@phase1.test');
  const viewer = await register('Phase One Viewer', 'viewer@phase1.test');
  const outsider = await register('Phase One Outsider', 'outsider@phase1.test');

  let publicBoardId;
  let publicRoomCode;

  await step('Board list includes the real role for owners and joined viewers', async () => {
    const createRes = await http(
      'POST',
      '/api/boards',
      { title: 'Public Role Board', isPublic: true, defaultRole: 'viewer' },
      owner.token
    );
    assert.equal(createRes.status, 201);
    publicBoardId = createRes.body.board._id;
    publicRoomCode = createRes.body.board.roomCode;

    const joinRes = await http(
      'POST',
      '/api/boards/join',
      { code: publicRoomCode },
      viewer.token
    );
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.body.role, 'viewer');

    const ownerList = await http('GET', '/api/boards', null, owner.token);
    assert.equal(ownerList.status, 200);
    const owned = ownerList.body.owned.find((b) => b._id === publicBoardId);
    assert.ok(owned, 'Owner list must contain the board');
    assert.equal(owned.role, 'owner', 'Owned board must report role owner');

    const viewerList = await http('GET', '/api/boards', null, viewer.token);
    assert.equal(viewerList.status, 200);
    const joined = viewerList.body.joined.find((b) => b._id === publicBoardId);
    assert.ok(joined, 'Joined list must contain the board');
    assert.equal(joined.role, 'viewer', 'Joined viewer must report role viewer');

    await http(
      'PATCH',
      `/api/boards/${publicBoardId}/members`,
      { memberId: viewer.id, role: 'editor' },
      owner.token
    );
    const promotedList = await http('GET', '/api/boards', null, viewer.token);
    const promoted = promotedList.body.joined.find((b) => b._id === publicBoardId);
    assert.equal(promoted.role, 'editor', 'Promoted member must report role editor');

    await http(
      'PATCH',
      `/api/boards/${publicBoardId}/members`,
      { memberId: viewer.id, role: 'viewer' },
      owner.token
    );
  });

  await step('Socket ack returns permission_denied for viewers and persists editor deletes', async () => {
    const viewerSocket = await connectClient(viewer.token);
    const viewerJoin = await joinSocket(viewerSocket, publicBoardId);
    assert.equal(viewerJoin.success, true);
    assert.equal(viewerJoin.userRole, 'viewer');

    const deniedEvent = new Promise((resolve) => {
      viewerSocket.once('permission_denied', resolve);
    });
    const deniedAck = await emitAck(viewerSocket, 'element_created', {
      boardId: publicBoardId,
      opId: 'viewer-create-op',
      element: { id: 'viewer-element', type: 'rect', x: 0, y: 0, width: 10, height: 10 },
    });
    assert.equal(deniedAck.success, false);
    assert.equal(deniedAck.error, 'permission_denied');
    const denial = await deniedEvent;
    assert.equal(denial.opId, 'viewer-create-op');
    assert.ok(denial.message.toLowerCase().includes('view'));
    assert.equal(await BoardElement.countDocuments({ elementId: 'viewer-element' }), 0);

    const deniedDelete = await emitAck(viewerSocket, 'element_deleted', {
      boardId: publicBoardId,
      elementId: 'not-there',
      opId: 'viewer-delete-op',
    });
    assert.equal(deniedDelete.success, false);
    assert.equal(deniedDelete.error, 'permission_denied');

    const deniedClear = await emitAck(viewerSocket, 'clear_board', {
      boardId: publicBoardId,
      opId: 'viewer-clear-op',
    });
    assert.equal(deniedClear.success, false);
    assert.equal(deniedClear.error, 'permission_denied');

    const ownerSocket = await connectClient(owner.token);
    const ownerJoin = await joinSocket(ownerSocket, publicBoardId);
    assert.equal(ownerJoin.success, true);
    assert.equal(ownerJoin.userRole, 'owner');

    const createdAck = await emitAck(ownerSocket, 'element_created', {
      boardId: publicBoardId,
      opId: 'owner-create-op',
      element: { id: 'erase-target', type: 'rect', x: 20, y: 20, width: 80, height: 80 },
    });
    assert.equal(createdAck.success, true);
    await new Promise((r) => setTimeout(r, 100));
    const saved = await BoardElement.findOne({ elementId: 'erase-target' });
    assert.ok(saved, 'Editor element must be persisted');
    assert.equal(saved.isDeleted, false);

    const broadcast = new Promise((resolve) => viewerSocket.once('element_deleted', resolve));
    const deleteAck = await emitAck(ownerSocket, 'element_deleted', {
      boardId: publicBoardId,
      elementId: 'erase-target',
      opId: 'owner-delete-op',
    });
    assert.equal(deleteAck.success, true);
    assert.equal(await broadcast, 'erase-target', 'Delete must broadcast to collaborators');
    const deleted = await BoardElement.findOne({ elementId: 'erase-target' });
    assert.equal(deleted.isDeleted, true, 'Delete must persist as soft-delete');

    viewerSocket.disconnect();
    ownerSocket.disconnect();
  });

  let privateBoardId;
  let privateRoomCode;

  await step('Private boards reject room-code joins from non-members', async () => {
    const createRes = await http(
      'POST',
      '/api/boards',
      { title: 'Private Phase Board', isPublic: false, defaultRole: 'editor' },
      owner.token
    );
    assert.equal(createRes.status, 201);
    privateBoardId = createRes.body.board._id;
    privateRoomCode = createRes.body.board.roomCode;

    const blocked = await http(
      'POST',
      '/api/boards/join',
      { code: privateRoomCode },
      outsider.token
    );
    assert.equal(blocked.status, 403, 'Private board join by code must be 403');
    assert.equal(blocked.body.code, 'PRIVATE_BOARD');
    assert.ok(blocked.body.error.toLowerCase().includes('private'));

    const board = await Room.findById(privateBoardId);
    assert.equal(
      board.members.some((m) => m.user.toString() === outsider.id),
      false,
      'Blocked user must not be added as a member'
    );

    assert.equal(
      (await http('GET', `/api/boards/${privateBoardId}`, null, outsider.token)).status,
      403
    );

    const ownerJoin = await http(
      'POST',
      '/api/boards/join',
      { code: privateRoomCode },
      owner.token
    );
    assert.equal(ownerJoin.status, 200);
    assert.equal(ownerJoin.body.role, 'owner');
  });

  await step('Private board email invitations keep invited roles for existing and new users', async () => {
    const existing = await register('Existing Invitee', 'existing.invitee@phase1.test');

    brevoCalls = [];
    const existingInvite = await http(
      'POST',
      `/api/boards/${privateBoardId}/invitations`,
      { email: existing.email, role: 'viewer' },
      owner.token
    );
    assert.equal(existingInvite.status, 201);
    const existingToken = extractInviteToken(existing.email);
    assert.ok(existingToken, 'Invitation email must contain the token');

    const existingAccept = await http(
      'POST',
      `/api/invitations/${existingToken}/accept`,
      {},
      existing.token
    );
    assert.equal(existingAccept.status, 200);
    assert.equal(existingAccept.body.role, 'viewer');
    const existingBoard = await http(
      'GET',
      `/api/boards/${privateBoardId}`,
      null,
      existing.token
    );
    assert.equal(existingBoard.status, 200);
    assert.equal(existingBoard.body.userRole, 'viewer');

    // Existing viewer can use the room code, but keeps the viewer role.
    const memberJoin = await http(
      'POST',
      '/api/boards/join',
      { code: privateRoomCode },
      existing.token
    );
    assert.equal(memberJoin.status, 200);
    assert.equal(memberJoin.body.role, 'viewer');

    // Viewer still cannot mutate elements.
    const viewerApply = await http(
      'POST',
      `/api/boards/${privateBoardId}/elements/apply`,
      { upserts: [{ id: 'blocked-shape', type: 'rect', x: 1, y: 1 }], deletes: [] },
      existing.token
    );
    assert.equal(viewerApply.status, 403);

    // Unregistered invitee signs up later and accepts as editor.
    const futureEmail = 'future.editor@phase1.test';
    brevoCalls = [];
    const newInvite = await http(
      'POST',
      `/api/boards/${privateBoardId}/invitations`,
      { email: futureEmail, role: 'editor' },
      owner.token
    );
    assert.equal(newInvite.status, 201);
    const newToken = extractInviteToken(futureEmail);
    assert.ok(newToken);

    const futureUser = await register('Future Editor', futureEmail);
    const newAccept = await http(
      'POST',
      `/api/invitations/${newToken}/accept`,
      {},
      futureUser.token
    );
    assert.equal(newAccept.status, 200);
    assert.equal(newAccept.body.role, 'editor');
    const newBoard = await http(
      'GET',
      `/api/boards/${privateBoardId}`,
      null,
      futureUser.token
    );
    assert.equal(newBoard.status, 200);
    assert.equal(newBoard.body.userRole, 'editor');

    // Invitation token is stored only as a hash.
    const stored = await Invitation.findOne({ email: futureEmail });
    const expectedHash = crypto.createHash('sha256').update(newToken).digest('hex');
    assert.equal(stored.tokenHash, expectedHash);
    assert.notEqual(stored.tokenHash, newToken);
  });

  void publicRoomCode;
  void privateBoardId;
}

async function runMemoryTests() {
  console.log('\n═══ Phase 1 Tests: in-memory mode ═══');
  memoryStore.users.length = 0;
  memoryStore.boards.length = 0;
  memoryStore.invitations.length = 0;
  memoryStore.templates.length = 0;

  const ownerUser = createUser({ name: 'Memory Owner', email: 'memory.owner@phase1.test' });
  const memberUser = createUser({ name: 'Memory Member', email: 'memory.member@phase1.test' });
  const outsiderUser = createUser({ name: 'Memory Outsider', email: 'memory.outsider@phase1.test' });
  const tokenFor = (u) =>
    jwt.sign(
      { id: u.id, name: u.name, email: u.email, avatarColor: u.avatarColor },
      config.jwtSecret,
      { expiresIn: '1h' }
    );
  const ownerToken = tokenFor(ownerUser);
  const memberToken = tokenFor(memberUser);
  const outsiderToken = tokenFor(outsiderUser);

  await step('Memory mode role list and private/public code rules match MongoDB mode', async () => {
    const privateRes = await http(
      'POST',
      '/api/boards',
      { title: 'Memory Private', isPublic: false, defaultRole: 'editor' },
      ownerToken
    );
    assert.equal(privateRes.status, 201);
    const privateBoard = privateRes.body.board;
    assert.equal(privateBoard.role, 'owner');

    const blocked = await http(
      'POST',
      '/api/boards/join',
      { code: privateBoard.roomCode },
      outsiderToken
    );
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'PRIVATE_BOARD');

    const publicRes = await http(
      'POST',
      '/api/boards',
      { title: 'Memory Public', isPublic: true, defaultRole: 'viewer' },
      ownerToken
    );
    assert.equal(publicRes.status, 201);
    const publicBoard = publicRes.body.board;

    const publicJoin = await http(
      'POST',
      '/api/boards/join',
      { code: publicBoard.roomCode },
      outsiderToken
    );
    assert.equal(publicJoin.status, 200);
    assert.equal(publicJoin.body.role, 'viewer');

    const ownerList = await http('GET', '/api/boards', null, ownerToken);
    assert.equal(ownerList.body.owned.find((b) => b.id === privateBoard.id).role, 'owner');
    const outsiderList = await http('GET', '/api/boards', null, outsiderToken);
    assert.equal(outsiderList.body.joined.find((b) => b.id === publicBoard.id).role, 'viewer');
  });

  await step('Memory mode private board invitation acceptance keeps the assigned role', async () => {
    const ownerList = await http('GET', '/api/boards', null, ownerToken);
    const privateBoard = ownerList.body.owned.find((b) => b.title === 'Memory Private');

    brevoCalls = [];
    const inviteRes = await http(
      'POST',
      `/api/boards/${privateBoard.id}/invitations`,
      { email: memberUser.email, role: 'viewer' },
      ownerToken
    );
    assert.equal(inviteRes.status, 201);
    const token = extractInviteToken(memberUser.email);
    assert.ok(token);

    const acceptRes = await http(
      'POST',
      `/api/invitations/${token}/accept`,
      {},
      memberToken
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.role, 'viewer');

    const boardRes = await http('GET', `/api/boards/${privateBoard.id}`, null, memberToken);
    assert.equal(boardRes.status, 200);
    assert.equal(boardRes.body.userRole, 'viewer');

    const joinRes = await http(
      'POST',
      '/api/boards/join',
      { code: privateBoard.roomCode },
      memberToken
    );
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.body.role, 'viewer');
  });
}

async function main() {
  config.brevo = { ...TEST_BREVO };
  config.clientUrl = 'http://localhost:5173';
  await startServer();
  installFetchMock();
  try {
    await runMongoTests();
    await mongoose.disconnect();
    if (mongod) {
      await mongod.stop();
      mongod = null;
    }
    await runMemoryTests();
  } finally {
    await stopHttpServer();
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
    if (mongod) await mongod.stop();
    restoreFetch();
    config.brevo = { ...originalConfig.brevo };
    config.clientUrl = originalConfig.clientUrl;
  }
  console.log(`\n═══ Phase 1 tests passed (${passed} checks) ═══\n`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\nPhase 1 tests failed:', err);
    process.exit(1);
  });
