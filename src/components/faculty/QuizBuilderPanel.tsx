import React, { useMemo, useState } from 'react';
import { Plus, PlayCircle, Sparkles, Users, Search } from 'lucide-react';
import {
  Classroom,
  PlatformSettings,
  QuestionBank,
  Quiz,
  UserProfile,
} from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { Card, Badge } from '../ui/Card';
import { Button } from '../ui/Button';
import { Field, Input, Select, Textarea } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { EmptyState } from '../ui/EmptyState';
import { useToast } from '../ui/Toast';

interface QuizBuilderPanelProps {
  classrooms: Classroom[];
  banks: QuestionBank[];
  quizzes: Quiz[];
  students: UserProfile[];
  settings: PlatformSettings | null;
  onSessionPrepared: (sessionId: string) => void;
}

export const QuizBuilderPanel: React.FC<QuizBuilderPanelProps> = ({
  classrooms,
  banks,
  quizzes,
  students,
  settings,
  onSessionPrepared,
}) => {
  const { pushToast } = useToast();

  // Create Quiz modal
  const [quizModal, setQuizModal] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [bankId, setBankId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(
    settings?.defaultQuizDurationMinutes ?? 20
  );
  const [questionsPerStudent, setQuestionsPerStudent] = useState(10);
  const [easyCount, setEasyCount] = useState(0);
  const [mediumCount, setMediumCount] = useState(0);
  const [hardCount, setHardCount] = useState(0);
  const [autoSubmit, setAutoSubmit] = useState(true);
  const [eligibilityMode, setEligibilityMode] = useState<'classroom' | 'selected'>('classroom');
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [studentSearch, setStudentSearch] = useState('');
  const [tiltTargetDeg, setTiltTargetDeg] = useState(settings?.defaultTiltTargetDeg ?? 25);
  const [tiltToleranceDeg, setTiltToleranceDeg] = useState(settings?.defaultTiltToleranceDeg ?? 10);
  const [holdDurationMs, setHoldDurationMs] = useState(settings?.defaultHoldDurationMs ?? 2000);
  const [allowFallback, setAllowFallback] = useState(settings?.allowAccessibilityFallback ?? true);
  const [savingQuiz, setSavingQuiz] = useState(false);

  // Edit Eligible Students modal for existing quiz
  const [editingStudentsQuiz, setEditingStudentsQuiz] = useState<Quiz | null>(null);
  const [editMode, setEditMode] = useState<'classroom' | 'selected'>('classroom');
  const [editSelectedIds, setEditSelectedIds] = useState<Set<string>>(new Set());
  const [editSearch, setEditSearch] = useState('');
  const [savingStudents, setSavingStudents] = useState(false);

  // Launch Session modal
  const [launchQuiz, setLaunchQuiz] = useState<Quiz | null>(null);
  const [sessionTitle, setSessionTitle] = useState('');
  const [minimumSets, setMinimumSets] = useState(7);
  const [startImmediately, setStartImmediately] = useState(true);
  const [liveChallengeCode, setLiveChallengeCode] = useState('');
  const [requireGps, setRequireGps] = useState(false);
  const [gpsLat, setGpsLat] = useState('');
  const [gpsLng, setGpsLng] = useState('');
  const [gpsRadius, setGpsRadius] = useState(100);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const activeStudents = useMemo(
    () => students.filter((s) => s.status === 'active'),
    [students]
  );

  const filterStudents = (term: string) => {
    const q = term.trim().toLowerCase();
    if (!q) return activeStudents;
    return activeStudents.filter(
      (s) =>
        s.displayName.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        (s.registrationNumber || '').toLowerCase().includes(q)
    );
  };

  const openCreateQuiz = () => {
    const firstClass = classrooms[0]?.id || '';
    const matchingBank = banks.find((b) => b.classroomId === firstClass) || banks[0];
    const cls = classrooms.find((c) => c.id === firstClass);
    setTitle('');
    setDescription('');
    setClassroomId(firstClass);
    setBankId(matchingBank?.id || '');
    setDurationMinutes(settings?.defaultQuizDurationMinutes ?? 20);
    setQuestionsPerStudent(10);
    setEasyCount(0);
    setMediumCount(0);
    setHardCount(0);
    setAutoSubmit(true);
    setEligibilityMode('classroom');
    setSelectedStudentIds(new Set(cls?.studentIds || []));
    setStudentSearch('');
    setTiltTargetDeg(settings?.defaultTiltTargetDeg ?? 25);
    setTiltToleranceDeg(settings?.defaultTiltToleranceDeg ?? 10);
    setHoldDurationMs(settings?.defaultHoldDurationMs ?? 2000);
    setAllowFallback(settings?.allowAccessibilityFallback ?? true);
    setQuizModal(true);
  };

  const handleSaveQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQuiz(true);
    try {
      await api.upsertQuiz({
        title,
        description,
        classroomId,
        bankId,
        durationMinutes: Number(durationMinutes),
        questionsPerStudent: Number(questionsPerStudent),
        difficultyDistribution: {
          easy: Number(easyCount),
          medium: Number(mediumCount),
          hard: Number(hardCount),
        },
        autoSubmitOnExpiry: autoSubmit,
        eligibilityMode,
        eligibleStudentIds: Array.from(selectedStudentIds),
        unlockConfig: {
          tiltTargetDeg: Number(tiltTargetDeg),
          tiltToleranceDeg: Number(tiltToleranceDeg),
          holdDurationMs: Number(holdDurationMs),
          allowAccessibilityFallback: allowFallback,
        },
      });
      pushToast('Quiz configuration saved.', 'success');
      setQuizModal(false);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingQuiz(false);
    }
  };

  const openStudentSelector = (q: Quiz) => {
    const cls = classrooms.find((c) => c.id === q.classroomId);
    setEditingStudentsQuiz(q);
    setEditMode(q.eligibilityMode === 'selected' ? 'selected' : 'classroom');
    setEditSelectedIds(
      new Set(
        q.eligibleStudentIds && q.eligibleStudentIds.length > 0
          ? q.eligibleStudentIds
          : cls?.studentIds || []
      )
    );
    setEditSearch('');
  };

  const handleSaveQuizStudents = async () => {
    if (!editingStudentsQuiz) return;
    setSavingStudents(true);
    try {
      await api.updateQuizEligibleStudents({
        quizId: editingStudentsQuiz.id,
        eligibilityMode: editMode,
        eligibleStudentIds: Array.from(editSelectedIds),
      });
      pushToast('Eligible quiz students updated.', 'success');
      setEditingStudentsQuiz(null);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingStudents(false);
    }
  };

  const openLaunch = (q: Quiz) => {
    setLaunchQuiz(q);
    setSessionTitle(`${q.title} — Classroom Session`);
    setMinimumSets(7);
    setStartImmediately(true);
    setLiveChallengeCode('');
    setRequireGps(false);
    setLaunchError(null);
  };

  const handleLaunchSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!launchQuiz) return;
    setLaunching(true);
    setLaunchError(null);
    try {
      const res = await api.prepareQuizSession({
        quizId: launchQuiz.id,
        title: sessionTitle,
        minimumSets: Number(minimumSets),
        startImmediately,
        liveChallengeCode: liveChallengeCode.trim() || undefined,
        requireGpsCheck: requireGps,
        gpsCenter:
          requireGps && gpsLat && gpsLng
            ? { lat: Number(gpsLat), lng: Number(gpsLng), radiusMeters: Number(gpsRadius) }
            : undefined,
      });
      pushToast(
        `Session ready with ${res.generatedSetCount} unique randomized sets.`,
        'success'
      );
      setLaunchQuiz(null);
      onSessionPrepared(res.sessionId);
    } catch (err) {
      setLaunchError(getFriendlyErrorMessage(err));
    } finally {
      setLaunching(false);
    }
  };

  const renderStudentChecklist = (
    searchVal: string,
    onSearch: (v: string) => void,
    chosen: Set<string>,
    onChangeSet: (next: Set<string>) => void,
    clsId: string
  ) => {
    const cls = classrooms.find((c) => c.id === clsId);
    const list = filterStudents(searchVal);
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute left-2.5 top-3 h-3.5 w-3.5 text-slate-400" />
            <Input
              className="pl-8 text-xs"
              placeholder="Search name, 24MIS0001, @vitstudent..."
              value={searchVal}
              onChange={(e) => onSearch(e.target.value)}
            />
          </div>
          {cls && (cls.studentIds?.length || 0) > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onChangeSet(new Set(cls.studentIds))}
            >
              Classroom ({cls.studentIds.length})
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChangeSet(new Set(activeStudents.map((s) => s.uid)))}
          >
            All ({activeStudents.length})
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChangeSet(new Set())}
          >
            Clear
          </Button>
        </div>

        <div className="max-h-52 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
          {list.length === 0 ? (
            <p className="p-3 text-center text-xs text-slate-500">
              No matching registered students found.
            </p>
          ) : (
            list.map((s) => {
              const checked = chosen.has(s.uid);
              return (
                <label
                  key={s.uid}
                  className="flex cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-xs hover:bg-slate-50"
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = new Set(chosen);
                        if (checked) next.delete(s.uid);
                        else next.add(s.uid);
                        onChangeSet(next);
                      }}
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    <div>
                      <p className="font-medium text-slate-900">{s.displayName}</p>
                      <p className="text-[11px] text-slate-500">{s.email}</p>
                    </div>
                  </div>
                  <span className="font-mono text-slate-600">
                    {s.registrationNumber || '—'}
                  </span>
                </label>
              );
            })
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Quizzes & Dynamic Set Engine</h2>
          <p className="text-xs text-slate-500">
            Configure quiz parameters, select eligible students, and generate unique sets per student.
          </p>
        </div>
        <Button onClick={openCreateQuiz} disabled={banks.length === 0}>
          <Plus className="h-4 w-4" />
          Create Quiz
        </Button>
      </div>

      {quizzes.length === 0 ? (
        <EmptyState
          title="No quizzes configured"
          description={
            banks.length === 0
              ? 'Create a question bank with questions first.'
              : 'Create a quiz and launch a classroom examination session.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {quizzes.map((q) => {
            const cls = classrooms.find((c) => c.id === q.classroomId);
            const bank = banks.find((b) => b.id === q.bankId);
            const eligibleCount =
              q.eligibilityMode === 'selected'
                ? q.eligibleStudentIds?.length || 0
                : cls?.studentIds?.length || 0;

            return (
              <Card key={q.id} className="flex flex-col justify-between space-y-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral">{cls?.code || 'Classroom'}</Badge>
                        <Badge tone={q.eligibilityMode === 'selected' ? 'info' : 'neutral'}>
                          {q.eligibilityMode === 'selected'
                            ? `${eligibleCount} selected students`
                            : `Classroom (${eligibleCount})`}
                        </Badge>
                        <Badge tone={q.resultsPublished ? 'success' : 'neutral'}>
                          {q.resultsPublished ? 'Results Published' : 'Results Hidden'}
                        </Badge>
                      </div>
                      <h3 className="mt-2 text-base font-semibold text-slate-900">{q.title}</h3>
                      {q.description && (
                        <p className="mt-1 text-xs text-slate-500">{q.description}</p>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 text-xs">
                    <div>
                      <span className="text-slate-500">Questions</span>
                      <p className="font-semibold text-slate-900">
                        {q.questionsPerStudent} / {bank?.questionCount ?? '?'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Duration</span>
                      <p className="font-semibold text-slate-900">{q.durationMinutes} min</p>
                    </div>
                    <div>
                      <span className="text-slate-500">Eligible</span>
                      <p className="font-semibold text-slate-900">{eligibleCount} students</p>
                    </div>
                  </div>

                  <p className="mt-2 text-[11px] text-slate-500">
                    Unlock rule: {q.unlockConfig.tiltTargetDeg}° ± {q.unlockConfig.tiltToleranceDeg}° tilt
                    + dual hold for {(q.unlockConfig.holdDurationMs / 1000).toFixed(1)}s
                  </p>
                </div>

                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() => openStudentSelector(q)}
                    className="shrink-0"
                  >
                    <Users className="h-4 w-4" />
                    Students
                  </Button>
                  <Button onClick={() => openLaunch(q)} className="flex-1">
                    <PlayCircle className="h-4 w-4" />
                    Generate Sets & Launch
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create Quiz Modal */}
      <Modal open={quizModal} onClose={() => setQuizModal(false)} title="Create Quiz" maxWidth="lg">
        <form onSubmit={handleSaveQuiz} className="space-y-4">
          <Field label="Quiz Title" htmlFor="qz-title">
            <Input
              id="qz-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Midterm Assessment 1"
              required
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Classroom" htmlFor="qz-cls">
              <Select
                id="qz-cls"
                value={classroomId}
                onChange={(e) => setClassroomId(e.target.value)}
                required
              >
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — Room {c.name} ({c.studentIds?.length || 0} students)
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Question Bank" htmlFor="qz-bank">
              <Select
                id="qz-bank"
                value={bankId}
                onChange={(e) => setBankId(e.target.value)}
                required
              >
                {banks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title} ({b.questionCount} Qs)
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Duration (minutes)" htmlFor="qz-dur">
              <Input
                id="qz-dur"
                type="number"
                min={1}
                max={240}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                required
              />
            </Field>
            <Field label="Questions per Student" htmlFor="qz-qps">
              <Input
                id="qz-qps"
                type="number"
                min={1}
                value={questionsPerStudent}
                onChange={(e) => setQuestionsPerStudent(Number(e.target.value))}
                required
              />
            </Field>
          </div>

          {/* Quiz Student Selection */}
          <div className="rounded-lg border border-slate-200 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">Eligible Students</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEligibilityMode('classroom')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    eligibilityMode === 'classroom'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  All Classroom Students
                </button>
                <button
                  type="button"
                  onClick={() => setEligibilityMode('selected')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                    eligibilityMode === 'selected'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  Select Specific Students ({selectedStudentIds.size})
                </button>
              </div>
            </div>
            {eligibilityMode === 'selected' &&
              renderStudentChecklist(
                studentSearch,
                setStudentSearch,
                selectedStudentIds,
                setSelectedStudentIds,
                classroomId
              )}
          </div>

          <div className="rounded-lg border border-slate-200 p-3 space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              Difficulty Distribution (leave 0/0/0 for balanced random, or sum to {questionsPerStudent})
            </p>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Easy" htmlFor="qz-e">
                <Input
                  id="qz-e"
                  type="number"
                  min={0}
                  value={easyCount}
                  onChange={(e) => setEasyCount(Number(e.target.value))}
                />
              </Field>
              <Field label="Medium" htmlFor="qz-m">
                <Input
                  id="qz-m"
                  type="number"
                  min={0}
                  value={mediumCount}
                  onChange={(e) => setMediumCount(Number(e.target.value))}
                />
              </Field>
              <Field label="Hard" htmlFor="qz-h">
                <Input
                  id="qz-h"
                  type="number"
                  min={0}
                  value={hardCount}
                  onChange={(e) => setHardCount(Number(e.target.value))}
                />
              </Field>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 p-3 space-y-3">
            <p className="text-xs font-semibold text-slate-700">
              Mobile Question Unlock Interaction
            </p>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Target Tilt (°)" htmlFor="qz-tilt">
                <Input
                  id="qz-tilt"
                  type="number"
                  min={5}
                  max={75}
                  value={tiltTargetDeg}
                  onChange={(e) => setTiltTargetDeg(Number(e.target.value))}
                />
              </Field>
              <Field label="Tolerance (±°)" htmlFor="qz-tol">
                <Input
                  id="qz-tol"
                  type="number"
                  min={3}
                  max={35}
                  value={tiltToleranceDeg}
                  onChange={(e) => setTiltToleranceDeg(Number(e.target.value))}
                />
              </Field>
              <Field label="Hold (ms)" htmlFor="qz-hold">
                <Input
                  id="qz-hold"
                  type="number"
                  min={500}
                  max={10000}
                  step={100}
                  value={holdDurationMs}
                  onChange={(e) => setHoldDurationMs(Number(e.target.value))}
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={allowFallback}
                onChange={(e) => setAllowFallback(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Allow accessibility fallback when motion sensor is unavailable/denied
            </label>
          </div>

          <Field label="Instructions / Description" htmlFor="qz-desc">
            <Textarea
              id="qz-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={autoSubmit}
              onChange={(e) => setAutoSubmit(e.target.checked)}
              className="h-4 w-4 rounded"
            />
            Automatically submit exam when overall timer expires
          </label>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setQuizModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingQuiz}>
              Save Quiz
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Quiz Eligible Students Modal */}
      <Modal
        open={Boolean(editingStudentsQuiz)}
        onClose={() => setEditingStudentsQuiz(null)}
        title={editingStudentsQuiz ? `Eligible Students — ${editingStudentsQuiz.title}` : ''}
        maxWidth="lg"
      >
        {editingStudentsQuiz && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEditMode('classroom')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  editMode === 'classroom'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                All Classroom Students
              </button>
              <button
                type="button"
                onClick={() => setEditMode('selected')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                  editMode === 'selected'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                Selected Students Only ({editSelectedIds.size})
              </button>
            </div>

            {editMode === 'selected' ? (
              renderStudentChecklist(
                editSearch,
                setEditSearch,
                editSelectedIds,
                setEditSelectedIds,
                editingStudentsQuiz.classroomId
              )
            ) : (
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                All students enrolled in the assigned classroom will be eligible to scan the session QR.
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingStudentsQuiz(null)}
              >
                Cancel
              </Button>
              <Button type="button" loading={savingStudents} onClick={() => void handleSaveQuizStudents()}>
                Save Student Selection
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Launch Session Modal */}
      <Modal
        open={Boolean(launchQuiz)}
        onClose={() => setLaunchQuiz(null)}
        title="Prepare & Validate Examination Session"
        description="The Dynamic Quiz Engine ensures every eligible student can receive a strictly unique question set."
      >
        {launchQuiz && (
          <form onSubmit={handleLaunchSession} className="space-y-4">
            <Field label="Session Title" htmlFor="ls-title">
              <Input
                id="ls-title"
                value={sessionTitle}
                onChange={(e) => setSessionTitle(e.target.value)}
                required
              />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field
                label="Minimum Base Sets"
                htmlFor="ls-sets"
                hint="Auto-expanded to match eligible student count."
              >
                <Input
                  id="ls-sets"
                  type="number"
                  min={5}
                  max={20}
                  value={minimumSets}
                  onChange={(e) => setMinimumSets(Number(e.target.value))}
                />
              </Field>
              <Field
                label="Live Board Code (optional)"
                htmlFor="ls-code"
                hint="Read aloud or write on whiteboard for extra check."
              >
                <Input
                  id="ls-code"
                  value={liveChallengeCode}
                  onChange={(e) => setLiveChallengeCode(e.target.value)}
                  placeholder="e.g. BLK-409"
                />
              </Field>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={requireGps}
                  onChange={(e) => setRequireGps(e.target.checked)}
                  className="h-4 w-4 rounded"
                />
                Enable soft GPS proximity check (logs flag if outside radius)
              </label>
              {requireGps && (
                <div className="grid grid-cols-3 gap-2 pt-2">
                  <Input
                    placeholder="Latitude"
                    value={gpsLat}
                    onChange={(e) => setGpsLat(e.target.value)}
                  />
                  <Input
                    placeholder="Longitude"
                    value={gpsLng}
                    onChange={(e) => setGpsLng(e.target.value)}
                  />
                  <Input
                    type="number"
                    placeholder="Radius (m)"
                    value={gpsRadius}
                    onChange={(e) => setGpsRadius(Number(e.target.value))}
                  />
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={startImmediately}
                onChange={(e) => setStartImmediately(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Start session immediately after unique-set validation
            </label>

            {launchError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                {launchError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setLaunchQuiz(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={launching}>
                <Sparkles className="h-4 w-4" />
                Validate & Create Session
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
