# BlackOut — System Architecture & Security Design

## 1. System Overview

BlackOut is a mobile-first classroom examination platform built on **React + Vite + TypeScript + Tailwind CSS** and **Firebase** (Authentication, Cloud Firestore, Cloud Functions v2, App Check, Hosting).

The security boundary enforces **zero client trust**:
- The frontend never receives answer keys, future questions, raw QR validation secrets, or scoring logic.
- All state transitions (user role creation, QR token issuance/redemption, unique quiz-set generation, question unlocking, answer submission, scoring, and incident review) execute inside **Firebase Cloud Functions** using **Firestore Transactions**.
- **Firestore Security Rules** enforce role-based read access and block direct client writes to sensitive collections (`quizQuestions`, `quizSets`, `qrTokens`, `attemptSecrets`, `answers`, `results`, `auditLogs`).

---

## 2. Architecture Diagram

```
+-------------------------------------------------------------------+
|                     CLIENT (Mobile & Desktop)                     |
|  React 18 + Vite + TypeScript + Tailwind + Recharts + QR Scanner  |
|  Firebase Auth SDK + Firebase App Check (reCAPTCHA v3 / Debug)    |
+---------------------------------+---------------------------------+
                                  |
          HTTPS Callable Functions|  Firestore Real-time Listeners
          (App Check + Auth JWT)  |  (Strict Security Rules)
                                  v
+-------------------------------------------------------------------+
|                    FIREBASE CLOUD FUNCTIONS (v2)                  |
|  - Admin Handlers: User/Role provisioning, Classrooms, Settings   |
|  - Faculty Handlers: Question Banks, Dynamic Quiz Engine, QR Ops  |
|  - Student Handlers: Atomic QR Redemption, Sequential Unlock,     |
|    Answer/Skip Progression, Server-side Timer & Scoring           |
+---------------------------------+---------------------------------+
                                  |
                                  v
+-------------------------------------------------------------------+
|                         CLOUD FIRESTORE                           |
|  Public/Role-Scoped: users, classrooms, facultyAssignments,       |
|    questionBanks, quizzes, quizSessions, quizAttempts,            |
|    attemptQuestions, incidents, results, platformSettings         |
|  Backend-Only (Rules deny all client reads/writes):               |
|    quizQuestions (answer keys), quizSets, qrTokens (tokenHash),   |
|    attemptSecrets (assigned sequence + option maps), auditLogs    |
+-------------------------------------------------------------------+
```

---

## 3. Firestore Data Model

