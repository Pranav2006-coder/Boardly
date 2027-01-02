import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import {
  getInvitationInfo,
  acceptInvitation,
} from '../controllers/invitationController.js';

const router = express.Router();

const invitationTokenLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many invitation requests. Please wait a moment and try again.',
});

// GET /api/invitations/:token — public invitation details
router.get('/:token', invitationTokenLimiter, getInvitationInfo);

// POST /api/invitations/:token/accept — signed-in user accepts the invitation
router.post('/:token/accept', invitationTokenLimiter, requireAuth, acceptInvitation);

export default router;
