import crypto from 'crypto';
import { DifficultyDistribution, DifficultyLevel, GeneratedQuizSetItem } from '../types/models';

export interface EngineQuestionInput {
  id: string;
  options: string[];
  correctOptionIndex: number;
  marks: number;
  difficulty: DifficultyLevel;
  topic: string;
}

export interface QuizEngineConfig {
  questionsPerStudent: number;
  enrolledStudentCount: number;
  minimumSets?: number;
  difficultyDistribution: DifficultyDistribution;
  topicDistribution?: Record<string, number>;
}

export interface GeneratedSetPayload {
  setNumber: number;
  questionIds: string[];
  orderedItems: GeneratedQuizSetItem[];
  combinationSignature: string;
  fullSignature: string;
  totalMarks: number;
}

export interface QuizEngineResult {
  valid: boolean;
  mode: 'distinct_combinations' | 'full_bank_permutations';
  maxPossibleUniqueSets: number;
  requiredSets: number;
  sets: GeneratedSetPayload[];
  diagnostics: string[];
  error?: string;
}

export function nCr(n: number, r: number): number {
  if (r < 0 || r > n) return 0;
  if (r === 0 || r === n) return 1;
  const k = Math.min(r, n - r);
  let res = 1;
  for (let i = 1; i <= k; i++) {
    res = Math.floor((res * (n - k + i)) / i);
    if (!Number.isFinite(res) || res > 1_000_000_000) return 1_000_000_000;
  }
  return res;
}

export function shuffleArray<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function buildShuffledQuestionItem(q: EngineQuestionInput): GeneratedQuizSetItem {
  const indices = q.options.map((_, idx) => idx);
  const optionOrder = shuffleArray(indices);
  const correctShuffledIndex = optionOrder.indexOf(q.correctOptionIndex);
  if (correctShuffledIndex === -1) {
    throw new Error(`Question ${q.id} has invalid correctOptionIndex ${q.correctOptionIndex}.`);
  }
  return {
    questionId: q.id,
    optionOrder,
    correctShuffledIndex,
    marks: q.marks,
  };
}

function buildSignatures(orderedItems: GeneratedQuizSetItem[]) {
  const combinationSignature = [...orderedItems]
    .map((item) => item.questionId)
    .sort()
    .join('|');
  const fullSignature = orderedItems
    .map((item) => `${item.questionId}:${item.optionOrder.join(',')}`)
    .join('|');
  return { combinationSignature, fullSignature };
}

function validateTopicCounts(
  questions: EngineQuestionInput[],
  topicDistribution?: Record<string, number>
): { ok: boolean; error?: string; cleaned: Record<string, number>; sum: number } {
  const cleaned: Record<string, number> = {};
  let sum = 0;
  if (!topicDistribution) return { ok: true, cleaned, sum: 0 };
  for (const [topic, rawCount] of Object.entries(topicDistribution)) {
    const count = Number(rawCount) || 0;
    if (count < 0) return { ok: false, cleaned, sum: 0, error: `Topic "${topic}" cannot be negative.` };
    if (count > 0) {
      cleaned[topic] = count;
      sum += count;
    }
  }
  for (const [topic, count] of Object.entries(cleaned)) {
    const available = questions.filter((q) => q.topic.toLowerCase() === topic.toLowerCase()).length;
    if (available < count) {
      return {
        ok: false,
        cleaned,
        sum,
        error: `Topic "${topic}" requires ${count} questions, but the bank only has ${available}.`,
      };
    }
  }
  return { ok: true, cleaned, sum };
}

