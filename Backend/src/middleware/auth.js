import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { config } from '../config/env.js';
import { User } from '../models/User.js';
import { findUserById } from '../store/dataStore.js';

/**
 * Checks that the user ID in a verified app JWT still belongs to a real user.
 * The in-memory store is wiped when the server restarts, so a JWT can verify
 * but point to a user that no longer exists. Treat that as unauthenticated so
 * the client can re-exchange its Firebase ID token for a new app JWT.
 */
async function userExists(userId) {
  if (!userId) return false;
  if (mongoose.connection.readyState === 1) {
    if (!mongoose.isValidObjectId(userId)) return false;
    const found = await User.exists({ _id: userId });
    return Boolean(found);
  }
  return Boolean(findUserById(userId));
}

/**
 * Middleware to enforce authentication via JWT Bearer token
 */
export const requireAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required', code: 'NO_TOKEN' });
  }

  const token = authHeader.split(' ')[1];
  let decoded;
  try {
    decoded = jwt.verify(token, config.jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token', code: 'INVALID_TOKEN' });
  }

  const userId = decoded?.id || decoded?._id;
  try {
    const exists = await userExists(userId);
    if (!exists) {
      return res.status(401).json({ error: 'Authentication required', code: 'USER_NOT_FOUND' });
    }
  } catch {
    return res.status(401).json({ error: 'Authentication required', code: 'USER_NOT_FOUND' });
  }

  req.user = decoded;
  next();
};

/**
 * Middleware to optionally authenticate if Bearer token is provided
 */
export const authenticateOptional = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      req.user = jwt.verify(token, config.jwtSecret);
    } catch {
      // Invalid token, continue as unauthenticated guest
    }
  }
  next();
};

export default {
  requireAuth,
  authenticateOptional,
};
