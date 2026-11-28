import { Request } from 'express';
import { db, FieldValue, Timestamp } from '../config/firebaseAdmin';
import { requireRole } from '../utils/auth';
import { writeAuditLog } from '../utils/audit';
import { generateSecureToken, hashQrToken } from '../utils/crypto';
import { AppError } from '../utils/errors';
import { EngineQuestionInput, generateValidatedQuizSets } from '../utils/quizEngine';
import {
  DifficultyDistribution,
  DifficultyLevel,
  QuestionDoc,
  QuizDoc,
  QuizSessionDoc,
  SessionStatus,
  UnlockConfig,
} from '../types/models';

async function assertFacultyOwnsClassroom(facultyId: string, role: string, classroomId: string) {
  const classSnap = await db.collection('classrooms').doc(classroomId).get();
  if (!classSnap.exists) throw new AppError('not-found', 'Classroom not found.');
  const classroom = classSnap.data()!;
  if (role !== 'admin' && !(classroom.facultyIds || []).includes(facultyId)) {
    throw new AppError('permission-denied', 'You are not assigned to this classroom.');
  }
  return classroom;
}

export async function finalizeAttemptInternal(
  attemptId: string,
  targetStatus: 'submitted' | 'auto_submitted'
) {
  const attemptRef = db.collection('quizAttempts').doc(attemptId);
  const attemptSnap = await attemptRef.get();
  if (!attemptSnap.exists) return null;

  const attempt = attemptSnap.data()!;
  if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) {
    const existingResult = await db.collection('results').doc(attemptId).get();
    return existingResult.exists ? existingResult.data() : null;
  }

  const [secretSnap, answersSnap, quizSnap] = await Promise.all([
    db.collection('attemptSecrets').doc(attemptId).get(),
    db.collection('answers').where('attemptId', '==', attemptId).get(),
    db.collection('quizzes').doc(attempt.quizId).get(),
  ]);

  const secret = secretSnap.data()!;
  const orderedItems = (secret?.orderedItems || []) as Array<{
    questionId: string;
    optionOrder: number[];
    correctShuffledIndex: number;
    marks: number;
  }>;

  const answerMap = new Map<number, FirebaseFirestore.DocumentData>();
  answersSnap.forEach((doc) => {
    const d = doc.data();
    answerMap.set(d.questionIndex, d);
  });

  let obtainedScore = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let skippedCount = 0;

  const breakdown = orderedItems.map((item, idx) => {
    const ans = answerMap.get(idx);
    if (!ans || ans.action === 'skip') {
      skippedCount++;
      return {
        questionIndex: idx,
        questionId: item.questionId,
        action: 'skip',
        selectedOptionIndex: null,
        correctShuffledIndex: item.correctShuffledIndex,
        isCorrect: false,
        marksAwarded: 0,
        maxMarks: item.marks,
      };
    }
    if (ans.isCorrect) {
      correctCount++;
      obtainedScore += Number(ans.marksAwarded || 0);
    } else {
      incorrectCount++;
    }
    return {
      questionIndex: idx,
      questionId: item.questionId,
      action: 'answer',
      selectedOptionIndex: ans.selectedOptionIndex ?? null,
      correctShuffledIndex: item.correctShuffledIndex,
      isCorrect: Boolean(ans.isCorrect),
      marksAwarded: Number(ans.marksAwarded || 0),
      maxMarks: item.marks,
    };
  });

  const nowTs = Timestamp.now();
  const startedMs = attempt.startedAt?.toMillis?.() ?? nowTs.toMillis();
  const completionTimeSeconds = Math.max(0, Math.round((nowTs.toMillis() - startedMs) / 1000));
  const totalMarks = Number(attempt.totalMarks || orderedItems.reduce((s, i) => s + i.marks, 0));
  const percentage = totalMarks > 0 ? Math.round((obtainedScore / totalMarks) * 10000) / 100 : 0;
  const resultPublished = Boolean(quizSnap.data()?.resultsPublished);

  const resultPayload = {
    id: attemptId,
    attemptId,
    studentId: attempt.studentId,
    studentName: attempt.studentName,
    studentRegistrationNumber: attempt.studentRegistrationNumber,
    sessionId: attempt.sessionId,
    quizId: attempt.quizId,
    classroomId: attempt.classroomId,
    facultyId: attempt.facultyId,
    assignedSetId: attempt.assignedSetId,
    assignedSetNumber: attempt.assignedSetNumber,
    totalMarks,
    obtainedScore,
    percentage,
    correctCount,
    incorrectCount,
    skippedCount,
    completionTimeSeconds,
    submittedAt: nowTs,
    resultPublished,
    questionBreakdown: breakdown,
  };

  const batch = db.batch();
  batch.set(db.collection('results').doc(attemptId), resultPayload);
  batch.update(attemptRef, {
    status: targetStatus,
    submittedAt: nowTs,
    finalScore: obtainedScore,
    correctCount,
    incorrectCount,
    skippedCount,
    resultPublished,
  });
  await batch.commit();

  return resultPayload;
}

