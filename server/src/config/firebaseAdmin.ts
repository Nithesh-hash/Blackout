import fs from 'fs';
import path from 'path';
import { getApps, initializeApp, cert, ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';

function loadCredential() {
  const inlineJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    const parsed = JSON.parse(inlineJson) as ServiceAccount;
    return cert(parsed);
  }

  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (credPath) {
    const resolved = path.resolve(process.cwd(), credPath);
    if (fs.existsSync(resolved)) {
      const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as ServiceAccount;
      return cert(parsed);
    }
  }

  const localDefault = path.resolve(process.cwd(), 'serviceAccountKey.json');
  if (fs.existsSync(localDefault)) {
    const parsed = JSON.parse(fs.readFileSync(localDefault, 'utf8')) as ServiceAccount;
    return cert(parsed);
  }

  return undefined;
}

if (!getApps().length) {
  const credential = loadCredential();
  if (credential) {
    initializeApp({ credential });
  } else {
    // Works with FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST or ADC
    initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID || 'blackout-exam' });
  }
}

export const db = getFirestore();
export const auth = getAuth();
export { FieldValue, Timestamp };
