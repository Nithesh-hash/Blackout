import React, { useEffect, useState } from 'react';
import { OctagonX, Save } from 'lucide-react';
import {
  AuditLog,
  Classroom,
  PlatformSettings,
  QuizSession,
  SecurityIncident,
  UserProfile,
} from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { Card, Badge } from '../ui/Card';
import { Button } from '../ui/Button';
import { Field, Input } from '../ui/Input';
import { StatCard, EmptyState } from '../ui/EmptyState';
import { useToast } from '../ui/Toast';

interface PlatformOverviewPanelProps {
  users: UserProfile[];
  classrooms: Classroom[];
  sessions: QuizSession[];
  incidents: SecurityIncident[];
  auditLogs: AuditLog[];
  settings: PlatformSettings | null;
  section: 'overview' | 'incidents' | 'logs' | 'settings';
}

export const PlatformOverviewPanel: React.FC<PlatformOverviewPanelProps> = ({
  users,
  classrooms,
  sessions,
  incidents,
  auditLogs,
  settings,
  section,
}) => {
  const { pushToast } = useToast();
  const [qrTtl, setQrTtl] = useState(settings?.defaultQrTtlSeconds ?? 120);
  const [defaultQuizDuration, setDefaultQuizDuration] = useState(
    settings?.defaultQuizDurationMinutes ?? 20
  );
  const [tiltTarget, setTiltTarget] = useState(settings?.defaultTiltTargetDeg ?? 25);
  const [tiltTol, setTiltTol] = useState(settings?.defaultTiltToleranceDeg ?? 10);
  const [holdMs, setHoldMs] = useState(settings?.defaultHoldDurationMs ?? 2000);
  const [maxDuration, setMaxDuration] = useState(settings?.maxSessionDurationMinutes ?? 180);
  const [allowFallback, setAllowFallback] = useState(settings?.allowAccessibilityFallback ?? true);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setQrTtl(settings.defaultQrTtlSeconds ?? 120);
    setDefaultQuizDuration(settings.defaultQuizDurationMinutes ?? 20);
    setTiltTarget(settings.defaultTiltTargetDeg ?? 25);
    setTiltTol(settings.defaultTiltToleranceDeg ?? 10);
    setHoldMs(settings.defaultHoldDurationMs ?? 2000);
    setMaxDuration(settings.maxSessionDurationMinutes ?? 180);
    setAllowFallback(settings.allowAccessibilityFallback ?? true);
  }, [settings]);

  const activeSessions = sessions.filter((s) => s.status === 'active' || s.status === 'paused');

  const handleTerminate = async (sessionId: string) => {
    try {
      const res = await api.adminTerminateSession({
        sessionId,
        reason: 'Emergency termination from Admin Console',
      });
      pushToast(`Session terminated (${res.terminatedAttempts} open attempts closed).`, 'success');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await api.updatePlatformSettings({
        defaultQrTtlSeconds: Number(qrTtl),
        defaultQuizDurationMinutes: Number(defaultQuizDuration),
        defaultTiltTargetDeg: Number(tiltTarget),
        defaultTiltToleranceDeg: Number(tiltTol),
        defaultHoldDurationMs: Number(holdMs),
        maxSessionDurationMinutes: Number(maxDuration),
        allowAccessibilityFallback: allowFallback,
      });
      pushToast('Global platform settings updated.', 'success');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  if (section === 'overview') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard
            label="Total Accounts"
            value={users.length}
            sublabel={`${users.filter((u) => u.role === 'faculty').length} faculty · ${
              users.filter((u) => u.role === 'student').length
            } students`}
          />
          <StatCard
            label="Classrooms"
            value={classrooms.length}
            sublabel={`${classrooms.filter((c) => c.status === 'active').length} active`}
          />
          <StatCard
            label="Active Sessions"
            value={activeSessions.length}
            tone={activeSessions.length > 0 ? 'success' : 'default'}
            sublabel={`${sessions.length} total sessions`}
          />
          <StatCard
            label="Open Incidents"
            value={incidents.filter((i) => !i.reviewed).length}
            tone={incidents.some((i) => !i.reviewed) ? 'warning' : 'default'}
            sublabel={`${incidents.length} total recorded`}
          />
        </div>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">Examination Sessions</h3>
              <p className="text-xs text-slate-500">
                Monitor live classroom examinations and intervene if a session is compromised.
              </p>
            </div>
          </div>

          {sessions.length === 0 ? (
            <EmptyState
              title="No examination sessions yet"
              description="Sessions created by faculty will appear here in real time."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">Session</th>
                    <th className="px-3 py-2.5">Sets Generated</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-3 font-medium text-slate-900">{s.title}</td>
                      <td className="px-3 py-3 text-xs text-slate-600">
                        {s.generatedSetCount} unique sets
                      </td>
                      <td className="px-3 py-3">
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
                      </td>
                      <td className="px-3 py-3 text-right">
                        {s.status !== 'ended' && (
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => handleTerminate(s.id)}
                          >
                            <OctagonX className="h-3.5 w-3.5" />
                            Emergency Stop
                          </Button>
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
    );
  }

  if (section === 'incidents') {
    return (
      <Card>
        <h3 className="mb-1 text-base font-semibold text-slate-900">
          Platform-Wide Security Incidents
        </h3>
        <p className="mb-4 text-xs text-slate-500">
          Events logged across all classrooms. Faculty review incidents within their classrooms.
        </p>
        {incidents.length === 0 ? (
          <EmptyState
            title="No security incidents recorded"
            description="Suspicious browser, QR, or progression events will appear here."
          />
        ) : (
          <div className="space-y-2">
            {incidents.map((inc) => (
              <div
                key={inc.id}
                className="flex flex-col justify-between gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        inc.severity === 'high'
                          ? 'danger'
                          : inc.severity === 'medium'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {inc.type}
                    </Badge>
                    <span className="text-sm font-medium text-slate-900">{inc.studentName}</span>
                    <span className="font-mono text-xs text-slate-500">
                      {inc.studentRegistrationNumber}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{inc.description}</p>
                </div>
                <Badge tone={inc.reviewed ? 'success' : 'warning'}>
                  {inc.reviewed ? `Reviewed (${inc.actionTaken})` : 'Pending Review'}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </Card>
    );
  }

  if (section === 'logs') {
    return (
      <Card>
        <h3 className="mb-1 text-base font-semibold text-slate-900">Immutable Audit Logs</h3>
        <p className="mb-4 text-xs text-slate-500">
          Server-recorded administrative and examination lifecycle operations.
        </p>
        {auditLogs.length === 0 ? (
          <EmptyState title="No audit logs yet" description="Actions will be logged automatically." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Actor</th>
                  <th className="px-3 py-2.5">Target</th>
                  <th className="px-3 py-2.5">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-3 py-2.5 font-mono font-medium text-slate-900">{log.action}</td>
                    <td className="px-3 py-2.5 text-slate-600">
                      {log.actorEmail} ({log.actorRole})
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-500">
                      {log.targetType}:{log.targetId}
                    </td>
                    <td className="px-3 py-2.5 text-slate-500">
                      {log.timestamp?.toDate ? log.timestamp.toDate().toLocaleString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    );
  }

  return (
    <Card className="max-w-2xl">
      <h3 className="text-base font-semibold text-slate-900">Global Platform Settings</h3>
      <p className="mt-1 text-xs text-slate-500">
        Configure default QR expiry windows and mobile question unlock sensor thresholds.
      </p>
      <form onSubmit={handleSaveSettings} className="mt-5 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Default QR TTL (seconds)" htmlFor="set-qr">
            <Input
              id="set-qr"
              type="number"
              min={20}
              max={3600}
              value={qrTtl}
              onChange={(e) => setQrTtl(Number(e.target.value))}
            />
          </Field>
          <Field label="Default Quiz Duration (minutes)" htmlFor="set-defdur">
            <Input
              id="set-defdur"
              type="number"
              min={1}
              max={240}
              value={defaultQuizDuration}
              onChange={(e) => setDefaultQuizDuration(Number(e.target.value))}
            />
          </Field>
          <Field label="Max Quiz Duration (minutes)" htmlFor="set-maxdur">
            <Input
              id="set-maxdur"
              type="number"
              min={10}
              max={480}
              value={maxDuration}
              onChange={(e) => setMaxDuration(Number(e.target.value))}
            />
          </Field>
          <Field label="Default Tilt Target (degrees)" htmlFor="set-tilt">
            <Input
              id="set-tilt"
              type="number"
              min={5}
              max={75}
              value={tiltTarget}
              onChange={(e) => setTiltTarget(Number(e.target.value))}
            />
          </Field>
          <Field label="Tilt Tolerance (± degrees)" htmlFor="set-tol">
            <Input
              id="set-tol"
              type="number"
              min={3}
              max={35}
              value={tiltTol}
              onChange={(e) => setTiltTol(Number(e.target.value))}
            />
          </Field>
          <Field label="Simultaneous Hold Duration (ms)" htmlFor="set-hold">
            <Input
              id="set-hold"
              type="number"
              min={500}
              max={10000}
              step={100}
              value={holdMs}
              onChange={(e) => setHoldMs(Number(e.target.value))}
            />
          </Field>
        </div>

        <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={allowFallback}
            onChange={(e) => setAllowFallback(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300"
          />
          <span>Allow configurable accessibility fallback when motion sensors are unavailable</span>
        </label>

        <Button type="submit" loading={savingSettings}>
          <Save className="h-4 w-4" />
          Save Settings
        </Button>
      </form>
    </Card>
  );
};
