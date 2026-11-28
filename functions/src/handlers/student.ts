import crypto from 'crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { db, FieldValue, Timestamp } from '../config/firebaseAdmin';
import { requireRole, ENFORCE_APP_CHECK } from '../utils/auth';
import { constantTimeEqual, hashQrToken, haversineDistanceMeters } from '../utils/crypto';
import { finalizeAttemptInternal } from './faculty';
import {
  GeneratedQuizSetItem,
  IncidentType,
  QuestionDoc,
  QuizAttemptDoc,
  QuizDoc,
  QuizSessionDoc,
  QuizSetDoc,
} from '../types/models';

const callOpts = { enforceAppCheck: ENFORCE_APP_CHECK };

async function appendIncident(params: {
  attemptId?: string;
  sessionId: string;
  quizId: string;
  classroomId: string;
  facultyId: string;
  studentId: string;
  studentName: string;
  studentRegistrationNumber: string;
  type: IncidentType;
  severity: 'low' | 'medium' | 'high';
  description: string;
  metadata?: Record<string, unknown>;
}) {
  const incRef = db.collection('incidents').doc();
  const batch = db.batch();
  batch.set(incRef, {
    id: incRef.id,
    attemptId: params.attemptId || null,
    sessionId: params.sessionId,
    quizId: params.quizId,
    classroomId: params.classroomId,
    facultyId: params.facultyId,
    studentId: params.studentId,
    studentName: params.studentName,
    studentRegistrationNumber: params.studentRegistrationNumber,
    type: params.type,
    severity: params.severity,
    description: params.description,
    metadata: params.metadata ?? {},
    timestamp: FieldValue.serverTimestamp(),
    reviewed: false,
    actionTaken: 'none',
  });
  if (params.attemptId) {
    batch.update(db.collection('quizAttempts').doc(params.attemptId), {
      incidentCount: FieldValue.increment(1),
    });
  }
  await batch.commit();
  return incRef.id;
}

export const recordLoginActivity = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['admin', 'faculty', 'student']);
  await db.collection('users').doc(actor.uid).update({
    lastLoginAt: FieldValue.serverTimestamp(),
  });
  return { ok: true, role: actor.role };
});

/**
 * Atomically verifies a classroom QR token, validates student eligibility,
 * prevents duplicate redemption, and assigns a unique unused QuizSet.
 */
