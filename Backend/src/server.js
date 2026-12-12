import dns from 'node:dns';
dns.setServers(['8.8.8.8', '1.1.1.1']);

import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server } from 'socket.io';
import mongoose from 'mongoose';
import { config } from './config/env.js';
import { initializeSocketIO } from './sockets/SocketManager.js';
import authRoutes from './routes/authRoutes.js';
import boardRoutes from './routes/boardRoutes.js';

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

app.get('/', (req, res) => {
  res.json({ status: 'ok', name: 'Boardly API', message: 'Boardly Real-Time Collaboration Backend is running' });
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    environment: config.nodeEnv,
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

// Optional MongoDB Connection (falls back gracefully to high-performance in-memory store)
if (config.mongoUri) {
  mongoose
  .connect(config.mongoUri, { serverSelectionTimeoutMS: 10000 })
  .then(() => console.log('Connected to MongoDB Atlas'))
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message);
    process.exit(1);
  });
}

// Start Server
const PORT = config.port || 5000;
server.listen(PORT, () => {
  console.log(`Boardly Backend Server running on http://localhost:${PORT}`);
  console.log(`Socket.IO listening on port ${PORT}`);
});

export { app, server, io };
