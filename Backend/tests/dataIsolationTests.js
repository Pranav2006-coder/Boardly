/**
 * Two-account data isolation test.
 * Runs the same checks twice: once with MongoDB (memory server) and once in
 * the in-memory fallback used when MongoDB is not connected.
 *
 * Run from repo root: node Backend/tests/dataIsolationTests.js
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { config } from '../src/config/env.js';
import authRoutes from '../src/routes/authRoutes.js';
import boardRoutes from '../src/routes/boardRoutes.js';
import { User } from '../src/models/User.js';
import { Room } from '../src/models/Room.js';
import { memoryStore, createUser } from '../src/store/dataStore.js';

const PORT = 5100;
const BASE_URL = `http://localhost:${PORT}`;

let mongod;
let server;

async function startServer() {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/boards', boardRoutes);

  server = createServer(app);
  await new Promise((resolve) => server.listen(PORT, resolve));
}

async function stopServer() {
  await new Promise((resolve) => server.close(resolve));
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

function counts(boardsBody) {
  const owned = boardsBody.body.owned || [];
  const joined = boardsBody.body.joined || [];
  const all = [...owned, ...joined];
  return {
    my: owned.length,
    shared: joined.length,
    starred: all.filter((b) => b.isStarred).length,
  };
}

/**
 * Run all isolation checks. `register(name)` returns { token, user }.
 */
async function runIsolationChecks(label, register) {
  console.log(`\n=== ${label} ===`);

  const A = await register('Account A');
  const B = await register('Account B');
  const C = await register('Account C');

  // 1. New accounts start with zero boards everywhere.
  for (const [name, acct] of [['A', A], ['B', B], ['C', C]]) {
    const res = await http('GET', '/api/boards', null, acct.token);
    assert.equal(res.status, 200, `${name} list should return 200`);
    assert.deepEqual(counts(res), { my: 0, shared: 0, starred: 0 }, `${name} must start empty`);
  }
  console.log('  ✔ New accounts show My=0, Shared=0, Starred=0');

  // 1b. A token that verifies but points to a missing user (for example after
  // an in-memory server restart) must be rejected on every protected route.
  const missingId = label.startsWith('Mongo')
    ? '662000000000000000000099'
    : 'usr_missing';
  const staleToken = jwt.sign(
    { id: missingId, name: 'Stale', email: 'stale@isolation.test' },
    config.jwtSecret,
    { expiresIn: '1h' }
  );
  const staleList = await http('GET', '/api/boards', null, staleToken);
  assert.equal(staleList.status, 401, 'Stale token list must return 401');
  assert.equal(staleList.body.code, 'USER_NOT_FOUND', 'Stale token must report USER_NOT_FOUND');
  const staleCreate = await http('POST', '/api/boards', { title: 'Stale Board' }, staleToken);
  assert.equal(staleCreate.status, 401, 'Stale token create must return 401');
  assert.equal(staleCreate.body.code, 'USER_NOT_FOUND', 'Stale create must report USER_NOT_FOUND');
  console.log('  ✔ Token for a missing user is rejected (401 USER_NOT_FOUND)');

  // 2. A creates a public board. Public must still be private to non-members.
  const createRes = await http(
    'POST',
    '/api/boards',
    { title: 'Account A Board', isPublic: true, defaultRole: 'viewer' },
    A.token
  );
  assert.equal(createRes.status, 201, 'A create board should return 201');
  const board = createRes.body.board;
  const boardId = board._id || board.id;
  const roomCode = board.roomCode;

  const aList = await http('GET', '/api/boards', null, A.token);
  assert.deepEqual(counts(aList), { my: 1, shared: 0, starred: 0 }, 'A sees only own board');

  const bList = await http('GET', '/api/boards', null, B.token);
  assert.deepEqual(counts(bList), { my: 0, shared: 0, starred: 0 }, 'B must not see A board');
  const cList = await http('GET', '/api/boards', null, C.token);
  assert.deepEqual(counts(cList), { my: 0, shared: 0, starred: 0 }, 'C must not see A board');
  console.log('  ✔ A sees 1 owned board; B and C still see 0 boards');

  // 3. B cannot read, modify, star, sync or delete A's board directly.
  assert.equal((await http('GET', `/api/boards/${boardId}`, null, B.token)).status, 403, 'B direct read must be 403');
  assert.equal((await http('GET', `/api/boards/code/${roomCode}`, null, B.token)).status, 403, 'B direct read by code must be 403');
  assert.equal((await http('PATCH', `/api/boards/${boardId}`, { title: 'Hacked' }, B.token)).status, 403, 'B update must be 403');
  assert.equal((await http('PATCH', `/api/boards/${boardId}/star`, { isStarred: true }, B.token)).status, 403, 'B star before share must be 403');
  assert.equal((await http('POST', `/api/boards/${boardId}/elements`, { elements: [] }, B.token)).status, 403, 'B element sync must be 403');
  assert.equal((await http('DELETE', `/api/boards/${boardId}`, null, B.token)).status, 403, 'B delete must be 403');
  assert.equal((await http('GET', `/api/boards/${boardId}`)).status, 401, 'No token must be 401');
  console.log('  ✔ B is denied direct access, update, star, sync and delete (403/401)');

  // 4. Sharing with a non-existent email must not create a fake account.
  const missingShare = await http(
    'POST',
    `/api/boards/${boardId}/collaborators`,
    { email: 'nobody@nowhere.test', role: 'editor' },
    A.token
  );
  assert.equal(missingShare.status, 404, 'Sharing to unknown email must return 404');
  console.log('  ✔ Sharing to an unknown email returns 404 (no placeholder user)');

  // 5. Explicit share with B only.
  const shareRes = await http(
    'POST',
    `/api/boards/${boardId}/collaborators`,
    { email: B.email, role: 'viewer' },
    A.token
  );
  assert.equal(shareRes.status, 200, 'Share with B should return 200');

  const bAfterShare = await http('GET', '/api/boards', null, B.token);
  assert.deepEqual(counts(bAfterShare), { my: 0, shared: 1, starred: 0 }, 'B sees A board under Shared only');
  assert.equal(bAfterShare.body.joined[0].title, 'Account A Board');

  const cAfterShare = await http('GET', '/api/boards', null, C.token);
  assert.deepEqual(counts(cAfterShare), { my: 0, shared: 0, starred: 0 }, 'Unrelated C still sees nothing');
  assert.equal((await http('GET', `/api/boards/${boardId}`, null, C.token)).status, 403, 'C direct read must still be 403');
  console.log('  ✔ B sees the board under Shared with Me; unrelated C does not');

  // 6. Starring is independent per account.
  await http('PATCH', `/api/boards/${boardId}/star`, { isStarred: true }, A.token);
  let aBoards = await http('GET', '/api/boards', null, A.token);
  let bBoards = await http('GET', '/api/boards', null, B.token);
  assert.equal(aBoards.body.owned[0].isStarred, true, 'A star is true');
  assert.equal(bBoards.body.joined[0].isStarred, false, 'A star must not affect B');

  await http('PATCH', `/api/boards/${boardId}/star`, { isStarred: true }, B.token);
  aBoards = await http('GET', '/api/boards', null, A.token);
  bBoards = await http('GET', '/api/boards', null, B.token);
  assert.equal(aBoards.body.owned[0].isStarred, true, 'A star stays true');
  assert.equal(bBoards.body.joined[0].isStarred, true, 'B star is true');

  await http('PATCH', `/api/boards/${boardId}/star`, { isStarred: false }, A.token);
  aBoards = await http('GET', '/api/boards', null, A.token);
  bBoards = await http('GET', '/api/boards', null, B.token);
  assert.equal(aBoards.body.owned[0].isStarred, false, 'A star is false after unstar');
  assert.equal(bBoards.body.joined[0].isStarred, true, 'B star stays true after A unstar');

  await http('PATCH', `/api/boards/${boardId}/star`, { isStarred: false }, B.token);
  bBoards = await http('GET', '/api/boards', null, B.token);
  assert.equal(bBoards.body.joined[0].isStarred, false, 'B star is false after unstar');
  console.log('  ✔ Starring is independent for A and B');

  return { boardId, roomCode };
}

