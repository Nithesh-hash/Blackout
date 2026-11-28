import { initializeApp, FirebaseApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, Auth } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, Firestore } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator, Functions } from 'firebase/functions';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const useEmulators = import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';

export const isFirebaseConfigured = Boolean(
  useEmulators || (firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId)
);

let app: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let functionsInstance: Functions | null = null;

if (isFirebaseConfigured) {
  const effectiveConfig = useEmulators
    ? {
        apiKey: firebaseConfig.apiKey || 'demo-blackout-api-key',
        authDomain: firebaseConfig.authDomain || 'demo-blackout.firebaseapp.com',
        projectId: firebaseConfig.projectId || 'demo-blackout',
        storageBucket: firebaseConfig.storageBucket || 'demo-blackout.appspot.com',
        messagingSenderId: firebaseConfig.messagingSenderId || '000000000000',
        appId: firebaseConfig.appId || '1:000000000000:web:demo',
      }
    : firebaseConfig;

  app = initializeApp(effectiveConfig);
  authInstance = getAuth(app);
  dbInstance = getFirestore(app);
  functionsInstance = getFunctions(app, import.meta.env.VITE_FUNCTIONS_REGION || 'us-central1');

  if (useEmulators) {
    connectAuthEmulator(authInstance, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(dbInstance, '127.0.0.1', 8085);
    connectFunctionsEmulator(functionsInstance, '127.0.0.1', 5001);
  } else {
    const appCheckKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY;
    const debugToken = import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN;
    if (debugToken && typeof window !== 'undefined') {
      (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
    }
    if (appCheckKey) {
      initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(appCheckKey),
        isTokenAutoRefreshEnabled: true,
      });
    }
  }
}

export const firebaseApp = app;
export const auth = authInstance as Auth;
export const db = dbInstance as Firestore;
export const functions = functionsInstance as Functions;
export const isEmulatorMode = useEmulators;
