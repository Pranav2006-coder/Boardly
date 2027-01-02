/**
 * templateTests.js — Boardly Templates feature tests
 *
 * Covers: browse, search, filter, preview, use template, edit copied board,
 * original template unchanged, save board as template, persistence, duplicate,
 * rename, delete, private-template isolation, system template protection,
 * sharing permissions, starring, and blank whiteboard creation.
 *
 * Run: node tests/templateTests.js
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import authRoutes from '../src/routes/authRoutes.js';
import boardRoutes from '../src/routes/boardRoutes.js';
import templateRoutes from '../src/routes/templateRoutes.js';
import { ensureSystemTemplates } from '../src/controllers/templateController.js';
import { initializeSocketIO } from '../src/sockets/SocketManager.js';
import { Server } from 'socket.io';
import { io as ioClient } from 'socket.io-client';
import { Template } from '../src/models/Template.js';
import { BoardElement } from '../src/models/BoardElement.js';

const PORT = 5101;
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

async function register(name, email) {
  const res = await http('POST', '/api/auth/register', {
    name,
    email,
    password: 'pass1234',
  });
  assert.equal(res.status, 201, `${name} registration should return 201`);
  return { token: res.body.token, id: res.body.user.id };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

let ctx = {};

test('1. Browse ready-made templates', async () => {
  const res = await http('GET', '/api/templates', null, ctx.A.token);
  assert.equal(res.status, 200);
  const { sections } = res.body;
  assert.ok(sections.system.length >= 20, `Expected at least 20 system templates, got ${sections.system.length}`);
  assert.equal(res.body.total, sections.system.length + sections.mine.length + sections.shared.length);
  for (const tpl of sections.system) {
    assert.ok(tpl.name, 'Template must have a name');
    assert.ok(tpl.description, `${tpl.name} must have a description`);
    assert.ok(tpl.category, `${tpl.name} must have a category`);
    assert.ok(tpl.isSystem, `${tpl.name} must be a system template`);
    assert.ok(Array.isArray(tpl.elements) && tpl.elements.length >= 5, `${tpl.name} must contain real elements`);
    assert.ok(tpl.elements.every((e) => e.id && e.type), `${tpl.name} elements must be editable canvas elements`);
  }
  const names = sections.system.map((t) => t.name);
  for (const expected of [
    'Kanban Board',
    'Project Roadmap',
    'Sprint Retrospective',
    'User Journey Map',
    'Website Wireframe',
    'SWOT Analysis',
    'Mind Map',
    'Brainstorming Board',
  ]) {
    assert.ok(names.includes(expected), `Missing ready-made template: ${expected}`);
  }
  // All 12 requested categories exist (11 stored categories + "All Templates" in UI).
  const categories = new Set(sections.system.map((t) => t.category));
  for (const cat of [
    'brainstorming',
    'project-management',
    'agile-scrum',
    'flowcharts',
    'mind-mapping',
    'ux-ui',
    'wireframing',
    'business-strategy',
    'education',
    'team-collaboration',
    'personal-planning',
  ]) {
    assert.ok(categories.has(cat), `No system template in category ${cat}`);
  }
  ctx.systemTotal = sections.system.length;
  console.log(`  ✔ ${sections.system.length} system templates across ${categories.size} categories, all with real elements`);
});

test('2. Search and filter templates', async () => {
  const search = await http('GET', '/api/templates?q=kanban', null, ctx.A.token);
  assert.equal(search.status, 200);
  assert.ok(search.body.templates.some((t) => t.name === 'Kanban Board'));
  assert.ok(search.body.templates.every((t) => `${t.name} ${t.description} ${(t.keywords || []).join(' ')}`.toLowerCase().includes('kanban')));

  const keyword = await http('GET', '/api/templates?q=sticky', null, ctx.A.token);
  assert.ok(keyword.body.templates.length > 0, 'Keyword search should match descriptions/keywords');

  const cat = await http('GET', '/api/templates?category=agile-scrum', null, ctx.A.token);
  assert.ok(cat.body.templates.length >= 4);
  assert.ok(cat.body.templates.every((t) => t.category === 'agile-scrum'));

  const flow = await http('GET', '/api/templates?category=flowcharts', null, ctx.A.token);
  assert.ok(flow.body.templates.length >= 2);
  assert.ok(flow.body.templates.every((t) => t.category === 'flowcharts'));

  assert.ok(search.body.sections.featured.length > 0, 'Featured section must not be empty');
  assert.ok(search.body.sections.popular.length > 0, 'Popular section must not be empty');
  console.log('  ✔ Search by name/keywords and category filters work; featured/popular present');
});

test('3. Preview a template without creating a board', async () => {
  const list = await http('GET', '/api/templates', null, ctx.A.token);
  const kanban = list.body.sections.system.find((t) => t.slug === 'kanban-board');
  ctx.kanban = kanban;
  const before = await Template.countDocuments();
  const preview = await http('GET', `/api/templates/${kanban.id}`, null, ctx.A.token);
  assert.equal(preview.status, 200);
  assert.equal(preview.body.template.name, 'Kanban Board');
  assert.equal(preview.body.template.category, 'project-management');
  assert.ok(preview.body.template.description.length > 0);
  assert.ok(preview.body.template.elements.some((e) => e.type === 'sticky'));
  assert.ok(preview.body.template.elements.some((e) => e.type === 'rect'));
  assert.ok(preview.body.template.elements.some((e) => e.type === 'text'));
  const after = await Template.countDocuments();
  assert.equal(after, before, 'Preview must not create a template');
  const boards = await http('GET', '/api/boards', null, ctx.A.token);
  assert.equal(boards.body.owned.length, 0, 'Preview must not create a board');
  console.log(`  ✔ Preview returns ${preview.body.template.elements.length} elements; no board created`);
});

test('4. Create a board using a template (copies real elements)', async () => {
  const use = await http('POST', `/api/templates/${ctx.kanban.id}/use`, {}, ctx.A.token);
  assert.equal(use.status, 201);
  assert.ok(use.body.board && use.body.board._id);
  ctx.copiedBoardId = use.body.board._id;
  assert.equal(use.body.board.title, 'Kanban Board');

  const detail = await http('GET', `/api/boards/${ctx.copiedBoardId}`, null, ctx.A.token);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.userRole, 'owner');
  assert.equal(detail.body.elements.length, ctx.kanban.elements.length, 'All template elements must be copied');

  const types = new Set(detail.body.elements.map((e) => e.type));
  assert.ok(types.has('sticky') && types.has('rect') && types.has('text'));

  const sticky = detail.body.elements.find((e) => e.type === 'sticky');
  assert.ok(sticky.data.x !== undefined && sticky.data.y !== undefined, 'Sticky position must be preserved');
  assert.ok(sticky.data.data?.text, 'Sticky text must be preserved');
  assert.ok(sticky.data.color, 'Sticky colour must be preserved');

  const boards = await http('GET', '/api/boards', null, ctx.A.token);
  assert.ok(boards.body.owned.some((b) => b._id === ctx.copiedBoardId), 'Copied board must appear in My Whiteboards');

  const settings = await http('PATCH', `/api/boards/${ctx.copiedBoardId}`, { title: 'Sprint 12 Kanban' }, ctx.A.token);
  assert.equal(settings.status, 200);
  assert.equal(settings.body.board.title, 'Sprint 12 Kanban');

  // Original template usage count increased, template itself unchanged.
  const original = await http('GET', `/api/templates/${ctx.kanban.id}`, null, ctx.A.token);
  assert.equal(original.body.template.usageCount, 1);
  assert.deepEqual(original.body.template.elements, ctx.kanban.elements, 'Use template must not modify the original');
  console.log('  ✔ Board created from template with all elements, editable title, appears in My Whiteboards');
});

test('5. Edit the copied board and verify the original template is unchanged', async () => {
  const before = await http('GET', `/api/templates/${ctx.kanban.id}`, null, ctx.A.token);
  const detail = await http('GET', `/api/boards/${ctx.copiedBoardId}`, null, ctx.A.token);
  const sticky = detail.body.elements.find((e) => e.type === 'sticky');

  // Move the sticky, change its text and colour, then sync.
  const edited = {
    ...sticky.data,
    x: sticky.data.x + 40,
    y: sticky.data.y + 25,
    color: '#FDECEF',
    data: { ...sticky.data.data, text: 'Edited by the board owner' },
  };
  const sync = await http(
    'POST',
    `/api/boards/${ctx.copiedBoardId}/elements`,
    { elements: [{ ...edited, zIndex: 99 }] },
    ctx.A.token
  );
  assert.equal(sync.status, 200);

  const reloaded = await http('GET', `/api/boards/${ctx.copiedBoardId}`, null, ctx.A.token);
  const savedSticky = reloaded.body.elements.find((e) => e.elementId === sticky.elementId);
  assert.equal(savedSticky.data.x, edited.x);
  assert.equal(savedSticky.data.y, edited.y);
  assert.equal(savedSticky.data.color, '#FDECEF');
  assert.equal(savedSticky.data.data.text, 'Edited by the board owner');

  const boardCountBefore = await BoardElement.countDocuments({ boardId: ctx.copiedBoardId });
  assert.equal(boardCountBefore, detail.body.elements.length, 'Editing must not duplicate elements');

  const after = await http('GET', `/api/templates/${ctx.kanban.id}`, null, ctx.A.token);
  assert.deepEqual(after.body.template.elements, before.body.template.elements, 'Original template must stay unchanged');
  console.log('  ✔ Copied board edits persist; original template stays unchanged');
});

test('6. Save an existing board as a personal template', async () => {
  const board = await http('POST', '/api/boards', { title: "Priya's Workshop Board" }, ctx.A.token);
  assert.equal(board.status, 201);
  const boardId = board.body.board._id;

  const elements = [
    { id: 'ws-sticky-1', type: 'sticky', x: 120, y: 160, color: '#FFF8F0', data: { tag: 'Idea', text: 'Workshop idea one', author: 'Priya' } },
    { id: 'ws-rect-1', type: 'rect', x: 420, y: 150, width: 260, height: 120, stroke: '#7F1D3F', strokeWidth: 2, fill: '#FDECEF' },
    { id: 'ws-text-1', type: 'text', x: 440, y: 180, color: '#292323', text: 'Workshop agenda', fontSize: 20 },
    { id: 'ws-curve-1', type: 'curve', data: { path: 'M 380 210 L 420 210', stroke: '#7F1D3F', strokeWidth: 2, hasArrow: true } },
  ];
  const sync = await http('POST', `/api/boards/${boardId}/elements`, { elements }, ctx.A.token);
  assert.equal(sync.status, 200);

  const saved = await http(
    'POST',
    '/api/templates',
    {
      name: 'My Workshop Board',
      description: 'Reusable workshop layout',
      category: 'team-collaboration',
      boardId,
    },
    ctx.A.token
  );
  assert.equal(saved.status, 201);
  ctx.personalTemplate = saved.body.template;
  assert.equal(ctx.personalTemplate.name, 'My Workshop Board');
  assert.equal(ctx.personalTemplate.isSystem, false);
  assert.equal(ctx.personalTemplate.isOwner, true);
  assert.equal(ctx.personalTemplate.elements.length, 4, 'All board elements must be saved in the template');

  const sticky = ctx.personalTemplate.elements.find((e) => e.id === 'ws-sticky-1');
  assert.equal(sticky.x, 120);
  assert.equal(sticky.y, 160);
  assert.equal(sticky.data.text, 'Workshop idea one');
  const rect = ctx.personalTemplate.elements.find((e) => e.id === 'ws-rect-1');
  assert.equal(rect.width, 260);
  assert.equal(rect.height, 120);
  const curve = ctx.personalTemplate.elements.find((e) => e.id === 'ws-curve-1');
  assert.equal(curve.data.path, 'M 380 210 L 420 210');

  const list = await http('GET', '/api/templates?section=mine', null, ctx.A.token);
  assert.ok(list.body.sections.mine.some((t) => t.id === ctx.personalTemplate.id), 'Must appear under My Templates');

  // Private by default: not in B's list.
  const bList = await http('GET', '/api/templates', null, ctx.B.token);
  assert.ok(!bList.body.templates.some((t) => t.id === ctx.personalTemplate.id), 'Personal template must stay private');
  console.log('  ✔ Board saved as private personal template with real elements');
});

test('7. Saved template persists in MongoDB (survives reload)', async () => {
  const doc = await Template.findById(ctx.personalTemplate.id);
  assert.ok(doc, 'Template must be stored in MongoDB');
  assert.equal(doc.elements.length, 4);
  assert.equal(doc.owner.toString(), ctx.A.id);
  const reload = await http('GET', `/api/templates/${ctx.personalTemplate.id}`, null, ctx.A.token);
  assert.equal(reload.status, 200);
  assert.deepEqual(reload.body.template.elements, ctx.personalTemplate.elements);
  console.log('  ✔ Template document and elements loaded back from MongoDB');
});

test('8. Duplicate a personal template without modifying the original', async () => {
  const dup = await http('POST', `/api/templates/${ctx.personalTemplate.id}/duplicate`, {}, ctx.A.token);
  assert.equal(dup.status, 201);
  assert.notEqual(dup.body.template.id, ctx.personalTemplate.id);
  assert.equal(dup.body.template.name, 'My Workshop Board (Copy)');
  assert.equal(dup.body.template.isOwner, true);
  assert.equal(dup.body.template.elements.length, ctx.personalTemplate.elements.length);
  assert.notEqual(dup.body.template.elements[0].id, ctx.personalTemplate.elements[0].id, 'Copy must have its own element ids');
  ctx.duplicateTemplate = dup.body.template;

  // Edit the copy; original stays the same.
  const editCopy = await http(
    'PATCH',
    `/api/templates/${ctx.duplicateTemplate.id}`,
    { name: 'Renamed Copy', elements: dup.body.template.elements.slice(0, 2) },
    ctx.A.token
  );
  assert.equal(editCopy.status, 200);
  assert.equal(editCopy.body.template.elements.length, 2);

  const original = await http('GET', `/api/templates/${ctx.personalTemplate.id}`, null, ctx.A.token);
  assert.equal(original.body.template.name, 'My Workshop Board');
  assert.equal(original.body.template.elements.length, 4);
  console.log('  ✔ Duplicate is independent; original unchanged');
});

test('9. Rename and delete a personal template', async () => {
  const rename = await http(
    'PATCH',
    `/api/templates/${ctx.duplicateTemplate.id}`,
    { name: 'Workshop Template v2', description: 'Updated description' },
    ctx.A.token
  );
  assert.equal(rename.status, 200);
  assert.equal(rename.body.template.name, 'Workshop Template v2');
  assert.equal(rename.body.template.description, 'Updated description');

  const del = await http('DELETE', `/api/templates/${ctx.duplicateTemplate.id}`, null, ctx.A.token);
  assert.equal(del.status, 200);
  const gone = await http('GET', `/api/templates/${ctx.duplicateTemplate.id}`, null, ctx.A.token);
  assert.equal(gone.status, 404);
  console.log('  ✔ Rename and delete work');
});

test('10. User A cannot access or modify user B private templates', async () => {
  const bBoard = await http('POST', '/api/boards', { title: 'Secret Board' }, ctx.B.token);
  const bTpl = await http(
    'POST',
    '/api/templates',
    {
      name: 'B Private Notes',
      description: 'Only for B',
      category: 'personal-planning',
      boardId: bBoard.body.board._id,
    },
    ctx.B.token
  );
  assert.equal(bTpl.status, 201);
  const id = bTpl.body.template.id;

  // A cannot see it in lists.
  const aList = await http('GET', '/api/templates', null, ctx.A.token);
  assert.ok(!aList.body.templates.some((t) => t.id === id));
  assert.ok(!aList.body.sections.mine.some((t) => t.id === id));
  assert.ok(!aList.body.sections.shared.some((t) => t.id === id));

  // A cannot read, edit, delete, duplicate, use, star or share it.
  assert.equal((await http('GET', `/api/templates/${id}`, null, ctx.A.token)).status, 403);
  assert.equal((await http('PATCH', `/api/templates/${id}`, { name: 'Hacked' }, ctx.A.token)).status, 403);
  assert.equal((await http('DELETE', `/api/templates/${id}`, null, ctx.A.token)).status, 403);
  assert.equal((await http('POST', `/api/templates/${id}/duplicate`, {}, ctx.A.token)).status, 403);
  assert.equal((await http('POST', `/api/templates/${id}/use`, {}, ctx.A.token)).status, 403);
  assert.equal((await http('PATCH', `/api/templates/${id}/star`, { isStarred: true }, ctx.A.token)).status, 403);
  assert.equal((await http('POST', `/api/templates/${id}/share`, { email: 'b@test.boardly' }, ctx.A.token)).status, 403);

  // B's template is unchanged.
  const still = await http('GET', `/api/templates/${id}`, null, ctx.B.token);
  assert.equal(still.body.template.name, 'B Private Notes');

  // Share with A: A can read, use, duplicate and star, but still cannot edit or delete.
  const share = await http('POST', `/api/templates/${id}/share`, { email: 'a@test.boardly' }, ctx.B.token);
  assert.equal(share.status, 200);
  assert.ok(share.body.template.sharedWith.some((u) => u.id === ctx.A.id));

  const aSharedList = await http('GET', '/api/templates', null, ctx.A.token);
  assert.ok(aSharedList.body.sections.shared.some((t) => t.id === id), 'Shared template must appear in Shared Templates');
  assert.equal(aSharedList.body.templates.find((t) => t.id === id).isShared, true);

  assert.equal((await http('GET', `/api/templates/${id}`, null, ctx.A.token)).status, 200);
  assert.equal((await http('PATCH', `/api/templates/${id}`, { name: 'Nope' }, ctx.A.token)).status, 403);
  assert.equal((await http('DELETE', `/api/templates/${id}`, null, ctx.A.token)).status, 403);
  assert.equal((await http('POST', `/api/templates/${id}/share`, { email: 'a@test.boardly' }, ctx.A.token)).status, 403);
  const aUse = await http('POST', `/api/templates/${id}/use`, {}, ctx.A.token);
  assert.equal(aUse.status, 201, 'Shared user can use the template');
  const aDup = await http('POST', `/api/templates/${id}/duplicate`, {}, ctx.A.token);
  assert.equal(aDup.status, 201, 'Shared user can duplicate into own templates');
  // Cleanup the shared-copy.
  await http('DELETE', `/api/templates/${aDup.body.template.id}`, null, ctx.A.token);

  // Unshare removes access again.
  const unshare = await http('DELETE', `/api/templates/${id}/share`, { email: 'a@test.boardly' }, ctx.B.token);
  assert.equal(unshare.status, 200);
  assert.equal((await http('GET', `/api/templates/${id}`, null, ctx.A.token)).status, 403);
  console.log('  ✔ Private templates isolated; sharing is owner-controlled and read/use only');
});

test('11. System templates cannot be deleted or overwritten', async () => {
  const system = ctx.kanban;
  const patch = await http('PATCH', `/api/templates/${system.id}`, { name: 'Hacked' }, ctx.A.token);
  assert.equal(patch.status, 403);
  const del = await http('DELETE', `/api/templates/${system.id}`, null, ctx.A.token);
  assert.equal(del.status, 403);
  const share = await http('POST', `/api/templates/${system.id}/share`, { email: 'b@test.boardly' }, ctx.A.token);
  assert.equal(share.status, 403);

  const still = await http('GET', `/api/templates/${system.id}`, null, ctx.A.token);
  assert.equal(still.body.template.name, 'Kanban Board');
  assert.equal(still.body.template.isSystem, true);

  // System templates are visible to all users.
  const bView = await http('GET', '/api/templates', null, ctx.B.token);
  assert.ok(bView.body.sections.system.some((t) => t.id === system.id));
  assert.equal(bView.body.sections.system.length, ctx.systemTotal);

  // A user can keep a personal copy without touching the original.
  const dup = await http('POST', `/api/templates/${system.id}/duplicate`, {}, ctx.A.token);
  assert.equal(dup.status, 201);
  assert.equal(dup.body.template.isSystem, false);
  assert.equal(dup.body.template.isOwner, true);
  await http('DELETE', `/api/templates/${dup.body.template.id}`, null, ctx.A.token);
  console.log('  ✔ System templates are protected and visible to every user');
});

test('12. Favourite (star) templates is per user', async () => {
  const star = await http('PATCH', `/api/templates/${ctx.personalTemplate.id}/star`, { isStarred: true }, ctx.A.token);
  assert.equal(star.status, 200);
  assert.equal(star.body.template.isStarred, true);

  const aList = await http('GET', '/api/templates', null, ctx.A.token);
  assert.ok(aList.body.sections.favourites.some((t) => t.id === ctx.personalTemplate.id));

  const bStar = await http('PATCH', `/api/templates/${ctx.kanban.id}/star`, { isStarred: true }, ctx.B.token);
  assert.equal(bStar.status, 200);
  const aAgain = await http('GET', `/api/templates/${ctx.kanban.id}`, null, ctx.A.token);
  assert.equal(aAgain.body.template.isStarred, false, 'B starring a template must not star it for A');

  const unstar = await http('PATCH', `/api/templates/${ctx.personalTemplate.id}/star`, { isStarred: false }, ctx.A.token);
  assert.equal(unstar.body.template.isStarred, false);
  console.log('  ✔ Starring is personal to each user');
});

test('13. Recently used templates and blank whiteboard still work', async () => {
  const list = await http('GET', '/api/templates', null, ctx.A.token);
  assert.ok(list.body.sections.recent.some((t) => t.id === ctx.kanban.id), 'Used template must appear in Recently Used');
  assert.ok(list.body.sections.recent.length >= 1);

  const blank = await http('POST', '/api/boards', { title: 'Blank Board' }, ctx.A.token);
  assert.equal(blank.status, 201);
  const detail = await http('GET', `/api/boards/${blank.body.board._id}`, null, ctx.A.token);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.elements.length, 0, 'Blank board must have no elements');

  const missing = await http('GET', '/api/templates/not-a-real-id', null, ctx.A.token);
  assert.equal(missing.status, 404);
  console.log('  ✔ Recently used works; blank board creation unchanged');
});

test('14. Apply a template to an existing board replaces only its canvas', async () => {
  const created = await http('POST', '/api/boards', { title: 'Keep My Title' }, ctx.A.token);
  assert.equal(created.status, 201);
  const boardId = created.body.board._id;

  // Existing canvas content that must be cleared.
  const seed = await http(
    'POST',
    `/api/boards/${boardId}/elements`,
    { elements: [{ id: 'old-el', type: 'sticky', x: 10, y: 10, data: { text: 'Old note' } }] },
    ctx.A.token
  );
  assert.equal(seed.status, 200);

  const boardsBefore = (await http('GET', '/api/boards', null, ctx.A.token)).body.boards.length;
  const originalTemplate = await http('GET', `/api/templates/${ctx.kanban.id}`, null, ctx.A.token);

  // Another collaborator joins the board through Socket.IO.
  const socket = ioClient(BASE_URL, { auth: { token: ctx.A.token }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
  });
  const joined = await new Promise((resolve) => {
    socket.emit('join_board', { boardId, userName: 'Alice Template' }, resolve);
  });
  assert.equal(joined.success, true, 'Collaborator must join the board room');

  const replaced = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('board_replaced event was not broadcast')), 4000);
    socket.once('board_replaced', (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });

  const apply = await http(
    'POST',
    `/api/templates/${ctx.kanban.id}/apply`,
    { boardId },
    ctx.A.token
  );
  assert.equal(apply.status, 200);
  assert.equal(apply.body.boardId, boardId, 'The board ID must not change');

  const broadcast = await replaced;
  socket.disconnect();
  assert.equal(broadcast.boardId, boardId);
  assert.equal(
    broadcast.elements.length,
    ctx.kanban.elements.length,
    'Collaborators receive all template elements in real time'
  );

  // No new board was created.
  const boardsAfter = (await http('GET', '/api/boards', null, ctx.A.token)).body.boards.length;
  assert.equal(boardsAfter, boardsBefore, 'Applying a template must not create a new board');

  // Same board, same title, same owner, new template elements, old element gone.
  const detail = await http('GET', `/api/boards/${boardId}`, null, ctx.A.token);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.board._id, boardId);
  assert.equal(detail.body.board.title, 'Keep My Title');
  const ownerId = detail.body.board.owner?._id || detail.body.board.owner;
  assert.equal(ownerId.toString(), ctx.A.id);
  assert.equal(detail.body.elements.length, ctx.kanban.elements.length);
  assert.ok(!detail.body.elements.some((e) => e.elementId === 'old-el'), 'Old elements must be removed');
  for (const tplEl of ctx.kanban.elements) {
    const saved = detail.body.elements.find((e) => e.elementId === tplEl.id);
    assert.ok(saved, `Template element ${tplEl.id} must be saved in MongoDB`);
    assert.equal(saved.type, tplEl.type);
  }
  const sticky = detail.body.elements.find((e) => e.type === 'sticky');
  assert.ok(sticky?.data?.data?.text, 'Sticky note text must be kept');

  // Template itself is unchanged.
  const afterTemplate = await http('GET', `/api/templates/${ctx.kanban.id}`, null, ctx.A.token);
  assert.deepEqual(afterTemplate.body.template.elements, originalTemplate.body.template.elements);

  ctx.replaceBoardId = boardId;
  ctx.replaceCount = ctx.kanban.elements.length;
  console.log('  ✔ Template applied to the same board; title/owner kept; old canvas removed; Socket.IO broadcast received');
});

test('15. Only editors and the owner can replace the canvas', async () => {
  const boardId = ctx.replaceBoardId;
  assert.ok(boardId, 'Test 14 must run first');

  // Missing board id is rejected.
  assert.equal(
    (await http('POST', `/api/templates/${ctx.kanban.id}/apply`, {}, ctx.A.token)).status,
    400
  );
  // Unknown board is rejected.
  assert.equal(
    (
      await http(
        'POST',
        `/api/templates/${ctx.kanban.id}/apply`,
        { boardId: '64b7f0c2a0a0a0a0a0a0a0a0' },
        ctx.A.token
      )
    ).status,
    404
  );

  // B is not a member yet.
  const outsider = await http(
    'POST',
    `/api/templates/${ctx.kanban.id}/apply`,
    { boardId },
    ctx.B.token
  );
  assert.equal(outsider.status, 403, 'Non-members cannot replace the canvas');

  // B joins as a viewer.
  const viewerAdd = await http(
    'POST',
    `/api/boards/${boardId}/collaborators`,
    { email: 'b@test.boardly', role: 'viewer' },
    ctx.A.token
  );
  assert.equal(viewerAdd.status, 200);

  const viewerApply = await http(
    'POST',
    `/api/templates/${ctx.kanban.id}/apply`,
    { boardId },
    ctx.B.token
  );
  assert.equal(viewerApply.status, 403, 'View-only users cannot replace the canvas');

  // Canvas content is unchanged after the blocked attempts.
  const still = await http('GET', `/api/boards/${boardId}`, null, ctx.A.token);
  assert.equal(still.body.elements.length, ctx.replaceCount);

  // Viewer can still create a new board from a template from the dashboard flow.
  const viewerUse = await http('POST', `/api/templates/${ctx.kanban.id}/use`, {}, ctx.B.token);
  assert.equal(viewerUse.status, 201, 'Dashboard "Use this template" still creates a new board');
  assert.notEqual(viewerUse.body.board._id, boardId);
  await http('DELETE', `/api/boards/${viewerUse.body.board._id}`, null, ctx.B.token);

  // Upgrade B to editor: replacement is allowed and board settings are kept.
  const promote = await http(
    'PATCH',
    `/api/boards/${boardId}/members`,
    { memberId: ctx.B.id, role: 'editor' },
    ctx.A.token
  );
  assert.equal(promote.status, 200);

  const other = ctx.systemTemplates?.[1] || (await http('GET', '/api/templates', null, ctx.A.token)).body.sections.system[1];
  const editorApply = await http(
    'POST',
    `/api/templates/${other.id}/apply`,
    { boardId },
    ctx.B.token
  );
  assert.equal(editorApply.status, 200, 'Editors can replace the canvas');

  const detail = await http('GET', `/api/boards/${boardId}`, null, ctx.A.token);
  assert.equal(detail.body.board.title, 'Keep My Title');
  assert.ok(detail.body.board.members.some((m) => (m.user?._id || m.user).toString() === ctx.B.id));
  assert.equal(detail.body.elements.length, other.elements.length);

  // Applying a private template that B cannot see is denied.
  const privateApply = await http(
    'POST',
    `/api/templates/${ctx.personalTemplate.id}/apply`,
    { boardId },
    ctx.B.token
  );
  assert.equal(privateApply.status, 403, 'Private templates stay private');
  console.log('  ✔ Owner/editor only; viewers and outsiders get 403; title, members and isolation kept');
});

async function run() {
  await startServer();
  try {
    ctx.A = await register('Alice Template', 'a@test.boardly');
    ctx.B = await register('Bob Template', 'b@test.boardly');
    for (const t of tests) {
      console.log(`\n─── ${t.name} ───`);
      await t.fn();
    }
    console.log('\n══════════════════════════════════════════════');
    console.log(`  Template Tests: all ${tests.length} passed`);
    console.log('══════════════════════════════════════════════\n');
    await stopServer();
    process.exit(0);
  } catch (err) {
    console.error('\n  ✖ TEMPLATE TEST FAILED:', err.message);
    console.error(err);
    await stopServer();
    process.exit(1);
  }
}

run();