async function main() {
  await startServer();

  // Part 1: MongoDB mode
  await runIsolationChecks('MongoDB mode', async (name) => {
    const email = `${name.toLowerCase().replace(/\s+/g, '')}@isolation.test`;
    const res = await http('POST', '/api/auth/register', {
      name,
      email,
      password: 'pass1234',
    });
    assert.equal(res.status, 201, `${name} register should return 201`);
    return { token: res.body.token, user: res.body.user, email };
  });

  // Verify no demo/seed boards or users were created in Mongo for new accounts.
  assert.equal(await Room.countDocuments({}), 1, 'MongoDB has only the one board A created');
  assert.equal(await User.countDocuments({ email: 'nobody@nowhere.test' }), 0, 'No placeholder user created');

  // Part 2: In-memory mode (MongoDB disconnected)
  await mongoose.disconnect();
  memoryStore.users.length = 0;
  memoryStore.boards.length = 0;

  await runIsolationChecks('In-memory mode (no MongoDB)', async (name) => {
    const email = `${name.toLowerCase().replace(/\s+/g, '')}@isolation.test`;
    const user = createUser({ name, email, passwordHash: null });
    const token = jwt.sign(
      { id: user.id, name: user.name, email: user.email, avatarColor: user.avatarColor },
      config.jwtSecret,
      { expiresIn: '1h' }
    );
    return { token, user, email };
  });

  await stopServer();
  console.log('\nAll data isolation checks passed (7 assertions groups, both storage modes).');
}

main().catch(async (err) => {
  console.error('\nData isolation test FAILED:', err);
  try {
    await stopServer();
  } catch {
    // Ignore cleanup errors
  }
  process.exit(1);
});