function estimateMaxUniqueCombinations(
  questions: EngineQuestionInput[],
  k: number,
  diff: DifficultyDistribution,
  topics: Record<string, number>
): { maxCombos: number; error?: string } {
  const diffSum = diff.easy + diff.medium + diff.hard;
  if (diffSum > 0 && diffSum !== k) {
    return {
      maxCombos: 0,
      error: `Difficulty distribution (${diff.easy} easy + ${diff.medium} medium + ${diff.hard} hard = ${diffSum}) must equal questions per student (${k}).`,
    };
  }
  const byDiff: Record<DifficultyLevel, EngineQuestionInput[]> = {
    easy: questions.filter((q) => q.difficulty === 'easy'),
    medium: questions.filter((q) => q.difficulty === 'medium'),
    hard: questions.filter((q) => q.difficulty === 'hard'),
  };
  if (diffSum === k) {
    if (byDiff.easy.length < diff.easy) {
      return { maxCombos: 0, error: `Need ${diff.easy} Easy questions, bank has ${byDiff.easy.length}.` };
    }
    if (byDiff.medium.length < diff.medium) {
      return { maxCombos: 0, error: `Need ${diff.medium} Medium questions, bank has ${byDiff.medium.length}.` };
    }
    if (byDiff.hard.length < diff.hard) {
      return { maxCombos: 0, error: `Need ${diff.hard} Hard questions, bank has ${byDiff.hard.length}.` };
    }
    const diffCombos =
      nCr(byDiff.easy.length, diff.easy) *
      nCr(byDiff.medium.length, diff.medium) *
      nCr(byDiff.hard.length, diff.hard);
    if (Object.keys(topics).length === 0) return { maxCombos: Math.min(diffCombos, 1_000_000_000) };
    let topicBound = 1;
    let usedTopicQuestions = 0;
    for (const [topic, cnt] of Object.entries(topics)) {
      const pool = questions.filter((q) => q.topic.toLowerCase() === topic.toLowerCase());
      topicBound = Math.min(1_000_000_000, topicBound * nCr(pool.length, cnt));
      usedTopicQuestions += cnt;
    }
    const remainingPool = questions.filter(
      (q) => !Object.keys(topics).some((t) => t.toLowerCase() === q.topic.toLowerCase())
    );
    const remainingNeeded = k - usedTopicQuestions;
    if (remainingNeeded > 0) {
      topicBound = Math.min(1_000_000_000, topicBound * nCr(remainingPool.length, remainingNeeded));
    }
    return { maxCombos: Math.min(diffCombos, topicBound) };
  }
  return { maxCombos: nCr(questions.length, k) };
}

function matchesConstraints(
  chosen: EngineQuestionInput[],
  diff: DifficultyDistribution,
  useDiff: boolean,
  topics: Record<string, number>
): boolean {
  if (useDiff) {
    let e = 0;
    let m = 0;
    let h = 0;
    for (const q of chosen) {
      if (q.difficulty === 'easy') e++;
      else if (q.difficulty === 'medium') m++;
      else h++;
    }
    if (e !== diff.easy || m !== diff.medium || h !== diff.hard) return false;
  }
  for (const [topic, needed] of Object.entries(topics)) {
    const actual = chosen.filter((q) => q.topic.toLowerCase() === topic.toLowerCase()).length;
    if (actual < needed) return false;
  }
  return true;
}