export const redeemQrAndStartAttempt = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['student']);
  const { sessionId, rawToken, liveChallengeCode, gpsLocation } = (request.data || {}) as {
    sessionId?: string;
    rawToken?: string;
    liveChallengeCode?: string;
    gpsLocation?: { lat: number; lng: number };
  };

  if (!sessionId || !rawToken?.trim()) {
    throw new HttpsError('invalid-argument', 'sessionId and QR token are required.');
  }

  const sessionSnap = await db.collection('quizSessions').doc(sessionId).get();
  if (!sessionSnap.exists) {
    throw new HttpsError('not-found', 'Examination session does not exist.');
  }
  const session = sessionSnap.data() as QuizSessionDoc;

  if (session.status !== 'active') {
    throw new HttpsError(
      'failed-precondition',
      `Session is currently "${session.status}". Only active sessions accept entries.`
    );
  }

  const [classSnap, quizSnap] = await Promise.all([
    db.collection('classrooms').doc(session.classroomId).get(),
    db.collection('quizzes').doc(session.quizId).get(),
  ]);

  if (!classSnap.exists || !quizSnap.exists) {
    throw new HttpsError('not-found', 'Classroom or quiz configuration missing.');
  }
  const classroom = classSnap.data()!;
  const quiz = quizSnap.data() as QuizDoc;

  if (!(classroom.studentIds || []).includes(actor.uid)) {
    await appendIncident({
      sessionId,
      quizId: session.quizId,
      classroomId: session.classroomId,
      facultyId: session.facultyId,
      studentId: actor.uid,
      studentName: actor.userDoc.displayName,
      studentRegistrationNumber: actor.userDoc.registrationNumber || 'N/A',
      type: 'invalid_session_access',
      severity: 'high',
      description: 'Non-enrolled student attempted to redeem classroom session QR.',
    });
    throw new HttpsError('permission-denied', 'You are not enrolled in this classroom.');
  }

  if (session.liveChallengeCode) {
    if (
      !liveChallengeCode ||
      liveChallengeCode.trim().toUpperCase() !== session.liveChallengeCode.trim().toUpperCase()
    ) {
      throw new HttpsError(
        'permission-denied',
        'Live classroom verification code does not match the faculty board code.'
      );
    }
  }

  // Optional soft GPS verification (never absolute proof)
  if (session.requireGpsCheck && session.gpsCenter) {
    if (!gpsLocation || typeof gpsLocation.lat !== 'number' || typeof gpsLocation.lng !== 'number') {
      await appendIncident({
        sessionId,
        quizId: session.quizId,
        classroomId: session.classroomId,
        facultyId: session.facultyId,
        studentId: actor.uid,
        studentName: actor.userDoc.displayName,
        studentRegistrationNumber: actor.userDoc.registrationNumber || 'N/A',
        type: 'gps_outside_radius',
        severity: 'low',
        description: 'GPS location unavailable during check-in (soft check flagged for review).',
      });
    } else {
      const dist = haversineDistanceMeters(
        gpsLocation.lat,
        gpsLocation.lng,
        session.gpsCenter.lat,
        session.gpsCenter.lng
      );
      if (dist > session.gpsCenter.radiusMeters) {
        await appendIncident({
          sessionId,
          quizId: session.quizId,
          classroomId: session.classroomId,
          facultyId: session.facultyId,
          studentId: actor.uid,
          studentName: actor.userDoc.displayName,
          studentRegistrationNumber: actor.userDoc.registrationNumber || 'N/A',
          type: 'gps_outside_radius',
          severity: 'medium',
          description: `Check-in GPS distance (${Math.round(dist)}m) exceeded classroom radius (${session.gpsCenter.radiusMeters}m).`,
          metadata: { distanceMeters: Math.round(dist) },
        });
      }
    }
  }

  const attemptId = `${sessionId}_${actor.uid}`;
  const attemptRef = db.collection('quizAttempts').doc(attemptId);

  // Pre-fetch candidate unassigned quiz sets & active token before transaction
  const [unassignedSetsSnap, activeTokensSnap] = await Promise.all([
    db
      .collection('quizSets')
      .where('sessionId', '==', sessionId)
      .where('assignedToStudentId', '==', null)
      .get(),
    db
      .collection('qrTokens')
      .where('sessionId', '==', sessionId)
      .where('revoked', '==', false)
      .get(),
  ]);

  const submittedHash = hashQrToken(rawToken);
  const matchingTokenDoc = activeTokensSnap.docs.find((d) =>
    constantTimeEqual(String(d.data().tokenHash || ''), submittedHash)
  );

  if (!matchingTokenDoc) {
    await appendIncident({
      sessionId,
      quizId: session.quizId,
      classroomId: session.classroomId,
      facultyId: session.facultyId,
      studentId: actor.uid,
      studentName: actor.userDoc.displayName,
      studentRegistrationNumber: actor.userDoc.registrationNumber || 'N/A',
      type: 'invalid_session_access',
      severity: 'high',
      description: 'Attempted QR redemption with invalid or revoked QR token.',
    });
    throw new HttpsError('permission-denied', 'Invalid or revoked QR code. Scan the live QR shown by faculty.');
  }

  if (unassignedSetsSnap.empty) {
    throw new HttpsError(
      'resource-exhausted',
      'No unassigned unique quiz sets remain for this session. Contact faculty.'
    );
  }

  // Shuffle candidate set order so assignment is random
  const candidateDocs = [...unassignedSetsSnap.docs];
  for (let i = candidateDocs.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [candidateDocs[i], candidateDocs[j]] = [candidateDocs[j], candidateDocs[i]];
  }

  let alreadyExisted = false;
  let assignedSetId = '';
  let assignedSetNumber = 0;

  try {
    await db.runTransaction(async (tx) => {
      const existingAttempt = await tx.get(attemptRef);
      if (existingAttempt.exists) {
        alreadyExisted = true;
        throw new Error('DUPLICATE_QR_REDEMPTION');
      }

      const tokenSnap = await tx.get(matchingTokenDoc.ref);
      if (!tokenSnap.exists) throw new Error('TOKEN_MISSING');
      const tokenData = tokenSnap.data()!;
      if (tokenData.revoked) throw new Error('TOKEN_REVOKED');
      if (tokenData.expiresAt.toMillis() < Date.now()) throw new Error('TOKEN_EXPIRED');

      // Find first still-unassigned candidate set inside transaction
      let chosenSetSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      for (const cand of candidateDocs) {
        const s = await tx.get(cand.ref);
        if (s.exists && s.data()?.assignedToStudentId === null) {
          chosenSetSnap = s;
          break;
        }
      }

      if (!chosenSetSnap) {
        throw new Error('NO_SET_AVAILABLE');
      }

      const chosenSet = chosenSetSnap.data() as QuizSetDoc;
      assignedSetId = chosenSet.id;
      assignedSetNumber = chosenSet.setNumber;

      const nowMs = Date.now();
      const expiresMs = nowMs + quiz.durationMinutes * 60 * 1000;
      const nowTs = Timestamp.fromMillis(nowMs);
      const expiresTs = Timestamp.fromMillis(expiresMs);
      const totalMarks = chosenSet.orderedItems.reduce((sum, item) => sum + item.marks, 0);

      tx.update(chosenSetSnap.ref, {
        assignedToStudentId: actor.uid,
      });

      tx.update(matchingTokenDoc.ref, {
        redemptionCount: FieldValue.increment(1),
      });

      tx.set(attemptRef, {
        id: attemptId,
        studentId: actor.uid,
        studentName: actor.userDoc.displayName,
        studentRegistrationNumber: actor.userDoc.registrationNumber || 'N/A',
        sessionId,
        quizId: session.quizId,
        classroomId: session.classroomId,
        facultyId: session.facultyId,
        assignedSetId,
        assignedSetNumber,
        questionCount: chosenSet.orderedItems.length,
        totalMarks,
        currentQuestionIndex: 0,
        answeredCount: 0,
        skippedCount: 0,
        status: 'verified',
        qrVerifiedAt: nowTs,
        startedAt: nowTs,
        expiresAt: expiresTs,
        incidentCount: 0,
        resultPublished: Boolean(quiz.resultsPublished),
      });

      tx.set(db.collection('attemptSecrets').doc(attemptId), {
        attemptId,
        studentId: actor.uid,
        sessionId,
        quizId: session.quizId,
        assignedSetId,
        orderedItems: chosenSet.orderedItems,
      });
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (alreadyExisted || msg === 'DUPLICATE_QR_REDEMPTION') {
      await appendIncident({
        attemptId,
        sessionId,
        quizId: session.quizId,
        classroomId: session.classroomId,
        facultyId: session.facultyId,
        studentId: actor.uid,
        studentName: actor.userDoc.displayName,
        studentRegistrationNumber: actor.userDoc.registrationNumber || 'N/A',
        type: 'duplicate_qr_redemption',
        severity: 'medium',
        description: 'Student attempted to redeem the session QR code more than once.',
      });
      throw new HttpsError(
        'already-exists',
        'You have already verified and started this quiz session.'
      );
    }
    if (msg === 'TOKEN_REVOKED') {
      throw new HttpsError('permission-denied', 'This QR code has been revoked by faculty.');
    }
    if (msg === 'TOKEN_EXPIRED') {
      throw new HttpsError('deadline-exceeded', 'This QR code has expired. Scan the new QR code.');
    }
    if (msg === 'NO_SET_AVAILABLE') {
      throw new HttpsError('resource-exhausted', 'All unique quiz sets have been assigned.');
    }
    throw err;
  }

  return {
    attemptId,
    assignedSetNumber,
    questionCount: quiz.questionsPerStudent,
  };
});

