import { MongoMemoryServer } from 'mongodb-memory-server';
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const mongod = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongod.getUri('boardly_phase2_qa');
process.env.PORT = '5005';
process.env.NODE_ENV = 'development';
process.env.MONGODB_DNS_SERVERS = '';
process.env.MONGODB_CONNECT_TIMEOUT_MS = '5000';
process.env.MONGODB_RETRY_MS = '600000';
process.env.JWT_SECRET = 'phase2-qa-secret';
process.env.BREVO_API_KEY = '';
process.env.CLIENT_URL = 'http://127.0.0.1:5175';

const { server } = await import('../src/server.js');
const BASE = 'http://127.0.0.1:5005';

async function waitForHealth() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('QA backend did not start');
}

async function http(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function register(name, email) {
  const data = await http('POST', '/api/auth/register', { name, email, password: 'pass1234' });
  return { token: data.token, user: data.user };
}

await waitForHealth();

const owner = await register('QA Owner', 'qa.p2.owner@local.test');
const editor = await register('QA Editor', 'qa.p2.editor@local.test');
const viewer = await register('QA Viewer', 'qa.p2.viewer@local.test');

const created = await http(
  'POST',
  '/api/boards',
  { title: 'Phase 2 QA Board', isPublic: true, defaultRole: 'viewer' },
  owner.token
);
const boardId = created.board._id;
const roomCode = created.board.roomCode;
await http('POST', '/api/boards/join', { code: roomCode }, editor.token);
await http('POST', '/api/boards/join', { code: roomCode }, viewer.token);
await http(
  'PATCH',
  `/api/boards/${boardId}/members`,
  { memberId: editor.user.id, role: 'editor' },
  owner.token
);

const fixture = {
  boardId,
  roomCode,
  owner,
  editor,
  viewer,
};
writeFileSync(
  resolve(__dirname, '../../qa/phase2_fixture.json'),
  JSON.stringify(fixture, null, 2),
  'utf8'
);
console.log('QA_PHASE2_READY', boardId, roomCode);

const shutdown = async () => {
  try {
    server.close();
  } catch {
    // ignore
  }
  try {
    await mongooseCleanup();
  } catch {
    // ignore
  }
  process.exit(0);
};

async function mongooseCleanup() {
  const mongoose = (await import('mongoose')).default;
  if (mongoose.connection.readyState === 1) await mongoose.disconnect();
  await mongod.stop();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
setInterval(() => {}, 1 << 30);
