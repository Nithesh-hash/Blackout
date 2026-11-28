import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { QrCode, Play, CheckCircle2, Clock } from 'lucide-react';
import { db } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { Classroom, ExamResult, QuizAttempt, QuizSession } from '../../types/models';
import { AppShell } from '../../components/layout/AppShell';
import { Card, Badge } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { QrScannerModal } from '../../components/student/QrScannerModal';
import { useToast } from '../../components/ui/Toast';

export const StudentDashboard: React.FC = () => {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [sessions, setSessions] = useState<QuizSession[]>([]);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerSession, setScannerSession] = useState<QuizSession | null>(null);

  useEffect(() => {
    if (!profile) return;
    const uid = profile.uid;

    const unsubClass = onSnapshot(
      query(collection(db, 'classrooms'), where('studentIds', 'array-contains', uid)),
      (snap) => setClassrooms(snap.docs.map((d) => d.data() as Classroom))
    );

    const unsubSessions = onSnapshot(
      query(collection(db, 'quizSessions'), where('eligibleStudentIds', 'array-contains', uid)),
      (snap) => setSessions(snap.docs.map((d) => d.data() as QuizSession)),
      (err) => pushToast(err.message, 'error')
    );

    const unsubAttempts = onSnapshot(
      query(collection(db, 'quizAttempts'), where('studentId', '==', uid)),
      (snap) => setAttempts(snap.docs.map((d) => d.data() as QuizAttempt))
    );

    const unsubResults = onSnapshot(
      query(
        collection(db, 'results'),
        where('studentId', '==', uid),
        where('resultPublished', '==', true)
      ),
      (snap) => setResults(snap.docs.map((d) => d.data() as ExamResult))
    );

    return () => {
      unsubClass();
      unsubSessions();
      unsubAttempts();
      unsubResults();
    };
  }, [profile]);

  const attemptBySession = new Map(attempts.map((a) => [a.sessionId, a]));

  const openScanner = (session: QuizSession | null) => {
    setScannerSession(session);
    setScannerOpen(true);
  };

  return (
    <AppShell
      title="BlackOut Student"
      subtitle="Classroom Presence & Secure Examination Portal"
    >
      <div className="mx-auto max-w-2xl space-y-6">
        {/* Direct Classroom QR Scanner CTA */}
        <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Classroom Check-In</h2>
            <p className="text-xs text-slate-500">
              Signed in as {profile?.displayName} ({profile?.registrationNumber || profile?.email})
            </p>
          </div>
          <Button size="lg" onClick={() => openScanner(null)}>
            <QrCode className="h-4 w-4" />
            Scan Classroom QR
          </Button>
        </Card>

        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Eligible Examinations</h2>
          {sessions.length === 0 ? (
            <EmptyState
              title="No active or scheduled quizzes"
              description="Ask your instructor to select your registration number for the quiz or enroll you in the classroom, then launch an active session."
            />
          ) : (
            <div className="space-y-3">
              {sessions.map((s) => {
                const cls = classrooms.find((c) => c.id === s.classroomId);
                const attempt = attemptBySession.get(s.id);
                const inProgress =
                  attempt && ['verified', 'in_progress'].includes(attempt.status);
                const done =
                  attempt && ['submitted', 'auto_submitted', 'terminated'].includes(attempt.status);

                return (
                  <Card key={s.id} className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <Badge tone="neutral">{cls?.code || 'Assessment'}</Badge>
                          <Badge
                            tone={
                              s.status === 'active'
                                ? 'success'
                                : s.status === 'paused'
                                  ? 'warning'
                                  : 'neutral'
                            }
                            className="capitalize"
                          >
                            {s.status}
                          </Badge>
                        </div>
                        <h3 className="mt-2 text-base font-semibold text-slate-900">{s.title}</h3>
                      </div>
                    </div>

                    {inProgress && attempt && (
                      <Button
                        className="w-full"
                        size="lg"
                        onClick={() => navigate(`/student/attempt/${attempt.id}`)}
                      >
                        <Play className="h-4 w-4" />
                        Resume Exam (Q{attempt.currentQuestionIndex + 1} / {attempt.questionCount})
                      </Button>
                    )}

                    {done && attempt && (
                      <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                          <CheckCircle2 className="h-4 w-4" />
                          Attempt {attempt.status.replace('_', ' ')}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/student/attempt/${attempt.id}`)}
                        >
                          View Status
                        </Button>
                      </div>
                    )}

                    {!attempt && s.status === 'active' && (
                      <Button
                        className="w-full"
                        size="lg"
                        onClick={() => openScanner(s)}
                      >
                        <QrCode className="h-4 w-4" />
                        Scan Classroom QR to Enter
                      </Button>
                    )}

                    {!attempt && s.status === 'scheduled' && (
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <Clock className="h-4 w-4" />
                        Waiting for faculty to start this session.
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Published Results</h2>
          {results.length === 0 ? (
            <Card>
              <p className="text-xs text-slate-500">
                No published results yet. Results appear only when faculty enables visibility.
              </p>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {results.map((r) => (
                <Card key={r.id} padding="sm" className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      Set #{r.assignedSetNumber} · {r.obtainedScore} / {r.totalMarks} marks
                    </p>
                    <p className="text-xs text-slate-500">
                      Correct: {r.correctCount} · Incorrect: {r.incorrectCount} · Skipped:{' '}
                      {r.skippedCount}
                    </p>
                  </div>
                  <Badge tone="success">{r.percentage}%</Badge>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        session={scannerSession}
        onClose={() => {
          setScannerOpen(false);
          setScannerSession(null);
        }}
        onVerified={(attemptId) => {
          setScannerOpen(false);
          setScannerSession(null);
          navigate(`/student/attempt/${attemptId}`);
        }}
      />
    </AppShell>
  );
};
