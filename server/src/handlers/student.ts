import crypto from 'crypto';
import { Request } from 'express';
import { db, FieldValue, Timestamp } from '../config/firebaseAdmin';
import { requireRole } from '../utils/auth';
import { constantTimeEqual, hashQrToken, haversineDistanceMeters } from '../utils/crypto';
import { AppError } from '../utils/errors';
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

export const studentHandlers: Record<string, (req: Request) => Promise<unknown>> = {
  async recordLoginActivity(req) {
    const actor = await requireRole(req, ['admin', 'faculty', 'student']);
    await db.collection('users').doc(actor.uid).update({
      lastLoginAt: FieldValue.serverTimestamp(),
    });
    return { ok: true, role: actor.role };
  },

  async redeemQrAndStartAttempt(req) {
    const actor = await requireRole(req, ['student']);
    const { sessionId, rawToken, liveChallengeCode, gpsLocation } = (req.body || {}) as {
      sessionId?: string;
      rawToken?: string;
      liveChallengeCode?: string;
      gpsLocation?: { lat: number; lng: number };
    };

    if (!sessionId || !rawToken?.trim()) {
      throw new AppError('invalid-argument', 'sessionId and QR token are required.');
    }

    const sessionSnap = await db.collection('quizSessions').doc(sessionId).get();
    if (!sessionSnap.exists) throw new AppError('not-found', 'Examination session does not exist.');
    const session = sessionSnap.data() as QuizSessionDoc;
    if (session.status !== 'active') {
      throw new AppError('failed-precondition', `Session is "${session.status}".`);
    }

    const [classSnap, quizSnap] = await Promise.all([
      db.collection('classrooms').doc(session.classroomId).get(),
      db.collection('quizzes').doc(session.quizId).get(),
    ]);
    if (!classSnap.exists || !quizSnap.exists) {
      throw new AppError('not-found', 'Classroom or quiz configuration missing.');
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
      throw new AppError('permission-denied', 'You are not enrolled in this classroom.');
    }

    if (session.liveChallengeCode) {
      if (
        !liveChallengeCode ||
        liveChallengeCode.trim().toUpperCase() !== session.liveChallengeCode.trim().toUpperCase()
      ) {
        throw new AppError('permission-denied', 'Live classroom verification code does not match.');
      }
    }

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
          description: 'GPS location unavailable during check-in.',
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
            description: `Check-in GPS distance (${Math.round(dist)}m) exceeded radius.`,
            metadata: { distanceMeters: Math.round(dist) },
          });
        }
      }
    }

    const attemptId = `${sessionId}_${actor.uid}`;
    const attemptRef = db.collection('quizAttempts').doc(attemptId);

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
      throw new AppError('permission-denied', 'Invalid or revoked QR code.');
    }

    if (unassignedSetsSnap.empty) {
      throw new AppError('resource-exhausted', 'No unassigned quiz sets remain.');
    }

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

        let chosenSetSnap: FirebaseFirestore.DocumentSnapshot | null = null;
        for (const cand of candidateDocs) {
          const s = await tx.get(cand.ref);
          if (s.exists && s.data()?.assignedToStudentId === null) {
            chosenSetSnap = s;
            break;
          }
        }
        if (!chosenSetSnap) throw new Error('NO_SET_AVAILABLE');

        const chosenSet = chosenSetSnap.data() as QuizSetDoc;
        assignedSetId = chosenSet.id;
        assignedSetNumber = chosenSet.setNumber;

        const nowMs = Date.now();
        const expiresMs = nowMs + quiz.durationMinutes * 60 * 1000;
        const nowTs = Timestamp.fromMillis(nowMs);
        const expiresTs = Timestamp.fromMillis(expiresMs);
        const totalMarks = chosenSet.orderedItems.reduce((sum, item) => sum + item.marks, 0);

        tx.update(chosenSetSnap.ref, { assignedToStudentId: actor.uid });
        tx.update(matchingTokenDoc.ref, { redemptionCount: FieldValue.increment(1) });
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
        throw new AppError('already-exists', 'You have already verified and started this session.');
      }
      if (msg === 'TOKEN_REVOKED') throw new AppError('permission-denied', 'QR code revoked.');
      if (msg === 'TOKEN_EXPIRED') throw new AppError('deadline-exceeded', 'QR code expired.');
      if (msg === 'NO_SET_AVAILABLE') throw new AppError('resource-exhausted', 'No sets left.');
      throw err;
    }

    return { attemptId, assignedSetNumber, questionCount: quiz.questionsPerStudent };
  },

  async unlockCurrentQuestion(req) {
    const actor = await requireRole(req, ['student']);
    const { attemptId, unlockTelemetry } = (req.body || {}) as {
      attemptId?: string;
      unlockTelemetry?: {
        mode: 'sensor' | 'accessibility_fallback';
        measuredBetaDeg?: number;
        holdDurationMs?: number;
      };
    };

    if (!attemptId) throw new AppError('invalid-argument', 'attemptId is required.');
    const attemptRef = db.collection('quizAttempts').doc(attemptId);
    const attemptSnap = await attemptRef.get();
    if (!attemptSnap.exists) throw new AppError('not-found', 'Quiz attempt not found.');
    const attempt = attemptSnap.data() as QuizAttemptDoc;
    if (attempt.studentId !== actor.uid) throw new AppError('permission-denied', 'Forbidden.');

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
      throw new AppError('failed-precondition', 'Session is currently paused by faculty.');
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
      throw new AppError('deadline-exceeded', 'Your exam timer has expired.');
    }

    if (unlockTelemetry?.mode === 'accessibility_fallback') {
      if (!quiz.unlockConfig.allowAccessibilityFallback && !actor.userDoc.accessibilityAccommodation) {
        throw new AppError('permission-denied', 'Accessibility fallback is not enabled.');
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
    const orderedItems = secretSnap.data()!.orderedItems as GeneratedQuizSetItem[];
    const currentItem = orderedItems[idx];

    const qSnap = await db.collection('quizQuestions').doc(currentItem.questionId).get();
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
    if (attempt.status === 'verified') batch.update(attemptRef, { status: 'in_progress' });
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
  },

  async submitQuestionAction(req) {
    const actor = await requireRole(req, ['student']);
    const { attemptId, questionIndex, action, selectedOptionIndex } = (req.body || {}) as {
      attemptId?: string;
      questionIndex?: number;
      action?: 'answer' | 'skip';
      selectedOptionIndex?: number;
    };

    if (!attemptId || !Number.isInteger(questionIndex) || !['answer', 'skip'].includes(action || '')) {
      throw new AppError('invalid-argument', 'attemptId, questionIndex, and action are required.');
    }

    const attemptRef = db.collection('quizAttempts').doc(attemptId);
    const attemptSnap = await attemptRef.get();
    if (!attemptSnap.exists) throw new AppError('not-found', 'Attempt not found.');
    const attempt = attemptSnap.data() as QuizAttemptDoc;

    if (attempt.studentId !== actor.uid) throw new AppError('permission-denied', 'Forbidden.');
    if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) {
      throw new AppError('failed-precondition', 'Attempt has already ended.');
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
        description: `Student attempted out-of-order action on Q${questionIndex! + 1}.`,
      });
      throw new AppError('failed-precondition', 'Cannot navigate backwards.');
    }

    const quizSnap = await db.collection('quizzes').doc(attempt.quizId).get();
    const quiz = quizSnap.data() as QuizDoc;
    if (Date.now() > attempt.expiresAt.toMillis() + 5000) {
      if (quiz.autoSubmitOnExpiry) {
        await finalizeAttemptInternal(attemptId, 'auto_submitted');
        return { finished: true, status: 'auto_submitted' };
      }
      throw new AppError('deadline-exceeded', 'Quiz time expired.');
    }

    const aqRef = db.collection('attemptQuestions').doc(`${attemptId}_q_${questionIndex}`);
    const aqSnap = await aqRef.get();
    if (!aqSnap.exists) throw new AppError('failed-precondition', 'Question not unlocked.');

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
        throw new AppError('invalid-argument', 'Select a valid answer option.');
      }
      chosenIdx = selectedOptionIndex!;
      isCorrect = chosenIdx === item.correctShuffledIndex;
      marksAwarded = isCorrect ? item.marks : 0;
    }

    const ansRef = db.collection('answers').doc(`${attemptId}_q_${questionIndex}`);
    await db.runTransaction(async (tx) => {
      const freshAttempt = await tx.get(attemptRef);
      const freshData = freshAttempt.data() as QuizAttemptDoc;
      if (freshData.currentQuestionIndex !== questionIndex) throw new Error('CONCURRENT_SUBMISSION');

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
      tx.update(aqRef, { action, selectedOptionIndex: chosenIdx, answeredAt: FieldValue.serverTimestamp() });
      tx.update(attemptRef, {
        currentQuestionIndex: questionIndex! + 1,
        answeredCount: action === 'answer' ? FieldValue.increment(1) : freshData.answeredCount,
        skippedCount: action === 'skip' ? FieldValue.increment(1) : freshData.skippedCount,
      });
    });

    if (questionIndex! + 1 >= attempt.questionCount) {
      await finalizeAttemptInternal(attemptId, 'submitted');
      return { finished: true, status: 'submitted', nextQuestionIndex: questionIndex! + 1 };
    }
    return { finished: false, nextQuestionIndex: questionIndex! + 1 };
  },

  async finalizeAttempt(req) {
    const actor = await requireRole(req, ['student']);
    const { attemptId, reason } = (req.body || {}) as {
      attemptId?: string;
      reason?: 'manual' | 'timer_expired';
    };
    if (!attemptId) throw new AppError('invalid-argument', 'attemptId is required.');

    const attemptSnap = await db.collection('quizAttempts').doc(attemptId).get();
    if (!attemptSnap.exists) throw new AppError('not-found', 'Attempt not found.');
    const attempt = attemptSnap.data() as QuizAttemptDoc;
    if (attempt.studentId !== actor.uid) throw new AppError('permission-denied', 'Forbidden.');

    const targetStatus = reason === 'timer_expired' ? 'auto_submitted' : 'submitted';
    await finalizeAttemptInternal(attemptId, targetStatus);
    return { ok: true, status: targetStatus };
  },

  async logStudentIncident(req) {
    const actor = await requireRole(req, ['student']);
    const { attemptId, type, description, metadata } = (req.body || {}) as {
      attemptId?: string;
      type?: IncidentType;
      description?: string;
      metadata?: Record<string, unknown>;
    };
    if (!attemptId || !type) throw new AppError('invalid-argument', 'attemptId and type are required.');

    const allowedTypes: IncidentType[] = [
      'visibility_hidden',
      'window_blur',
      'fullscreen_exit',
      'network_disconnect',
      'sensor_permission_denied',
      'sensor_unavailable',
      'accessibility_fallback_used',
    ];
    if (!allowedTypes.includes(type)) throw new AppError('invalid-argument', 'Unsupported incident type.');

    const attemptSnap = await db.collection('quizAttempts').doc(attemptId).get();
    if (!attemptSnap.exists) throw new AppError('not-found', 'Attempt not found.');
    const attempt = attemptSnap.data() as QuizAttemptDoc;
    if (attempt.studentId !== actor.uid) throw new AppError('permission-denied', 'Forbidden.');
    if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) return { logged: false };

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
  },
};
