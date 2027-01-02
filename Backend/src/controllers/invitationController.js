import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { config } from '../config/env.js';
import { Invitation } from '../models/Invitation.js';
import { Room } from '../models/Room.js';
import { User } from '../models/User.js';
import {
  findUserById,
  findUserByEmail,
  getBoardById,
  getMemoryUserRole,
  findMemoryInvitationByTokenHash,
  findMemoryPendingInvitation,
  createMemoryInvitation,
  deleteMemoryInvitation,
  serializeMemoryBoard,
  memoryStore,
} from '../store/dataStore.js';
import {
  sendTransactionalEmail,
  isBrevoConfigured,
  isValidEmail,
} from '../services/brevoService.js';
import {
  buildBoardInvitationEmail,
  buildInvitationAcceptedEmail,
} from '../services/emailTemplates.js';

const isMongoConnected = () => mongoose.connection.readyState === 1;
const getUserId = (req) => req.user?.id || req.user?._id || null;
const normalizeEmail = (value) =>
  typeof value === 'string' ? value.toLowerCase().trim() : '';

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const createRawToken = () => crypto.randomBytes(32).toString('hex');

function invitationTtlMs() {
  const days = Number(config.invitationExpiresDays) || 7;
  return days * 24 * 60 * 60 * 1000;
}

function maskEmail(email) {
  const value = String(email || '');
  const [local, domain] = value.split('@');
  if (!domain) return '***';
  const first = local.slice(0, 1) || '*';
  return `${first}${'*'.repeat(Math.max(1, Math.min(local.length - 1, 4)))}@${domain}`;
}

function statusError(status) {
  if (status === 'accepted') {
    return { status: 409, error: 'This invitation has already been accepted.' };
  }
  if (status === 'revoked') {
    return { status: 410, error: 'This invitation has been revoked.' };
  }
  if (status === 'expired') {
    return {
      status: 410,
      error: 'This invitation has expired. Ask a board editor to send a new one.',
    };
  }
  return null;
}

function isHexToken(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/i.test(token);
}

async function getInviterInfo(userId, req) {
  if (isMongoConnected() && mongoose.isValidObjectId(userId)) {
    const user = await User.findById(userId).select('name email');
    if (user) return { name: user.name, email: user.email };
  }
  const memoryUser = findUserById(userId);
  if (memoryUser) return { name: memoryUser.name, email: memoryUser.email };
  return {
    name: req.user?.name || 'A Boardly member',
    email: req.user?.email || '',
  };
}

async function notifyInviterAccepted({ invitation, boardName, boardId, inviteeName, inviteeEmail }) {
  try {
    if (!isBrevoConfigured()) return;
    let inviter = null;
    if (isMongoConnected()) {
      const inviterId = invitation.invitedBy?._id || invitation.invitedBy;
      inviter = await User.findById(inviterId).select('name email');
    } else {
      inviter = findUserById(invitation.invitedBy);
    }
    if (!inviter?.email) return;
    if (normalizeEmail(inviter.email) === normalizeEmail(inviteeEmail)) return;

    const boardUrl = `${config.clientUrl}/board/${boardId}`;
    const content = buildInvitationAcceptedEmail({
      boardName,
      acceptedByName: inviteeName,
      acceptedByEmail: inviteeEmail,
      inviterName: inviter.name,
      boardUrl,
    });
    const sent = await sendTransactionalEmail({
      to: inviter.email,
      subject: content.subject,
      htmlContent: content.html,
      textContent: content.text,
    });
    if (!sent.success) {
      console.error(
        `[invitations] acceptance notification failed board=${boardId} reason=${sent.error}`
      );
    }
  } catch {
    console.error(`[invitations] acceptance notification error board=${boardId}`);
  }
}

/**
 * POST /api/boards/:id/invitations
 * Owner or editor invites any valid email address, registered or not.
 */
