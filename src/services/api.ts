import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../config/firebase';
import {
  DifficultyLevel,
  IncidentType,
  QuestionItem,
  SessionStatus,
  UnlockedQuestionPayload,
  UserRole,
  UserStatus,
} from '../types/models';

export function getFriendlyErrorMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { code?: string; message?: string };
    if (e.message) {
      return e.message.replace(/^FirebaseError:\s*/i, '');
    }
  }
  return 'An unexpected error occurred. Please try again.';
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

async function callFn<Req, Res>(name: string, payload: Req): Promise<Res> {
  if (apiBaseUrl) {
    const idToken = auth?.currentUser ? await auth.currentUser.getIdToken() : null;
    const response = await fetch(`${apiBaseUrl}/api/${name}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      },
      body: JSON.stringify(payload ?? {}),
    });
    const body = (await response.json().catch(() => ({}))) as {
      result?: Res;
      error?: { code?: string; message?: string };
    };
    if (!response.ok) {
      throw new Error(body.error?.message || `Request failed (${response.status})`);
    }
    return body.result as Res;
  }

  if (!functions) {
    throw new Error('Firebase is not configured. Add environment variables in .env.');
  }
  const fn = httpsCallable<Req, Res>(functions, name);
  const res = await fn(payload);
  return res.data;
}

export const api = {
  // Auth & Admin
  bootstrapFirstAdmin: (data: {
    email: string;
    password: string;
    displayName: string;
    bootstrapSecret?: string;
  }) => callFn<typeof data, { uid: string; role: UserRole }>('bootstrapFirstAdmin', data),

  recordLoginActivity: () =>
    callFn<Record<string, never>, { ok: boolean; role: UserRole }>('recordLoginActivity', {}),

  createUserAccount: (data: {
    email: string;
    password: string;
    displayName: string;
    role: UserRole;
    registrationNumber?: string;
    department?: string;
    accessibilityAccommodation?: boolean;
  }) => callFn<typeof data, { uid: string }>('createUserAccount', data),

  updateUserAccount: (data: {
    uid: string;
    displayName?: string;
    role?: UserRole;
    registrationNumber?: string;
    department?: string;
    status?: UserStatus;
    accessibilityAccommodation?: boolean;
  }) => callFn<typeof data, { uid: string; role: UserRole; status: UserStatus }>('updateUserAccount', data),

  upsertClassroom: (data: {
    id?: string;
    name: string;
    code: string;
    department?: string;
    semester?: string;
    maxCapacity?: number;
    status?: 'active' | 'archived';
  }) => callFn<typeof data, { id: string }>('upsertClassroom', data),

  assignFacultyToClassroom: (data: {
    classroomId: string;
    facultyId: string;
    action: 'assign' | 'revoke';
  }) => callFn<typeof data, { ok: boolean }>('assignFacultyToClassroom', data),

  enrollStudentsInClassroom: (data: {
    classroomId: string;
    studentIds: string[];
    mode?: 'add' | 'remove' | 'replace';
  }) => callFn<typeof data, { totalEnrolled: number }>('enrollStudentsInClassroom', data),

  updatePlatformSettings: (data: {
    defaultQrTtlSeconds: number;
    defaultTiltTargetDeg: number;
    defaultTiltToleranceDeg: number;
    defaultHoldDurationMs: number;
    allowAccessibilityFallback: boolean;
    maxSessionDurationMinutes: number;
  }) => callFn<typeof data, { ok: boolean }>('updatePlatformSettings', data),

  adminTerminateSession: (data: { sessionId: string; reason?: string }) =>
    callFn<typeof data, { terminatedAttempts: number }>('adminTerminateSession', data),

  // Faculty
  upsertQuestionBank: (data: {
    id?: string;
    title: string;
    classroomId: string;
    subject?: string;
    description?: string;
  }) => callFn<typeof data, { id: string }>('upsertQuestionBank', data),

  upsertQuestion: (data: {
    id?: string;
    bankId: string;
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    explanation?: string;
    marks: number;
    difficulty: DifficultyLevel;
    topic: string;
  }) => callFn<typeof data, { id: string }>('upsertQuestion', data),

  deleteQuestion: (data: { questionId: string }) =>
    callFn<typeof data, { ok: boolean }>('deleteQuestion', data),

  bulkImportQuestions: (data: {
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
  }) => callFn<typeof data, { imported: number }>('bulkImportQuestions', data),

  getBankQuestionsForFaculty: (data: { bankId: string }) =>
    callFn<typeof data, { questions: QuestionItem[] }>('getBankQuestionsForFaculty', data),

  upsertQuiz: (data: {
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
    unlockConfig: {
      tiltTargetDeg: number;
      tiltToleranceDeg: number;
      holdDurationMs: number;
      allowAccessibilityFallback: boolean;
    };
  }) => callFn<typeof data, { id: string }>('upsertQuiz', data),

  prepareQuizSession: (data: {
    quizId: string;
    title?: string;
    minimumSets?: number;
    startImmediately?: boolean;
    requireGpsCheck?: boolean;
    gpsCenter?: { lat: number; lng: number; radiusMeters: number };
    liveChallengeCode?: string;
  }) =>
    callFn<
      typeof data,
      {
        sessionId: string;
        generatedSetCount: number;
        maxPossibleUniqueSets: number;
        diagnostics: string[];
        status: SessionStatus;
      }
    >('prepareQuizSession', data),

  controlQuizSession: (data: { sessionId: string; action: 'start' | 'pause' | 'resume' | 'end' }) =>
    callFn<typeof data, { ok: boolean; status: SessionStatus }>('controlQuizSession', data),

  generateSessionQrToken: (data: { sessionId: string; ttlSeconds?: number }) =>
    callFn<
      typeof data,
      {
        tokenId: string;
        rawToken: string;
        sessionId: string;
        classroomId: string;
        quizId: string;
        expiresAtMs: number;
      }
    >('generateSessionQrToken', data),

  revokeSessionQrToken: (data: { sessionId: string }) =>
    callFn<typeof data, { revokedCount: number }>('revokeSessionQrToken', data),

  reviewIncident: (data: {
    incidentId: string;
    reviewNotes?: string;
    actionTaken: 'none' | 'noted' | 'flagged' | 'invalidated';
  }) => callFn<typeof data, { ok: boolean }>('reviewIncident', data),

  setResultsPublished: (data: { quizId: string; published: boolean }) =>
    callFn<typeof data, { published: boolean; updatedResults: number }>('setResultsPublished', data),

  // Student
  redeemQrAndStartAttempt: (data: {
    sessionId: string;
    rawToken: string;
    liveChallengeCode?: string;
    gpsLocation?: { lat: number; lng: number };
  }) =>
    callFn<typeof data, { attemptId: string; assignedSetNumber: number; questionCount: number }>(
      'redeemQrAndStartAttempt',
      data
    ),

  unlockCurrentQuestion: (data: {
    attemptId: string;
    unlockTelemetry: {
      mode: 'sensor' | 'accessibility_fallback';
      measuredBetaDeg?: number;
      holdDurationMs?: number;
    };
  }) => callFn<typeof data, UnlockedQuestionPayload>('unlockCurrentQuestion', data),

  submitQuestionAction: (data: {
    attemptId: string;
    questionIndex: number;
    action: 'answer' | 'skip';
    selectedOptionIndex?: number;
  }) =>
    callFn<
      typeof data,
      { finished: boolean; status?: string; nextQuestionIndex?: number }
    >('submitQuestionAction', data),

  finalizeAttempt: (data: { attemptId: string; reason: 'manual' | 'timer_expired' }) =>
    callFn<typeof data, { ok: boolean; status: string }>('finalizeAttempt', data),

  logStudentIncident: (data: {
    attemptId: string;
    type: IncidentType;
    description: string;
    metadata?: Record<string, unknown>;
  }) => callFn<typeof data, { logged: boolean; incidentId?: string }>('logStudentIncident', data),

  devTestSession: (data: { personaKey: 'admin' | 'faculty' | 'student1' | 'student2' }) =>
    callFn<
      typeof data,
      { customToken: string; uid: string; role: UserRole; displayName: string }
    >('devTestSession', data),
};