| Collection | Access Policy | Key Fields |
|---|---|---|
| `users/{uid}` | User reads own; Admin/Faculty read scoped | `uid, email, displayName, role, registrationNumber, department, status, accessibilityAccommodation, createdAt, lastLoginAt` |
| `platformSettings/global` | Authenticated read; Admin CF write | `defaultQrTtlSeconds, defaultTiltTargetDeg, defaultTiltToleranceDeg, defaultHoldDurationMs, allowAccessibilityFallback, maxSessionDurationMinutes` |
| `classrooms/{id}` | Enrolled students, assigned faculty, Admin read | `id, name, code, department, semester, facultyIds[], studentIds[], maxCapacity, status` |
| `facultyAssignments/{id}` | Faculty/Admin read; CF write | `id, classroomId, facultyId, assignedBy, assignedAt, status` |
| `questionBanks/{id}` | Owner faculty / Admin read; CF write | `id, title, classroomId, facultyId, subject, questionCount` |
| `quizQuestions/{id}` | **Backend-only** (`false` for students; owner faculty via CF or owner rule without leaking to students) | `id, bankId, facultyId, prompt, options[], correctOptionIndex, explanation, marks, difficulty, topic` |
| `quizzes/{id}` | Owner faculty, Admin, enrolled students (metadata only) | `id, title, classroomId, bankId, facultyId, durationMinutes, questionsPerStudent, totalMarks, difficultyDistribution, topicDistribution, autoSubmitOnExpiry, resultsPublished, unlockConfig` |
| `quizSessions/{id}` | Owner faculty, Admin, enrolled students | `id, quizId, classroomId, facultyId, title, status, activeQrTokenId, generatedSetCount, uniqueSetCapacityValidated, validationMessage, requireGpsCheck, gpsCenter, liveChallengeCode, startedAt, endedAt` |
| `quizSets/{id}` | **Backend-only** (`allow read, write: if false`) | `id, sessionId, quizId, questionIds[], optionPermutations{}, signature, assignedToStudentId` |
| `qrTokens/{id}` | **Backend-only** for raw checks; faculty sees safe status | `id, sessionId, classroomId, quizId, facultyId, tokenHash, expiresAt, revoked, redemptionCount` |
| `quizAttempts/{sessionId}_{uid}` | Student owns; Faculty/Admin read | `id, studentId, studentName, studentRegistrationNumber, sessionId, quizId, classroomId, assignedSetId, questionCount, totalMarks, currentQuestionIndex, answeredCount, skippedCount, status, startedAt, expiresAt, submittedAt, incidentCount, finalScore, resultPublished` |
| `attemptSecrets/{attemptId}` | **Backend-only** (`allow read, write: if false`) | `attemptId, studentId, sessionId, quizId, assignedSetId, orderedItems[{ questionId, optionOrder[], correctShuffledIndex, marks }]` |
| `attemptQuestions/{attemptId}_q_{idx}` | Student reads own unlocked questions; Faculty/Admin read | `id, attemptId, studentId, sessionId, questionIndex, prompt, options[], marks, difficulty, topic, unlockedAt, action, selectedOptionIndex` |
| `answers/{attemptId}_q_{idx}` | **Backend-only** write; Faculty/Admin read; Student read only if `resultPublished` | `id, attemptId, studentId, sessionId, questionId, questionIndex, action, selectedOptionIndex, isCorrect, marksAwarded, answeredAt` |
| `incidents/{id}` | Student creates via CF; Faculty/Admin read & review | `id, attemptId, sessionId, quizId, classroomId, facultyId, studentId, studentName, studentRegistrationNumber, type, severity, description, metadata, timestamp, reviewed, reviewNotes, actionTaken` |
| `results/{attemptId}` | Faculty/Admin read; Student read only if `resultPublished == true` | `id, attemptId, studentId, studentName, studentRegistrationNumber, sessionId, quizId, classroomId, assignedSetId, totalMarks, obtainedScore, percentage, correctCount, incorrectCount, skippedCount, completionTimeSeconds, submittedAt, resultPublished, questionBreakdown[]` |
| `auditLogs/{id}` | Admin read; **Backend-only** write | `id, actorId, actorRole, action, targetType, targetId, details, timestamp` |

---

## 4. Trusted Cloud Functions

### Admin Operations
- `bootstrapFirstAdmin`: One-time initialization if zero admins exist, guarded by server secret or emulator flag.
- `createUserAccount` / `updateUserAccount`: Provisions Auth user, sets Firebase custom claims (`role`, `disabled`), writes `/users/{uid}` and `/auditLogs`.
- `upsertClassroom` / `assignFacultyToClassroom` / `enrollStudentsInClassroom`: Manages classrooms, faculty assignments, and student rosters.
- `updatePlatformSettings`: Updates global exam/QR/sensor defaults.
- `adminTerminateSession`: Emergency shutdown of a compromised session.

### Faculty Operations
- `upsertQuestionBank` / `upsertQuestion` / `deleteQuestion` / `bulkImportQuestions`: Validates and stores questions securely in `quizQuestions`.
- `upsertQuiz`: Validates quiz parameters against bank size and marks.
- `validateAndPrepareSession` / `startQuizSession`: Runs the **Dynamic Quiz Engine**, guarantees enough unique sets for all enrolled students (`uniqueSets >= enrolledStudents`), persists `quizSets`, and starts the session.
- `controlQuizSession`: Pause, resume, or end a session (auto-finalizing open attempts on end).
- `generateSessionQrToken` / `revokeSessionQrToken`: Generates a 256-bit cryptographically random token, stores only its SHA-256 hash (`tokenHash`) in `qrTokens`, sets configurable TTL, and returns the raw token only to the requesting faculty member.
- `reviewIncident` / `setResultsPublished`: Updates incident review notes/actions and toggles result visibility on `quiz`, `quizAttempts`, and `results`.

