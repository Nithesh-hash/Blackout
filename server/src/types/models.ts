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

export interface UserDoc {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  registrationNumber?: string;
  department?: string;
  status: UserStatus;
  accessibilityAccommodation?: boolean;
}

export interface QuestionDoc {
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

export interface DifficultyDistribution {
  easy: number;
  medium: number;
  hard: number;
}

export interface QuizDoc {
  id: string;
  title: string;
  description: string;
  classroomId: string;
  bankId: string;
  facultyId: string;
  durationMinutes: number;
  questionsPerStudent: number;
  totalMarks: number;
  difficultyDistribution: DifficultyDistribution;
  topicDistribution?: Record<string, number>;
  autoSubmitOnExpiry: boolean;
  resultsPublished: boolean;
  unlockConfig: UnlockConfig;
  status: 'draft' | 'ready' | 'archived';
}

export interface QuizSessionDoc {
  id: string;
  quizId: string;
  classroomId: string;
  facultyId: string;
  title: string;
  status: SessionStatus;
  activeQrTokenId?: string;
  generatedSetCount: number;
  uniqueSetCapacityValidated: boolean;
  validationMessage?: string;
  requireGpsCheck?: boolean;
  gpsCenter?: { lat: number; lng: number; radiusMeters: number };
  liveChallengeCode?: string;
  startedAt?: FirebaseFirestore.Timestamp;
}

export interface GeneratedQuizSetItem {
  questionId: string;
  optionOrder: number[];
  correctShuffledIndex: number;
  marks: number;
}

export interface QuizSetDoc {
  id: string;
  sessionId: string;
  quizId: string;
  setNumber: number;
  questionIds: string[];
  orderedItems: GeneratedQuizSetItem[];
  combinationSignature: string;
  fullSignature: string;
  assignedToStudentId: string | null;
}

export interface QuizAttemptDoc {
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
  qrVerifiedAt: FirebaseFirestore.Timestamp;
  startedAt: FirebaseFirestore.Timestamp;
  expiresAt: FirebaseFirestore.Timestamp;
  incidentCount: number;
  resultPublished: boolean;
}