/**
 * Unlocks ONLY the student's current question after mobile tilt + hold verification.
 * Never returns future questions or correct answers.
 */
export const unlockCurrentQuestion = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['student']);
  const { attemptId, unlockTelemetry } = (request.data || {}) as {
    attemptId?: string;
    unlockTelemetry?: {
      mode: 'sensor' | 'accessibility_fallback';
      measuredBetaDeg?: number;
      holdDurationMs?: number;
    };
  };

  if (!attemptId) throw new HttpsError('invalid-argument', 'attemptId is required.');

  const attemptRef = db.collection('quizAttempts').doc(attemptId);
  const attemptSnap = await attemptRef.get();
  if (!attemptSnap.exists) throw new HttpsError('not-found', 'Quiz attempt not found.');

  const attempt = attemptSnap.data() as QuizAttemptDoc;
  if (attempt.studentId !== actor.uid) {
    throw new HttpsError('permission-denied', 'You do not own this attempt.');
  }

  if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) {
    return { finished: true, status: attempt.status };
  }

  const [sessionSnap, quizSnap] = await Promise.all([
    db.collection('quizSessions').doc(attempt.sessionId).get(),
    db.collection('quizzes').doc(attempt.quizId).get(),
  ]);
  const session = sessionSnap.data() as QuizSessionDoc;
  const quiz = quizSnap.data() as QuizDoc;

  if (session.status === 'paused') {
    throw new HttpsError('failed-precondition', 'Session is currently paused by faculty.');
  }
  if (session.status === 'ended') {
    await finalizeAttemptInternal(attemptId, 'auto_submitted');
    return { finished: true, status: 'auto_submitted' };
  }

  if (Date.now() > attempt.expiresAt.toMillis()) {
    if (quiz.autoSubmitOnExpiry) {
      await finalizeAttemptInternal(attemptId, 'auto_submitted');
      return { finished: true, status: 'auto_submitted', expired: true };
    }
    throw new HttpsError('deadline-exceeded', 'Your exam timer has expired.');
  }

  if (unlockTelemetry?.mode === 'accessibility_fallback') {
    if (!quiz.unlockConfig.allowAccessibilityFallback && !actor.userDoc.accessibilityAccommodation) {
      throw new HttpsError(
        'permission-denied',
        'Accessibility fallback mode is not enabled for this quiz.'
      );
    }
  }

  const idx = attempt.currentQuestionIndex;
  if (idx >= attempt.questionCount) {
    await finalizeAttemptInternal(attemptId, 'submitted');
    return { finished: true, status: 'submitted' };
  }

  const aqId = `${attemptId}_q_${idx}`;
  const aqRef = db.collection('attemptQuestions').doc(aqId);
  const aqSnap = await aqRef.get();

  if (aqSnap.exists) {
    // Reconnect case: return the already-unlocked current question without changing sequence
    const existing = aqSnap.data()!;
    return {
      finished: false,
      questionIndex: idx,
      totalQuestions: attempt.questionCount,
      expiresAtMs: attempt.expiresAt.toMillis(),
      question: {
        prompt: existing.prompt,
        options: existing.options,
        marks: existing.marks,
        difficulty: existing.difficulty,
        topic: existing.topic,
      },
    };
  }

  const secretSnap = await db.collection('attemptSecrets').doc(attemptId).get();
  if (!secretSnap.exists) throw new HttpsError('internal', 'Attempt secret configuration missing.');
  const orderedItems = secretSnap.data()!.orderedItems as GeneratedQuizSetItem[];
  const currentItem = orderedItems[idx];

  const qSnap = await db.collection('quizQuestions').doc(currentItem.questionId).get();
  if (!qSnap.exists) throw new HttpsError('internal', 'Question source missing.');
  const rawQuestion = qSnap.data() as QuestionDoc;

  const shuffledOptions = currentItem.optionOrder.map((origIdx) => rawQuestion.options[origIdx]);

  const batch = db.batch();
  batch.set(aqRef, {
    id: aqId,
    attemptId,
    studentId: actor.uid,
    sessionId: attempt.sessionId,
    questionIndex: idx,
    prompt: rawQuestion.prompt,
    options: shuffledOptions,
    marks: currentItem.marks,
    difficulty: rawQuestion.difficulty,
    topic: rawQuestion.topic,
    unlockMode: unlockTelemetry?.mode || 'sensor',
    unlockedAt: FieldValue.serverTimestamp(),
    action: null,
    selectedOptionIndex: null,
  });

  if (attempt.status === 'verified') {
    batch.update(attemptRef, { status: 'in_progress' });
  }
  await batch.commit();

  return {
    finished: false,
    questionIndex: idx,
    totalQuestions: attempt.questionCount,
    expiresAtMs: attempt.expiresAt.toMillis(),
    question: {
      prompt: rawQuestion.prompt,
      options: shuffledOptions,
      marks: currentItem.marks,
      difficulty: rawQuestion.difficulty,
      topic: rawQuestion.topic,
    },
  };
});

