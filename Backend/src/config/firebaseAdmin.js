import fs from 'fs';
import { initializeApp, getApps, cert, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

function getCredentials() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY
    ? process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n')
    : undefined;

  let serviceAccount = null;
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    try {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
      if (serviceAccount.private_key) {
        serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
      }
    } catch {
      serviceAccount = null;
    }
  }

  const gacPath = process.env.GOOGLE_APPLICATION_CREDENTIALS
    ? process.env.GOOGLE_APPLICATION_CREDENTIALS.trim().replace(/^["']|["']$/g, '')
    : '';
  const hasValidGacFile = Boolean(gacPath && fs.existsSync(gacPath));

  return { projectId, clientEmail, privateKey, serviceAccount, gacPath, hasValidGacFile };
}

/**
 * Returns true when enough valid credentials exist to verify Firebase ID tokens.
 */
export function isFirebaseAdminConfigured() {
  if (getApps().length > 0) return true;
  const { projectId, clientEmail, privateKey, serviceAccount, hasValidGacFile } = getCredentials();
  if (serviceAccount && serviceAccount.project_id && serviceAccount.client_email && serviceAccount.private_key) {
    return true;
  }
  if (projectId && clientEmail && privateKey) return true;
  if (hasValidGacFile) return true;
  return false;
}

/**
 * Lazily initialize the Firebase Admin app and return the Auth service.
 */
export function getFirebaseAuth() {
  if (getApps().length === 0) {
    const { projectId, clientEmail, privateKey, serviceAccount, gacPath, hasValidGacFile } = getCredentials();
    if (serviceAccount) {
      initializeApp({ credential: cert(serviceAccount) });
    } else if (projectId && clientEmail && privateKey) {
      initializeApp({
        credential: cert({ projectId, clientEmail, privateKey }),
      });
    } else if (hasValidGacFile) {
      const fileServiceAccount = JSON.parse(fs.readFileSync(gacPath, 'utf8'));
      if (fileServiceAccount.private_key) {
        fileServiceAccount.private_key = fileServiceAccount.private_key.replace(/\\n/g, '\n');
      }
      initializeApp({ credential: cert(fileServiceAccount) });
    } else {
      initializeApp({ credential: applicationDefault() });
    }
  }
  return getAuth();
}
