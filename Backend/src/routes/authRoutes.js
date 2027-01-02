import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { config } from '../config/env.js';
import { User } from '../models/User.js';
import { memoryStore, findUserByEmail, createUser } from '../store/dataStore.js';
import { isFirebaseAdminConfigured, getFirebaseAuth } from '../config/firebaseAdmin.js';

const router = express.Router();

const AVATAR_COLORS = ['#0f766e', '#04b4a2', '#007199', '#7c3aed', '#db2777', '#ea580c'];
// Google and Email/Password are the allowed Firebase sign-in providers.
const ALLOWED_PROVIDERS = ['google.com', 'password'];

/**
 * Build a signed JWT from a Mongoose User document or an in-memory user.
 * The payload uses `id` (string) so middleware can do req.user.id uniformly.
 */
function createToken(user) {
  return jwt.sign(
    {
      id: (user._id || user.id).toString(),
      name: user.name,
      email: user.email,
      avatarColor: user.avatarColor,
    },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

function safeUser(user) {
  return {
    id: (user._id || user.id).toString(),
    name: user.name,
    email: user.email,
    avatarColor: user.avatarColor,
    role: user.role,
  };
}

function randomAvatarColor() {
  return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
}

// Legacy email/password endpoints are kept for existing API clients and tests.
// The website UI only offers Google and Email/Password sign-in through Firebase.
router.post('/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }

    const existing = await User.findOne({ email: email.toLowerCase().trim() });
    if (existing) {
      return res.status(400).json({ error: 'Account with this email already exists' });
    }

    const avatarColor = randomAvatarColor();
    const user = await User.create({ name, email, password, avatarColor });
    const token = createToken(user);

    return res.status(201).json({ token, user: safeUser(user) });
  } catch (err) {
    console.error('Error in /register:', err);
    return res.status(500).json({ error: 'Registration failed' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const ok = await user.comparePassword(password);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = createToken(user);
    return res.json({ token, user: safeUser(user) });
  } catch (err) {
    console.error('Error in /login:', err);
    return res.status(500).json({ error: 'Login failed' });
  }
});

// POST /api/auth/firebase
// Verifies a Firebase ID token from Google or Email/Password sign-in and issues the app JWT.
router.post('/firebase', async (req, res) => {
  const { idToken } = req.body || {};
  if (!idToken) {
    return res.status(400).json({ error: 'Firebase ID token is required' });
  }

  if (!isFirebaseAdminConfigured()) {
    return res.status(503).json({
      error: 'Firebase Admin is not configured on the server. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY in Backend/.env.',
    });
  }

  let decoded;
  try {
    decoded = await getFirebaseAuth().verifyIdToken(idToken);
  } catch (err) {
    console.error('Error verifying Firebase ID token:', err.code, err.message);
    return res.status(401).json({
      error: config.nodeEnv === 'development'
        ? `Invalid or expired Firebase ID token (${err.code || 'unknown'}: ${err.message})`
        : 'Invalid or expired Firebase ID token',
    });
  }

  const provider = decoded.firebase?.sign_in_provider;
  if (!ALLOWED_PROVIDERS.includes(provider)) {
    return res.status(403).json({ error: 'Only Google and email/password sign-in are allowed' });
  }

  const uid = decoded.uid;
  const email = (decoded.email || `${provider.split('.')[0]}-${uid}@users.noreply.boardly.local`).toLowerCase().trim();
  const name = decoded.name || (decoded.email ? decoded.email.split('@')[0] : 'Boardly User');
  const avatarColor = randomAvatarColor();

  try {
    // Use MongoDB when it is connected; otherwise use the in-memory store.
    if (mongoose.connection.readyState === 1) {
      let user = await User.findOne({ firebaseUid: uid });
      if (!user) {
        user = await User.findOne({ email });
        if (user) {
          user.firebaseUid = uid;
          if (!user.name && name) user.name = name;
          await user.save();
        }
      }
      if (!user) {
        user = await User.create({ name, email, firebaseUid: uid, avatarColor });
      }
      const token = createToken(user);
      return res.json({ token, user: safeUser(user) });
    }

    // In-memory fallback
    let user = memoryStore.users.find((u) => u.firebaseUid === uid);
    if (!user) user = findUserByEmail(email);
    if (!user) {
      user = createUser({ name, email, passwordHash: null, avatarColor });
    }
    if (!user.firebaseUid) user.firebaseUid = uid;
    const token = createToken(user);
    return res.json({ token, user: safeUser(user) });
  } catch (err) {
    console.error('Error in /firebase:', err);
    return res.status(500).json({ error: 'Authentication failed' });
  }
});

// GET /api/auth/me
router.get('/me', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  try {
    const decoded = jwt.verify(authHeader.split(' ')[1], config.jwtSecret);

    if (mongoose.connection.readyState === 1) {
      const user = await User.findById(decoded.id).select('-password');
      if (!user) return res.status(401).json({ error: 'User not found' });
      return res.json({ user: safeUser(user) });
    }

    const memUser = memoryStore.users.find((u) => u.id === decoded.id);
    if (!memUser) return res.status(401).json({ error: 'User not found' });
    return res.json({ user: safeUser(memUser) });
  } catch {
    return res.status(401).json({ error: 'Session expired or invalid token' });
  }
});

export default router;