### Student Operations
- `redeemQrAndStartAttempt`: Runs a Firestore Transaction to validate:
  1. Active session & enrolled classroom eligibility.
  2. QR token hash match, non-revoked, non-expired, matching `sessionId`.
  3. Optional GPS radius check / live challenge code check if configured.
  4. Single redemption per student (`quizAttempts/{sessionId}_{uid}` must not already exist — duplicate attempts log an incident).
  5. Atomic assignment of one unassigned unique `quizSet` (`assignedToStudentId = uid`), creation of `attemptSecrets` and `quizAttempts` with server-derived `startedAt` and `expiresAt`.
- `unlockCurrentQuestion`: Validates `attempt.status`, server-side expiry (`now <= expiresAt`), and current index; creates `attemptQuestions/{attemptId}_q_{currentQuestionIndex}` with shuffled options (stripped of `correctOptionIndex`) and returns only that single question.
- `submitQuestionAction`: Validates `questionIndex === attempt.currentQuestionIndex` (rejects and logs incidents on backward/out-of-order attempts), records `answers/{attemptId}_q_{idx}`, updates `currentQuestionIndex += 1`, and automatically scores & finalizes if that was the final question.
- `finalizeAttempt`: Server-side scoring of all `answers` against `attemptSecrets`, writes `results/{attemptId}`, prevents duplicate submissions.
- `logStudentIncident`: Appends validated telemetry events (`visibility_hidden`, `window_blur`, `fullscreen_exit`, `network_disconnect`, `sensor_denied`) without auto-punishing.

---

## 5. Dynamic Quiz Engine Guarantees

1. **Combination Capacity Validation**:
   - Given bank size $N$, questions per student $k$, classroom enrolled count $M$, and difficulty/topic distributions:
   - When $k < N$, the engine computes exact combinatorics and generates $S \ge M$ **strictly distinct question-ID combinations** (canonical sorted IDs deduplicated via `Set`).
   - If the constrained bank cannot yield at least $M$ distinct combinations, session launch is blocked with an explicit error explaining the deficit.
   - When $k = N$, per specification, all $N$ questions are used with distinct question-order and option-order permutations, validated to be unique per student ($S \ge M$).
2. **Independent Option Shuffling**:
   - Each set independently permutes option indices `[0..m-1]` per question and stores `correctShuffledIndex` inside `attemptSecrets`.
3. **Immutable Assignment**:
   - Assigned set IDs are persisted in `quizAttempts` and `attemptSecrets` on first redemption; browser refresh or reconnect resumes at `currentQuestionIndex` without regenerating questions.

---

## 6. Mobile Browser Limitations & Honest Threat Model

- **What BlackOut enforces reliably**: Server-side question gating (1 question at a time), non-returnable forward-only progression, unique question combinations per student, server-enforced timer, atomic single-redemption QR tokens, and role/ownership isolation.
- **What mobile browsers cannot prevent**: Hardware screenshots, secondary devices/cameras, split-screen apps, OS-level overlays, or physical notes.
- **Motion Sensors (`DeviceOrientationEvent`)**:
  - iOS 13+ Safari requires `DeviceOrientationEvent.requestPermission()` inside a direct user tap and requires HTTPS (or `localhost`).
  - Some budget Android devices or desktop browsers lack hardware gyroscopes/accelerometers or return `null` angles.
  - Therefore, BlackOut treats the tilt + dual-hold gesture as a **deterrent and engagement verification**, logs permission/sensor anomalies for faculty review, and supports a configurable **accessibility accommodation mode**.
- **GPS / Network**: Treated strictly as optional soft signals, never absolute proof of physical presence.
