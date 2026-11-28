# BlackOut — Firebase Setup, Local Development & Deployment Guide

## 1. Prerequisites
- Node.js 20+ (tested on Node 24) and npm
- Java 17+ (required for Firebase Local Emulator Suite)
- Firebase CLI: `npm install -g firebase-tools` (or use `npx firebase-tools`)

## 2. Firebase Console Project Setup
1. Create a Firebase project at https://console.firebase.google.com/.
2. Enable **Authentication** → Sign-in method → **Email/Password**.
3. Create **Cloud Firestore** in Production mode.
4. Upgrade to the **Blaze (Pay-as-you-go)** plan (required for Cloud Functions v2 deployment).
5. Enable **Firebase App Check**:
   - Register your Web App with **reCAPTCHA v3** and copy the site key.
   - Enforce App Check on Cloud Firestore and Cloud Functions once verified.
6. Register a Web App in Project Settings and copy the Firebase config values.

## 3. Environment Variables

### Frontend (`.env`)
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Populate `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, and `VITE_FIREBASE_APPCHECK_SITE_KEY`.

### Cloud Functions (`functions/.env`)
Copy `functions/.env.example` to `functions/.env`:
```bash
cp functions/.env.example functions/.env
```
Set strong random values for:
- `BLACKOUT_BOOTSTRAP_SECRET` — used once to create the very first Admin account.
- `BLACKOUT_QR_PEPPER` — secret HMAC pepper used to hash QR tokens before storing in Firestore.
- `BLACKOUT_ENFORCE_APP_CHECK` — set to `true` in production after App Check is configured.

### Firebase Project Alias (`.firebaserc`)
Copy `.firebaserc.example` to `.firebaserc` and replace `your-firebase-project-id` with your project ID.

## 4. Local Development with Firebase Emulators
1. Install dependencies:
   ```bash
   npm install
   npm --prefix functions install
   ```
2. Set `VITE_USE_FIREBASE_EMULATORS=true` in `.env`.
3. Build functions and start emulators:
   ```bash
   npm run functions:build
   npx firebase-tools emulators:start
   ```
4. In a second terminal, start Vite:
   ```bash
   npm run dev
   ```
5. Open `http://localhost:5173/login`, click **First-time platform setup (Bootstrap Admin)** to create your first Admin account, then provision Faculty, Students, and Classrooms from the Admin Dashboard.

## 5. Production Deployment
```bash
npm run build
npm run functions:build
npx firebase-tools deploy --only firestore:rules,firestore:indexes,functions,hosting
```

## 6. Known Mobile Browser Limitations & Honest Security Model
- **No perfect anti-cheating in a browser**: Mobile Chrome and iOS Safari cannot prevent hardware screenshots, secondary phones/cameras, OS split-screen, or external notes. BlackOut enforces strong server-side controls and logs detectable browser events (`visibilitychange`, `blur`, `fullscreenchange`, `offline`, duplicate QR scans, backward navigation attempts) for **faculty review**, without blindly auto-punishing students.
- **iOS Safari Motion Sensors**: `DeviceOrientationEvent.requestPermission()` requires HTTPS (or `localhost`) and a direct user tap. Students who deny motion access or use devices without gyroscopes can use the **Accessibility Dual-Hold Fallback** if enabled by faculty or granted via user accommodation.
- **GPS & IP Checks**: Treated strictly as optional soft indicators, never absolute proof of physical presence.
