# BlackOut — Secure Mobile-First Classroom Examination Platform

BlackOut is a production-oriented classroom examination platform built with **React, Vite, TypeScript, Tailwind CSS, and Firebase** (Authentication, Cloud Firestore, Cloud Functions v2, App Check, Hosting).

## Key Capabilities
- **Role-Based Access Control (Admin, Faculty, Student)**: Enforced via Firebase Authentication custom claims, authoritative Firestore Security Rules, and server-side Cloud Function checks.
- **Classroom QR Presence Verification**: Time-limited, faculty-revocable QR codes stored as HMAC-SHA256 hashes (`qrTokens`), supporting concurrent classroom check-ins with atomic single-redemption-per-student transactions.
- **Dynamic Quiz Engine**: Generates strictly unique question combinations per enrolled student, validates combination capacity against classroom size before session launch, shuffles question order and options independently, and preserves correct answer mappings server-side (`attemptSecrets`).
- **Mobile Tilt + Dual-Hold Question Unlocking**: Each question remains hidden behind an interactive gate requiring simultaneous top-left + bottom-right touch holds and a configurable phone tilt angle (`DeviceOrientationEvent` with iOS Safari permission handling and configurable accessibility fallback).
- **Forward-Only Server-Gated Exam**: Only one unlocked question is delivered at a time (`attemptQuestions`); backward navigation is blocked on both client and server; overall timer is enforced via server timestamps.
- **Incident Monitoring & Faculty Analytics**: Records tab switches, focus loss, fullscreen exits, network drops, and progression anomalies for faculty review, paired with Recharts score distributions and CSV/Excel export.

## Documentation
- [System Architecture & Data Model](docs/ARCHITECTURE.md)
- [Firebase Setup & Deployment Guide](docs/SETUP_AND_DEPLOYMENT.md)
- [Verification & Testing Checklist](docs/TESTING_CHECKLIST.md)