export const facultyHandlers: Record<string, (req: Request) => Promise<unknown>> = {
  async upsertQuestionBank(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { id, title, classroomId, subject, description } = (req.body || {}) as {
      id?: string;
      title?: string;
      classroomId?: string;
      subject?: string;
      description?: string;
    };
    if (!title?.trim() || !classroomId) {
      throw new AppError('invalid-argument', 'title and classroomId are required.');
    }
    await assertFacultyOwnsClassroom(actor.uid, actor.role, classroomId);

    const ref = id ? db.collection('questionBanks').doc(id) : db.collection('questionBanks').doc();
    const snap = await ref.get();

    if (snap.exists) {
      if (actor.role !== 'admin' && snap.data()?.facultyId !== actor.uid) {
        throw new AppError('permission-denied', 'You do not own this question bank.');
      }
      await ref.update({
        title: title.trim(),
        classroomId,
        subject: subject?.trim() || '',
        description: description?.trim() || '',
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      await ref.set({
        id: ref.id,
        title: title.trim(),
        classroomId,
        facultyId: actor.uid,
        subject: subject?.trim() || '',
        description: description?.trim() || '',
        questionCount: 0,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    return { id: ref.id };
  },

  async upsertQuestion(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { id, bankId, prompt, options, correctOptionIndex, explanation, marks, difficulty, topic } =
      (req.body || {}) as {
        id?: string;
        bankId?: string;
        prompt?: string;
        options?: string[];
        correctOptionIndex?: number;
        explanation?: string;
        marks?: number;
        difficulty?: DifficultyLevel;
        topic?: string;
      };

    if (!bankId || !prompt?.trim() || !Array.isArray(options) || options.length < 4) {
      throw new AppError('invalid-argument', 'bankId, prompt, and at least 4 options are required.');
    }
    const cleanedOptions = options.map((o) => String(o).trim()).filter(Boolean);
    if (cleanedOptions.length < 4) {
      throw new AppError('invalid-argument', 'All options must be non-empty (at least 4).');
    }
    const correctIdx = Number(correctOptionIndex);
    if (!Number.isInteger(correctIdx) || correctIdx < 0 || correctIdx >= cleanedOptions.length) {
      throw new AppError('invalid-argument', 'correctOptionIndex is out of range.');
    }
    const qMarks = Number(marks ?? 1);
    if (!Number.isFinite(qMarks) || qMarks <= 0) {
      throw new AppError('invalid-argument', 'marks must be positive.');
    }
    if (!['easy', 'medium', 'hard'].includes(difficulty || '')) {
      throw new AppError('invalid-argument', 'difficulty must be easy, medium, or hard.');
    }

    const bankRef = db.collection('questionBanks').doc(bankId);
    const bankSnap = await bankRef.get();
    if (!bankSnap.exists) throw new AppError('not-found', 'Question bank not found.');
    if (actor.role !== 'admin' && bankSnap.data()?.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not own this question bank.');
    }

    const qRef = id ? db.collection('quizQuestions').doc(id) : db.collection('quizQuestions').doc();
    const qSnap = await qRef.get();
    const payload = {
      id: qRef.id,
      bankId,
      facultyId: bankSnap.data()!.facultyId,
      prompt: prompt.trim(),
      options: cleanedOptions,
      correctOptionIndex: correctIdx,
      explanation: explanation?.trim() || '',
      marks: qMarks,
      difficulty,
      topic: topic?.trim() || 'General',
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (qSnap.exists) {
      await qRef.update(payload);
    } else {
      const batch = db.batch();
      batch.set(qRef, { ...payload, createdAt: FieldValue.serverTimestamp() });
      batch.update(bankRef, {
        questionCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
    }
    return { id: qRef.id };
  },

  async deleteQuestion(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { questionId } = (req.body || {}) as { questionId?: string };
    if (!questionId) throw new AppError('invalid-argument', 'questionId is required.');

    const qRef = db.collection('quizQuestions').doc(questionId);
    const qSnap = await qRef.get();
    if (!qSnap.exists) throw new AppError('not-found', 'Question not found.');

    const qData = qSnap.data()!;
    if (actor.role !== 'admin' && qData.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not own this question.');
    }

    const batch = db.batch();
    batch.delete(qRef);
    batch.update(db.collection('questionBanks').doc(qData.bankId), {
      questionCount: FieldValue.increment(-1),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { ok: true };
  },

  async bulkImportQuestions(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { bankId, questions } = (req.body || {}) as {
      bankId?: string;
      questions?: Array<{
        prompt: string;
        options: string[];
        correctOptionIndex: number;
        explanation?: string;
        marks?: number;
        difficulty?: DifficultyLevel;
        topic?: string;
      }>;
    };

    if (!bankId || !Array.isArray(questions) || questions.length === 0) {
      throw new AppError('invalid-argument', 'bankId and non-empty questions array are required.');
    }
    if (questions.length > 200) {
      throw new AppError('invalid-argument', 'Maximum 200 questions per bulk import.');
    }

    const bankRef = db.collection('questionBanks').doc(bankId);
    const bankSnap = await bankRef.get();
    if (!bankSnap.exists) throw new AppError('not-found', 'Question bank not found.');
    if (actor.role !== 'admin' && bankSnap.data()?.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not own this question bank.');
    }

    const batch = db.batch();
    let imported = 0;
    for (const q of questions) {
      const cleanedOptions = (q.options || []).map((o) => String(o).trim()).filter(Boolean);
      if (
        !q.prompt?.trim() ||
        cleanedOptions.length < 4 ||
        !Number.isInteger(q.correctOptionIndex) ||
        q.correctOptionIndex < 0 ||
        q.correctOptionIndex >= cleanedOptions.length
      ) {
        throw new AppError('invalid-argument', `Invalid question in batch: "${q.prompt || 'empty'}"`);
      }
      const diff: DifficultyLevel = ['easy', 'medium', 'hard'].includes(q.difficulty || '')
        ? (q.difficulty as DifficultyLevel)
        : 'medium';
      const ref = db.collection('quizQuestions').doc();
      batch.set(ref, {
        id: ref.id,
        bankId,
        facultyId: bankSnap.data()!.facultyId,
        prompt: q.prompt.trim(),
        options: cleanedOptions,
        correctOptionIndex: q.correctOptionIndex,
        explanation: q.explanation?.trim() || '',
        marks: Number(q.marks) > 0 ? Number(q.marks) : 1,
        difficulty: diff,
        topic: q.topic?.trim() || 'General',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      imported++;
    }

    batch.update(bankRef, {
      questionCount: FieldValue.increment(imported),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await batch.commit();
    return { imported };
  },

  async getBankQuestionsForFaculty(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { bankId } = (req.body || {}) as { bankId?: string };
    if (!bankId) throw new AppError('invalid-argument', 'bankId is required.');

    const bankSnap = await db.collection('questionBanks').doc(bankId).get();
    if (!bankSnap.exists) throw new AppError('not-found', 'Question bank not found.');
    if (actor.role !== 'admin' && bankSnap.data()?.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not own this question bank.');
    }

    const snap = await db.collection('quizQuestions').where('bankId', '==', bankId).get();
    return { questions: snap.docs.map((d) => d.data() as QuestionDoc) };
  },

  async upsertQuiz(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const {
      id,
      title,
      description,
      classroomId,
      bankId,
      durationMinutes,
      questionsPerStudent,
      difficultyDistribution,
      topicDistribution,
      autoSubmitOnExpiry,
      unlockConfig,
    } = (req.body || {}) as {
      id?: string;
      title?: string;
      description?: string;
      classroomId?: string;
      bankId?: string;
      durationMinutes?: number;
      questionsPerStudent?: number;
      difficultyDistribution?: DifficultyDistribution;
      topicDistribution?: Record<string, number>;
      autoSubmitOnExpiry?: boolean;
      unlockConfig?: Partial<UnlockConfig>;
    };

    if (!title?.trim() || !classroomId || !bankId) {
      throw new AppError('invalid-argument', 'title, classroomId, and bankId are required.');
    }
    await assertFacultyOwnsClassroom(actor.uid, actor.role, classroomId);

    const bankSnap = await db.collection('questionBanks').doc(bankId).get();
    if (!bankSnap.exists) throw new AppError('not-found', 'Question bank not found.');
    if (actor.role !== 'admin' && bankSnap.data()?.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not own this question bank.');
    }

    const dur = Number(durationMinutes);
    const k = Number(questionsPerStudent);
    if (!Number.isFinite(dur) || dur < 1 || dur > 240) {
      throw new AppError('invalid-argument', 'durationMinutes must be between 1 and 240.');
    }
    if (!Number.isInteger(k) || k < 1) {
      throw new AppError('invalid-argument', 'questionsPerStudent must be at least 1.');
    }

    const diff: DifficultyDistribution = {
      easy: Math.max(0, Number(difficultyDistribution?.easy ?? 0)),
      medium: Math.max(0, Number(difficultyDistribution?.medium ?? 0)),
      hard: Math.max(0, Number(difficultyDistribution?.hard ?? 0)),
    };
    const diffSum = diff.easy + diff.medium + diff.hard;
    if (diffSum > 0 && diffSum !== k) {
      throw new AppError('invalid-argument', `Difficulty distribution (${diffSum}) must equal ${k}.`);
    }

    const qSnap = await db.collection('quizQuestions').where('bankId', '==', bankId).get();
    const questions = qSnap.docs.map((d) => d.data() as QuestionDoc);
    if (questions.length < k) {
      throw new AppError('failed-precondition', `Bank has ${questions.length} questions (< ${k}).`);
    }

    const avgMarks = questions.reduce((sum, q) => sum + (q.marks || 1), 0) / questions.length;
    const estimatedTotalMarks = Math.round(avgMarks * k * 100) / 100;

    const settingsSnap = await db.collection('platformSettings').doc('global').get();
    const globalSettings = settingsSnap.exists ? settingsSnap.data()! : {};

    const finalUnlock: UnlockConfig = {
      tiltTargetDeg: Number(unlockConfig?.tiltTargetDeg ?? globalSettings.defaultTiltTargetDeg ?? 25),
      tiltToleranceDeg: Number(
        unlockConfig?.tiltToleranceDeg ?? globalSettings.defaultTiltToleranceDeg ?? 12
      ),
      holdDurationMs: Number(unlockConfig?.holdDurationMs ?? globalSettings.defaultHoldDurationMs ?? 1500),
      allowAccessibilityFallback: Boolean(
        unlockConfig?.allowAccessibilityFallback ?? globalSettings.allowAccessibilityFallback ?? true
      ),
    };

    const ref = id ? db.collection('quizzes').doc(id) : db.collection('quizzes').doc();
    const existing = await ref.get();
    const payload = {
      id: ref.id,
      title: title.trim(),
      description: description?.trim() || '',
      classroomId,
      bankId,
      facultyId: bankSnap.data()!.facultyId,
      durationMinutes: dur,
      questionsPerStudent: k,
      totalMarks: estimatedTotalMarks,
      difficultyDistribution: diff,
      topicDistribution: topicDistribution || {},
      autoSubmitOnExpiry: autoSubmitOnExpiry !== false,
      resultsPublished: existing.exists ? Boolean(existing.data()?.resultsPublished) : false,
      unlockConfig: finalUnlock,
      status: 'ready',
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (existing.exists) await ref.update(payload);
    else await ref.set({ ...payload, createdAt: FieldValue.serverTimestamp() });
    return { id: ref.id };
  },

  async prepareQuizSession(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { quizId, title, minimumSets, startImmediately, requireGpsCheck, gpsCenter, liveChallengeCode } =
      (req.body || {}) as {
        quizId?: string;
        title?: string;
        minimumSets?: number;
        startImmediately?: boolean;
        requireGpsCheck?: boolean;
        gpsCenter?: { lat: number; lng: number; radiusMeters: number };
        liveChallengeCode?: string;
      };

    if (!quizId) throw new AppError('invalid-argument', 'quizId is required.');
    const quizSnap = await db.collection('quizzes').doc(quizId).get();
    if (!quizSnap.exists) throw new AppError('not-found', 'Quiz not found.');
    const quiz = quizSnap.data() as QuizDoc;

    if (actor.role !== 'admin' && quiz.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not own this quiz.');
    }

    const classroom = await assertFacultyOwnsClassroom(actor.uid, actor.role, quiz.classroomId);
    const enrolledStudentCount = (classroom.studentIds as string[] | undefined)?.length ?? 0;

    const qSnap = await db.collection('quizQuestions').where('bankId', '==', quiz.bankId).get();
    const engineInputs: EngineQuestionInput[] = qSnap.docs.map((d) => {
      const data = d.data() as QuestionDoc;
      return {
        id: data.id,
        options: data.options,
        correctOptionIndex: data.correctOptionIndex,
        marks: data.marks,
        difficulty: data.difficulty,
        topic: data.topic,
      };
    });

    const engineResult = generateValidatedQuizSets(engineInputs, {
      questionsPerStudent: quiz.questionsPerStudent,
      enrolledStudentCount,
      minimumSets: Math.max(5, Math.min(20, Number(minimumSets ?? 7))),
      difficultyDistribution: quiz.difficultyDistribution,
      topicDistribution: quiz.topicDistribution,
    });

    if (!engineResult.valid) {
      throw new AppError('failed-precondition', engineResult.error || 'Unable to generate unique sets.');
    }

    const sessionRef = db.collection('quizSessions').doc();
    const sessionStatus: SessionStatus = startImmediately ? 'active' : 'scheduled';
    const actualTotalMarks = engineResult.sets[0]?.totalMarks ?? quiz.totalMarks;
    await db.collection('quizzes').doc(quiz.id).update({ totalMarks: actualTotalMarks });

    const sessionPayload: Record<string, unknown> = {
      id: sessionRef.id,
      quizId: quiz.id,
      classroomId: quiz.classroomId,
      facultyId: quiz.facultyId,
      title: title?.trim() || `${quiz.title} — Live Session`,
      status: sessionStatus,
      generatedSetCount: engineResult.sets.length,
      uniqueSetCapacityValidated: true,
      validationMessage: engineResult.diagnostics.join(' '),
      requireGpsCheck: Boolean(requireGpsCheck),
      liveChallengeCode: liveChallengeCode?.trim() || null,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (requireGpsCheck && gpsCenter) {
      sessionPayload.gpsCenter = {
        lat: Number(gpsCenter.lat),
        lng: Number(gpsCenter.lng),
        radiusMeters: Math.max(20, Number(gpsCenter.radiusMeters || 100)),
      };
    }
    if (startImmediately) sessionPayload.startedAt = FieldValue.serverTimestamp();
    await sessionRef.set(sessionPayload);

    for (let i = 0; i < engineResult.sets.length; i += 400) {
      const chunk = engineResult.sets.slice(i, i + 400);
      const batch = db.batch();
      for (const set of chunk) {
        const setRef = db.collection('quizSets').doc();
        batch.set(setRef, {
          id: setRef.id,
          sessionId: sessionRef.id,
          quizId: quiz.id,
          setNumber: set.setNumber,
          questionIds: set.questionIds,
          orderedItems: set.orderedItems,
          combinationSignature: set.combinationSignature,
          fullSignature: set.fullSignature,
          assignedToStudentId: null,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await writeAuditLog({
      actorId: actor.uid,
      actorRole: actor.role,
      actorEmail: actor.email,
      action: 'prepare_quiz_session',
      targetType: 'quizSession',
      targetId: sessionRef.id,
      details: { quizId: quiz.id, enrolledStudentCount, generatedSetCount: engineResult.sets.length },
    });

    return {
      sessionId: sessionRef.id,
      generatedSetCount: engineResult.sets.length,
      maxPossibleUniqueSets: engineResult.maxPossibleUniqueSets,
      diagnostics: engineResult.diagnostics,
      status: sessionStatus,
    };
  },

  async controlQuizSession(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { sessionId, action } = (req.body || {}) as {
      sessionId?: string;
      action?: 'start' | 'pause' | 'resume' | 'end';
    };
    if (!sessionId || !['start', 'pause', 'resume', 'end'].includes(action || '')) {
      throw new AppError('invalid-argument', 'sessionId and valid action are required.');
    }

    const sessionRef = db.collection('quizSessions').doc(sessionId);
    const sessionSnap = await sessionRef.get();
    if (!sessionSnap.exists) throw new AppError('not-found', 'Quiz session not found.');
    const session = sessionSnap.data() as QuizSessionDoc;
    if (actor.role !== 'admin' && session.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not control this session.');
    }
    if (action === 'start' && !session.uniqueSetCapacityValidated) {
      throw new AppError('failed-precondition', 'Unique quiz sets have not been validated.');
    }

    const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    if (action === 'start' || action === 'resume') {
      updates.status = 'active';
      if (!session.startedAt) updates.startedAt = FieldValue.serverTimestamp();
    } else if (action === 'pause') {
      updates.status = 'paused';
      updates.pausedAt = FieldValue.serverTimestamp();
    } else if (action === 'end') {
      updates.status = 'ended';
      updates.endedAt = FieldValue.serverTimestamp();
    }
    await sessionRef.update(updates);

    if (action === 'end') {
      const tokensSnap = await db
        .collection('qrTokens')
        .where('sessionId', '==', sessionId)
        .where('revoked', '==', false)
        .get();
      const tokenBatch = db.batch();
      tokensSnap.forEach((doc) => tokenBatch.update(doc.ref, { revoked: true }));
      await tokenBatch.commit();

      const openAttempts = await db
        .collection('quizAttempts')
        .where('sessionId', '==', sessionId)
        .where('status', 'in', ['verified', 'in_progress'])
        .get();
      for (const attemptDoc of openAttempts.docs) {
        await finalizeAttemptInternal(attemptDoc.id, 'auto_submitted');
      }
    }

    await writeAuditLog({
      actorId: actor.uid,
      actorRole: actor.role,
      actorEmail: actor.email,
      action: `session_${action}`,
      targetType: 'quizSession',
      targetId: sessionId,
    });
    return { ok: true, status: updates.status };
  },

  async generateSessionQrToken(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { sessionId, ttlSeconds } = (req.body || {}) as { sessionId?: string; ttlSeconds?: number };
    if (!sessionId) throw new AppError('invalid-argument', 'sessionId is required.');

    const sessionRef = db.collection('quizSessions').doc(sessionId);
    const sessionSnap = await sessionRef.get();
    if (!sessionSnap.exists) throw new AppError('not-found', 'Session not found.');
    const session = sessionSnap.data() as QuizSessionDoc;
    if (actor.role !== 'admin' && session.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not control this session.');
    }
    if (session.status !== 'active') {
      throw new AppError('failed-precondition', 'Session must be active to generate a QR code.');
    }

    const settingsSnap = await db.collection('platformSettings').doc('global').get();
    const defaultTtl = settingsSnap.exists ? Number(settingsSnap.data()?.defaultQrTtlSeconds ?? 120) : 120;
    const ttl = Math.max(20, Math.min(3600, Number(ttlSeconds ?? defaultTtl)));

    const existingTokens = await db
      .collection('qrTokens')
      .where('sessionId', '==', sessionId)
      .where('revoked', '==', false)
      .get();
    const batch = db.batch();
    existingTokens.forEach((doc) => batch.update(doc.ref, { revoked: true }));

    const rawToken = generateSecureToken();
    const tokenHash = hashQrToken(rawToken);
    const expiresAtMs = Date.now() + ttl * 1000;
    const tokenRef = db.collection('qrTokens').doc();

    batch.set(tokenRef, {
      id: tokenRef.id,
      sessionId,
      classroomId: session.classroomId,
      quizId: session.quizId,
      facultyId: session.facultyId,
      tokenHash,
      expiresAt: Timestamp.fromMillis(expiresAtMs),
      revoked: false,
      redemptionCount: 0,
      createdAt: FieldValue.serverTimestamp(),
    });
    batch.update(sessionRef, { activeQrTokenId: tokenRef.id, updatedAt: FieldValue.serverTimestamp() });
    await batch.commit();

    return {
      tokenId: tokenRef.id,
      rawToken,
      sessionId,
      classroomId: session.classroomId,
      quizId: session.quizId,
      expiresAtMs,
    };
  },

  async revokeSessionQrToken(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { sessionId } = (req.body || {}) as { sessionId?: string };
    if (!sessionId) throw new AppError('invalid-argument', 'sessionId is required.');

    const sessionSnap = await db.collection('quizSessions').doc(sessionId).get();
    if (!sessionSnap.exists) throw new AppError('not-found', 'Session not found.');
    if (actor.role !== 'admin' && sessionSnap.data()?.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not control this session.');
    }

    const tokensSnap = await db
      .collection('qrTokens')
      .where('sessionId', '==', sessionId)
      .where('revoked', '==', false)
      .get();
    const batch = db.batch();
    tokensSnap.forEach((doc) => batch.update(doc.ref, { revoked: true }));
    batch.update(sessionSnap.ref, { activeQrTokenId: null, updatedAt: FieldValue.serverTimestamp() });
    await batch.commit();
    return { revokedCount: tokensSnap.size };
  },

  async reviewIncident(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { incidentId, reviewNotes, actionTaken } = (req.body || {}) as {
      incidentId?: string;
      reviewNotes?: string;
      actionTaken?: 'none' | 'noted' | 'flagged' | 'invalidated';
    };
    if (!incidentId) throw new AppError('invalid-argument', 'incidentId is required.');

    const incRef = db.collection('incidents').doc(incidentId);
    const incSnap = await incRef.get();
    if (!incSnap.exists) throw new AppError('not-found', 'Incident not found.');
    const inc = incSnap.data()!;
    if (actor.role !== 'admin' && inc.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not have permission to review this incident.');
    }

    const validAction = ['none', 'noted', 'flagged', 'invalidated'].includes(actionTaken || '')
      ? actionTaken!
      : 'noted';
    await incRef.update({
      reviewed: true,
      reviewNotes: reviewNotes?.trim() || '',
      actionTaken: validAction,
      reviewedBy: actor.uid,
      reviewedAt: FieldValue.serverTimestamp(),
    });
    if (validAction === 'invalidated' && inc.attemptId) {
      await db.collection('quizAttempts').doc(inc.attemptId).update({
        status: 'terminated',
        submittedAt: FieldValue.serverTimestamp(),
      });
    }
    return { ok: true };
  },

  async setResultsPublished(req) {
    const actor = await requireRole(req, ['faculty', 'admin']);
    const { quizId, published } = (req.body || {}) as { quizId?: string; published?: boolean };
    if (!quizId || typeof published !== 'boolean') {
      throw new AppError('invalid-argument', 'quizId and boolean published are required.');
    }

    const quizRef = db.collection('quizzes').doc(quizId);
    const quizSnap = await quizRef.get();
    if (!quizSnap.exists) throw new AppError('not-found', 'Quiz not found.');
    if (actor.role !== 'admin' && quizSnap.data()?.facultyId !== actor.uid) {
      throw new AppError('permission-denied', 'You do not own this quiz.');
    }

    await quizRef.update({ resultsPublished: published, updatedAt: FieldValue.serverTimestamp() });
    const [attemptsSnap, resultsSnap] = await Promise.all([
      db.collection('quizAttempts').where('quizId', '==', quizId).get(),
      db.collection('results').where('quizId', '==', quizId).get(),
    ]);
    const batch = db.batch();
    attemptsSnap.forEach((d) => batch.update(d.ref, { resultPublished: published }));
    resultsSnap.forEach((d) => batch.update(d.ref, { resultPublished: published }));
    await batch.commit();
    return { published, updatedResults: resultsSnap.size };
  },
};
