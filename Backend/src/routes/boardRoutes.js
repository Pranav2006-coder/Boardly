import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import {
  requireBoardAccess,
  requireEditorOrOwner,
  requireOwnerOnly,
} from '../middleware/acl.js';
import {
  createBoard,
  getUserBoards,
  joinBoardByCode,
  getBoardDetails,
  updateMemberRole,
  updateBoardSettings,
  updateBoardBackground,
  starBoard,
  addCollaborator,
  syncElements,
  applyElementChanges,
  getBoardHistory,
  updateBoardHistory,
  deleteBoard,
} from '../controllers/boardController.js';
import {
  createInvitation,
  revokeInvitation,
} from '../controllers/invitationController.js';

const router = express.Router();

const invitationSendLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => `invite:${req.user?.id || req.user?._id || req.ip}`,
  message: 'Too many invitations. Please wait a moment before sending more.',
});

// ── All board routes require authentication ──────────────────────────────────

// GET  /api/boards        — list owned & joined boards (FR-10)
router.get('/', requireAuth, getUserBoards);

// POST /api/boards        — create a new board (FR-01)
router.post('/', requireAuth, createBoard);

// POST /api/boards/join   — join by room code (FR-02, AC-01)
// ⚠️  Registered BEFORE /:id so "join" isn't treated as an ObjectId
router.post('/join', requireAuth, joinBoardByCode);

// GET  /api/boards/code/:code & GET /api/boards/room/:code — hydrate board by room code (?room= / ?join= links)
// ⚠️  Registered BEFORE /:id so "code" and "room" aren't treated as ObjectIds
router.get('/code/:code', requireAuth, requireBoardAccess, getBoardDetails);
router.get('/room/:code', requireAuth, requireBoardAccess, getBoardDetails);

// GET  /api/boards/:id    — hydrate board + elements by Mongo ID (FR-08, AC-05)
router.get('/:id', requireAuth, requireBoardAccess, getBoardDetails);

// POST /api/boards/:id/collaborators — direct add of an existing registered user
router.post('/:id/collaborators', requireAuth, requireBoardAccess, requireEditorOrOwner, addCollaborator);

// POST /api/boards/:id/invitations — email invitation (any valid email address)
router.post(
  '/:id/invitations',
  requireAuth,
  requireBoardAccess,
  requireEditorOrOwner,
  invitationSendLimiter,
  createInvitation
);

// DELETE /api/boards/:id/invitations/:invitationId — revoke a pending invitation
router.delete(
  '/:id/invitations/:invitationId',
  requireAuth,
  requireBoardAccess,
  requireEditorOrOwner,
  revokeInvitation
);

// POST /api/boards/:id/elements — sync / bulk upsert elements
router.post('/:id/elements', requireAuth, requireBoardAccess, requireEditorOrOwner, syncElements);

// POST /api/boards/:id/elements/apply — apply undo/redo element changes (editor/owner)
router.post('/:id/elements/apply', requireAuth, requireBoardAccess, requireEditorOrOwner, applyElementChanges);

// GET /api/boards/:id/history — load this user's undo/redo stacks (any board member)
router.get('/:id/history', requireAuth, requireBoardAccess, getBoardHistory);

// PUT /api/boards/:id/history — save this user's undo/redo stacks (editor/owner)
router.put('/:id/history', requireAuth, requireBoardAccess, requireEditorOrOwner, updateBoardHistory);

// PATCH /api/boards/:id/members  — change a member's role (FR-03, owner only)
// ⚠️  Registered BEFORE PATCH /:id so "/members" suffix doesn't collide
router.patch('/:id/members', requireAuth, requireBoardAccess, requireOwnerOnly, updateMemberRole);

// PATCH /api/boards/:id/background — background type/colour/pattern (editor/owner)
router.patch('/:id/background', requireAuth, requireBoardAccess, requireEditorOrOwner, updateBoardBackground);
router.put('/:id/background', requireAuth, requireBoardAccess, requireEditorOrOwner, updateBoardBackground);

// PATCH /api/boards/:id/star — personal star toggle (any board member)
router.patch('/:id/star', requireAuth, requireBoardAccess, starBoard);

// PATCH or PUT /api/boards/:id   — update title / background / grid / star (owner or editor)
router.patch('/:id', requireAuth, requireBoardAccess, requireEditorOrOwner, updateBoardSettings);
router.put('/:id', requireAuth, requireBoardAccess, requireEditorOrOwner, updateBoardSettings);

// DELETE /api/boards/:id  — delete board + cascade elements (owner only)
router.delete('/:id', requireAuth, requireBoardAccess, requireOwnerOnly, deleteBoard);

export default router;