/**
 * Records an answer or skip for the active question and permanently advances currentQuestionIndex.
 * Rejects any backward navigation or out-of-order submission.
 */
export const submitQuestionAction = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['student']);
  const { attemptId, questionIndex, action, selectedOptionIndex } = (request.data || {}) as {
    attemptId?: string;
    questionIndex?: number;
    action?: 'answer' | 'skip';
    selectedOptionIndex?: number;
  };

  if (!attemptId || !Number.isInteger(questionIndex) || !['answer', 'skip'].includes(action || '')) {
    throw new HttpsError('invalid-argument', 'attemptId, questionIndex, and action are required.');
  }

  const attemptRef = db.collection('quizAttempts').doc(attemptId);
  const attemptSnap = await attemptRef.get();
  if (!attemptSnap.exists) throw new HttpsError('not-found', 'Attempt not found.');
  const attempt = attemptSnap.data() as QuizAttemptDoc;

  if (attempt.studentId !== actor.uid) {
    throw new HttpsError('permission-denied', 'You do not own this attempt.');
  }
  if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) {
    throw new HttpsError('failed-precondition', 'Attempt has already ended.');
  }

  if (questionIndex !== attempt.currentQuestionIndex) {
    await appendIncident({
      attemptId,
      sessionId: attempt.sessionId,
      quizId: attempt.quizId,
      classroomId: attempt.classroomId,
      facultyId: attempt.facultyId,
      studentId: actor.uid,
      studentName: attempt.studentName,
      studentRegistrationNumber: attempt.studentRegistrationNumber,
      type: 'revisit_previous_question',
      severity: 'high',
      description: `Student attempted out-of-order/backward action on question ${questionIndex! + 1} while at ${attempt.currentQuestionIndex + 1}.`,
    });
    throw new HttpsError(
      'failed-precondition',
      'Cannot navigate backwards or submit an out-of-order question.'
    );
  }

  const quizSnap = await db.collection('quizzes').doc(attempt.quizId).get();
  const quiz = quizSnap.data() as QuizDoc;
  // Allow 5s network grace window for in-flight final submissions
  if (Date.now() > attempt.expiresAt.toMillis() + 5000) {
    if (quiz.autoSubmitOnExpiry) {
      await finalizeAttemptInternal(attemptId, 'auto_submitted');
      return { finished: true, status: 'auto_submitted' };
    }
    throw new HttpsError('deadline-exceeded', 'Quiz time expired.');
  }

  const aqRef = db.collection('attemptQuestions').doc(`${attemptId}_q_${questionIndex}`);
  const aqSnap = await aqRef.get();
  if (!aqSnap.exists) {
    throw new HttpsError('failed-precondition', 'Question must be unlocked before answering.');
  }

  const secretSnap = await db.collection('attemptSecrets').doc(attemptId).get();
  const orderedItems = secretSnap.data()!.orderedItems as GeneratedQuizSetItem[];
  const item = orderedItems[questionIndex!];

  let chosenIdx: number | null = null;
  let isCorrect = false;
  let marksAwarded = 0;

  if (action === 'answer') {
    if (
      !Number.isInteger(selectedOptionIndex) ||
      selectedOptionIndex! < 0 ||
      selectedOptionIndex! >= item.optionOrder.length
    ) {
      throw new HttpsError('invalid-argument', 'Select a valid answer option.');
    }
    chosenIdx = selectedOptionIndex!;
    isCorrect = chosenIdx === item.correctShuffledIndex;
    marksAwarded = isCorrect ? item.marks : 0;
  }

  const ansRef = db.collection('answers').doc(`${attemptId}_q_${questionIndex}`);

  await db.runTransaction(async (tx) => {
    const freshAttempt = await tx.get(attemptRef);
    const freshData = freshAttempt.data() as QuizAttemptDoc;
    if (freshData.currentQuestionIndex !== questionIndex) {
      throw new Error('CONCURRENT_SUBMISSION');
    }

    tx.set(ansRef, {
      id: ansRef.id,
      attemptId,
      studentId: actor.uid,
      sessionId: attempt.sessionId,
      quizId: attempt.quizId,
      questionId: item.questionId,
      questionIndex,
      action,
      selectedOptionIndex: chosenIdx,
      isCorrect,
      marksAwarded,
      answeredAt: FieldValue.serverTimestamp(),
    });

    tx.update(aqRef, {
      action,
      selectedOptionIndex: chosenIdx,
      answeredAt: FieldValue.serverTimestamp(),
    });

    tx.update(attemptRef, {
      currentQuestionIndex: questionIndex! + 1,
      answeredCount: action === 'answer' ? FieldValue.increment(1) : freshData.answeredCount,
      skippedCount: action === 'skip' ? FieldValue.increment(1) : freshData.skippedCount,
    });
  });

  const isLastQuestion = questionIndex! + 1 >= attempt.questionCount;
  if (isLastQuestion) {
    await finalizeAttemptInternal(attemptId, 'submitted');
    return { finished: true, status: 'submitted', nextQuestionIndex: questionIndex! + 1 };
  }

  return { finished: false, nextQuestionIndex: questionIndex! + 1 };
});

