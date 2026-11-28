import {
  createUserWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth';
import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, firebaseApp } from '../config/firebase';
import {
  Classroom,
  DifficultyLevel,
  IncidentType,
  QuestionItem,
  Quiz,
  QuizAttempt,
  QuizSession,
  SessionStatus,
  UnlockedQuestionPayload,
  UserProfile,
  UserRole,
  UserStatus,
} from '../types/models';
import { generateValidatedQuizSets } from '../utils/quizEngine';
import {
  isValidVitStudentEmail,
  parseRegistrationNumber,
} from '../utils/validation';

async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder().encode(input.trim());
  const buf = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateRandomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function haversineDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function getCurrentActor(): Promise<UserProfile> {
  const user = auth?.currentUser;
  if (!user) throw new Error('Authentication is required.');
  const snap = await getDoc(doc(db, 'users', user.uid));
  if (!snap.exists()) throw new Error('User profile not found.');
  const profile = snap.data() as UserProfile;
  if (profile.status !== 'active') throw new Error('Your account has been disabled.');
  return profile;
}

async function writeAuditLog(params: {
  actor: UserProfile;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
}) {
  const ref = doc(collection(db, 'auditLogs'));
  await setDoc(ref, {
    id: ref.id,
    actorId: params.actor.uid,
    actorRole: params.actor.role,
    actorEmail: params.actor.email,
    action: params.action,
    targetType: params.targetType,
    targetId: params.targetId,
    details: params.details ?? {},
    timestamp: serverTimestamp(),
  });
}

async function appendIncident(params: {
  attemptId?: string;
  sessionId: string;
  quizId: string;
  classroomId: string;
  facultyId: string;
  student: UserProfile;
  type: IncidentType;
  severity: 'low' | 'medium' | 'high';
  description: string;
  metadata?: Record<string, unknown>;
}) {
  const incRef = doc(collection(db, 'incidents'));
  const batch = writeBatch(db);
  batch.set(incRef, {
    id: incRef.id,
    attemptId: params.attemptId || null,
    sessionId: params.sessionId,
    quizId: params.quizId,
    classroomId: params.classroomId,
    facultyId: params.facultyId,
    studentId: params.student.uid,
    studentName: params.student.displayName,
    studentRegistrationNumber: params.student.registrationNumber || 'N/A',
    type: params.type,
    severity: params.severity,
    description: params.description,
    metadata: params.metadata ?? {},
    timestamp: serverTimestamp(),
    reviewed: false,
    actionTaken: 'none',
  });
  if (params.attemptId) {
    batch.update(doc(db, 'quizAttempts', params.attemptId), {
      incidentCount: increment(1),
    });
  }
  await batch.commit();
  return incRef.id;
}

/**
 * Grades a submitted/auto-submitted attempt using Faculty-accessible quizSets & answers.
 */
export async function gradeAttemptFromFaculty(attempt: QuizAttempt) {
  const existingResult = await getDoc(doc(db, 'results', attempt.id));
  if (existingResult.exists()) return existingResult.data();

  const [setSnap, answersSnap, quizSnap] = await Promise.all([
    getDoc(doc(db, 'quizSets', attempt.assignedSetId)),
    getDocs(
      query(
        collection(db, 'answers'),
        where('attemptId', '==', attempt.id),
        where('facultyId', '==', attempt.facultyId)
      )
    ),
    getDoc(doc(db, 'quizzes', attempt.quizId)),
  ]);

  if (!setSnap.exists()) return null;
  const setData = setSnap.data() as {
    orderedItems: Array<{
      questionId: string;
      optionOrder: number[];
      correctShuffledIndex: number;
      marks: number;
    }>;
  };

  const answerMap = new Map<number, Record<string, unknown>>();
  answersSnap.forEach((d) => {
    const data = d.data();
    answerMap.set(Number(data.questionIndex), data);
  });

  let obtainedScore = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let skippedCount = 0;

  const breakdown = setData.orderedItems.map((item, idx) => {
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
    const chosen = Number(ans.selectedOptionIndex);
    const isCorrect = chosen === item.correctShuffledIndex;
    const marksAwarded = isCorrect ? item.marks : 0;
    if (isCorrect) {
      correctCount++;
      obtainedScore += marksAwarded;
    } else {
      incorrectCount++;
    }
    return {
      questionIndex: idx,
      questionId: item.questionId,
      action: 'answer',
      selectedOptionIndex: chosen,
      correctShuffledIndex: item.correctShuffledIndex,
      isCorrect,
      marksAwarded,
      maxMarks: item.marks,
    };
  });

  const nowTs = Timestamp.now();
  const startedMs = attempt.startedAt?.toMillis?.() ?? nowTs.toMillis();
  const submittedMs = attempt.submittedAt?.toMillis?.() ?? nowTs.toMillis();
  const completionTimeSeconds = Math.max(0, Math.round((submittedMs - startedMs) / 1000));
  const totalMarks = Number(
    attempt.totalMarks || setData.orderedItems.reduce((s, i) => s + i.marks, 0)
  );
  const percentage = totalMarks > 0 ? Math.round((obtainedScore / totalMarks) * 10000) / 100 : 0;
  const resultPublished = Boolean(quizSnap.data()?.resultsPublished);

  const resultPayload = {
    id: attempt.id,
    attemptId: attempt.id,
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
    submittedAt: attempt.submittedAt || nowTs,
    resultPublished,
    questionBreakdown: breakdown,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'results', attempt.id), resultPayload);
  batch.update(doc(db, 'quizAttempts', attempt.id), {
    finalScore: obtainedScore,
    correctCount,
    incorrectCount,
    skippedCount,
    resultPublished,
  });
  await batch.commit();
  return resultPayload;
}

