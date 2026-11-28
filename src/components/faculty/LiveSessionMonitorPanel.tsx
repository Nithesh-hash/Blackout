import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { QrCode, RefreshCw, Ban, Play, Pause, Square, AlertTriangle, Copy } from 'lucide-react';
import {
  Classroom,
  QuizAttempt,
  QuizSession,
  SecurityIncident,
} from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { Card, Badge } from '../ui/Card';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { StatCard, EmptyState } from '../ui/EmptyState';
import { useToast } from '../ui/Toast';

interface LiveSessionMonitorPanelProps {
  sessions: QuizSession[];
  classrooms: Classroom[];
  attempts: QuizAttempt[];
  incidents: SecurityIncident[];
  selectedSessionId: string;
  onSelectSession: (id: string) => void;
}

export const LiveSessionMonitorPanel: React.FC<LiveSessionMonitorPanelProps> = ({
  sessions,
  classrooms,
  attempts,
  incidents,
  selectedSessionId,
  onSelectSession,
}) => {
  const { pushToast } = useToast();
  const [ttlSeconds, setTtlSeconds] = useState(120);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrPayloadText, setQrPayloadText] = useState<string | null>(null);
  const [qrExpiresAtMs, setQrExpiresAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [qrLoading, setQrLoading] = useState(false);
  const [controlLoading, setControlLoading] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setQrDataUrl(null);
    setQrPayloadText(null);
    setQrExpiresAtMs(null);
  }, [selectedSessionId]);

  const session = sessions.find((s) => s.id === selectedSessionId) || sessions[0] || null;
  const classroom = session ? classrooms.find((c) => c.id === session.classroomId) : null;
  const sessionAttempts = session ? attempts.filter((a) => a.sessionId === session.id) : [];
  const sessionIncidents = session ? incidents.filter((i) => i.sessionId === session.id) : [];

  const totalEnrolled = classroom?.studentIds?.length ?? 0;
  const joinedCount = sessionAttempts.length;
  const attemptingCount = sessionAttempts.filter(
    (a) => a.status === 'verified' || a.status === 'in_progress'
  ).length;
  const completedCount = sessionAttempts.filter((a) =>
    ['submitted', 'auto_submitted', 'terminated'].includes(a.status)
  ).length;
  const pendingCount = Math.max(0, totalEnrolled - joinedCount);

  const qrRemainingSeconds = qrExpiresAtMs ? Math.max(0, Math.ceil((qrExpiresAtMs - nowMs) / 1000)) : 0;

  const handleControl = async (action: 'start' | 'pause' | 'resume' | 'end') => {
    if (!session) return;
    setControlLoading(true);
    try {
      await api.controlQuizSession({ sessionId: session.id, action });
      pushToast(`Session ${action} successful.`, 'success');
      if (action === 'end') {
        setQrDataUrl(null);
        setQrExpiresAtMs(null);
      }
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setControlLoading(false);
    }
  };

  const handleGenerateQr = async () => {
    if (!session) return;
    setQrLoading(true);
    try {
      const res = await api.generateSessionQrToken({
        sessionId: session.id,
        ttlSeconds: Number(ttlSeconds),
      });
      const payload = JSON.stringify({
        sessionId: res.sessionId,
        token: res.rawToken,
      });
      const dataUrl = await QRCode.toDataURL(payload, {
        width: 320,
        margin: 2,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      setQrDataUrl(dataUrl);
      setQrPayloadText(payload);
      setQrExpiresAtMs(res.expiresAtMs);
      pushToast(`Classroom QR active for ${ttlSeconds}s.`, 'success');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setQrLoading(false);
    }
  };

  const handleRevokeQr = async () => {
    if (!session) return;
    setQrLoading(true);
    try {
      await api.revokeSessionQrToken({ sessionId: session.id });
      setQrDataUrl(null);
      setQrPayloadText(null);
      setQrExpiresAtMs(null);
      pushToast('Active QR code revoked.', 'info');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setQrLoading(false);
    }
  };

  if (!session) {
    return (
      <EmptyState
        title="No quiz sessions yet"
        description="Go to Quizzes & Sets to validate unique combinations and launch a session."
      />
    );
  }

  return (
    <div className="space-y-6">
      <Card className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <Select
            value={session.id}
            onChange={(e) => onSelectSession(e.target.value)}
            className="sm:max-w-md"
            aria-label="Select quiz session"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.status})
              </option>
            ))}
          </Select>
          <Badge
            tone={
              session.status === 'active'
                ? 'success'
                : session.status === 'paused'
                  ? 'warning'
                  : 'neutral'
            }
            className="capitalize self-start sm:self-auto"
          >
            {session.status}
          </Badge>
          {session.liveChallengeCode && (
            <Badge tone="info" className="font-mono">
              Board Code: {session.liveChallengeCode}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {session.status === 'scheduled' && (
            <Button onClick={() => handleControl('start')} loading={controlLoading}>
              <Play className="h-4 w-4" />
              Start Session
            </Button>
          )}
          {session.status === 'active' && (
            <Button variant="outline" onClick={() => handleControl('pause')} loading={controlLoading}>
              <Pause className="h-4 w-4" />
              Pause
            </Button>
          )}
          {session.status === 'paused' && (
            <Button onClick={() => handleControl('resume')} loading={controlLoading}>
              <Play className="h-4 w-4" />
              Resume
            </Button>
          )}
          {session.status !== 'ended' && (
            <Button variant="danger" onClick={() => handleControl('end')} loading={controlLoading}>
              <Square className="h-4 w-4" />
              End Session
            </Button>
          )}
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Enrolled" value={totalEnrolled} />
        <StatCard label="Joined (QR)" value={joinedCount} tone="success" />
        <StatCard label="Attempting" value={attemptingCount} />
        <StatCard label="Completed" value={completedCount} />
        <StatCard label="Pending" value={pendingCount} />
        <StatCard
          label="Incidents"
          value={sessionIncidents.length}
          tone={sessionIncidents.length > 0 ? 'warning' : 'default'}
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Classroom QR Control */}
        <Card className="space-y-4 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">Classroom Presence QR</h3>
            <QrCode className="h-5 w-5 text-slate-500" />
          </div>
          <p className="text-xs text-slate-500">
            Project this time-limited QR code to the classroom. Every eligible student scans the
            same active QR once; raw tokens are hashed server-side.
          </p>

          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={20}
              max={3600}
              value={ttlSeconds}
              onChange={(e) => setTtlSeconds(Number(e.target.value))}
              aria-label="QR expiration in seconds"
            />
            <span className="shrink-0 text-xs text-slate-500">sec TTL</span>
          </div>

          <div className="flex gap-2">
            <Button
              onClick={handleGenerateQr}
              loading={qrLoading}
              disabled={session.status !== 'active'}
              className="flex-1"
            >
              <RefreshCw className="h-4 w-4" />
              {qrDataUrl ? 'Regenerate QR' : 'Generate QR'}
            </Button>
            {qrDataUrl && (
              <Button variant="outline" onClick={handleRevokeQr} disabled={qrLoading}>
                <Ban className="h-4 w-4" />
                Revoke
              </Button>
            )}
          </div>

          {qrDataUrl ? (
            <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50 p-4">
              <img
                src={qrDataUrl}
                alt="Classroom examination QR code"
                className="h-56 w-56 rounded-lg border border-slate-200 bg-white p-2"
              />
              <div className="mt-3 text-center">
                {qrRemainingSeconds > 0 ? (
                  <p className="font-mono text-sm font-semibold text-emerald-700">
                    Expires in {qrRemainingSeconds}s
                  </p>
                ) : (
                  <p className="font-mono text-sm font-semibold text-rose-600">
                    QR Expired — Regenerate
                  </p>
                )}
              </div>
              {qrPayloadText && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(qrPayloadText);
                    pushToast('QR verification payload copied.', 'info');
                  }}
                  className="mt-2 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
                >
                  <Copy className="h-3 w-3" />
                  Copy token JSON for testing
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
              {session.status === 'active'
                ? 'Generate a QR code so enrolled students can verify presence and enter.'
                : 'Start the session to generate a classroom QR code.'}
            </div>
          )}
        </Card>

        {/* Live Student Attempts Table */}
        <Card padding="none" className="overflow-hidden lg:col-span-8">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-base font-semibold text-slate-900">Live Student Progress</h3>
            <p className="text-xs text-slate-500">
              Real-time monitoring of QR verification, unique set assignment, question progress, and incidents.
            </p>
          </div>
          {sessionAttempts.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="Waiting for students"
                description="Students who scan the classroom QR will appear here immediately."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Student</th>
                    <th className="px-4 py-3">Set</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Progress</th>
                    <th className="px-4 py-3">Incidents</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessionAttempts.map((a) => (
                    <tr key={a.id}>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{a.studentName}</p>
                        <p className="font-mono text-xs text-slate-500">
                          {a.studentRegistrationNumber}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700">
                        Set #{a.assignedSetNumber}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            a.status === 'submitted'
                              ? 'success'
                              : a.status === 'terminated'
                                ? 'danger'
                                : a.status === 'in_progress'
                                  ? 'info'
                                  : 'warning'
                          }
                          className="capitalize"
                        >
                          {a.status.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {Math.min(a.currentQuestionIndex + 1, a.questionCount)} / {a.questionCount}
                        <span className="ml-2 text-slate-400">
                          ({a.answeredCount} ans, {a.skippedCount} skip)
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {a.incidentCount > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                            <AlertTriangle className="h-3 w-3" />
                            {a.incidentCount}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">0</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