export const createInvitation = async (req, res) => {
  try {
    const board = req.board;
    if (!board) return res.status(404).json({ error: 'Whiteboard not found' });

    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const email = normalizeEmail(req.body?.email);
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }

    const role = req.body?.role ?? 'editor';
    if (!['editor', 'viewer'].includes(role)) {
      return res.status(400).json({ error: 'Role must be either "editor" or "viewer"' });
    }

    if (!isBrevoConfigured()) {
      return res.status(503).json({
        error: 'Email invitations are not configured. Contact the Boardly administrator.',
      });
    }

    const now = new Date();
    const pendingTtl = invitationTtlMs();

    if (isMongoConnected()) {
      // An existing account that already has access needs no invitation.
      const target = await User.findOne({ email }).select('_id');
      if (target && board.getUserRole(target._id)) {
        return res.status(409).json({ error: 'This person already has access to this board.' });
      }

      const pending = await Invitation.findOne({
        board: board._id,
        email,
        status: 'pending',
      });
      if (pending) {
        if (pending.expiresAt > now) {
          return res
            .status(409)
            .json({ error: 'An invitation is already pending for this email.' });
        }
        pending.status = 'expired';
        await pending.save();
      }
    } else {
      const target = findUserByEmail(email);
      if (target && getMemoryUserRole(board, target.id)) {
        return res.status(409).json({ error: 'This person already has access to this board.' });
      }
      const pending = findMemoryPendingInvitation(board.id, email);
      if (pending) {
        if (new Date(pending.expiresAt) > now) {
          return res
            .status(409)
            .json({ error: 'An invitation is already pending for this email.' });
        }
        pending.status = 'expired';
        pending.updatedAt = now.toISOString();
      }
    }

    const inviter = await getInviterInfo(userId, req);
    const rawToken = createRawToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + pendingTtl);

    let invitationId;
    let storedInvitation;
    if (isMongoConnected()) {
      storedInvitation = await Invitation.create({
        board: board._id,
        email,
        role,
        tokenHash,
        invitedBy: userId,
        status: 'pending',
        expiresAt,
      });
      invitationId = storedInvitation._id.toString();
    } else {
      storedInvitation = createMemoryInvitation({
        boardId: board.id,
        email,
        role,
        tokenHash,
        invitedBy: userId,
        expiresAt,
      });
      invitationId = storedInvitation.id;
    }

    const acceptUrl = `${config.clientUrl}/accept-invitation?token=${rawToken}`;
    const content = buildBoardInvitationEmail({
      boardName: board.title || 'Untitled Whiteboard',
      inviterName: inviter.name,
      inviterEmail: inviter.email,
      role,
      acceptUrl,
      expiresAt,
    });

    const sent = await sendTransactionalEmail({
      to: email,
      subject: content.subject,
      htmlContent: content.html,
      textContent: content.text,
      replyTo: inviter.email || undefined,
    });

    if (!sent.success) {
      // Do not keep a pending invitation when the email was not accepted.
      if (isMongoConnected()) {
        await Invitation.deleteOne({ _id: storedInvitation._id });
      } else {
        deleteMemoryInvitation(storedInvitation.id);
      }
      console.error(
        `[invitations] delivery failed board=${board._id || board.id} invitation=${invitationId} reason=${sent.error}`
      );
      return res
        .status(502)
        .json({ error: 'The invitation email could not be sent. Please try again.' });
    }

    return res.status(201).json({
      success: true,
      message: 'Invitation email sent.',
      invitation: {
        id: invitationId,
        email,
        role,
        status: 'pending',
        expiresAt: expiresAt.toISOString(),
      },
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'An invitation is already pending for this email.' });
    }
    console.error('Error in createInvitation:', error?.message || 'unknown error');
    return res.status(500).json({ error: 'Failed to send invitation' });
  }
};

/**
 * GET /api/invitations/:token
 * Public invitation details. Never returns the token, token hash or full email.
 */
