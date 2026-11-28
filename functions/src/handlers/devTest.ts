import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { auth, db, FieldValue } from '../config/firebaseAdmin';
import { generateValidatedQuizSets } from '../utils/quizEngine';
import { UserRole } from '../types/models';

type TestPersonaKey = 'admin' | 'faculty' | 'student1' | 'student2';

const TEST_PERSONAS: Record<
  TestPersonaKey,
  {
    uid: string;
    email: string;
    displayName: string;
    role: UserRole;
    department: string;
    registrationNumber?: string;
    accessibilityAccommodation?: boolean;
  }
> = {
  admin: {
    uid: 'test-admin-01',
    email: 'admin@blackout.test',
    displayName: 'Alex Mercer (Admin)',
    role: 'admin',
    department: 'Administration',
  },
  faculty: {
    uid: 'test-faculty-01',
    email: 'faculty@blackout.test',
    displayName: 'Dr. Priya Nair (Faculty)',
    role: 'faculty',
    department: 'Computer Science',
  },
  student1: {
    uid: 'test-student-01',
    email: 'student1@blackout.test',
    displayName: 'Rohan Sharma',
    role: 'student',
    department: 'Computer Science',
    registrationNumber: 'CS2026-001',
    accessibilityAccommodation: true,
  },
  student2: {
    uid: 'test-student-02',
    email: 'student2@blackout.test',
    displayName: 'Ananya Verma',
    role: 'student',
    department: 'Computer Science',
    registrationNumber: 'CS2026-002',
    accessibilityAccommodation: true,
  },
};

const SAMPLE_QUESTIONS = [
  {
    prompt: 'Which cryptographic property ensures that data has not been modified in transit?',
    options: ['Confidentiality', 'Integrity', 'Availability', 'Obfuscation'],
    correctOptionIndex: 1,
    difficulty: 'easy' as const,
    topic: 'Security',
    marks: 1,
  },
  {
    prompt: 'Which HTTP status code indicates an unauthenticated request?',
    options: ['200 OK', '302 Found', '401 Unauthorized', '404 Not Found'],
    correctOptionIndex: 2,
    difficulty: 'easy' as const,
    topic: 'Networking',
    marks: 1,
  },
  {
    prompt: 'What does TLS primarily secure on the web?',
    options: [
      'Local disk partitions',
      'Transport-layer communication between client and server',
      'CPU cache lines',
      'DNS zone ownership',
    ],
    correctOptionIndex: 1,
    difficulty: 'easy' as const,
    topic: 'Cryptography',
    marks: 1,
  },
  {
    prompt: 'Which hashing algorithm produces a 256-bit digest?',
    options: ['MD5', 'SHA-1', 'SHA-256', 'CRC32'],
    correctOptionIndex: 2,
    difficulty: 'easy' as const,
    topic: 'Cryptography',
    marks: 1,
  },
  {
    prompt: 'What is the principle of least privilege?',
    options: [
      'Granting users only the minimum access required for their role',
      'Storing passwords in plaintext for recovery',
      'Disabling authentication on internal routes',
      'Sharing one admin account across a team',
    ],
    correctOptionIndex: 0,
    difficulty: 'easy' as const,
    topic: 'Security',
    marks: 1,
  },
  {
    prompt: 'Why should QR verification tokens be stored as hashes rather than raw strings in a database?',
    options: [
      'To compress the string length',
      'So database read leaks do not expose redeemable tokens',
      'To allow browsers to decode them without JavaScript',
      'To bypass expiration timestamps',
    ],
    correctOptionIndex: 1,
    difficulty: 'medium' as const,
    topic: 'Security',
    marks: 1,
  },
  {
    prompt: 'Which Firestore mechanism prevents race conditions during concurrent QR redemptions?',
    options: [
      'Client-side setTimeout',
      'CSS pointer-events',
      'Atomic Firestore transactions',
      'LocalStorage locks',
    ],
    correctOptionIndex: 2,
    difficulty: 'medium' as const,
    topic: 'Security',
    marks: 1,
  },
  {
    prompt: 'What is the primary purpose of HMAC compared to a plain hash?',
    options: [
      'It requires a secret key to verify authenticity and integrity',
      'It encrypts large video files faster than AES',
      'It eliminates the need for TLS',
      'It compresses JSON payloads',
    ],
    correctOptionIndex: 0,
    difficulty: 'medium' as const,
    topic: 'Cryptography',
    marks: 1,
  },
  {
    prompt: 'Which browser event notifies a web app when a user switches away from the active tab?',
    options: ['resize', 'visibilitychange', 'pointerdown', 'hashchange'],
    correctOptionIndex: 1,
    difficulty: 'medium' as const,
    topic: 'Networking',
    marks: 1,
  },
  {
    prompt: 'Why must iOS Safari call DeviceOrientationEvent.requestPermission() inside a tap handler?',
    options: [
      'Because Safari requires explicit user gesture authorization for motion sensors',
      'Because iOS lacks accelerometers',
      'To enable WebGL shaders',
      'To bypass CORS headers',
    ],
    correctOptionIndex: 0,
    difficulty: 'medium' as const,
    topic: 'Networking',
    marks: 1,
  },
  {
    prompt: 'In combinatorics, if a bank has 15 questions and each student receives 5, how many unordered sets exist?',
    options: ['75', '3003', '5005', '120'],
    correctOptionIndex: 1,
    difficulty: 'hard' as const,
    topic: 'Cryptography',
    marks: 1,
  },
  {
    prompt: 'Why should answer keys never be included in documents readable by student clients?',
    options: [
      'It increases bundle CSS size',
      'Students can inspect client-side network responses and Firestore reads',
      'Firestore does not index booleans',
      'React cannot render numbers',
    ],
    correctOptionIndex: 1,
    difficulty: 'hard' as const,
    topic: 'Security',
    marks: 1,
  },
  {
    prompt: 'What does Firebase App Check primarily help mitigate?',
    options: [
      'Automated abuse from unauthorized clients calling your backend endpoints',
      'Weak user passwords',
      'Physical shoulder surfing in a classroom',
      'Expired SSL certificates on third-party sites',
    ],
    correctOptionIndex: 0,
    difficulty: 'hard' as const,
    topic: 'Security',
    marks: 1,
  },
  {
    prompt: 'When using a constant-time comparison function on HMAC digests, what attack does it mitigate?',
    options: [
      'SQL injection',
      'Timing side-channel attacks',
      'ARP spoofing',
      'Clickjacking',
    ],
    correctOptionIndex: 1,
    difficulty: 'hard' as const,
    topic: 'Cryptography',
    marks: 1,
  },
  {
    prompt: 'Which HTTP header prevents a page from being embedded in an external iframe (clickjacking)?',
    options: ['X-Frame-Options: DENY', 'Accept-Encoding: gzip', 'Cache-Control: public', 'ETag'],
    correctOptionIndex: 0,
    difficulty: 'hard' as const,
    topic: 'Networking',
    marks: 1,
  },
];