function sampleOneCombination(
  questions: EngineQuestionInput[],
  k: number,
  diff: DifficultyDistribution,
  useDiff: boolean,
  topics: Record<string, number>
): EngineQuestionInput[] | null {
  const hasTopics = Object.keys(topics).length > 0;
  if (!hasTopics && useDiff) {
    return [
      ...shuffleArray(questions.filter((q) => q.difficulty === 'easy')).slice(0, diff.easy),
      ...shuffleArray(questions.filter((q) => q.difficulty === 'medium')).slice(0, diff.medium),
      ...shuffleArray(questions.filter((q) => q.difficulty === 'hard')).slice(0, diff.hard),
    ];
  }
  if (!hasTopics && !useDiff) return shuffleArray(questions).slice(0, k);

  const selectedIds = new Set<string>();
  const picked: EngineQuestionInput[] = [];
  const remainingDiff: Record<DifficultyLevel, number> = useDiff
    ? { easy: diff.easy, medium: diff.medium, hard: diff.hard }
    : { easy: k, medium: k, hard: k };

  for (const [topic, count] of Object.entries(topics)) {
    const candidates = shuffleArray(
      questions.filter(
        (q) =>
          q.topic.toLowerCase() === topic.toLowerCase() &&
          !selectedIds.has(q.id) &&
          remainingDiff[q.difficulty] > 0
      )
    );
    let taken = 0;
    for (const c of candidates) {
      if (taken >= count) break;
      if (useDiff && remainingDiff[c.difficulty] <= 0) continue;
      selectedIds.add(c.id);
      picked.push(c);
      if (useDiff) remainingDiff[c.difficulty]--;
      taken++;
    }
    if (taken < count) return null;
  }

  if (useDiff) {
    for (const level of ['easy', 'medium', 'hard'] as DifficultyLevel[]) {
      const need = remainingDiff[level];
      if (need > 0) {
        const rest = shuffleArray(
          questions.filter((q) => q.difficulty === level && !selectedIds.has(q.id))
        );
        if (rest.length < need) return null;
        for (let i = 0; i < need; i++) {
          selectedIds.add(rest[i].id);
          picked.push(rest[i]);
        }
      }
    }
  } else {
    const need = k - picked.length;
    if (need > 0) {
      const rest = shuffleArray(questions.filter((q) => !selectedIds.has(q.id)));
      if (rest.length < need) return null;
      picked.push(...rest.slice(0, need));
    }
  }
  if (picked.length !== k) return null;
  return matchesConstraints(picked, diff, useDiff, topics) ? picked : null;
}