export const getInvitationInfo = async (req, res) => {
  try {
    const rawToken = String(req.params.token || '');
    if (!isHexToken(rawToken)) {
      return res.status(404).json({ error: 'Invitation not found or invalid.' });
    }
    const tokenHash = hashToken(rawToken);

    if (isMongoConnected()) {
      const invitation = await Invitation.findOne({ tokenHash });
      if (!invitation) {
        return res.status(404).json({ error: 'Invitation not found or invalid.' });
      }
      if (invitation.status === 'pending' && invitation.expiresAt <= new Date()) {
        invitation.status = 'expired';
        await invitation.save();
      }
      const stateError = statusError(invitation.status);
      if (stateError) return res.status(stateError.status).json({ error: stateError.error });

      const board = await Room.findById(invitation.board);
      if (!board) {
        return res.status(404).json({ error: 'Invitation not found or invalid.' });
      }
      const inviter = await User.findById(invitation.invitedBy).select('name email');
      return res.json({
        success: true,
        invitation: {
          boardName: board.title || 'Untitled Whiteboard',
          inviterName: inviter?.name || 'A Boardly member',
          role: invitation.role,
          email: maskEmail(invitation.email),
          expiresAt: invitation.expiresAt.toISOString(),
          status: invitation.status,
        },
      });
    }

    const invitation = findMemoryInvitationByTokenHash(tokenHash);
    if (!invitation) {
      return res.status(404).json({ error: 'Invitation not found or invalid.' });
    }
    if (invitation.status === 'pending' && new Date(invitation.expiresAt) <= new Date()) {
      invitation.status = 'expired';
      invitation.updatedAt = new Date().toISOString();
    }
    const stateError = statusError(invitation.status);
    if (stateError) return res.status(stateError.status).json({ error: stateError.error });

    const board = getBoardById(invitation.boardId);
    if (!board) {
      return res.status(404).json({ error: 'Invitation not found or invalid.' });
    }
    const inviter = findUserById(invitation.invitedBy);
    return res.json({
      success: true,
      invitation: {
        boardName: board.title || 'Untitled Whiteboard',
        inviterName: inviter?.name || 'A Boardly member',
        role: invitation.role,
        email: maskEmail(invitation.email),
        expiresAt: new Date(invitation.expiresAt).toISOString(),
        status: invitation.status,
      },
    });
  } catch (error) {
    console.error('Error in getInvitationInfo:', error?.message || 'unknown error');
    return res.status(500).json({ error: 'Failed to load invitation' });
  }
};

/**
 * POST /api/invitations/:token/accept
 * The signed-in user must match the invited email address.
 */
