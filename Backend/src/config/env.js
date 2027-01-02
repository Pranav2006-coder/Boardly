import dotenv from 'dotenv';
dotenv.config();

const parseList = (value) =>
  (value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export const config = {
  port: process.env.PORT || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGODB_URI || 'mongodb://localhost:27017/boardly',
  // Optional DNS resolvers for MongoDB SRV/TXT lookups, e.g. "8.8.8.8,1.1.1.1".
  // Needed when the machine or the launcher gives Node a broken DNS server.
  mongoDnsServers: parseList(process.env.MONGODB_DNS_SERVERS),
  mongoConnectTimeoutMs: Number(process.env.MONGODB_CONNECT_TIMEOUT_MS) || 10000,
  mongoRetryMs: Number(process.env.MONGODB_RETRY_MS) || 5000,
  jwtSecret: process.env.JWT_SECRET || 'your_secure_jwt_secret_key_change_in_production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  // Public frontend URL used in emails. Set CLIENT_URL in production.
  clientUrl: (process.env.CLIENT_URL || process.env.CLIENT_ORIGIN || 'http://localhost:5173').replace(/\/+$/, ''),
  brevo: {
    apiKey: process.env.BREVO_API_KEY || '',
    senderEmail: process.env.BREVO_SENDER_EMAIL || '',
    senderName: process.env.BREVO_SENDER_NAME || 'Boardly',
  },
  invitationExpiresDays: Number(process.env.INVITATION_EXPIRES_DAYS) || 7,
};
