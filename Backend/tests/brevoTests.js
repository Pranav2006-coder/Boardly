/**
 * brevoTests.js — Brevo transactional email + board invitation tests
 *
 * All Brevo HTTP calls in this file are mocked. No real email is sent.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer } from 'node:http';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import authRoutes from '../src/routes/authRoutes.js';
import boardRoutes from '../src/routes/boardRoutes.js';
import invitationRoutes from '../src/routes/invitationRoutes.js';
import { Invitation } from '../src/models/Invitation.js';
import { config } from '../src/config/env.js';
import { sendTransactionalEmail } from '../src/services/brevoService.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';

const PORT = 5104;
const BASE_URL = `http://localhost:${PORT}`;

const TEST_BREVO = {
  apiKey: 'test-brevo-key-not-real',
  senderEmail: 'sender@test.boardly',
  senderName: 'Boardly Test',
};

const originalConfig = {
  brevo: { ...config.brevo },
  clientUrl: config.clientUrl,
};

const realFetch = globalThis.fetch.bind(globalThis);
let brevoCalls = [];
let brevoMode = 'ok';
let brevoMessageCounter = 0;

function installFetchMock() {
  globalThis.fetch = async (url, options = {}) => {
    const target = typeof url === 'string' ? url : url?.url || String(url);
    if (target.startsWith('https://api.brevo.com/')) {
      const body = options.body ? JSON.parse(options.body) : null;
      brevoCalls.push({
        url: target,
        method: options.method || 'GET',
        headers: options.headers || {},
        body,
      });
      if (brevoMode === 'network') {
        throw new TypeError('mock network failure');
      }
      if (brevoMode === 'fail') {
        return new Response(
          JSON.stringify({ code: 'invalid_parameter', message: 'Mock sender rejected' }),
          { status: 400, headers: { 'content-type': 'application/json' } }
        );
      }
      brevoMessageCounter += 1;
      return new Response(
        JSON.stringify({ messageId: `mock-message-${brevoMessageCounter}@brevo` }),
        { status: 201, headers: { 'content-type': 'application/json' } }
      );
    }
    return realFetch(url, options);
  };
}

function restoreFetch() {
  globalThis.fetch = realFetch;
}

let mongod;
let server;

async function startServer() {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '4mb' }));
  app.use('/api/auth', authRoutes);
  app.use('/api/boards', boardRoutes);
  app.use('/api/invitations', invitationRoutes);

  server = createServer(app);
  await new Promise((resolve) => server.listen(PORT, resolve));
}

async function stopServer() {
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
  return { token: res.body.token, id: res.body.user.id, email, name };
}

function extractInviteToken(call) {
  if (!call?.body) return null;
  const source = `${call.body.htmlContent || ''}\n${call.body.textContent || ''}`;
  const match = source.match(/\/accept-invitation\?token=([a-f0-9]{64})/i);
  return match ? match[1] : null;
}

function findInviteCall(email) {
  const normalized = email.toLowerCase();
  return brevoCalls.find(
    (call) =>
      Array.isArray(call.body?.to) &&
      call.body.to.some((to) => to.email === normalized) &&
      /invited you/i.test(call.body?.subject || '')
  );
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
  config.brevo = { ...TEST_BREVO };
  config.clientUrl = 'http://localhost:5173';

  await startServer();
  installFetchMock();

  try {
    console.log('\n═══ Boardly Brevo Email + Invitation Tests (mocked Brevo API) ═══');

    // ── Brevo service unit tests ────────────────────────────────────────────
    await step('Brevo service sends the correct API payload and returns the message ID', async () => {
      const calls = [];
      const result = await sendTransactionalEmail(
        {
          to: { email: 'Person@Test.com' },
          subject: 'Hello from Boardly',
          htmlContent: '<p>Hello</p>',
          textContent: 'Hello',
          replyTo: 'owner@test.boardly',
        },
        {
          brevo: { apiKey: 'unit-test-key', senderEmail: 'sender@test.boardly', senderName: 'Boardly' },
          fetchImpl: async (url, options) => {
            calls.push({ url, options, body: JSON.parse(options.body) });
            return new Response(JSON.stringify({ messageId: 'msg-unit-1' }), {
              status: 201,
              headers: { 'content-type': 'application/json' },
            });
          },
        }
      );
      assert.equal(result.success, true);
      assert.equal(result.messageId, 'msg-unit-1');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
      assert.equal(calls[0].options.method, 'POST');
      assert.equal(calls[0].options.headers['api-key'], 'unit-test-key');
      assert.equal(calls[0].body.sender.email, 'sender@test.boardly');
      assert.equal(calls[0].body.sender.name, 'Boardly');
      assert.equal(calls[0].body.to[0].email, 'person@test.com');
      assert.equal(calls[0].body.subject, 'Hello from Boardly');
      assert.equal(calls[0].body.htmlContent, '<p>Hello</p>');
      assert.equal(calls[0].body.textContent, 'Hello');
      assert.equal(calls[0].body.replyTo.email, 'owner@test.boardly');
    });

    await step('Brevo service handles API errors, network failures, bad input and missing config without throwing', async () => {
      const baseMessage = { to: 'person@test.com', subject: 'Hi', htmlContent: '<p>Hi</p>' };
      const brevo = { apiKey: 'unit-test-key', senderEmail: 'sender@test.boardly', senderName: 'Boardly' };

      const apiError = await sendTransactionalEmail(baseMessage, {
        brevo,
        fetchImpl: async () =>
          new Response(JSON.stringify({ code: 'unauthorized', message: 'Key not valid' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          }),
      });
      assert.equal(apiError.success, false);
      assert.equal(apiError.status, 401);
      assert.equal(apiError.error, 'BREVO_REQUEST_FAILED');

      const networkError = await sendTransactionalEmail(baseMessage, {
        brevo,
        fetchImpl: async () => {
          throw new TypeError('network down');
        },
      });
      assert.equal(networkError.success, false);
      assert.equal(networkError.error, 'BREVO_NETWORK_ERROR');

      const badInput = await sendTransactionalEmail(
        { to: 'not-an-email', subject: 'Hi', htmlContent: '<p>Hi</p>' },
        {
          brevo,
          fetchImpl: async () => {
            throw new Error('must not be called');
          },
        }
      );
      assert.equal(badInput.success, false);
      assert.equal(badInput.error, 'INVALID_EMAIL_MESSAGE');

      const noConfig = await sendTransactionalEmail(baseMessage, {
        brevo: { apiKey: '', senderEmail: '', senderName: '' },
        fetchImpl: async () => {
          throw new Error('must not be called');
        },
      });
      assert.equal(noConfig.success, false);
      assert.equal(noConfig.error, 'BREVO_NOT_CONFIGURED');
    });

    await step('Invitation rate limiter allows normal traffic and returns 429 for excessive requests', async () => {
      const limiter = createRateLimiter({ windowMs: 60000, max: 2 });
      const req = { ip: '203.0.113.9' };
      const makeRes = () => ({
        statusCode: 200,
        headers: {},
        body: null,
        setHeader(key, value) {
          this.headers[key] = value;
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      });
      let nextCount = 0;
      let res = makeRes();
      limiter(req, res, () => { nextCount += 1; });
      res = makeRes();
      limiter(req, res, () => { nextCount += 1; });
      assert.equal(nextCount, 2);
      res = makeRes();
      limiter(req, res, () => { nextCount += 1; });
      assert.equal(nextCount, 2);
      assert.equal(res.statusCode, 429);
      assert.ok(res.body?.error);
      assert.equal(res.headers['RateLimit-Remaining'], '0');
    });

    // ── Integration setup ──────────────────────────────────────────────────
    const owner = await register('Invite Owner', 'invite.owner@test.boardly');
    const editor = await register('Invite Editor', 'invite.editor@test.boardly');
    const viewer = await register('Invite Viewer', 'invite.viewer@test.boardly');
    const outsider = await register('Invite Outsider', 'invite.outsider@test.boardly');

    const boardRes = await http(
      'POST',
      '/api/boards',
      { title: 'Launch Plan Board', defaultRole: 'viewer', isPublic: false },
      owner.token
    );
    assert.equal(boardRes.status, 201);
    const boardId = boardRes.body.board._id;

    assert.equal(
      (
        await http(
          'POST',
          `/api/boards/${boardId}/collaborators`,
          { email: editor.email, role: 'editor' },
          owner.token
        )
      ).status,
      200
    );
    assert.equal(
      (
        await http(
          'POST',
          `/api/boards/${boardId}/collaborators`,
          { email: viewer.email, role: 'viewer' },
          owner.token
        )
      ).status,
      200
    );

    const invite = (email, role, token = owner.token) =>
      http('POST', `/api/boards/${boardId}/invitations`, { email, role }, token);
    const getInfo = (token) => http('GET', `/api/invitations/${token}`, null, null);
    const accept = (token, userToken) =>
      http('POST', `/api/invitations/${token}/accept`, {}, userToken);
    const getBoard = (token) => http('GET', `/api/boards/${boardId}`, null, token);

    let tokenNewUser;
    let tokenExisting;
    let tokenEditorInvited;
    let tokenExpired;
    let tokenRevoked;

    await step('Inviting an unregistered email sends an invitation through Brevo (mocked) and stores only a token hash', async () => {
      brevoCalls = [];
      brevoMode = 'ok';
      const res = await invite('new.person@test.boardly', 'editor');
      assert.equal(res.status, 201);
      assert.equal(res.body.success, true);
      assert.equal(res.body.message, 'Invitation email sent.');

      const call = findInviteCall('new.person@test.boardly');
      assert.ok(call, 'A Brevo invitation request must be made');
      assert.equal(call.url, 'https://api.brevo.com/v3/smtp/email');
      assert.equal(call.method, 'POST');
      assert.equal(call.headers['api-key'], TEST_BREVO.apiKey);
      assert.equal(call.body.sender.email, TEST_BREVO.senderEmail);
      assert.equal(call.body.sender.name, TEST_BREVO.senderName);
      assert.equal(call.body.to[0].email, 'new.person@test.boardly');
      assert.ok(call.body.subject.includes('Launch Plan Board'));
      assert.ok(call.body.subject.includes('Invite Owner'));
      assert.ok(call.body.htmlContent.includes('Launch Plan Board'));
      assert.ok(call.body.htmlContent.includes('Invite Owner'));
      assert.ok(call.body.htmlContent.includes('Accept Invitation'));
      tokenNewUser = extractInviteToken(call);
      assert.ok(tokenNewUser && tokenNewUser.length === 64);
      assert.ok(
        call.body.htmlContent.includes(`http://localhost:5173/accept-invitation?token=${tokenNewUser}`)
      );
      assert.ok(call.body.textContent.includes(tokenNewUser));

      // The response never contains the raw token or hash.
      const responseText = JSON.stringify(res.body);
      assert.ok(!responseText.includes(tokenNewUser));
      assert.ok(!responseText.includes('tokenHash'));

      const stored = await Invitation.findOne({ email: 'new.person@test.boardly' });
      assert.ok(stored);
      assert.equal(stored.board.toString(), boardId);
      assert.equal(stored.role, 'editor');
      assert.equal(stored.status, 'pending');
      assert.equal(stored.invitedBy.toString(), owner.id);
      const expectedHash = crypto.createHash('sha256').update(tokenNewUser).digest('hex');
      assert.equal(stored.tokenHash, expectedHash);
      assert.notEqual(stored.tokenHash, tokenNewUser);
      assert.ok(stored.expiresAt.getTime() > Date.now());
      assert.ok(!JSON.stringify(stored.toObject()).includes(tokenNewUser));
    });

    const existingUser = await register('Existing Person', 'existing.person@test.boardly');

    await step('Inviting a registered email works but does not add membership before acceptance', async () => {
      brevoCalls = [];
      const res = await invite(existingUser.email, 'viewer');
      assert.equal(res.status, 201);
      assert.equal(res.body.success, true);
      const call = findInviteCall(existingUser.email);
      assert.ok(call);
      tokenExisting = extractInviteToken(call);
      assert.ok(tokenExisting);
      const stored = await Invitation.findOne({ email: existingUser.email, status: 'pending' });
      assert.ok(stored);
      assert.equal(stored.role, 'viewer');

      // No board access until the invitation is accepted.
      assert.equal((await getBoard(existingUser.token)).status, 403);
      const board = await getBoard(owner.token);
      assert.ok(
        !(board.body.board.members || []).some(
          (m) => (m.user?._id || m.user)?.toString() === existingUser.id
        ),
        'Invited user must not be a member before acceptance'
      );
    });

    await step('Public invitation details work and do not expose the token or full email', async () => {
      const res = await getInfo(tokenExisting);
      assert.equal(res.status, 200);
      assert.equal(res.body.invitation.boardName, 'Launch Plan Board');
      assert.equal(res.body.invitation.inviterName, 'Invite Owner');
      assert.equal(res.body.invitation.role, 'viewer');
      assert.notEqual(res.body.invitation.email, existingUser.email);
      assert.ok(res.body.invitation.email.includes('@'));
      const text = JSON.stringify(res.body);
      assert.ok(!text.includes(tokenExisting));
      assert.ok(!text.includes('tokenHash'));
    });

    await step('Duplicate pending invitation is rejected and no extra email is sent', async () => {
      brevoCalls = [];
      const res = await invite(existingUser.email, 'editor');
      assert.equal(res.status, 409);
      assert.ok(res.body.error.toLowerCase().includes('already pending'));
      assert.equal(brevoCalls.length, 0);
      const count = await Invitation.countDocuments({
        email: existingUser.email,
        status: 'pending',
      });
      assert.equal(count, 1);
    });

    await step('Only owners and editors can invite; invalid input is rejected', async () => {
      brevoCalls = [];
      assert.equal((await invite('blocked.viewer@test.boardly', 'editor', viewer.token)).status, 403);
      assert.equal((await invite('blocked.outsider@test.boardly', 'editor', outsider.token)).status, 403);
      assert.equal(
        (await http('POST', `/api/boards/${boardId}/invitations`, { email: 'no.auth@test.boardly', role: 'editor' }, null)).status,
        401
      );
      assert.equal((await invite('not-an-email', 'editor')).status, 400);
      assert.equal((await invite('bad.role@test.boardly', 'owner')).status, 400);
      assert.equal(brevoCalls.length, 0, 'Rejected requests must not call Brevo');

      const editorInvite = await invite('editor.invited@test.boardly', 'viewer', editor.token);
      assert.equal(editorInvite.status, 201);
      tokenEditorInvited = extractInviteToken(findInviteCall('editor.invited@test.boardly'));
      assert.ok(tokenEditorInvited);
      assert.equal(brevoCalls.length, 1);
    });

    await step('Failed Brevo delivery returns 502 and leaves no pending invitation', async () => {
      brevoMode = 'fail';
      brevoCalls = [];
      const res = await invite('fail.delivery@test.boardly', 'editor');
      assert.equal(res.status, 502);
      assert.ok(res.body.error.toLowerCase().includes('could not be sent'));
      assert.ok(!JSON.stringify(res.body).includes(TEST_BREVO.apiKey));
      assert.ok(!JSON.stringify(res.body).includes('Mock sender rejected'));
      assert.equal(brevoCalls.length, 1);
      assert.equal(await Invitation.findOne({ email: 'fail.delivery@test.boardly' }), null);

      brevoMode = 'network';
      brevoCalls = [];
      const networkRes = await invite('fail.network@test.boardly', 'editor');
      assert.equal(networkRes.status, 502);
      assert.equal(brevoCalls.length, 1);
      assert.equal(await Invitation.findOne({ email: 'fail.network@test.boardly' }), null);

      brevoMode = 'ok';
    });

    await step('Invalid, expired and revoked invitations are rejected', async () => {
      // Invalid tokens.
      assert.equal((await getInfo('not-a-token')).status, 404);
      assert.equal((await getInfo('a'.repeat(64))).status, 404);
      assert.equal((await accept('b'.repeat(64), owner.token)).status, 404);

      // Expired invitation.
      const expiredUser = await register('Expired Person', 'expired.person@test.boardly');
      brevoCalls = [];
      const expiredRes = await invite(expiredUser.email, 'viewer');
      assert.equal(expiredRes.status, 201);
      tokenExpired = extractInviteToken(findInviteCall(expiredUser.email));
      await Invitation.updateOne(
        { email: expiredUser.email, status: 'pending' },
        { $set: { expiresAt: new Date(Date.now() - 60 * 1000) } }
      );
      const expiredInfo = await getInfo(tokenExpired);
      assert.equal(expiredInfo.status, 410);
      assert.ok(expiredInfo.body.error.toLowerCase().includes('expired'));
      const expiredAccept = await accept(tokenExpired, expiredUser.token);
      assert.equal(expiredAccept.status, 410);
      assert.ok(expiredAccept.body.error.toLowerCase().includes('expired'));
      assert.equal((await getBoard(expiredUser.token)).status, 403);
      assert.equal(
        (await Invitation.findOne({ email: expiredUser.email })).status,
        'expired'
      );

      // Revoked invitation.
      const revokedUser = await register('Revoked Person', 'revoked.person@test.boardly');
      brevoCalls = [];
      const revokedRes = await invite(revokedUser.email, 'editor');
      assert.equal(revokedRes.status, 201);
      const revokedInvitationId = revokedRes.body.invitation.id;
      tokenRevoked = extractInviteToken(findInviteCall(revokedUser.email));
      assert.ok(tokenRevoked);
      const revokeRes = await http(
        'DELETE',
        `/api/boards/${boardId}/invitations/${revokedInvitationId}`,
        null,
        owner.token
      );
      assert.equal(revokeRes.status, 200);
      assert.equal(revokeRes.body.invitation.status, 'revoked');
      const revokedInfo = await getInfo(tokenRevoked);
      assert.equal(revokedInfo.status, 410);
      assert.ok(revokedInfo.body.error.toLowerCase().includes('revoked'));
      const revokedAccept = await accept(tokenRevoked, revokedUser.token);
      assert.equal(revokedAccept.status, 410);
      assert.ok(revokedAccept.body.error.toLowerCase().includes('revoked'));
      assert.equal((await getBoard(revokedUser.token)).status, 403);
      assert.equal(
        (await Invitation.findOne({ email: revokedUser.email })).status,
        'revoked'
      );
    });

    const wrongUser = await register('Wrong Person', 'wrong.person@test.boardly');

    await step('A different logged-in email cannot accept an invitation', async () => {
      const res = await accept(tokenExisting, wrongUser.token);
      assert.equal(res.status, 403);
      assert.ok(res.body.error.toLowerCase().includes('different email'));
      const stored = await Invitation.findOne({ email: existingUser.email });
      assert.equal(stored.status, 'pending');
      assert.equal((await getBoard(wrongUser.token)).status, 403);
    });

    await step('Existing user accepts, gets the invited role and board access, and cannot re-accept', async () => {
      brevoCalls = [];
      const res = await accept(tokenExisting, existingUser.token);
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.boardId, boardId);
      assert.equal(res.body.role, 'viewer');
      assert.equal(res.body.board.title, 'Launch Plan Board');
      assert.equal(res.body.board.id, boardId);

      const stored = await Invitation.findOne({ email: existingUser.email });
      assert.equal(stored.status, 'accepted');
      assert.ok(stored.acceptedAt);
      assert.equal(stored.acceptedBy.toString(), existingUser.id);

      const boardAfter = await getBoard(existingUser.token);
      assert.equal(boardAfter.status, 200);
      assert.equal(boardAfter.body.userRole, 'viewer');
      const matches = (boardAfter.body.board.members || []).filter(
        (m) => (m.user?._id || m.user)?.toString() === existingUser.id
      );
      assert.equal(matches.length, 1, 'Member must be added once');

      // The inviter gets one best-effort acceptance notification.
      const notifications = brevoCalls.filter(
        (call) => call.body?.to?.[0]?.email === owner.email && /accepted your invitation/i.test(call.body?.subject || '')
      );
      assert.equal(notifications.length, 1);
      assert.ok(notifications[0].body.htmlContent.includes('Launch Plan Board'));

      // A second acceptance is rejected.
      assert.equal((await accept(tokenExisting, existingUser.token)).status, 409);

      // A new invitation for an existing member is rejected.
      brevoCalls = [];
      const duplicateMemberInvite = await invite(existingUser.email, 'editor');
      assert.equal(duplicateMemberInvite.status, 409);
      assert.ok(duplicateMemberInvite.body.error.toLowerCase().includes('already has access'));
      assert.equal(brevoCalls.length, 0);
    });

    await step('Inviter receives an acceptance notification email (mocked)', async () => {
      // The notification was sent during the previous acceptance; check the
      // most recent Brevo window by accepting the new-user invitation next.
      const newUser = await register('New Person', 'new.person@test.boardly');
      assert.equal((await getBoard(newUser.token)).status, 403);

      brevoCalls = [];
      const res = await accept(tokenNewUser, newUser.token);
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.boardId, boardId);
      assert.equal(res.body.role, 'editor');

      const stored = await Invitation.findOne({ email: newUser.email });
      assert.equal(stored.status, 'accepted');
      assert.equal(stored.acceptedBy.toString(), newUser.id);

      const boardAfter = await getBoard(newUser.token);
      assert.equal(boardAfter.status, 200);
      assert.equal(boardAfter.body.userRole, 'editor');
      assert.equal(boardAfter.body.board.title, 'Launch Plan Board');
      assert.ok(Array.isArray(boardAfter.body.elements));

      const notifications = brevoCalls.filter(
        (call) => call.body?.to?.[0]?.email === owner.email && /accepted your invitation/i.test(call.body?.subject || '')
      );
      assert.equal(notifications.length, 1);
      assert.ok(notifications[0].body.htmlContent.includes('Launch Plan Board'));
      assert.ok(notifications[0].body.htmlContent.includes(`http://localhost:5173/board/${boardId}`));
      assert.ok(notifications[0].body.subject.includes('New Person'));
    });

    await step('Revoking an accepted invitation is rejected and unauthorized revocation is blocked', async () => {
      const acceptedInvitation = await Invitation.findOne({ email: existingUser.email });
      const res = await http(
        'DELETE',
        `/api/boards/${boardId}/invitations/${acceptedInvitation._id}`,
        null,
        owner.token
      );
      assert.equal(res.status, 409);

      const pendingInvitation = await Invitation.findOne({ email: editor.email });
      assert.equal(pendingInvitation, null);
      const unauthorized = await http(
        'DELETE',
        `/api/boards/${boardId}/invitations/${acceptedInvitation._id}`,
        null,
        viewer.token
      );
      assert.equal(unauthorized.status, 403);
      void tokenEditorInvited;
      void tokenRevoked;
      void tokenExpired;
    });
  } finally {
    restoreFetch();
    config.brevo = { ...originalConfig.brevo };
    config.clientUrl = originalConfig.clientUrl;
    await stopServer();
  }
}

run()
  .then(() => {
    console.log(`\n═══ Brevo tests passed (${passed} checks) ═══\n`);
    process.exit(0);
  })
  .catch((err) => {
    console.error('\nBrevo test failed:', err);
    process.exit(1);
  });