export const acceptInvitation = async (req, res) => {
  try {
    const userId = getUserId(req);
    const userEmail = normalizeEmail(req.user?.email);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const rawToken = String(req.params.token || '');
    if (!isHexToken(rawToken)) {
      return res.status(404).json({ error: 'Invitation not found or invalid.' });
    }
    const tokenHash = hashToken(rawToken);
    const now = new Date();

    if (isMongoConnected()) {
      const invitation = await Invitation.findOne({ tokenHash });
      if (!invitation) {
        return res.status(404).json({ error: 'Invitation not found or invalid.' });
      }
      if (invitation.status === 'pending' && invitation.expiresAt <= now) {
        invitation.status = 'expired';
        await invitation.save();
      }
      const stateError = statusError(invitation.status);
      if (stateError) return res.status(stateError.status).json({ error: stateError.error });

      if (normalizeEmail(invitation.email) !== userEmail) {
        return res.status(403).json({
          error:
            'This invitation was sent to a different email address. Sign in with the invited email to accept it.',
        });
      }

      const board = await Room.findById(invitation.board);
      if (!board) {
        return res.status(404).json({ error: 'Invitation not found or invalid.' });
      }

      let assignedRole = invitation.role;
      const ownerId = board.owner?._id ? board.owner._id.toString() : board.owner?.toString();
      if (ownerId === userId.toString()) {
        assignedRole = 'owner';
      } else {
        const existing = board.members.find(
          (m) => (m.user?._id ? m.user._id.toString() : m.user?.toString()) === userId.toString()
        );
        if (existing) {
          assignedRole = existing.role;
        } else {
          board.members.push({ user: userId, role: invitation.role, joinedAt: new Date() });
          await board.save();
        }
      }

      invitation.status = 'accepted';
      invitation.acceptedAt = new Date();
      invitation.acceptedBy = userId;
      await invitation.save();

      await board.populate('owner', 'name email avatarColor');
      await board.populate('members.user', 'name email avatarColor');
      const userDoc = await User.findById(userId).select('starredBoards');
      board.isStarred = (userDoc?.starredBoards || []).some(
        (id) => id.toString() === board._id.toString()
      );
      const boardId = board._id.toString();
      const serialized = board.toJSON ? board.toJSON() : board;

      await notifyInviterAccepted({
        invitation,
        boardName: board.title || 'Untitled Whiteboard',
        boardId,
        inviteeName: req.user?.name || 'A collaborator',
        inviteeEmail: userEmail,
      });

      return res.json({
        success: true,
        boardId,
        role: assignedRole,
        board: serialized,
      });
    }

    // In-memory mode
    const invitation = findMemoryInvitationByTokenHash(tokenHash);
    if (!invitation) {
      return res.status(404).json({ error: 'Invitation not found or invalid.' });
    }
    if (invitation.status === 'pending' && new Date(invitation.expiresAt) <= now) {
      invitation.status = 'expired';
      invitation.updatedAt = now.toISOString();
    }
    const stateError = statusError(invitation.status);
    if (stateError) return res.status(stateError.status).json({ error: stateError.error });

    if (normalizeEmail(invitation.email) !== userEmail) {
      return res.status(403).json({
        error:
          'This invitation was sent to a different email address. Sign in with the invited email to accept it.',
      });
    }

    const board = getBoardById(invitation.boardId);
    if (!board) {
      return res.status(404).json({ error: 'Invitation not found or invalid.' });
    }

    let assignedRole = invitation.role;
    if (board.owner === userId.toString()) {
      assignedRole = 'owner';
    } else {
      const existing = (board.members || []).find(
        (m) => (m.user?._id || m.user || '').toString() === userId.toString()
      );
      if (existing) {
        assignedRole = existing.role;
      } else {
        board.members.push({
          user: userId.toString(),
          role: invitation.role,
          joinedAt: now.toISOString(),
        });
        board.updatedAt = now.toISOString();
      }
    }

    invitation.status = 'accepted';
    invitation.acceptedAt = now.toISOString();
    invitation.acceptedBy = userId.toString();
    invitation.updatedAt = now.toISOString();

    const serialized = serializeMemoryBoard(board, userId);
    const boardId = board.id;

    await notifyInviterAccepted({
      invitation,
      boardName: board.title || 'Untitled Whiteboard',
      boardId,
      inviteeName: req.user?.name || 'A collaborator',
      inviteeEmail: userEmail,
    });

    return res.json({
      success: true,
      boardId,
      role: assignedRole,
      board: serialized,
    });
  } catch (error) {
    console.error('Error in acceptInvitation:', error?.message || 'unknown error');
    return res.status(500).json({ error: 'Failed to accept invitation' });
  }
};

/**
 * DELETE /api/boards/:id/invitations/:invitationId
 * Owner or editor revokes a pending invitation.
 */
export const revokeInvitation = async (req, res) => {
  try {
    const board = req.board;
    if (!board) return res.status(404).json({ error: 'Whiteboard not found' });
    const invitationId = String(req.params.invitationId || '');
    const now = new Date();

    if (isMongoConnected()) {
      if (!mongoose.isValidObjectId(invitationId)) {
        return res.status(404).json({ error: 'Invitation not found or invalid.' });
      }
      const invitation = await Invitation.findOne({ _id: invitationId, board: board._id });
      if (!invitation) {
        return res.status(404).json({ error: 'Invitation not found or invalid.' });
      }
      if (invitation.status === 'accepted') {
        return res.status(409).json({ error: 'Accepted invitations cannot be revoked.' });
      }
      invitation.status = 'revoked';
      await invitation.save();
      return res.json({
        success: true,
        invitation: { id: invitation._id.toString(), status: 'revoked' },
      });
    }

    const invitation = memoryStore.invitations.find(
      (item) => item.id === invitationId && String(item.boardId) === String(board.id)
    );
    if (!invitation) {
      return res.status(404).json({ error: 'Invitation not found or invalid.' });
    }
    if (invitation.status === 'accepted') {
      return res.status(409).json({ error: 'Accepted invitations cannot be revoked.' });
    }
    invitation.status = 'revoked';
    invitation.updatedAt = now.toISOString();
    return res.json({
      success: true,
      invitation: { id: invitation.id, status: 'revoked' },
    });
  } catch (error) {
    console.error('Error in revokeInvitation:', error?.message || 'unknown error');
    return res.status(500).json({ error: 'Failed to revoke invitation' });
  }
};

export default {
  createInvitation,
  getInvitationInfo,
  acceptInvitation,
  revokeInvitation,
};
