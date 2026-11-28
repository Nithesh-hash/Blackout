import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Plus, Upload, Trash2, Edit2, BookOpen, Eye } from 'lucide-react';
import { db } from '../../config/firebase';
import { Classroom, DifficultyLevel, QuestionBank, QuestionItem } from '../../types/models';
import { api, getFriendlyErrorMessage } from '../../services/api';
import { Card, Badge } from '../ui/Card';
import { Button } from '../ui/Button';
import { Field, Input, Select, Textarea } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { EmptyState } from '../ui/EmptyState';
import { useToast } from '../ui/Toast';

interface QuestionBankPanelProps {
  classrooms: Classroom[];
  banks: QuestionBank[];
}

interface ParsedBulkQuestion {
  prompt: string;
  options: string[];
  correctOptionIndex: number;
  explanation?: string;
  marks?: number;
  difficulty?: DifficultyLevel;
  topic?: string;
}

export const QuestionBankPanel: React.FC<QuestionBankPanelProps> = ({ classrooms, banks }) => {
  const { pushToast } = useToast();
  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);

  // Bank modal
  const [bankModal, setBankModal] = useState(false);
  const [bankTitle, setBankTitle] = useState('');
  const [bankSubject, setBankSubject] = useState('');
  const [bankClassroomId, setBankClassroomId] = useState('');
  const [bankDesc, setBankDesc] = useState('');
  const [savingBank, setSavingBank] = useState(false);

  // Question modal
  const [qModal, setQModal] = useState(false);
  const [editingQ, setEditingQ] = useState<QuestionItem | null>(null);
  const [prompt, setPrompt] = useState('');
  const [options, setOptions] = useState<string[]>(['', '', '', '']);
  const [correctIdx, setCorrectIdx] = useState(0);
  const [marks, setMarks] = useState(1);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('medium');
  const [topic, setTopic] = useState('General');
  const [explanation, setExplanation] = useState('');
  const [savingQ, setSavingQ] = useState(false);

  // Bulk import modal + preview
  const [bulkModal, setBulkModal] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  const [clearingBank, setClearingBank] = useState(false);

  useEffect(() => {
    if (!selectedBankId && banks.length > 0) {
      setSelectedBankId(banks[0].id);
    }
  }, [banks, selectedBankId]);

  const selectedBank = banks.find((b) => b.id === selectedBankId) || null;

  useEffect(() => {
    if (!selectedBank) {
      setQuestions([]);
      return;
    }
    setLoadingQuestions(true);
    const q = query(
      collection(db, 'quizQuestions'),
      where('bankId', '==', selectedBank.id),
      where('facultyId', '==', selectedBank.facultyId)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setQuestions(snap.docs.map((d) => d.data() as QuestionItem));
        setLoadingQuestions(false);
      },
      (err) => {
        pushToast(getFriendlyErrorMessage(err), 'error');
        setLoadingQuestions(false);
      }
    );
    return () => unsub();
  }, [selectedBank?.id, selectedBank?.facultyId]);

  const parsedBulkPreview = useMemo<{
    valid: boolean;
    items: ParsedBulkQuestion[];
    error?: string;
  }>(() => {
    const raw = bulkText.trim();
    if (!raw) return { valid: false, items: [] };
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return { valid: false, items: [], error: 'JSON root must be an array [...]' };
      }
      for (let i = 0; i < parsed.length; i++) {
        const item = parsed[i];
        if (!item?.prompt || !Array.isArray(item.options) || item.options.length < 4) {
          return {
            valid: false,
            items: [],
            error: `Item #${i + 1} needs a prompt and at least 4 options.`,
          };
        }
        const cIdx = Number(item.correctOptionIndex);
        if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx >= item.options.length) {
          return {
            valid: false,
            items: [],
            error: `Item #${i + 1} has invalid correctOptionIndex.`,
          };
        }
      }
      return { valid: true, items: parsed as ParsedBulkQuestion[] };
    } catch (err) {
      return {
        valid: false,
        items: [],
        error: err instanceof Error ? err.message : 'Invalid JSON',
      };
    }
  }, [bulkText]);

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBank(true);
    try {
      const res = await api.upsertQuestionBank({
        title: bankTitle,
        classroomId: bankClassroomId,
        subject: bankSubject,
        description: bankDesc,
      });
      setSelectedBankId(res.id);
      setBankModal(false);
      pushToast('Question bank created.', 'success');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingBank(false);
    }
  };

  const openAddQ = () => {
    setEditingQ(null);
    setPrompt('');
    setOptions(['', '', '', '']);
    setCorrectIdx(0);
    setMarks(1);
    setDifficulty('medium');
    setTopic('General');
    setExplanation('');
    setQModal(true);
  };

  const openEditQ = (q: QuestionItem) => {
    setEditingQ(q);
    setPrompt(q.prompt);
    setOptions([...q.options]);
    setCorrectIdx(q.correctOptionIndex);
    setMarks(q.marks);
    setDifficulty(q.difficulty);
    setTopic(q.topic);
    setExplanation(q.explanation || '');
    setQModal(true);
  };

  const handleSaveQ = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBankId) return;
    setSavingQ(true);
    try {
      await api.upsertQuestion({
        id: editingQ?.id,
        bankId: selectedBankId,
        prompt,
        options,
        correctOptionIndex: Number(correctIdx),
        marks: Number(marks),
        difficulty,
        topic,
        explanation,
      });
      pushToast(editingQ ? 'Question updated.' : 'Question added.', 'success');
      setQModal(false);
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setSavingQ(false);
    }
  };

  const handleDeleteQ = async (questionId: string) => {
    try {
      await api.deleteQuestion({ questionId });
      pushToast('Question deleted.', 'success');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    }
  };

  const handleClearBank = async () => {
    if (!selectedBank) return;
    setClearingBank(true);
    try {
      const res = await api.clearQuestionBank({ bankId: selectedBank.id });
      pushToast(`Removed ${res.deleted} questions from "${selectedBank.title}".`, 'success');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setClearingBank(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBankId || !parsedBulkPreview.valid) return;
    setBulkSaving(true);
    try {
      const res = await api.bulkImportQuestions({
        bankId: selectedBankId,
        questions: parsedBulkPreview.items,
      });
      pushToast(`Imported ${res.imported} questions.`, 'success');
      setBulkModal(false);
      setBulkText('');
    } catch (err) {
      pushToast(getFriendlyErrorMessage(err), 'error');
    } finally {
      setBulkSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="space-y-3 lg:col-span-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Question Banks
          </h2>
          <Button
            size="sm"
            onClick={() => {
              setBankTitle('');
              setBankSubject('');
              setBankClassroomId(classrooms[0]?.id || '');
              setBankDesc('');
              setBankModal(true);
            }}
            disabled={classrooms.length === 0}
          >
            <Plus className="h-3.5 w-3.5" />
            New Bank
          </Button>
        </div>

        {banks.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-8 w-8" />}
            title="No question banks"
            description={
              classrooms.length === 0
                ? 'Ask an admin to assign you to a classroom first.'
                : 'Create a question bank to build randomized quizzes.'
            }
          />
        ) : (
          <div className="space-y-2">
            {banks.map((b) => {
              const active = b.id === selectedBankId;
              const cls = classrooms.find((c) => c.id === b.classroomId);
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setSelectedBankId(b.id)}
                  className={`w-full rounded-xl border p-4 text-left transition-colors ${
                    active
                      ? 'border-slate-900 bg-white shadow-sm ring-1 ring-slate-900'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{b.title}</span>
                    <Badge tone="neutral">{b.questionCount} Qs</Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {cls ? `${cls.code} · ` : ''}
                    {b.subject || 'General'}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-4 lg:col-span-8">
        {!selectedBank ? (
          <EmptyState
            title="Select a question bank"
            description="Choose a bank on the left to manage multiple-choice questions."
          />
        ) : (
          <>
            <Card className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-base font-semibold text-slate-900">{selectedBank.title}</h3>
                <p className="text-xs text-slate-500">
                  {questions.length} questions previewed · Answer keys remain hidden from students
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {questions.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-rose-600 hover:bg-rose-50"
                    loading={clearingBank}
                    onClick={() => void handleClearBank()}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear All ({questions.length})
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setBulkModal(true)}>
                  <Upload className="h-3.5 w-3.5" />
                  Bulk Import JSON
                </Button>
                <Button size="sm" onClick={openAddQ}>
                  <Plus className="h-3.5 w-3.5" />
                  Add Question
                </Button>
              </div>
            </Card>

            {loadingQuestions ? (
              <Card>
                <p className="text-sm text-slate-500">Loading questions preview...</p>
              </Card>
            ) : questions.length === 0 ? (
              <EmptyState
                title="Bank is empty"
                description="Add questions individually or use Bulk Import JSON with live preview."
                action={<Button onClick={openAddQ}>Add First Question</Button>}
              />
            ) : (
              <div className="space-y-3">
                {questions.map((q, idx) => (
                  <Card key={q.id} padding="sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-2 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-400">
                            #{idx + 1}
                          </span>
                          <Badge
                            tone={
                              q.difficulty === 'easy'
                                ? 'success'
                                : q.difficulty === 'medium'
                                  ? 'warning'
                                  : 'danger'
                            }
                            className="capitalize"
                          >
                            {q.difficulty}
                          </Badge>
                          <Badge tone="neutral">{q.topic}</Badge>
                          <span className="text-xs font-medium text-slate-500">
                            {q.marks} {q.marks === 1 ? 'mark' : 'marks'}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-slate-900">{q.prompt}</p>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {q.options.map((opt, optIdx) => (
                            <div
                              key={optIdx}
                              className={`rounded-md border px-2.5 py-1.5 text-xs ${
                                optIdx === q.correctOptionIndex
                                  ? 'border-emerald-300 bg-emerald-50 font-medium text-emerald-900'
                                  : 'border-slate-200 bg-slate-50 text-slate-700'
                              }`}
                            >
                              {String.fromCharCode(65 + optIdx)}. {opt}
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Button variant="ghost" size="sm" onClick={() => openEditQ(q)}>
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-rose-600"
                          onClick={() => void handleDeleteQ(q.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* Create Bank Modal */}
      <Modal open={bankModal} onClose={() => setBankModal(false)} title="Create Question Bank">
        <form onSubmit={handleSaveBank} className="space-y-4">
          <Field label="Classroom" htmlFor="qb-cls">
            <Select
              id="qb-cls"
              value={bankClassroomId}
              onChange={(e) => setBankClassroomId(e.target.value)}
              required
            >
              {classrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — Room {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Bank Title" htmlFor="qb-title">
            <Input
              id="qb-title"
              value={bankTitle}
              onChange={(e) => setBankTitle(e.target.value)}
              placeholder="Midterm Cryptography Bank"
              required
            />
          </Field>
          <Field label="Subject" htmlFor="qb-sub">
            <Input
              id="qb-sub"
              value={bankSubject}
              onChange={(e) => setBankSubject(e.target.value)}
              placeholder="Information Security"
            />
          </Field>
          <Field label="Description" htmlFor="qb-desc">
            <Textarea
              id="qb-desc"
              rows={2}
              value={bankDesc}
              onChange={(e) => setBankDesc(e.target.value)}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setBankModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingBank}>
              Create Bank
            </Button>
          </div>
        </form>
      </Modal>

      {/* Add/Edit Question Modal */}
      <Modal
        open={qModal}
        onClose={() => setQModal(false)}
        title={editingQ ? 'Edit Question' : 'Add Question'}
        maxWidth="lg"
      >
        <form onSubmit={handleSaveQ} className="space-y-4">
          <Field label="Question Prompt" htmlFor="q-prompt">
            <Textarea
              id="q-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              required
            />
          </Field>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">Answer Options (min 4)</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setOptions([...options, ''])}
              >
                + Add Option
              </Button>
            </div>
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="correctOption"
                  checked={correctIdx === idx}
                  onChange={() => setCorrectIdx(idx)}
                  aria-label={`Mark option ${idx + 1} as correct`}
                  className="h-4 w-4"
                />
                <Input
                  value={opt}
                  onChange={(e) => {
                    const copy = [...options];
                    copy[idx] = e.target.value;
                    setOptions(copy);
                  }}
                  placeholder={`Option ${String.fromCharCode(65 + idx)}`}
                  required
                />
                {options.length > 4 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      const next = options.filter((_, i) => i !== idx);
                      setOptions(next);
                      if (correctIdx >= next.length) setCorrectIdx(0);
                    }}
                  >
                    Remove
                  </Button>
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Difficulty" htmlFor="q-diff">
              <Select
                id="q-diff"
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </Select>
            </Field>
            <Field label="Topic Tag" htmlFor="q-topic">
              <Input
                id="q-topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                required
              />
            </Field>
            <Field label="Marks" htmlFor="q-marks">
              <Input
                id="q-marks"
                type="number"
                min={0.5}
                step={0.5}
                value={marks}
                onChange={(e) => setMarks(Number(e.target.value))}
                required
              />
            </Field>
          </div>

          <Field label="Explanation (optional)" htmlFor="q-exp">
            <Textarea
              id="q-exp"
              rows={2}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
            />
          </Field>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setQModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={savingQ}>
              Save Question
            </Button>
          </div>
        </form>
      </Modal>

      {/* Bulk Import Modal with Live Preview */}
      <Modal
        open={bulkModal}
        onClose={() => setBulkModal(false)}
        title="Bulk Import Questions (JSON + Preview)"
        description="Paste an array of MCQ objects and verify the live preview below before importing."
        maxWidth="xl"
      >
        <form onSubmit={handleBulkImport} className="space-y-4">
          <Textarea
            rows={7}
            className="font-mono text-xs"
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={`[\n  {\n    "prompt": "Which property guarantees data has not been altered in transit?",\n    "options": ["Confidentiality", "Integrity", "Availability", "Non-repudiation"],\n    "correctOptionIndex": 1,\n    "difficulty": "easy",\n    "topic": "Security Basics",\n    "marks": 1\n  }\n]`}
            required
          />

          {parsedBulkPreview.error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {parsedBulkPreview.error}
            </div>
          )}

          {parsedBulkPreview.valid && (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                <span className="inline-flex items-center gap-1.5">
                  <Eye className="h-3.5 w-3.5" />
                  Preview ({parsedBulkPreview.items.length} questions ready to import)
                </span>
                <span className="text-slate-500">
                  Total after import: {questions.length + parsedBulkPreview.items.length}
                </span>
              </div>
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {parsedBulkPreview.items.map((item, i) => (
                  <div
                    key={i}
                    className="rounded-md border border-slate-200 bg-white p-2.5 text-xs"
                  >
                    <p className="font-medium text-slate-900">
                      #{i + 1}. {item.prompt}
                    </p>
                    <p className="mt-1 text-emerald-700">
                      Correct: {String.fromCharCode(65 + item.correctOptionIndex)}.{' '}
                      {item.options[item.correctOptionIndex]} ·{' '}
                      <span className="text-slate-500">
                        {item.difficulty || 'medium'} · {item.topic || 'General'} ·{' '}
                        {item.marks || 1}m
                      </span>
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setBulkModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={bulkSaving} disabled={!parsedBulkPreview.valid}>
              Import {parsedBulkPreview.valid ? `${parsedBulkPreview.items.length} ` : ''}Questions
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
