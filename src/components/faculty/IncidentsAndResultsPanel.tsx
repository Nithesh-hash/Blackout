import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Download, Eye, EyeOff, MessageSquare } from 'lucide-react';
import { ExamResult, Quiz, SecurityIncident } from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { exportResultsToCsv, exportResultsToExcel } from '../../services/exportService';
import { Card, Badge } from '../ui/Card';
import { Button } from '../ui/Button';
import { Select, Textarea } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { StatCard, EmptyState } from '../ui/EmptyState';
import { useToast } from '../ui/Toast';

interface IncidentsAndResultsPanelProps {
  mode: 'incidents' | 'results';
  quizzes: Quiz[];
  incidents: SecurityIncident[];
  results: ExamResult[];
}

export const IncidentsAndResultsPanel: React.FC<IncidentsAndResultsPanelProps> = ({
  mode,
  quizzes,
  incidents,
  results,
}) => {
  const { pushToast } = useToast();
  const [selectedQuizId, setSelectedQuizId] = useState(quizzes[0]?.id || '');

  // Incident review modal
  const [reviewing, setReviewing] = useState<SecurityIncident | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [actionTaken, setActionTaken] = useState<'none' | 'noted' | 'flagged' | 'invalidated'>(
    'noted'
  );
  const [savingReview, setSavingReview] = useState(false);

  const activeQuiz = quizzes.find((q) => q.id === selectedQuizId) || quizzes[0] || null;
  const quizResults = useMemo(
    () => (activeQuiz ? results.filter((r) => r.quizId === activeQuiz.id) : results),
    [activeQuiz, results]
  );

  const summary = useMemo(() => {
    if (quizResults.length === 0) {
      return { avg: 0, high: 0, low: 0, bins: [] as Array<{ range: string; count: number }> };
    }
    const scores = quizResults.map((r) => r.obtainedScore);
    const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100;
    const high = Math.max(...scores);
    const low = Math.min(...scores);

    const bins = [
      { range: '0-25%', count: 0 },
      { range: '26-50%', count: 0 },
      { range: '51-75%', count: 0 },
      { range: '76-100%', count: 0 },
    ];
    for (const r of quizResults) {
      if (r.percentage <= 25) bins[0].count++;
      else if (r.percentage <= 50) bins[1].count++;
      else if (r.percentage <= 75) bins[2].count++;
      else bins[3].count++;
    }
    return { avg, high, low, bins };
  }, [quizResults]);

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewing) return;
    setSavingReview(true);
    try {
      await api.reviewIncident({
        incidentId: reviewing.id,
        reviewNotes,
        actionTaken,
      });
      pushToast('Incident review saved.', 'success');
      setReviewing(null);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingReview(false);
    }
  };

  const handleToggleResults = async () => {
    if (!activeQuiz) return;
    try {
      const next = !activeQuiz.resultsPublished;
      await api.setResultsPublished({ quizId: activeQuiz.id, published: next });
      pushToast(
        next ? 'Results are now visible to students.' : 'Results hidden from students.',
        'success'
      );
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  if (mode === 'incidents') {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Session Security & Behavior Incidents
          </h2>
          <p className="text-xs text-slate-500">
            Suspicious events are recorded for faculty judgement without automatic harsh penalties.
          </p>
        </div>

        {incidents.length === 0 ? (
          <EmptyState
            title="No incidents logged"
            description="Tab switches, focus loss, duplicate QR scans, or progression anomalies will appear here."
          />
        ) : (
          <div className="space-y-2.5">
            {incidents.map((inc) => (
              <Card key={inc.id} padding="sm" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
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
                    <span className="text-sm font-semibold text-slate-900">{inc.studentName}</span>
                    <span className="font-mono text-xs text-slate-500">
                      {inc.studentRegistrationNumber}
                    </span>
                    <span className="text-xs text-slate-400">
                      {inc.timestamp?.toDate ? inc.timestamp.toDate().toLocaleTimeString() : ''}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{inc.description}</p>
                  {inc.reviewNotes && (
                    <p className="text-xs text-slate-500 italic">Note: {inc.reviewNotes}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Badge tone={inc.reviewed ? 'success' : 'warning'}>
                    {inc.reviewed ? `Reviewed (${inc.actionTaken})` : 'Unreviewed'}
                  </Badge>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setReviewing(inc);
                      setReviewNotes(inc.reviewNotes || '');
                      setActionTaken(inc.actionTaken || 'noted');
                    }}
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Review
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}

        <Modal
          open={Boolean(reviewing)}
          onClose={() => setReviewing(null)}
          title="Review Security Incident"
        >
          {reviewing && (
            <form onSubmit={handleSaveReview} className="space-y-4">
              <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                <p className="font-semibold">
                  {reviewing.studentName} ({reviewing.studentRegistrationNumber})
                </p>
                <p className="mt-1">{reviewing.description}</p>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">Faculty Decision</label>
                <Select
                  value={actionTaken}
                  onChange={(e) =>
                    setActionTaken(
                      e.target.value as 'none' | 'noted' | 'flagged' | 'invalidated'
                    )
                  }
                >
                  <option value="none">No Action Required</option>
                  <option value="noted">Noted for Record</option>
                  <option value="flagged">Flagged for Follow-up</option>
                  <option value="invalidated">Invalidate Attempt</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">Review Notes</label>
                <Textarea
                  rows={3}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Add context from classroom observation..."
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setReviewing(null)}>
                  Cancel
                </Button>
                <Button type="submit" loading={savingReview}>
                  Save Decision
                </Button>
              </div>
            </form>
          )}
        </Modal>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 items-center gap-3">
          <Select
            value={activeQuiz?.id || ''}
            onChange={(e) => setSelectedQuizId(e.target.value)}
            className="max-w-sm"
            aria-label="Select quiz for analytics"
          >
            {quizzes.map((q) => (
              <option key={q.id} value={q.id}>
                {q.title}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex flex-wrap gap-2">
          {activeQuiz && (
            <Button variant="outline" size="sm" onClick={handleToggleResults}>
              {activeQuiz.resultsPublished ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" />
                  Hide Student Results
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  Publish Results to Students
                </>
              )}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={quizResults.length === 0}
            onClick={() =>
              exportResultsToCsv(quizResults, activeQuiz?.title.replace(/\s+/g, '_') || 'blackout')
            }
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button
            size="sm"
            disabled={quizResults.length === 0}
            onClick={() =>
              exportResultsToExcel(
                quizResults,
                activeQuiz?.title.replace(/\s+/g, '_') || 'blackout'
              )
            }
          >
            <Download className="h-3.5 w-3.5" />
            Export Excel
          </Button>
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Submissions" value={quizResults.length} />
        <StatCard label="Classroom Average" value={summary.avg} />
        <StatCard label="Highest Score" value={summary.high} tone="success" />
        <StatCard label="Lowest Score" value={summary.low} />
      </div>

      {quizResults.length === 0 ? (
        <EmptyState
          title="No submitted results yet"
          description="Server-scored student submissions will populate charts and exports automatically."
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-900">Score Distribution</h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={summary.bins}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="range" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="#0f172a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card padding="none" className="overflow-hidden lg:col-span-7">
            <div className="border-b border-slate-200 px-5 py-3">
              <h3 className="text-sm font-semibold text-slate-900">Student Performance Breakdown</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Student</th>
                    <th className="px-4 py-2.5">Set</th>
                    <th className="px-4 py-2.5">Score</th>
                    <th className="px-4 py-2.5">C / I / S</th>
                    <th className="px-4 py-2.5">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {quizResults.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-slate-900">{r.studentName}</p>
                        <p className="font-mono text-slate-500">{r.studentRegistrationNumber}</p>
                      </td>
                      <td className="px-4 py-2.5 font-mono">#{r.assignedSetNumber}</td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        {r.obtainedScore} / {r.totalMarks} ({r.percentage}%)
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {r.correctCount} / {r.incorrectCount} / {r.skippedCount}
                      </td>
                      <td className="px-4 py-2.5 text-slate-500">{r.completionTimeSeconds}s</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
