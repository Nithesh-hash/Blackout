# BlackOut — Verification & Testing Checklist

## Automated Tests
- [x] `npm --prefix functions test` — Dynamic Quiz Engine unit tests (combinatorics, 70 unique sets from 20-question bank, insufficient combination launch blocking, full-bank permutation mode, difficulty & topic distribution, option-index preservation).
- [x] `npm test` — Tilt range & frontend utility unit tests.
- [x] `npm run build` & `npm --prefix functions run build` — Strict TypeScript compilation & production Vite bundle.

## End-to-End Functional & Security Checklist (Firebase Emulator / Staging)
1. **Authentication & RBAC**
   - Bootstrap first Admin account; confirm second bootstrap call is rejected (`already-exists`).
   - Provision Faculty and Student accounts; verify Student cannot access `/admin` or `/faculty` routes or invoke Faculty/Admin Cloud Functions.
   - Disable a Student account mid-session and confirm immediate sign-out + Auth token revocation.
2. **Firestore Security Rules Verification**
   - Attempt direct client reads on `quizQuestions`, `quizSets`, `qrTokens`, `attemptSecrets`, and `auditLogs` as a Student — confirm all are denied.
   - Confirm Student cannot read another student's `quizAttempts`, `attemptQuestions`, or `results`.
   - Confirm Student cannot read `results/{attemptId}` while `resultPublished == false`.
3. **Classroom QR Verification**
   - Faculty generates a QR code (e.g., 60s TTL). Confirm `qrTokens` stores only `tokenHash`, never `rawToken`.
   - Multiple enrolled students scan the same active QR code and each enters successfully with a unique `assignedSetNumber`.
   - Confirm same student scanning the QR a second time is blocked (`already-exists`) and logs a `duplicate_qr_redemption` incident.
   - Confirm expired or revoked QR tokens are rejected.
   - Confirm non-enrolled student scanning the QR is blocked and logs `invalid_session_access`.
4. **Dynamic Quiz Variants**
   - Create a 20-question bank, set 10 questions/student, enroll > 0 students; confirm unique sets generated >= enrolled count and zero duplicate sets assigned.
   - Test shortfall: 6-question bank, 5 per student, 15 enrolled students (`C(6,5)=6 < 15`) -> verify session creation is blocked with clear error message.
5. **Mobile Unlock & Exam Progression**
   - Test on Android Chrome & iOS Safari over HTTPS:
     - Tap "Enable Motion Sensors" on iOS Safari; verify live tilt angle gauge (`beta`) responds smoothly.
     - Hold Top-Left and Bottom-Right pads simultaneously while tilting within target range; verify releasing either pad or tilting out of range resets progress.
     - Answer Q1, verify Q2 re-locks behind unlock gate and student cannot navigate backward.
     - Refresh page mid-exam; verify student resumes at the exact `currentQuestionIndex` with the same assigned set and remaining server timer.
     - Switch tabs / minimize browser; verify `visibility_hidden` / `window_blur` incident appears on Faculty Live Monitor.
6. **Results & Export**
   - Submit exam; confirm server calculates score and hides result until Faculty clicks **Publish Results to Students**.
   - Export CSV and Excel (`.xlsx`) from Faculty Results tab and verify all columns.