export const sparkApi = {
  async bootstrapFirstAdmin(data: { email: string; password: string; displayName: string }) {
    if (!firebaseApp) throw new Error('Firebase is not configured.');
    const bootstrapSnap = await getDoc(doc(db, 'platformSettings', 'bootstrap'));
    if (bootstrapSnap.exists()) {
      throw new Error('An administrator account already exists. Sign in instead.');
    }

    const normalizedEmail = data.email.trim().toLowerCase();
    const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, data.password);
    await updateProfile(cred.user, { displayName: data.displayName.trim() });

    const batch = writeBatch(db);
    batch.set(doc(db, 'users', cred.user.uid), {
      uid: cred.user.uid,
      email: normalizedEmail,
      displayName: data.displayName.trim(),
      role: 'admin',
      department: 'Administration',
      status: 'active',
      accessibilityAccommodation: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'platformSettings', 'bootstrap'), {
      initialized: true,
      adminUid: cred.user.uid,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'platformSettings', 'global'), {
      defaultQrTtlSeconds: 120,
      defaultQuizDurationMinutes: 20,
      defaultTiltTargetDeg: 25,
      defaultTiltToleranceDeg: 10,
      defaultHoldDurationMs: 2000,
      allowAccessibilityFallback: true,
      maxSessionDurationMinutes: 180,
      updatedAt: serverTimestamp(),
      updatedBy: cred.user.uid,
    });
    await batch.commit();

    return { uid: cred.user.uid, role: 'admin' as UserRole };
  },

  async recordLoginActivity() {
    const user = auth?.currentUser;
    if (!user) throw new Error('Authentication required.');
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (!snap.exists()) throw new Error('User profile not provisioned.');
    const profile = snap.data() as UserProfile;
    await updateDoc(doc(db, 'users', user.uid), { lastLoginAt: serverTimestamp() });
    return { ok: true, role: profile.role };
  },

  async registerAccount(data: {
    role: 'student' | 'faculty';
    email: string;
    password: string;
    displayName: string;
    registrationNumber?: string;
    department?: string;
  }) {
    if (!firebaseApp) throw new Error('Firebase is not configured.');
    const normalizedEmail = data.email.trim().toLowerCase();
    const trimmedName = data.displayName.trim();
    if (!trimmedName || !normalizedEmail || data.password.length < 8) {
      throw new Error('Name, email, and a password of at least 8 characters are required.');
    }

    let finalRegNo: string | null = null;
    let finalDept = data.department?.trim() || '';

    if (data.role === 'student') {
      if (!isValidVitStudentEmail(normalizedEmail)) {
        throw new Error('Student email must end with @vitstudent.ac.in.');
      }
      const parsed = parseRegistrationNumber(data.registrationNumber || '');
      if (!parsed.valid) {
        throw new Error(
          'Registration number must match format 24MIS0001 (2-digit year + 3-letter department + 4 digits).'
        );
      }
      finalRegNo = parsed.normalized;
      if (!finalDept) finalDept = parsed.department || '';
    } else if (!finalDept) {
      throw new Error('Department is required for faculty registration.');
    }

    const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, data.password);
    await updateProfile(cred.user, { displayName: trimmedName });

    await setDoc(doc(db, 'users', cred.user.uid), {
      uid: cred.user.uid,
      email: normalizedEmail,
      displayName: trimmedName,
      role: data.role,
      registrationNumber: finalRegNo,
      department: finalDept,
      status: 'active',
      accessibilityAccommodation: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return { uid: cred.user.uid, role: data.role };
  },

  async updateUserAccount(data: {
    uid: string;
    status?: UserStatus;
    accessibilityAccommodation?: boolean;
  }) {
    const actor = await getCurrentActor();
    if (actor.role !== 'admin') throw new Error('Admin access required.');
    if (data.uid === actor.uid && data.status === 'disabled') {
      throw new Error('You cannot disable your own admin account.');
    }

    const ref = doc(db, 'users', data.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('User not found.');
    const existing = snap.data() as UserProfile;

    const nextStatus = data.status ?? existing.status;

    await updateDoc(ref, {
      status: nextStatus,
      accessibilityAccommodation:
        data.accessibilityAccommodation !== undefined
          ? Boolean(data.accessibilityAccommodation)
          : Boolean(existing.accessibilityAccommodation),
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog({
      actor,
      action: 'update_user_access',
      targetType: 'user',
      targetId: data.uid,
      details: { nextStatus },
    });

    return { uid: data.uid, role: existing.role, status: nextStatus };
  },

  async upsertClassroom(data: {
    id?: string;
    name: string;
    code: string;
    department?: string;
    semester?: string;
    maxCapacity?: number;
    status?: 'active' | 'archived';
  }) {
    const actor = await getCurrentActor();
    if (actor.role !== 'admin') throw new Error('Admin access required.');
    const ref = data.id ? doc(db, 'classrooms', data.id) : doc(collection(db, 'classrooms'));

    if (data.id) {
      await updateDoc(ref, {
        name: data.name.trim(),
        code: data.code.trim().toUpperCase(),
        department: data.department?.trim() || '',
        semester: data.semester?.trim() || '',
        maxCapacity: Number(data.maxCapacity ?? 70),
        status: data.status === 'archived' ? 'archived' : 'active',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: ref.id,
        name: data.name.trim(),
        code: data.code.trim().toUpperCase(),
        department: data.department?.trim() || '',
        semester: data.semester?.trim() || '',
        facultyIds: [],
        studentIds: [],
        maxCapacity: Number(data.maxCapacity ?? 80),
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return { id: ref.id };
  },

  async assignFacultyToClassroom(data: {
    classroomId: string;
    facultyId: string;
    action: 'assign' | 'revoke';
  }) {
    const actor = await getCurrentActor();
    if (actor.role !== 'admin') throw new Error('Admin access required.');
    const assignmentId = `${data.classroomId}_${data.facultyId}`;
    const batch = writeBatch(db);
    batch.update(doc(db, 'classrooms', data.classroomId), {
      facultyIds:
        data.action === 'assign' ? arrayUnion(data.facultyId) : arrayRemove(data.facultyId),
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'facultyAssignments', assignmentId),
      {
        id: assignmentId,
        classroomId: data.classroomId,
        facultyId: data.facultyId,
        assignedBy: actor.uid,
        status: data.action === 'assign' ? 'active' : 'revoked',
        assignedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await batch.commit();
    return { ok: true };
  },

  async enrollStudentsInClassroom(data: {
    classroomId: string;
    studentIds: string[];
    mode?: 'add' | 'remove' | 'replace';
  }) {
    const actor = await getCurrentActor();
    if (actor.role !== 'admin' && actor.role !== 'faculty') {
      throw new Error('Admin or Faculty access required.');
    }
    const classRef = doc(db, 'classrooms', data.classroomId);
    const snap = await getDoc(classRef);
    if (!snap.exists()) throw new Error('Classroom not found.');
    const cls = snap.data() as Classroom;
    if (actor.role === 'faculty' && !(cls.facultyIds || []).includes(actor.uid)) {
      throw new Error('You are not assigned to this classroom.');
    }
    const unique = Array.from(new Set(data.studentIds.filter(Boolean)));
    const existing = cls.studentIds || [];

    let nextIds: string[];
    if (data.mode === 'replace') nextIds = unique;
    else if (data.mode === 'remove') {
      const rm = new Set(unique);
      nextIds = existing.filter((id) => !rm.has(id));
    } else {
      nextIds = Array.from(new Set([...existing, ...unique]));
    }

    if (nextIds.length > (cls.maxCapacity || 1000)) {
      throw new Error(`Enrollment (${nextIds.length}) exceeds capacity (${cls.maxCapacity}).`);
    }
    await updateDoc(classRef, { studentIds: nextIds, updatedAt: serverTimestamp() });
    return { totalEnrolled: nextIds.length };
  },

  async updatePlatformSettings(data: {
    defaultQrTtlSeconds: number;
    defaultQuizDurationMinutes?: number;
    defaultTiltTargetDeg: number;
    defaultTiltToleranceDeg: number;
    defaultHoldDurationMs: number;
    allowAccessibilityFallback: boolean;
    maxSessionDurationMinutes: number;
  }) {
    const actor = await getCurrentActor();
    if (actor.role !== 'admin') throw new Error('Admin access required.');
    await setDoc(
      doc(db, 'platformSettings', 'global'),
      {
        ...data,
        updatedAt: serverTimestamp(),
        updatedBy: actor.uid,
      },
      { merge: true }
    );
    return { ok: true };
  },

  async adminTerminateSession(data: { sessionId: string; reason?: string }) {
    const actor = await getCurrentActor();
    if (actor.role !== 'admin') throw new Error('Admin access required.');
    const batch = writeBatch(db);
    batch.update(doc(db, 'quizSessions', data.sessionId), {
      status: 'ended',
      endedAt: Timestamp.now(),
      updatedAt: serverTimestamp(),
    });
    const tokensSnap = await getDocs(
      query(
        collection(db, 'qrTokens'),
        where('sessionId', '==', data.sessionId),
        where('revoked', '==', false)
      )
    );
    tokensSnap.forEach((d) => batch.update(d.ref, { revoked: true }));
    const openAttempts = await getDocs(
      query(
        collection(db, 'quizAttempts'),
        where('sessionId', '==', data.sessionId),
        where('status', 'in', ['verified', 'in_progress'])
      )
    );
    openAttempts.forEach((d) =>
      batch.update(d.ref, { status: 'terminated', submittedAt: Timestamp.now() })
    );
    await batch.commit();
    return { terminatedAttempts: openAttempts.size };
  },

  async upsertQuestionBank(data: {
    id?: string;
    title: string;
    classroomId: string;
    subject?: string;
    description?: string;
  }) {
    const actor = await getCurrentActor();
    const ref = data.id ? doc(db, 'questionBanks', data.id) : doc(collection(db, 'questionBanks'));
    if (data.id) {
      await updateDoc(ref, {
        title: data.title.trim(),
        classroomId: data.classroomId,
        subject: data.subject?.trim() || '',
        description: data.description?.trim() || '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: ref.id,
        title: data.title.trim(),
        classroomId: data.classroomId,
        facultyId: actor.uid,
        subject: data.subject?.trim() || '',
        description: data.description?.trim() || '',
        questionCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return { id: ref.id };
  },

  async upsertQuestion(data: {
    id?: string;
    bankId: string;
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    explanation?: string;
    marks: number;
    difficulty: DifficultyLevel;
    topic: string;
  }) {
    const actor = await getCurrentActor();
    const cleanedOptions = data.options.map((o) => o.trim()).filter(Boolean);
    if (cleanedOptions.length < 4) throw new Error('At least 4 non-empty options are required.');

    const qRef = data.id ? doc(db, 'quizQuestions', data.id) : doc(collection(db, 'quizQuestions'));
    const bankSnap = await getDoc(doc(db, 'questionBanks', data.bankId));
    if (!bankSnap.exists()) throw new Error('Question bank not found.');

    const payload = {
      id: qRef.id,
      bankId: data.bankId,
      facultyId: bankSnap.data().facultyId || actor.uid,
      prompt: data.prompt.trim(),
      options: cleanedOptions,
      correctOptionIndex: Number(data.correctOptionIndex),
      explanation: data.explanation?.trim() || '',
      marks: Number(data.marks),
      difficulty: data.difficulty,
      topic: data.topic.trim() || 'General',
      updatedAt: serverTimestamp(),
    };

    if (data.id) {
      await updateDoc(qRef, payload);
    } else {
      const batch = writeBatch(db);
      batch.set(qRef, { ...payload, createdAt: serverTimestamp() });
      batch.update(doc(db, 'questionBanks', data.bankId), {
        questionCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }
    return { id: qRef.id };
  },

  async deleteQuestion(data: { questionId: string }) {
    const qRef = doc(db, 'quizQuestions', data.questionId);
    const snap = await getDoc(qRef);
    if (!snap.exists()) throw new Error('Question not found.');
    const bankId = snap.data().bankId as string;
    const batch = writeBatch(db);
    batch.delete(qRef);
    batch.update(doc(db, 'questionBanks', bankId), {
      questionCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true };
  },

  async bulkImportQuestions(data: {
    bankId: string;
    questions: Array<{
      prompt: string;
      options: string[];
      correctOptionIndex: number;
      explanation?: string;
      marks?: number;
      difficulty?: DifficultyLevel;
      topic?: string;
    }>;
  }) {
    const actor = await getCurrentActor();
    const bankSnap = await getDoc(doc(db, 'questionBanks', data.bankId));
    if (!bankSnap.exists()) throw new Error('Question bank not found.');
    const batch = writeBatch(db);
    let imported = 0;

    for (const q of data.questions) {
      const cleaned = (q.options || []).map((o) => String(o).trim()).filter(Boolean);
      if (cleaned.length < 4 || !q.prompt?.trim()) {
        throw new Error(`Invalid question "${q.prompt || 'empty'}"`);
      }
      const ref = doc(collection(db, 'quizQuestions'));
      batch.set(ref, {
        id: ref.id,
        bankId: data.bankId,
        facultyId: bankSnap.data().facultyId || actor.uid,
        prompt: q.prompt.trim(),
        options: cleaned,
        correctOptionIndex: Number(q.correctOptionIndex),
        explanation: q.explanation?.trim() || '',
        marks: Number(q.marks) > 0 ? Number(q.marks) : 1,
        difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty || '')
          ? q.difficulty
          : 'medium',
        topic: q.topic?.trim() || 'General',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      imported++;
    }

    batch.update(doc(db, 'questionBanks', data.bankId), {
      questionCount: increment(imported),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { imported };
  },

  async getBankQuestionsForFaculty(data: { bankId: string }) {
    const actor = await getCurrentActor();
    const q =
      actor.role === 'admin'
        ? query(collection(db, 'quizQuestions'), where('bankId', '==', data.bankId))
        : query(
            collection(db, 'quizQuestions'),
            where('bankId', '==', data.bankId),
            where('facultyId', '==', actor.uid)
          );
    const snap = await getDocs(q);
    return { questions: snap.docs.map((d) => d.data() as QuestionItem) };
  },

  async clearQuestionBank(data: { bankId: string }) {
    const actor = await getCurrentActor();
    const q =
      actor.role === 'admin'
        ? query(collection(db, 'quizQuestions'), where('bankId', '==', data.bankId))
        : query(
            collection(db, 'quizQuestions'),
            where('bankId', '==', data.bankId),
            where('facultyId', '==', actor.uid)
          );
    const snap = await getDocs(q);
    for (let i = 0; i < snap.docs.length; i += 400) {
      const b = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
      await b.commit();
    }
    await updateDoc(doc(db, 'questionBanks', data.bankId), {
      questionCount: 0,
      updatedAt: serverTimestamp(),
    });
    return { deleted: snap.size };
  },

  async upsertQuiz(data: {
    id?: string;
    title: string;
    description?: string;
    classroomId: string;
    bankId: string;
    durationMinutes: number;
    questionsPerStudent: number;
    difficultyDistribution: { easy: number; medium: number; hard: number };
    topicDistribution?: Record<string, number>;
    autoSubmitOnExpiry: boolean;
    eligibilityMode?: 'classroom' | 'selected';
    eligibleStudentIds?: string[];
    unlockConfig: {
      tiltTargetDeg: number;
      tiltToleranceDeg: number;
      holdDurationMs: number;
      allowAccessibilityFallback: boolean;
    };
  }) {
    const actor = await getCurrentActor();
    const qQuery =
      actor.role === 'admin'
        ? query(collection(db, 'quizQuestions'), where('bankId', '==', data.bankId))
        : query(
            collection(db, 'quizQuestions'),
            where('bankId', '==', data.bankId),
            where('facultyId', '==', actor.uid)
          );
    const qSnap = await getDocs(qQuery);
    const questions = qSnap.docs.map((d) => d.data() as QuestionItem);
    if (questions.length < data.questionsPerStudent) {
      throw new Error(`Bank has ${questions.length} questions, fewer than ${data.questionsPerStudent}.`);
    }
    const avgMarks = questions.reduce((s, q) => s + (q.marks || 1), 0) / questions.length;
    const totalMarks = Math.round(avgMarks * data.questionsPerStudent * 100) / 100;

    const eligibilityMode = data.eligibilityMode === 'selected' ? 'selected' : 'classroom';
    const eligibleStudentIds = Array.from(new Set((data.eligibleStudentIds || []).filter(Boolean)));
    if (eligibilityMode === 'selected' && eligibleStudentIds.length === 0) {
      throw new Error('Select at least one eligible student for this quiz.');
    }

    const ref = data.id ? doc(db, 'quizzes', data.id) : doc(collection(db, 'quizzes'));
    const existing = data.id ? await getDoc(ref) : null;
    const payload = {
      id: ref.id,
      title: data.title.trim(),
      description: data.description?.trim() || '',
      classroomId: data.classroomId,
      bankId: data.bankId,
      facultyId: actor.uid,
      durationMinutes: Number(data.durationMinutes),
      questionsPerStudent: Number(data.questionsPerStudent),
      totalMarks,
      difficultyDistribution: data.difficultyDistribution,
      topicDistribution: data.topicDistribution || {},
      autoSubmitOnExpiry: data.autoSubmitOnExpiry,
      eligibilityMode,
      eligibleStudentIds,
      resultsPublished: existing?.exists() ? Boolean(existing.data().resultsPublished) : false,
      unlockConfig: data.unlockConfig,
      status: 'ready',
      updatedAt: serverTimestamp(),
    };

    if (existing?.exists()) await updateDoc(ref, payload);
    else await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    return { id: ref.id };
  },

  async updateQuizEligibleStudents(data: {
    quizId: string;
    eligibilityMode: 'classroom' | 'selected';
    eligibleStudentIds: string[];
  }) {
    const actor = await getCurrentActor();
    const quizSnap = await getDoc(doc(db, 'quizzes', data.quizId));
    if (!quizSnap.exists()) throw new Error('Quiz not found.');
    const quiz = quizSnap.data() as Quiz;

    let resolvedIds = Array.from(new Set(data.eligibleStudentIds.filter(Boolean)));
    if (data.eligibilityMode === 'selected' && resolvedIds.length === 0) {
      throw new Error('Select at least one student when using selected-students mode.');
    }
    if (data.eligibilityMode === 'classroom') {
      const clsSnap = await getDoc(doc(db, 'classrooms', quiz.classroomId));
      resolvedIds = clsSnap.exists() ? ((clsSnap.data() as Classroom).studentIds || []) : [];
    }

    await updateDoc(doc(db, 'quizzes', data.quizId), {
      eligibilityMode: data.eligibilityMode,
      eligibleStudentIds: resolvedIds,
      updatedAt: serverTimestamp(),
    });

    // Sync any non-ended sessions, slots, and active QR tokens for this quiz
    const sessSnap = await getDocs(
      query(
        collection(db, 'quizSessions'),
        where('quizId', '==', data.quizId),
        where('facultyId', '==', quiz.facultyId || actor.uid)
      )
    );
    const batch = writeBatch(db);
    for (const sDoc of sessSnap.docs) {
      if (sDoc.data().status === 'ended') continue;
      batch.update(sDoc.ref, {
        eligibilityMode: data.eligibilityMode,
        eligibleStudentIds: resolvedIds,
        updatedAt: serverTimestamp(),
      });
      const [slotsSnap, tokensSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'quizSetSlots'),
            where('sessionId', '==', sDoc.id),
            where('facultyId', '==', quiz.facultyId || actor.uid)
          )
        ),
        getDocs(
          query(
            collection(db, 'qrTokens'),
            where('sessionId', '==', sDoc.id),
            where('facultyId', '==', quiz.facultyId || actor.uid),
            where('revoked', '==', false)
          )
        ),
      ]);
      slotsSnap.forEach((d) => batch.update(d.ref, { eligibleStudentIds: resolvedIds }));
      tokensSnap.forEach((d) => batch.update(d.ref, { eligibleStudentIds: resolvedIds }));
    }
    await batch.commit();
    return { ok: true, count: resolvedIds.length };
  },

  async prepareQuizSession(data: {
    quizId: string;
    title?: string;
    minimumSets?: number;
    startImmediately?: boolean;
    requireGpsCheck?: boolean;
    gpsCenter?: { lat: number; lng: number; radiusMeters: number };
    liveChallengeCode?: string;
  }) {
    const actor = await getCurrentActor();
    const quizSnap = await getDoc(doc(db, 'quizzes', data.quizId));
    if (!quizSnap.exists()) throw new Error('Quiz not found.');
    const quiz = quizSnap.data() as Quiz;

    const classSnap = await getDoc(doc(db, 'classrooms', quiz.classroomId));
    if (!classSnap.exists()) throw new Error('Classroom not found.');
    const classroom = classSnap.data() as Classroom;
    const eligibilityMode = quiz.eligibilityMode === 'selected' ? 'selected' : 'classroom';
    const eligibleStudentIds =
      eligibilityMode === 'selected'
        ? Array.from(new Set(quiz.eligibleStudentIds || []))
        : Array.from(new Set(classroom.studentIds || []));
    const enrolledStudentCount = eligibleStudentIds.length;

    const qQuery =
      actor.role === 'admin'
        ? query(collection(db, 'quizQuestions'), where('bankId', '==', quiz.bankId))
        : query(
            collection(db, 'quizQuestions'),
            where('bankId', '==', quiz.bankId),
            where('facultyId', '==', quiz.facultyId || actor.uid)
          );
    const qSnap = await getDocs(qQuery);
    const engineInputs = qSnap.docs.map((d) => d.data() as QuestionItem);

    const engineResult = generateValidatedQuizSets(engineInputs, {
      questionsPerStudent: quiz.questionsPerStudent,
      enrolledStudentCount,
      minimumSets: Math.max(5, Math.min(20, Number(data.minimumSets ?? 7))),
      difficultyDistribution: quiz.difficultyDistribution,
      topicDistribution: quiz.topicDistribution,
    });

    if (!engineResult.valid) {
      throw new Error(engineResult.error || 'Unable to generate unique quiz sets.');
    }

    const sessionRef = doc(collection(db, 'quizSessions'));
    const status: SessionStatus = data.startImmediately ? 'active' : 'scheduled';
    const actualTotalMarks = engineResult.sets[0]?.totalMarks ?? quiz.totalMarks;
    await updateDoc(doc(db, 'quizzes', quiz.id), { totalMarks: actualTotalMarks });

    const sessionPayload: Record<string, unknown> = {
      id: sessionRef.id,
      quizId: quiz.id,
      classroomId: quiz.classroomId,
      facultyId: quiz.facultyId || actor.uid,
      title: data.title?.trim() || `${quiz.title} — Live Session`,
      status,
      eligibilityMode,
      eligibleStudentIds,
      generatedSetCount: engineResult.sets.length,
      uniqueSetCapacityValidated: true,
      validationMessage: engineResult.diagnostics.join(' '),
      requireGpsCheck: Boolean(data.requireGpsCheck),
      liveChallengeCode: data.liveChallengeCode?.trim() || null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (data.requireGpsCheck && data.gpsCenter) {
      sessionPayload.gpsCenter = data.gpsCenter;
    }
    if (data.startImmediately) sessionPayload.startedAt = serverTimestamp();
    await setDoc(sessionRef, sessionPayload);

    // Write Faculty-only quizSets (with answer keys), student-claimable quizSetSlots, and per-index quizSetItems (no answer keys)
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const set of engineResult.sets) {
      const setRef = doc(collection(db, 'quizSets'));
      ops.push((b) =>
        b.set(setRef, {
          id: setRef.id,
          sessionId: sessionRef.id,
          quizId: quiz.id,
          facultyId: quiz.facultyId || actor.uid,
          setNumber: set.setNumber,
          questionIds: set.questionIds,
          orderedItems: set.orderedItems.map((item) => ({
            questionId: item.questionId,
            optionOrder: item.optionOrder,
            correctShuffledIndex: item.correctShuffledIndex,
            marks: item.marks,
          })),
          combinationSignature: set.combinationSignature,
          fullSignature: set.fullSignature,
          createdAt: serverTimestamp(),
        })
      );
      ops.push((b) =>
        b.set(doc(db, 'quizSetSlots', setRef.id), {
          id: setRef.id,
          sessionId: sessionRef.id,
          quizId: quiz.id,
          classroomId: quiz.classroomId,
          facultyId: quiz.facultyId || actor.uid,
          eligibleStudentIds,
          setNumber: set.setNumber,
          questionCount: set.orderedItems.length,
          totalMarks: set.totalMarks,
          assignedToStudentId: null,
          createdAt: serverTimestamp(),
        })
      );
      set.orderedItems.forEach((item, idx) => {
        ops.push((b) =>
          b.set(doc(db, 'quizSetItems', `${setRef.id}_q_${idx}`), {
            id: `${setRef.id}_q_${idx}`,
            setId: setRef.id,
            sessionId: sessionRef.id,
            facultyId: quiz.facultyId || actor.uid,
            questionIndex: idx,
            prompt: item.prompt,
            options: item.shuffledOptions,
            marks: item.marks,
            difficulty: item.difficulty,
            topic: item.topic,
          })
        );
      });
    }

    for (let i = 0; i < ops.length; i += 400) {
      const b = writeBatch(db);
      ops.slice(i, i + 400).forEach((fn) => fn(b));
      await b.commit();
    }

    return {
      sessionId: sessionRef.id,
      generatedSetCount: engineResult.sets.length,
      maxPossibleUniqueSets: engineResult.maxPossibleUniqueSets,
      diagnostics: engineResult.diagnostics,
      status,
    };
  },

  async controlQuizSession(data: { sessionId: string; action: 'start' | 'pause' | 'resume' | 'end' }) {
    const sessionRef = doc(db, 'quizSessions', data.sessionId);
    const snap = await getDoc(sessionRef);
    if (!snap.exists()) throw new Error('Session not found.');

    const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (data.action === 'start' || data.action === 'resume') {
      updates.status = 'active';
      if (!snap.data().startedAt) updates.startedAt = serverTimestamp();
    } else if (data.action === 'pause') {
      updates.status = 'paused';
      updates.pausedAt = serverTimestamp();
    } else if (data.action === 'end') {
      updates.status = 'ended';
      updates.endedAt = serverTimestamp();
    }
    await updateDoc(sessionRef, updates);

    if (data.action === 'end') {
      const sessionFacultyId = snap.data().facultyId;
      const tokensSnap = await getDocs(
        query(
          collection(db, 'qrTokens'),
          where('sessionId', '==', data.sessionId),
          where('facultyId', '==', sessionFacultyId),
          where('revoked', '==', false)
        )
      );
      const tokenBatch = writeBatch(db);
      tokensSnap.forEach((d) => tokenBatch.update(d.ref, { revoked: true }));
      await tokenBatch.commit();

      const openAttempts = await getDocs(
        query(
          collection(db, 'quizAttempts'),
          where('sessionId', '==', data.sessionId),
          where('facultyId', '==', sessionFacultyId),
          where('status', 'in', ['verified', 'in_progress'])
        )
      );
      for (const aDoc of openAttempts.docs) {
        const aData = aDoc.data() as QuizAttempt;
        await updateDoc(aDoc.ref, { status: 'auto_submitted', submittedAt: Timestamp.now() });
        await gradeAttemptFromFaculty({ ...aData, status: 'auto_submitted' });
      }
    }

    return { ok: true, status: updates.status as SessionStatus };
  },

  async generateSessionQrToken(data: { sessionId: string; ttlSeconds?: number }) {
    const sessionRef = doc(db, 'quizSessions', data.sessionId);
    const sessionSnap = await getDoc(sessionRef);
    if (!sessionSnap.exists()) throw new Error('Session not found.');
    const session = sessionSnap.data() as QuizSession;
    if (session.status !== 'active') throw new Error('Session must be active to generate QR.');

    const settingsSnap = await getDoc(doc(db, 'platformSettings', 'global'));
    const defaultTtl = settingsSnap.exists() ? Number(settingsSnap.data().defaultQrTtlSeconds ?? 120) : 120;
    const ttl = Math.max(20, Math.min(3600, Number(data.ttlSeconds ?? defaultTtl)));

    const existingTokens = await getDocs(
      query(
        collection(db, 'qrTokens'),
        where('sessionId', '==', data.sessionId),
        where('facultyId', '==', session.facultyId),
        where('revoked', '==', false)
      )
    );
    const batch = writeBatch(db);
    existingTokens.forEach((d) => batch.update(d.ref, { revoked: true }));

    const rawToken = generateRandomToken();
    const tokenHash = await sha256Hex(rawToken);
    const expiresAtMs = Date.now() + ttl * 1000;
    const tokenRef = doc(collection(db, 'qrTokens'));

    batch.set(tokenRef, {
      id: tokenRef.id,
      sessionId: data.sessionId,
      classroomId: session.classroomId,
      quizId: session.quizId,
      facultyId: session.facultyId,
      eligibleStudentIds: session.eligibleStudentIds || [],
      tokenHash,
      expiresAt: Timestamp.fromMillis(expiresAtMs),
      revoked: false,
      redemptionCount: 0,
      createdAt: serverTimestamp(),
    });
    batch.update(sessionRef, { activeQrTokenId: tokenRef.id, updatedAt: serverTimestamp() });
    await batch.commit();

    return {
      tokenId: tokenRef.id,
      rawToken,
      sessionId: data.sessionId,
      classroomId: session.classroomId,
      quizId: session.quizId,
      expiresAtMs,
    };
  },

  async revokeSessionQrToken(data: { sessionId: string }) {
    const sessionSnap = await getDoc(doc(db, 'quizSessions', data.sessionId));
    if (!sessionSnap.exists()) throw new Error('Session not found.');
    const session = sessionSnap.data() as QuizSession;
    const tokensSnap = await getDocs(
      query(
        collection(db, 'qrTokens'),
        where('sessionId', '==', data.sessionId),
        where('facultyId', '==', session.facultyId),
        where('revoked', '==', false)
      )
    );
    const batch = writeBatch(db);
    tokensSnap.forEach((d) => batch.update(d.ref, { revoked: true }));
    batch.update(doc(db, 'quizSessions', data.sessionId), {
      activeQrTokenId: null,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { revokedCount: tokensSnap.size };
  },

  async reviewIncident(data: {
    incidentId: string;
    reviewNotes?: string;
    actionTaken: 'none' | 'noted' | 'flagged' | 'invalidated';
  }) {
    const actor = await getCurrentActor();
    const incRef = doc(db, 'incidents', data.incidentId);
    const incSnap = await getDoc(incRef);
    if (!incSnap.exists()) throw new Error('Incident not found.');
    const inc = incSnap.data();

    await updateDoc(incRef, {
      reviewed: true,
      reviewNotes: data.reviewNotes?.trim() || '',
      actionTaken: data.actionTaken,
      reviewedBy: actor.uid,
      reviewedAt: serverTimestamp(),
    });

    if (data.actionTaken === 'invalidated' && inc.attemptId) {
      await updateDoc(doc(db, 'quizAttempts', inc.attemptId), {
        status: 'terminated',
        submittedAt: serverTimestamp(),
      });
    }
    return { ok: true };
  },

  async setResultsPublished(data: { quizId: string; published: boolean }) {
    const actor = await getCurrentActor();
    await updateDoc(doc(db, 'quizzes', data.quizId), {
      resultsPublished: data.published,
      updatedAt: serverTimestamp(),
    });
    const attemptsQ =
      actor.role === 'admin'
        ? query(collection(db, 'quizAttempts'), where('quizId', '==', data.quizId))
        : query(
            collection(db, 'quizAttempts'),
            where('quizId', '==', data.quizId),
            where('facultyId', '==', actor.uid)
          );
    const resultsQ =
      actor.role === 'admin'
        ? query(collection(db, 'results'), where('quizId', '==', data.quizId))
        : query(
            collection(db, 'results'),
            where('quizId', '==', data.quizId),
            where('facultyId', '==', actor.uid)
          );
    const [attemptsSnap, resultsSnap] = await Promise.all([getDocs(attemptsQ), getDocs(resultsQ)]);
    const batch = writeBatch(db);
    attemptsSnap.forEach((d) => batch.update(d.ref, { resultPublished: data.published }));
    resultsSnap.forEach((d) => batch.update(d.ref, { resultPublished: data.published }));
    await batch.commit();
    return { published: data.published, updatedResults: resultsSnap.size };
  },

  async redeemQrAndStartAttempt(data: {
    sessionId: string;
    rawToken: string;
    liveChallengeCode?: string;
    gpsLocation?: { lat: number; lng: number };
  }) {
    const actor = await getCurrentActor();
    if (actor.role !== 'student') throw new Error('Student account required.');

    const sessionSnap = await getDoc(doc(db, 'quizSessions', data.sessionId));
    if (!sessionSnap.exists()) throw new Error('Examination session does not exist.');
    const session = sessionSnap.data() as QuizSession;
    if (session.status !== 'active') throw new Error(`Session is "${session.status}".`);

    const quizSnap = await getDoc(doc(db, 'quizzes', session.quizId));
    if (!quizSnap.exists()) throw new Error('Quiz configuration missing.');
    const quiz = quizSnap.data() as Quiz;

    let isEligible = false;
    if (quiz.eligibilityMode === 'selected') {
      isEligible = (quiz.eligibleStudentIds || []).includes(actor.uid);
    } else {
      const classSnap = await getDoc(doc(db, 'classrooms', session.classroomId));
      if (!classSnap.exists()) throw new Error('Classroom missing.');
      const classroom = classSnap.data() as Classroom;
      isEligible = (classroom.studentIds || []).includes(actor.uid);
    }

    if (!isEligible) {
      throw new Error('You are not selected or enrolled for this quiz.');
    }

    if (session.liveChallengeCode) {
      if (
        !data.liveChallengeCode ||
        data.liveChallengeCode.trim().toUpperCase() !== session.liveChallengeCode.trim().toUpperCase()
      ) {
        throw new Error('Live classroom verification code does not match.');
      }
    }

    if (session.requireGpsCheck && session.gpsCenter) {
      if (!data.gpsLocation) {
        await appendIncident({
          sessionId: data.sessionId,
          quizId: session.quizId,
          classroomId: session.classroomId,
          facultyId: session.facultyId,
          student: actor,
          type: 'gps_outside_radius',
          severity: 'low',
          description: 'GPS location unavailable during check-in.',
        });
      } else {
        const dist = haversineDistanceMeters(
          data.gpsLocation.lat,
          data.gpsLocation.lng,
          session.gpsCenter.lat,
          session.gpsCenter.lng
        );
        if (dist > session.gpsCenter.radiusMeters) {
          await appendIncident({
            sessionId: data.sessionId,
            quizId: session.quizId,
            classroomId: session.classroomId,
            facultyId: session.facultyId,
            student: actor,
            type: 'gps_outside_radius',
            severity: 'medium',
            description: `Check-in GPS distance (${Math.round(dist)}m) exceeded radius.`,
          });
        }
      }
    }

    const submittedHash = await sha256Hex(data.rawToken);
    const activeTokensSnap = await getDocs(
      query(
        collection(db, 'qrTokens'),
        where('sessionId', '==', data.sessionId),
        where('revoked', '==', false),
        where('eligibleStudentIds', 'array-contains', actor.uid)
      )
    );
    const matchingToken = activeTokensSnap.docs.find((d) => d.data().tokenHash === submittedHash);
    if (!matchingToken) {
      throw new Error('Invalid or revoked QR code. Scan the live QR shown by faculty.');
    }

    const unassignedSlots = await getDocs(
      query(
        collection(db, 'quizSetSlots'),
        where('sessionId', '==', data.sessionId),
        where('assignedToStudentId', '==', null),
        where('eligibleStudentIds', 'array-contains', actor.uid)
      )
    );
    if (unassignedSlots.empty) throw new Error('No unassigned quiz sets remain.');

    // Randomize candidate slot order
    const candidates = [...unassignedSlots.docs];
    for (let i = candidates.length - 1; i > 0; i--) {
      const bytes = new Uint32Array(1);
      crypto.getRandomValues(bytes);
      const j = bytes[0] % (i + 1);
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }

    const attemptId = `${data.sessionId}_${actor.uid}`;
    const attemptRef = doc(db, 'quizAttempts', attemptId);
    let assignedSetNumber = 0;

    try {
      await runTransaction(db, async (tx) => {
        const existingAttempt = await tx.get(attemptRef);
        if (existingAttempt.exists()) throw new Error('DUPLICATE_QR_REDEMPTION');

        const tokenSnap = await tx.get(matchingToken.ref);
        if (!tokenSnap.exists() || tokenSnap.data().revoked) throw new Error('TOKEN_REVOKED');
        if (tokenSnap.data().expiresAt.toMillis() < Date.now()) throw new Error('TOKEN_EXPIRED');

        let chosenSlotSnap = null;
        for (const cand of candidates) {
          const s = await tx.get(cand.ref);
          if (s.exists() && s.data().assignedToStudentId === null) {
            chosenSlotSnap = s;
            break;
          }
        }
        if (!chosenSlotSnap) throw new Error('NO_SET_AVAILABLE');

        const slot = chosenSlotSnap.data();
        assignedSetNumber = slot.setNumber;
        const nowMs = Date.now();
        const expiresMs = nowMs + quiz.durationMinutes * 60 * 1000;

        tx.update(chosenSlotSnap.ref, { assignedToStudentId: actor.uid });
        tx.update(matchingToken.ref, { redemptionCount: increment(1) });
        tx.set(attemptRef, {
          id: attemptId,
          studentId: actor.uid,
          studentName: actor.displayName,
          studentRegistrationNumber: actor.registrationNumber || 'N/A',
          sessionId: data.sessionId,
          quizId: session.quizId,
          classroomId: session.classroomId,
          facultyId: session.facultyId,
          assignedSetId: slot.id,
          assignedSetNumber,
          questionCount: slot.questionCount,
          totalMarks: slot.totalMarks,
          currentQuestionIndex: 0,
          answeredCount: 0,
          skippedCount: 0,
          status: 'verified',
          qrVerifiedAt: Timestamp.fromMillis(nowMs),
          startedAt: Timestamp.fromMillis(nowMs),
          expiresAt: Timestamp.fromMillis(expiresMs),
          incidentCount: 0,
          resultPublished: Boolean(quiz.resultsPublished),
        });
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'DUPLICATE_QR_REDEMPTION') {
        await appendIncident({
          attemptId,
          sessionId: data.sessionId,
          quizId: session.quizId,
          classroomId: session.classroomId,
          facultyId: session.facultyId,
          student: actor,
          type: 'duplicate_qr_redemption',
          severity: 'medium',
          description: 'Student attempted to redeem the session QR code more than once.',
        });
        throw new Error('You have already verified and started this quiz session.');
      }
      if (msg === 'TOKEN_REVOKED') throw new Error('This QR code has been revoked.');
      if (msg === 'TOKEN_EXPIRED') throw new Error('This QR code has expired. Scan the new QR.');
      if (msg === 'NO_SET_AVAILABLE') throw new Error('All unique quiz sets have been assigned.');
      throw err;
    }

    return { attemptId, assignedSetNumber, questionCount: quiz.questionsPerStudent };
  },

  async loadCurrentQuestionOptions(data: { attemptId: string }) {
    await getCurrentActor();
    const attemptSnap = await getDoc(doc(db, 'quizAttempts', data.attemptId));
    if (!attemptSnap.exists()) throw new Error('Attempt not found.');
    const attempt = attemptSnap.data() as QuizAttempt;
    if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) {
      return { finished: true as const, status: attempt.status };
    }
    const idx = attempt.currentQuestionIndex;
    const itemSnap = await getDoc(doc(db, 'quizSetItems', `${attempt.assignedSetId}_q_${idx}`));
    if (!itemSnap.exists()) {
      return { finished: false as const, options: [] as string[], marks: 1, difficulty: 'medium' as DifficultyLevel, topic: 'General' };
    }
    const item = itemSnap.data();
    return {
      finished: false as const,
      questionIndex: idx,
      options: (item.options || []) as string[],
      marks: Number(item.marks || 1),
      difficulty: (item.difficulty || 'medium') as DifficultyLevel,
      topic: String(item.topic || 'General'),
    };
  },

  async unlockCurrentQuestion(data: {
    attemptId: string;
    unlockTelemetry: {
      mode: 'sensor' | 'accessibility_fallback';
      measuredBetaDeg?: number;
      holdDurationMs?: number;
    };
  }): Promise<UnlockedQuestionPayload> {
    const actor = await getCurrentActor();
    const attemptRef = doc(db, 'quizAttempts', data.attemptId);
    const attemptSnap = await getDoc(attemptRef);
    if (!attemptSnap.exists()) throw new Error('Attempt not found.');
    const attempt = attemptSnap.data() as QuizAttempt;

    if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) {
      return { finished: true, status: attempt.status };
    }

    const [sessionSnap, quizSnap] = await Promise.all([
      getDoc(doc(db, 'quizSessions', attempt.sessionId)),
      getDoc(doc(db, 'quizzes', attempt.quizId)),
    ]);
    const session = sessionSnap.data() as QuizSession;
    const quiz = quizSnap.data() as Quiz;

    if (session.status === 'paused') throw new Error('Session is paused by faculty.');
    if (session.status === 'ended') {
      await updateDoc(attemptRef, { status: 'auto_submitted', submittedAt: Timestamp.now() });
      return { finished: true, status: 'auto_submitted' };
    }

    const expiresMs = attempt.expiresAt?.toMillis?.() ?? Date.now();
    if (Date.now() > expiresMs) {
      if (quiz.autoSubmitOnExpiry) {
        await updateDoc(attemptRef, { status: 'auto_submitted', submittedAt: Timestamp.now() });
        return { finished: true, status: 'auto_submitted', expired: true };
      }
      throw new Error('Your exam timer has expired.');
    }

    const idx = attempt.currentQuestionIndex;
    if (idx >= attempt.questionCount) {
      await updateDoc(attemptRef, { status: 'submitted', submittedAt: Timestamp.now() });
      return { finished: true, status: 'submitted' };
    }

    const aqId = `${data.attemptId}_q_${idx}`;
    const aqRef = doc(db, 'attemptQuestions', aqId);
    const aqSnap = await getDoc(aqRef);
    if (aqSnap.exists()) {
      const existing = aqSnap.data();
      return {
        finished: false,
        questionIndex: idx,
        totalQuestions: attempt.questionCount,
        expiresAtMs: expiresMs,
        question: {
          prompt: existing.prompt,
          options: existing.options,
          marks: existing.marks,
          difficulty: existing.difficulty,
          topic: existing.topic,
        },
      };
    }

    const itemSnap = await getDoc(doc(db, 'quizSetItems', `${attempt.assignedSetId}_q_${idx}`));
    if (!itemSnap.exists()) throw new Error('Question item unavailable.');
    const item = itemSnap.data();

    const batch = writeBatch(db);
    batch.set(aqRef, {
      id: aqId,
      attemptId: data.attemptId,
      studentId: actor.uid,
      sessionId: attempt.sessionId,
      questionIndex: idx,
      prompt: item.prompt,
      options: item.options,
      marks: item.marks,
      difficulty: item.difficulty,
      topic: item.topic,
      unlockMode: data.unlockTelemetry?.mode || 'sensor',
      unlockedAt: serverTimestamp(),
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
      expiresAtMs: expiresMs,
      question: {
        prompt: item.prompt,
        options: item.options,
        marks: item.marks,
        difficulty: item.difficulty,
        topic: item.topic,
      },
    };
  },

  async submitQuestionAction(data: {
    attemptId: string;
    questionIndex: number;
    action: 'answer' | 'skip';
    selectedOptionIndex?: number;
  }) {
    const actor = await getCurrentActor();
    const attemptRef = doc(db, 'quizAttempts', data.attemptId);
    const attemptSnap = await getDoc(attemptRef);
    if (!attemptSnap.exists()) throw new Error('Attempt not found.');
    const attempt = attemptSnap.data() as QuizAttempt;

    if (data.questionIndex !== attempt.currentQuestionIndex) {
      await appendIncident({
        attemptId: data.attemptId,
        sessionId: attempt.sessionId,
        quizId: attempt.quizId,
        classroomId: attempt.classroomId,
        facultyId: attempt.facultyId,
        student: actor,
        type: 'revisit_previous_question',
        severity: 'high',
        description: `Out-of-order action attempted on Q${data.questionIndex + 1}.`,
      });
      throw new Error('Cannot navigate backwards or submit an out-of-order question.');
    }

    const chosenIdx = data.action === 'answer' ? Number(data.selectedOptionIndex) : null;
    const ansRef = doc(db, 'answers', `${data.attemptId}_q_${data.questionIndex}`);
    const aqRef = doc(db, 'attemptQuestions', `${data.attemptId}_q_${data.questionIndex}`);
    const isLast = data.questionIndex + 1 >= attempt.questionCount;

    await runTransaction(db, async (tx) => {
      const [fresh, aqSnap] = await Promise.all([tx.get(attemptRef), tx.get(aqRef)]);
      const freshData = fresh.data() as QuizAttempt;
      if (freshData.currentQuestionIndex !== data.questionIndex) {
        throw new Error('Concurrent submission detected.');
      }

      tx.set(ansRef, {
        id: ansRef.id,
        attemptId: data.attemptId,
        studentId: actor.uid,
        facultyId: attempt.facultyId,
        sessionId: attempt.sessionId,
        quizId: attempt.quizId,
        questionIndex: data.questionIndex,
        action: data.action,
        selectedOptionIndex: chosenIdx,
        answeredAt: serverTimestamp(),
      });
      if (aqSnap.exists()) {
        tx.update(aqRef, {
          action: data.action,
          selectedOptionIndex: chosenIdx,
          answeredAt: serverTimestamp(),
        });
      } else {
        tx.set(aqRef, {
          id: `${data.attemptId}_q_${data.questionIndex}`,
          attemptId: data.attemptId,
          studentId: actor.uid,
          sessionId: attempt.sessionId,
          questionIndex: data.questionIndex,
          action: data.action,
          selectedOptionIndex: chosenIdx,
          answeredAt: serverTimestamp(),
        });
      }
      tx.update(attemptRef, {
        currentQuestionIndex: data.questionIndex + 1,
        answeredCount:
          data.action === 'answer' ? freshData.answeredCount + 1 : freshData.answeredCount,
        skippedCount:
          data.action === 'skip' ? freshData.skippedCount + 1 : freshData.skippedCount,
        ...(isLast ? { status: 'submitted', submittedAt: Timestamp.now() } : {}),
      });
    });

    return {
      finished: isLast,
      status: isLast ? 'submitted' : 'in_progress',
      nextQuestionIndex: data.questionIndex + 1,
    };
  },

  async finalizeAttempt(data: { attemptId: string; reason: 'manual' | 'timer_expired' }) {
    const attemptRef = doc(db, 'quizAttempts', data.attemptId);
    const snap = await getDoc(attemptRef);
    if (!snap.exists()) throw new Error('Attempt not found.');
    const status = data.reason === 'timer_expired' ? 'auto_submitted' : 'submitted';
    await updateDoc(attemptRef, { status, submittedAt: Timestamp.now() });
    return { ok: true, status };
  },

  async logStudentIncident(data: {
    attemptId: string;
    type: IncidentType;
    description: string;
    metadata?: Record<string, unknown>;
  }) {
    const actor = await getCurrentActor();
    const attemptSnap = await getDoc(doc(db, 'quizAttempts', data.attemptId));
    if (!attemptSnap.exists()) return { logged: false };
    const attempt = attemptSnap.data() as QuizAttempt;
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
      attemptId: data.attemptId,
      sessionId: attempt.sessionId,
      quizId: attempt.quizId,
      classroomId: attempt.classroomId,
      facultyId: attempt.facultyId,
      student: actor,
      type: data.type,
      severity: severityMap[data.type] || 'low',
      description: data.description,
      metadata: data.metadata,
    });
    return { logged: true, incidentId };
  },

  async hasExistingAdmin() {
    const snap = await getDoc(doc(db, 'platformSettings', 'bootstrap'));
    return snap.exists();
  },
};

export async function ensureFacultyGradesSubmittedAttempts(attempts: QuizAttempt[]) {
  const finished = attempts.filter(
    (a) =>
      ['submitted', 'auto_submitted', 'terminated'].includes(a.status) &&
      a.finalScore === undefined
  );
  for (const a of finished) {
    try {
      await gradeAttemptFromFaculty(a);
    } catch {
      // Skip if already graded or concurrently updated
    }
  }
}

export async function listAllStudentsForAdmin() {
  return getDocs(query(collection(db, 'users'), where('role', '==', 'student'), limit(500)));
}
