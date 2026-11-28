import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { doc, onSnapshot } from 'firebase/firestore';
import { Clock, CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import { db } from '../../config/firebase';
import { useAuth } from '../../contexts/AuthContext';
import { api, getFriendlyErrorMessage } from '../../services/api';
import {
  ExamResult,
  Quiz,
  QuizAttempt,
  QuizSession,
  UnlockedQuestionPayload,
} from '../../types/models';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { DevRoleSwitcherBar } from '../../components/layout/AppShell';
import { QuestionUnlockGate } from '../../components/student/QuestionUnlockGate';
import { useToast } from '../../components/ui/Toast';

export const StudentExamPage: React.FC = () => {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { pushToast } = useToast();

  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [session, setSession] = useState<QuizSession | null>(null);
  const [result, setResult] = useState<ExamResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [showInstructions, setShowInstructions] = useState(true);

  const [unlockedPayload, setUnlockedPayload] = useState<UnlockedQuestionPayload | null>(null);
  const [optionsPreview, setOptionsPreview] = useState<{
    options: string[];
    marks: number;
    difficulty: string;
  } | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [submittingAction, setSubmittingAction] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const [autoSubmitSent, setAutoSubmitSent] = useState(false);

  // Subscribe to attempt document
  useEffect(() => {
    if (!attemptId) return;
    const unsub = onSnapshot(doc(db, 'quizAttempts', attemptId), (snap) => {
      if (snap.exists()) {
        setAttempt(snap.data() as QuizAttempt);
      }
      setLoading(false);
    });
    return () => unsub();
  }, [attemptId]);

  // Subscribe to quiz & session metadata
  useEffect(() => {
    if (!attempt) return;
    const unsubs = [
      onSnapshot(doc(db, 'quizzes', attempt.quizId), (d) => {
        if (d.exists()) setQuiz(d.data() as Quiz);
      }),
      onSnapshot(doc(db, 'quizSessions', attempt.sessionId), (d) => {
        if (d.exists()) setSession(d.data() as QuizSession);
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, [attempt?.quizId, attempt?.sessionId]);

  // Subscribe to published result once finished
  useEffect(() => {
    if (!attempt || !attempt.resultPublished) return;
    const unsub = onSnapshot(doc(db, 'results', attempt.id), (d) => {
      if (d.exists()) setResult(d.data() as ExamResult);
    });
    return () => unsub();
  }, [attempt?.id, attempt?.resultPublished]);

  // Load options immediately for current question; keep prompt masked until live hold + tilt
  useEffect(() => {
    if (!attempt || !attemptId) return;
    if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) return;

    const aqId = `${attemptId}_q_${attempt.currentQuestionIndex}`;
    const unsub = onSnapshot(doc(db, 'attemptQuestions', aqId), (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        setUnlockedPayload({
          finished: false,
          questionIndex: d.questionIndex,
          totalQuestions: attempt.questionCount,
          expiresAtMs: attempt.expiresAt?.toMillis?.(),
          question: {
            prompt: d.prompt,
            options: d.options,
            marks: d.marks,
            difficulty: d.difficulty,
            topic: d.topic,
          },
        });
      } else {
        setUnlockedPayload(null);
        void api
          .loadCurrentQuestionOptions({ attemptId })
          .then((preview) => {
            if (!preview.finished) {
              setOptionsPreview({
                options: preview.options,
                marks: preview.marks,
                difficulty: preview.difficulty,
              });
            }
          })
          .catch(() => {});
      }
    });
    return () => unsub();
  }, [attempt?.currentQuestionIndex, attempt?.status, attemptId]);

  // Server-aligned countdown timer & auto-submit
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const expiresAtMs = attempt?.expiresAt?.toMillis?.() ?? null;
  const remainingSec = expiresAtMs ? Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000)) : null;

  useEffect(() => {
    if (
      !attempt ||
      !quiz ||
      !attemptId ||
      autoSubmitSent ||
      remainingSec === null ||
      remainingSec > 0
    ) {
      return;
    }
    if (
      quiz.autoSubmitOnExpiry &&
      ['verified', 'in_progress'].includes(attempt.status)
    ) {
      setAutoSubmitSent(true);
      void api.finalizeAttempt({ attemptId, reason: 'timer_expired' }).catch(() => {});
    }
  }, [remainingSec, attempt, quiz, attemptId, autoSubmitSent]);

  // Anti-cheating browser event telemetry (never auto-penalizes; logs for faculty review)
  useEffect(() => {
    if (!attemptId || !attempt) return;
    if (['submitted', 'auto_submitted', 'terminated'].includes(attempt.status)) return;

    const report = (
      type:
        | 'visibility_hidden'
        | 'window_blur'
        | 'fullscreen_exit'
        | 'network_disconnect',
      description: string
    ) => {
      void api.logStudentIncident({ attemptId, type, description }).catch(() => {});
    };

    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        report('visibility_hidden', 'Student switched tab or minimized browser during active quiz.');
      }
    };
    const onBlur = () => {
      report('window_blur', 'Browser window lost focus during active quiz.');
    };
    const onOffline = () => {
      report('network_disconnect', 'Network connection dropped during quiz attempt.');
    };
    const onFs = () => {
      if (!document.fullscreenElement) {
        report('fullscreen_exit', 'Exited fullscreen mode during exam.');
      }
    };

    window.history.pushState(null, '', window.location.href);
    const onPopState = () => {
      window.history.pushState(null, '', window.location.href);
      pushToast('Backward navigation is disabled during the examination.', 'info');
    };

    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('offline', onOffline);
    document.addEventListener('fullscreenchange', onFs);
    window.addEventListener('popstate', onPopState);

    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('fullscreenchange', onFs);
      window.removeEventListener('popstate', onPopState);
    };
  }, [attemptId, attempt?.status, pushToast]);

  const handleRequestPrompt = useCallback(
    async (telemetry: {
      mode: 'sensor' | 'accessibility_fallback';
      measuredBetaDeg?: number;
      holdDurationMs: number;
    }) => {
      if (!attemptId) return;
      setUnlocking(true);
      try {
        if (telemetry.mode === 'accessibility_fallback') {
          void api
            .logStudentIncident({
              attemptId,
              type: 'accessibility_fallback_used',
              description: 'Student unlocked question using accessibility dual-hold fallback.',
            })
            .catch(() => {});
        }
        const res = await api.unlockCurrentQuestion({
          attemptId,
          unlockTelemetry: telemetry,
        });
        if (!res.finished) {
          setUnlockedPayload(res);
        }
      } catch (err) {
        pushToast(getFriendlyErrorMessage(err), 'error');
      } finally {
        setUnlocking(false);
      }
    },
    [attemptId, pushToast]
  );

  const handleSensorDenied = useCallback(
    (type: 'sensor_permission_denied' | 'sensor_unavailable') => {
      if (!attemptId) return;
      void api
        .logStudentIncident({
          attemptId,
          type,
          description:
            type === 'sensor_permission_denied'
              ? 'Motion sensor permission denied by student browser.'
              : 'Device orientation sensor unavailable on device.',
        })
        .catch(() => {});
    },
    [attemptId]
  );

  const handleQuestionAction = async (action: 'answer' | 'skip') => {
    if (!attemptId || !attempt) return;
    if (action === 'answer' && selectedOption === null) {
      pushToast('Select an answer option or choose Skip.', 'info');
      return;
    }

    setSubmittingAction(true);
    try {
      const res = await api.submitQuestionAction({
        attemptId,
        questionIndex: attempt.currentQuestionIndex,
        action,
        selectedOptionIndex: action === 'answer' ? selectedOption! : undefined,
      });
      setUnlockedPayload(null);
      setOptionsPreview(null);
      setSelectedOption(null);
      if (res.finished) {
        pushToast('Quiz submitted successfully.', 'success');
      }
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSubmittingAction(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <p className="text-sm text-slate-500">Loading secure exam environment...</p>
      </div>
    );
  }

  if (!attempt || !quiz) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-4 text-center">
        <p className="text-sm font-medium text-slate-900">Attempt not found or inaccessible.</p>
        <Button className="mt-4" onClick={() => navigate('/student')}>
          Back to Student Home
        </Button>
      </div>
    );
  }

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const isFinished = ['submitted', 'auto_submitted', 'terminated'].includes(attempt.status);
  const currentOptions = unlockedPayload?.question?.options || optionsPreview?.options || [];
  const currentMarks = unlockedPayload?.question?.marks ?? optionsPreview?.marks ?? 1;
  const currentDifficulty = unlockedPayload?.question?.difficulty ?? optionsPreview?.difficulty ?? '';
  const minTilt = quiz.unlockConfig.tiltTargetDeg - quiz.unlockConfig.tiltToleranceDeg;
  const maxTilt = quiz.unlockConfig.tiltTargetDeg + quiz.unlockConfig.tiltToleranceDeg;

  return (
    <div className="min-h-screen bg-slate-50">
      <DevRoleSwitcherBar />
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-900">{quiz.title}</p>
            <p className="text-[11px] text-slate-500">
              {attempt.studentName} · Set #{attempt.assignedSetNumber}
            </p>
          </div>
          {!isFinished && remainingSec !== null && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-sm font-semibold ${
                remainingSec <= 60
                  ? 'border-rose-300 bg-rose-50 text-rose-700'
                  : 'border-slate-200 bg-slate-100 text-slate-900'
              }`}
            >
              <Clock className="h-4 w-4" />
              {formatTimer(remainingSec)}
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-xl px-4 py-3">
        {session?.status === 'paused' && !isFinished && (
          <Card className="mb-3 border-amber-200 bg-amber-50">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>This examination session is paused by faculty. Wait for resume.</span>
            </div>
          </Card>
        )}

        {isFinished ? (
          <Card className="mt-6 space-y-5 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900">
                {attempt.status === 'terminated'
                  ? 'Attempt Terminated'
                  : attempt.status === 'auto_submitted'
                    ? 'Exam Auto-Submitted'
                    : 'Submission Confirmed'}
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                Answered: {attempt.answeredCount} · Skipped: {attempt.skippedCount} · Total:{' '}
                {attempt.questionCount}
              </p>
            </div>

            {attempt.resultPublished && result ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-left space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">Published Score</span>
                  <span className="text-lg font-semibold text-slate-900">
                    {result.obtainedScore} / {result.totalMarks} ({result.percentage}%)
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2 text-center text-xs">
                  <div className="rounded bg-white p-2 border border-slate-200">
                    <span className="text-slate-500">Correct</span>
                    <p className="font-semibold text-emerald-700">{result.correctCount}</p>
                  </div>
                  <div className="rounded bg-white p-2 border border-slate-200">
                    <span className="text-slate-500">Incorrect</span>
                    <p className="font-semibold text-rose-700">{result.incorrectCount}</p>
                  </div>
                  <div className="rounded bg-white p-2 border border-slate-200">
                    <span className="text-slate-500">Skipped</span>
                    <p className="font-semibold text-slate-700">{result.skippedCount}</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                Results are withheld until faculty enables result visibility.
              </div>
            )}

            <Button className="w-full" onClick={() => navigate('/student')}>
              Return to Student Dashboard
            </Button>
          </Card>
        ) : showInstructions && attempt.status === 'verified' ? (
          <Card className="mt-4 space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <Info className="h-5 w-5" />
              <h1 className="text-base font-semibold">Exam Instructions</h1>
            </div>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-600">
              <li>
                • Answer options are visible by default. To read each question prompt, hold{' '}
                <strong className="text-slate-900">both bottom pads</strong> simultaneously while
                tilting your phone between{' '}
                <strong className="text-slate-900">
                  {minTilt}° and {maxTilt}°
                </strong>
                .
              </li>
              <li>
                • Release either pad to black out the prompt and tap your answer choice, then tap{' '}
                <strong className="text-slate-900">Submit & Next</strong> or{' '}
                <strong className="text-slate-900">Skip</strong>.
              </li>
              <li>
                • You cannot go back to previous questions. Leaving the page or switching tabs is
                logged for faculty review.
              </li>
            </ul>
            <Button
              className="w-full"
              size="lg"
              onClick={async () => {
                const ctor = (
                  window as unknown as {
                    DeviceOrientationEvent?: {
                      requestPermission?: () => Promise<'granted' | 'denied'>;
                    };
                  }
                ).DeviceOrientationEvent;
                if (typeof ctor?.requestPermission === 'function') {
                  try {
                    await ctor.requestPermission();
                  } catch {
                    // Handled cleanly inside QuestionUnlockGate
                  }
                }
                setShowInstructions(false);
              }}
            >
              Start Questions ({attempt.questionCount})
            </Button>
          </Card>
        ) : (
          <QuestionUnlockGate
            questionNumber={attempt.currentQuestionIndex + 1}
            totalQuestions={attempt.questionCount}
            unlockConfig={quiz.unlockConfig}
            userAccommodation={profile?.accessibilityAccommodation}
            unlockedPrompt={unlockedPayload?.question?.prompt ?? null}
            unlockingApi={unlocking}
            options={currentOptions}
            marks={currentMarks}
            difficulty={currentDifficulty}
            selectedOption={selectedOption}
            onSelectOption={setSelectedOption}
            submittingAction={submittingAction}
            sessionPaused={session?.status === 'paused'}
            onSkip={() => void handleQuestionAction('skip')}
            onSubmitAnswer={() => void handleQuestionAction('answer')}
            onSensorDenied={handleSensorDenied}
            onRequestPrompt={(t) => void handleRequestPrompt(t)}
          />
        )}
      </main>
    </div>
  );
};