async function ensureSeedData() {
  const markerRef = db.collection('platformSettings').doc('global');
  const markerSnap = await markerRef.get();

  // Ensure auth users & Firestore profiles exist
  for (const persona of Object.values(TEST_PERSONAS)) {
    try {
      await auth.getUser(persona.uid);
    } catch {
      await auth.createUser({
        uid: persona.uid,
        email: persona.email,
        displayName: persona.displayName,
      });
    }
    await auth.setCustomUserClaims(persona.uid, { role: persona.role, status: 'active' });
    await db
      .collection('users')
      .doc(persona.uid)
      .set(
        {
          uid: persona.uid,
          email: persona.email,
          displayName: persona.displayName,
          role: persona.role,
          department: persona.department,
          registrationNumber: persona.registrationNumber ?? null,
          status: 'active',
          accessibilityAccommodation: Boolean(persona.accessibilityAccommodation),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
  }

  if (markerSnap.exists && markerSnap.data()?.testSeeded) {
    return;
  }

  await markerRef.set({
    defaultQrTtlSeconds: 180,
    defaultTiltTargetDeg: 25,
    defaultTiltToleranceDeg: 15,
    defaultHoldDurationMs: 1200,
    allowAccessibilityFallback: true,
    maxSessionDurationMinutes: 180,
    testSeeded: true,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: TEST_PERSONAS.admin.uid,
  });

  const classroomId = 'test-classroom-cs401';
  await db.collection('classrooms').doc(classroomId).set({
    id: classroomId,
    name: 'Secure Mobile Systems — Section A',
    code: 'CS-401',
    department: 'Computer Science',
    semester: 'Fall 2026',
    facultyIds: [TEST_PERSONAS.faculty.uid],
    studentIds: [TEST_PERSONAS.student1.uid, TEST_PERSONAS.student2.uid],
    maxCapacity: 80,
    status: 'active',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const bankId = 'test-bank-01';
  await db.collection('questionBanks').doc(bankId).set({
    id: bankId,
    title: 'Cybersecurity & Mobile Exam Bank',
    classroomId,
    facultyId: TEST_PERSONAS.faculty.uid,
    subject: 'Information Security',
    description: 'Pre-seeded 15-question bank for local testing',
    questionCount: SAMPLE_QUESTIONS.length,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const questionInputs = [];
  const qBatch = db.batch();
  for (let i = 0; i < SAMPLE_QUESTIONS.length; i++) {
    const q = SAMPLE_QUESTIONS[i];
    const qId = `test-q-${i + 1}`;
    qBatch.set(db.collection('quizQuestions').doc(qId), {
      id: qId,
      bankId,
      facultyId: TEST_PERSONAS.faculty.uid,
      prompt: q.prompt,
      options: q.options,
      correctOptionIndex: q.correctOptionIndex,
      explanation: '',
      marks: q.marks,
      difficulty: q.difficulty,
      topic: q.topic,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    questionInputs.push({
      id: qId,
      options: q.options,
      correctOptionIndex: q.correctOptionIndex,
      marks: q.marks,
      difficulty: q.difficulty,
      topic: q.topic,
    });
  }
  await qBatch.commit();

  const quizId = 'test-quiz-01';
  await db.collection('quizzes').doc(quizId).set({
    id: quizId,
    title: 'Midterm Security Assessment',
    description: '5 randomized questions per student with tilt + dual-hold unlock.',
    classroomId,
    bankId,
    facultyId: TEST_PERSONAS.faculty.uid,
    durationMinutes: 20,
    questionsPerStudent: 5,
    totalMarks: 5,
    difficultyDistribution: { easy: 2, medium: 2, hard: 1 },
    topicDistribution: {},
    autoSubmitOnExpiry: true,
    resultsPublished: false,
    unlockConfig: {
      tiltTargetDeg: 25,
      tiltToleranceDeg: 15,
      holdDurationMs: 1200,
      allowAccessibilityFallback: true,
    },
    status: 'ready',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const engineResult = generateValidatedQuizSets(questionInputs, {
    questionsPerStudent: 5,
    enrolledStudentCount: 2,
    minimumSets: 7,
    difficultyDistribution: { easy: 2, medium: 2, hard: 1 },
  });

  const sessionId = 'test-session-01';
  await db.collection('quizSessions').doc(sessionId).set({
    id: sessionId,
    quizId,
    classroomId,
    facultyId: TEST_PERSONAS.faculty.uid,
    title: 'CS-401 Live Classroom Session',
    status: 'active',
    generatedSetCount: engineResult.sets.length,
    uniqueSetCapacityValidated: engineResult.valid,
    validationMessage: engineResult.diagnostics.join(' '),
    requireGpsCheck: false,
    liveChallengeCode: null,
    startedAt: FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const setBatch = db.batch();
  for (const s of engineResult.sets) {
    const ref = db.collection('quizSets').doc();
    setBatch.set(ref, {
      id: ref.id,
      sessionId,
      quizId,
      setNumber: s.setNumber,
      questionIds: s.questionIds,
      orderedItems: s.orderedItems,
      combinationSignature: s.combinationSignature,
      fullSignature: s.fullSignature,
      assignedToStudentId: null,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  await setBatch.commit();
}

/**
 * Emulator-only endpoint that provisions test accounts + sample classroom/quiz/session
 * and issues a Firebase custom token so developers can test every role with one click.
 */
export const devTestSession = onCall({ enforceAppCheck: false }, async (request) => {
  if (process.env.FUNCTIONS_EMULATOR !== 'true') {
    throw new HttpsError(
      'failed-precondition',
      'devTestSession is disabled outside the Firebase Emulator.'
    );
  }

  const { personaKey } = (request.data || {}) as { personaKey?: TestPersonaKey };
  const key: TestPersonaKey =
    personaKey && personaKey in TEST_PERSONAS ? personaKey : 'faculty';

  await ensureSeedData();
  const persona = TEST_PERSONAS[key];
  const customToken = await auth.createCustomToken(persona.uid, {
    role: persona.role,
    status: 'active',
  });

  return {
    customToken,
    uid: persona.uid,
    role: persona.role,
    displayName: persona.displayName,
  };
});