export function generateValidatedQuizSets(
  questions: EngineQuestionInput[],
  config: QuizEngineConfig
): QuizEngineResult {
  const diagnostics: string[] = [];
  const k = config.questionsPerStudent;
  const n = questions.length;
  const requiredSets = Math.max(config.enrolledStudentCount, config.minimumSets ?? 5, 1);

  if (n === 0) {
    return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: 0, requiredSets, sets: [], diagnostics, error: 'Question bank has 0 questions.' };
  }
  if (k <= 0 || k > n) {
    return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: 0, requiredSets, sets: [], diagnostics, error: `Questions per student (${k}) must be between 1 and ${n}.` };
  }
  for (const q of questions) {
    if (!q.options || q.options.length < 4) {
      return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: 0, requiredSets, sets: [], diagnostics, error: `Question "${q.id}" needs at least 4 options.` };
    }
    if (q.correctOptionIndex < 0 || q.correctOptionIndex >= q.options.length) {
      return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: 0, requiredSets, sets: [], diagnostics, error: `Question "${q.id}" has invalid correctOptionIndex.` };
    }
  }

  const topicValidation = validateTopicCounts(questions, config.topicDistribution);
  if (!topicValidation.ok) {
    return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: 0, requiredSets, sets: [], diagnostics, error: topicValidation.error };
  }
  if (topicValidation.sum > k) {
    return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: 0, requiredSets, sets: [], diagnostics, error: `Topic distribution sum exceeds questionsPerStudent (${k}).` };
  }

  if (n === k) {
    const seenFull = new Set<string>();
    const sets: GeneratedSetPayload[] = [];
    let maxPerms = 1;
    for (let i = 2; i <= k; i++) maxPerms = Math.min(1_000_000_000, maxPerms * i);
    for (const q of questions) {
      let optFact = 1;
      for (let i = 2; i <= q.options.length; i++) optFact *= i;
      maxPerms = Math.min(1_000_000_000, maxPerms * optFact);
    }
    if (maxPerms < requiredSets) {
      return { valid: false, mode: 'full_bank_permutations', maxPossibleUniqueSets: maxPerms, requiredSets, sets: [], diagnostics, error: `Full-bank mode can only produce ${maxPerms} unique permutations (< ${requiredSets}).` };
    }
    let attempts = 0;
    while (sets.length < requiredSets && attempts < requiredSets * 40) {
      attempts++;
      const orderedItems = shuffleArray(questions).map(buildShuffledQuestionItem);
      const { combinationSignature, fullSignature } = buildSignatures(orderedItems);
      if (seenFull.has(fullSignature)) continue;
      seenFull.add(fullSignature);
      sets.push({
        setNumber: sets.length + 1,
        questionIds: orderedItems.map((i) => i.questionId),
        orderedItems,
        combinationSignature,
        fullSignature,
        totalMarks: orderedItems.reduce((acc, item) => acc + item.marks, 0),
      });
    }
    if (sets.length < requiredSets) {
      return { valid: false, mode: 'full_bank_permutations', maxPossibleUniqueSets: maxPerms, requiredSets, sets: [], diagnostics, error: 'Unable to sample enough distinct permutations.' };
    }
    diagnostics.push(`Bank size equals questions per student (${n}). Generated ${sets.length} uniquely ordered sets.`);
    return { valid: true, mode: 'full_bank_permutations', maxPossibleUniqueSets: maxPerms, requiredSets, sets, diagnostics };
  }

  const diffSum = config.difficultyDistribution.easy + config.difficultyDistribution.medium + config.difficultyDistribution.hard;
  const useDiff = diffSum > 0;
  const comboEstimate = estimateMaxUniqueCombinations(questions, k, config.difficultyDistribution, topicValidation.cleaned);
  if (comboEstimate.error) {
    return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: 0, requiredSets, sets: [], diagnostics, error: comboEstimate.error };
  }
  if (comboEstimate.maxCombos < requiredSets) {
    return {
      valid: false,
      mode: 'distinct_combinations',
      maxPossibleUniqueSets: comboEstimate.maxCombos,
      requiredSets,
      sets: [],
      diagnostics,
      error: `Insufficient unique question combinations: requires ${requiredSets} unique sets, max possible is ${comboEstimate.maxCombos}.`,
    };
  }

  const seenCombinations = new Set<string>();
  const sets: GeneratedSetPayload[] = [];
  const maxAttempts = Math.max(requiredSets * 80, 5000);
  let attempts = 0;
  while (sets.length < requiredSets && attempts < maxAttempts) {
    attempts++;
    const chosen = sampleOneCombination(questions, k, config.difficultyDistribution, useDiff, topicValidation.cleaned);
    if (!chosen) continue;
    const orderedItems = shuffleArray(chosen).map(buildShuffledQuestionItem);
    const { combinationSignature, fullSignature } = buildSignatures(orderedItems);
    if (seenCombinations.has(combinationSignature)) continue;
    seenCombinations.add(combinationSignature);
    sets.push({
      setNumber: sets.length + 1,
      questionIds: orderedItems.map((i) => i.questionId),
      orderedItems,
      combinationSignature,
      fullSignature,
      totalMarks: orderedItems.reduce((acc, item) => acc + item.marks, 0),
    });
  }

  if (sets.length < requiredSets) {
    return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: comboEstimate.maxCombos, requiredSets, sets: [], diagnostics, error: `Only generated ${sets.length} of ${requiredSets} unique combinations.` };
  }
  const expectedMarks = sets[0].totalMarks;
  const unequalSet = sets.find((s) => s.totalMarks !== expectedMarks);
  if (unequalSet) {
    return { valid: false, mode: 'distinct_combinations', maxPossibleUniqueSets: comboEstimate.maxCombos, requiredSets, sets: [], diagnostics, error: `Unequal total marks across generated sets (${expectedMarks} vs ${unequalSet.totalMarks}).` };
  }

  diagnostics.push(`Validated ${comboEstimate.maxCombos.toLocaleString()} max combinations; generated ${sets.length} unique sets.`);
  return { valid: true, mode: 'distinct_combinations', maxPossibleUniqueSets: comboEstimate.maxCombos, requiredSets, sets, diagnostics };
}
