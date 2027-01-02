import dns from 'node:dns';
dns.setServers(['8.8.8.8', '1.1.1.1']);

import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server } from 'socket.io';
import { config } from './config/env.js';
import { connectToDatabase, getDatabaseStatus } from './config/database.js';
import { initializeSocketIO } from './sockets/SocketManager.js';
import authRoutes from './routes/authRoutes.js';
import boardRoutes from './routes/boardRoutes.js';
import templateRoutes from './routes/templateRoutes.js';
import invitationRoutes from './routes/invitationRoutes.js';
import { ensureSystemTemplates } from './controllers/templateController.js';

const app = express();
const server = http.createServer(app);

// Middleware
app.use(cors({
  origin: true, // Allow frontend origin dynamically
  credentials: true,
}));
app.use(express.json());

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/boards', boardRoutes);
app.use('/api/templates', templateRoutes);
app.use('/api/invitations', invitationRoutes);

app.get('/', (req, res) => {
  res.json({ status: 'ok', name: 'Boardly API', message: 'Boardly Real-Time Collaboration Backend is running' });
});

app.get('/api/health', (req, res) => {
  const database = getDatabaseStatus();
  res.status(database.connected || config.nodeEnv !== 'production' ? 200 : 503).json({
    status: database.connected || config.nodeEnv !== 'production' ? 'healthy' : 'degraded',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    environment: config.nodeEnv,
    database,
  });
});

// Socket.IO Setup
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

initializeSocketIO(io);
// Controllers use app.get('io') to broadcast board-wide updates.
app.set('io', io);

// Connect to MongoDB first. In production a failure stops the server.
// In development a failure is logged clearly and the server retries in the background.
const PORT = config.port || 5000;
async function start() {
  await connectToDatabase();
  try {
    // Boardly system templates are stored in MongoDB so they persist across restarts.
    await ensureSystemTemplates();
  } catch (err) {
    console.error('Could not seed system templates:', err.message);
  }
  server.listen(PORT, () => {
    console.log(`Boardly Backend Server running on http://localhost:${PORT}`);
    console.log(`Socket.IO listening on port ${PORT}`);
  });
}

start();

export { app, server, io };
