import dns from 'node:dns';
import mongoose from 'mongoose';
import { config } from './env.js';

let lastError = null;
let retryTimer = null;

/**
 * Hide credentials before a connection string is written to logs.
 */
export function sanitizeMongoError(err) {
  const raw = err?.message || String(err || 'Unknown error');
  return raw.replace(/mongodb(\+srv)?:\/\/[^@\s]*@/gi, 'mongodb$1://***@').slice(0, 400);
}

/**
 * Node can inherit a DNS server that does not answer SRV/TXT queries
 * (mongodb+srv needs them). MONGODB_DNS_SERVERS lets the operator set
 * working resolvers without changing the whole machine.
 */
export function applyMongoDnsOverride() {
  if (!config.mongoDnsServers.length) return false;
  dns.setServers(config.mongoDnsServers);
  console.log(`MongoDB DNS resolvers: ${config.mongoDnsServers.join(', ')}`);
  return true;
}

export function getDatabaseStatus() {
  const connected = mongoose.connection.readyState === 1;
  return {
    connected,
    mode: connected ? 'mongodb' : 'memory',
    database: connected ? mongoose.connection.name : null,
    lastError,
  };
}

async function attemptConnection() {
  if (mongoose.connection.readyState === 1) return true;

  try {
    await mongoose.connect(config.mongoUri, {
      serverSelectionTimeoutMS: config.mongoConnectTimeoutMs,
    });
    lastError = null;
    console.log(`Connected to MongoDB (database: ${mongoose.connection.name})`);
    return true;
  } catch (err) {
    lastError = sanitizeMongoError(err);
    console.error(`MongoDB connection failed: ${lastError}`);
    return false;
  }
}

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    const ok = await attemptConnection();
    if (!ok) {
      console.warn(`MongoDB still unavailable. Using temporary in-memory storage. Data is lost on restart. Retrying in ${config.mongoRetryMs} ms.`);
      scheduleRetry();
    }
  }, config.mongoRetryMs);
  // Do not keep a short-lived process alive only for the retry timer.
  retryTimer.unref?.();
}

/**
 * Connect to MongoDB.
 * Production: a failure is fatal, so the app never serves with temporary storage.
 * Development: log the failure clearly, use the in-memory store, and keep retrying.
 */
export async function connectToDatabase() {
  applyMongoDnsOverride();

  const isProduction = config.nodeEnv === 'production';
  const ok = await attemptConnection();

  if (ok) return true;

  if (isProduction) {
    console.error('MongoDB is required in production. The server will not start in memory mode.');
    process.exit(1);
  }

  console.warn(
    `MongoDB is unavailable. Using temporary in-memory storage. Data will be lost when the server stops. Retrying every ${config.mongoRetryMs} ms.`
  );
  scheduleRetry();
  return false;
}
