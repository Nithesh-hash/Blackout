export type UserRole = 'admin' | 'faculty' | 'student';
export type UserStatus = 'active' | 'disabled';
export type DifficultyLevel = 'easy' | 'medium' | 'hard';
export type SessionStatus = 'scheduled' | 'active' | 'paused' | 'ended';
export type AttemptStatus = 'verified' | 'in_progress' | 'submitted' | 'auto_submitted' | 'terminated';

export type IncidentType =
  | 'visibility_hidden'
  | 'window_blur'
  | 'fullscreen_exit'
  | 'network_disconnect'
  | 'repeated_login_attempt'
  | 'duplicate_qr_redemption'
  | 'invalid_session_access'
  | 'revisit_previous_question'
  | 'unusual_request_behavior'
  | 'sensor_permission_denied'
  | 'sensor_unavailable'
  | 'accessibility_fallback_used'
  | 'gps_outside_radius'
  | 'timer_expired_submit';

export interface TimestampLike {
  toMillis: () => number;
  toDate: () => Date;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  registrationNumber?: string | null;
  department?: string;
  status: UserStatus;
  accessibilityAccommodation?: boolean;
  createdAt?: TimestampLike;
  lastLoginAt?: TimestampLike;
}

export interface PlatformSettings {
  defaultQrTtlSeconds: number;
  defaultQuizDurationMinutes?: number;
  defaultTiltTargetDeg: number;
  defaultTiltToleranceDeg: number;
  defaultHoldDurationMs: number;
  allowAccessibilityFallback: boolean;
  maxSessionDurationMinutes: number;
}

export interface Classroom {
  id: string;
  name: string;
  code: string;
  department: string;
  semester: string;
  facultyIds: string[];
  studentIds: string[];
  maxCapacity: number;
  status: 'active' | 'archived';
}

export interface QuestionBank {
  id: string;
  title: string;
  classroomId: string;
  facultyId: string;
  subject: string;
  description: string;
  questionCount: number;
}

export interface QuestionItem {
  id: string;
  bankId: string;
  facultyId: string;
  prompt: string;
  options: string[];
  correctOptionIndex: number;
  explanation?: string;
  marks: number;
  difficulty: DifficultyLevel;
  topic: string;
}

export interface UnlockConfig {
  tiltTargetDeg: number;
  tiltToleranceDeg: number;
  holdDurationMs: number;
  allowAccessibilityFallback: boolean;
}

export interface Quiz {
  id: string;
  title: string;
  description: string;
  classroomId: string;
  bankId: string;
  facultyId: string;
  durationMinutes: number;
  questionsPerStudent: number;
  totalMarks: number;
  difficultyDistribution: { easy: number; medium: number; hard: number };
  topicDistribution?: Record<string, number>;
  autoSubmitOnExpiry: boolean;
  resultsPublished: boolean;
  eligibilityMode?: 'classroom' | 'selected';
  eligibleStudentIds?: string[];
  unlockConfig: UnlockConfig;
  status: 'draft' | 'ready' | 'archived';
}

export interface QuizSession {
  id: string;
  quizId: string;
  classroomId: string;
  facultyId: string;
  title: string;
  status: SessionStatus;
  eligibilityMode?: 'classroom' | 'selected';
  eligibleStudentIds?: string[];
  activeQrTokenId?: string | null;
  generatedSetCount: number;
  uniqueSetCapacityValidated: boolean;
  validationMessage?: string;
  requireGpsCheck?: boolean;
  gpsCenter?: { lat: number; lng: number; radiusMeters: number };
  liveChallengeCode?: string | null;
  startedAt?: TimestampLike;
  pausedAt?: TimestampLike;
  endedAt?: TimestampLike;
  createdAt?: TimestampLike;
}

export interface QuizAttempt {
  id: string;
  studentId: string;
  studentName: string;
  studentRegistrationNumber: string;
  sessionId: string;
  quizId: string;
  classroomId: string;
  facultyId: string;
  assignedSetId: string;
  assignedSetNumber: number;
  questionCount: number;
  totalMarks: number;
  currentQuestionIndex: number;
  answeredCount: number;
  skippedCount: number;
  status: AttemptStatus;
  qrVerifiedAt?: TimestampLike;
  startedAt?: TimestampLike;
  expiresAt?: TimestampLike;
  submittedAt?: TimestampLike;
  incidentCount: number;
  finalScore?: number;
  correctCount?: number;
  incorrectCount?: number;
  resultPublished: boolean;
}

export interface UnlockedQuestionPayload {
  finished: boolean;
  status?: AttemptStatus;
  expired?: boolean;
  questionIndex?: number;
  totalQuestions?: number;
  expiresAtMs?: number;
  question?: {
    prompt: string;
    options: string[];
    marks: number;
    difficulty: DifficultyLevel;
    topic: string;
  };
}

export interface SecurityIncident {
  id: string;
  attemptId?: string | null;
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
  timestamp?: TimestampLike;
  reviewed: boolean;
  reviewNotes?: string;
  actionTaken?: 'none' | 'noted' | 'flagged' | 'invalidated';
}

export interface ExamResult {
  id: string;
  attemptId: string;
  studentId: string;
  studentName: string;
  studentRegistrationNumber: string;
  sessionId: string;
  quizId: string;
  classroomId: string;
  facultyId: string;
  assignedSetId: string;
  assignedSetNumber: number;
  totalMarks: number;
  obtainedScore: number;
  percentage: number;
  correctCount: number;
  incorrectCount: number;
  skippedCount: number;
  completionTimeSeconds: number;
  submittedAt?: TimestampLike;
  resultPublished: boolean;
  questionBreakdown: Array<{
    questionIndex: number;
    questionId: string;
    action: 'answer' | 'skip';
    selectedOptionIndex: number | null;
    correctShuffledIndex: number;
    isCorrect: boolean;
    marksAwarded: number;
    maxMarks: number;
  }>;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorRole: UserRole | 'system';
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  timestamp?: TimestampLike;
}