export const finalizeAttempt = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['student']);
  const { attemptId, reason } = (request.data || {}) as {
    attemptId?: string;
    reason?: 'manual' | 'timer_expired';
  };

  if (!attemptId) throw new HttpsError('invalid-argument', 'attemptId is required.');

  const attemptSnap = await db.collection('quizAttempts').doc(attemptId).get();
  if (!attemptSnap.exists) throw new HttpsError('not-found', 'Attempt not found.');
  const attempt = attemptSnap.data() as QuizAttemptDoc;

  if (attempt.studentId !== actor.uid) {
    throw new HttpsError('permission-denied', 'You do not own this attempt.');
  }

  const targetStatus = reason === 'timer_expired' ? 'auto_submitted' : 'submitted';
  await finalizeAttemptInternal(attemptId, targetStatus);

  return { ok: true, status: targetStatus };
});

export const logStudentIncident = onCall(callOpts, async (request) => {
  const actor = await requireRole(request, ['student']);
  const { attemptId, type, description, metadata } = (request.data || {}) as {
    attemptId?: string;
    type?: IncidentType;
    description?: string;
    metadata?: Record<string, unknown>;
  };

  if (!attemptId || !type) {
    throw new HttpsError('invalid-argument', 'attemptId and incident type are required.');
  }

  const allowedTypes: IncidentType[] = [
    'visibility_hidden',
    'window_blur',
    'fullscreen_exit',
    'network_disconnect',
    'sensor_permission_denied',
    'sensor_unavailable',
    'accessibility_fallback_used',
  ];
  if (!allowedTypes.includes(type)) {
    throw new HttpsError('invalid-argument', 'Unsupported client incident type.');
  }

  const attemptSnap = await db.collection('quizAttempts').doc(attemptId).get();
  if (!attemptSnap.exists) throw new HttpsError('not-found', 'Attempt not found.');
  const attempt = attemptSnap.data() as QuizAttemptDoc;

  if (attempt.studentId !== actor.uid) {
    throw new HttpsError('permission-denied', 'You do not own this attempt.');
  }
  if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) {
    return { logged: false };
  }

  const severityMap: Record<string, 'low' | 'medium' | 'high'> = {
    visibility_hidden: 'medium',
    window_blur: 'medium',
    fullscreen_exit: 'low',
    network_disconnect: 'low',
    sensor_permission_denied: 'low',
    sensor_unavailable: 'low',
    accessibility_fallback_used: 'low',
  };

  const incidentId = await appendIncident({
    attemptId,
    sessionId: attempt.sessionId,
    quizId: attempt.quizId,
    classroomId: attempt.classroomId,
    facultyId: attempt.facultyId,
    studentId: actor.uid,
    studentName: attempt.studentName,
    studentRegistrationNumber: attempt.studentRegistrationNumber,
    type,
    severity: severityMap[type] || 'low',
    description: description || `Browser event recorded: ${type}`,
    metadata,
  });

  return { logged: true, incidentId };
});
