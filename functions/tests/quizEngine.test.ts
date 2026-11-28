import { describe, it, expect } from 'vitest';
import {
  EngineQuestionInput,
  generateValidatedQuizSets,
  nCr,
} from '../src/utils/quizEngine';

function makeBank(count: number, marks = 2): EngineQuestionInput[] {
  const diffs: Array<'easy' | 'medium' | 'hard'> = ['easy', 'medium', 'hard'];
  const topics = ['Security', 'Networking', 'Databases', 'Algorithms'];
  return Array.from({ length: count }, (_, i) => ({
    id: `q_${i + 1}`,
    options: ['Opt A', 'Opt B', 'Opt C', 'Opt D'],
    correctOptionIndex: i % 4,
    marks,
    difficulty: diffs[i % 3],
    topic: topics[i % topics.length],
  }));
}

describe('Dynamic Quiz Engine', () => {
  it('computes binomial coefficients accurately', () => {
    expect(nCr(20, 10)).toBe(184756);
    expect(nCr(10, 10)).toBe(1);
    expect(nCr(5, 6)).toBe(0);
  });

  it('generates 70 strictly unique question combinations for 70 students from a 20-question bank (10 per student)', () => {
    const bank = makeBank(20);
    const result = generateValidatedQuizSets(bank, {
      questionsPerStudent: 10,
      enrolledStudentCount: 70,
      minimumSets: 7,
      difficultyDistribution: { easy: 0, medium: 0, hard: 0 },
    });

    expect(result.valid).toBe(true);
    expect(result.mode).toBe('distinct_combinations');
    expect(result.sets.length).toBe(70);

    const uniqueCombos = new Set(result.sets.map((s) => s.combinationSignature));
    expect(uniqueCombos.size).toBe(70);

    // Verify option randomization preserves correct answer mapping
    const bankMap = new Map(bank.map((q) => [q.id, q]));
    for (const set of result.sets) {
      expect(set.totalMarks).toBe(20);
      for (const item of set.orderedItems) {
        const orig = bankMap.get(item.questionId)!;
        expect(item.optionOrder.length).toBe(4);
        expect(item.optionOrder[item.correctShuffledIndex]).toBe(orig.correctOptionIndex);
      }
    }
  });

  it('blocks session launch when bank cannot produce enough unique combinations for classroom size', () => {
    // C(6, 5) = 6 unique combinations, insufficient for 15 enrolled students
    const bank = makeBank(6);
    const result = generateValidatedQuizSets(bank, {
      questionsPerStudent: 5,
      enrolledStudentCount: 15,
      minimumSets: 5,
      difficultyDistribution: { easy: 0, medium: 0, hard: 0 },
    });

    expect(result.valid).toBe(false);
    expect(result.sets.length).toBe(0);
    expect(result.error).toContain('Insufficient unique question combinations');
  });

  it('uses all questions and generates unique question/option permutations when bank size equals questions per student', () => {
    const bank = makeBank(10);
    const result = generateValidatedQuizSets(bank, {
      questionsPerStudent: 10,
      enrolledStudentCount: 25,
      minimumSets: 5,
      difficultyDistribution: { easy: 0, medium: 0, hard: 0 },
    });

    expect(result.valid).toBe(true);
    expect(result.mode).toBe('full_bank_permutations');
    expect(result.sets.length).toBe(25);
    const uniqueFullSigs = new Set(result.sets.map((s) => s.fullSignature));
    expect(uniqueFullSigs.size).toBe(25);
  });

  it('enforces balanced difficulty and topic distributions', () => {
    const bank = makeBank(24); // 8 easy, 8 medium, 8 hard; 6 per topic
    const result = generateValidatedQuizSets(bank, {
      questionsPerStudent: 9,
      enrolledStudentCount: 20,
      difficultyDistribution: { easy: 3, medium: 3, hard: 3 },
      topicDistribution: { Security: 2, Networking: 2 },
    });

    expect(result.valid).toBe(true);
    expect(result.sets.length).toBe(20);
    const bankMap = new Map(bank.map((q) => [q.id, q]));

    for (const set of result.sets) {
      const counts = { easy: 0, medium: 0, hard: 0 };
      let sec = 0;
      let net = 0;
      for (const item of set.orderedItems) {
        const q = bankMap.get(item.questionId)!;
        counts[q.difficulty]++;
        if (q.topic === 'Security') sec++;
        if (q.topic === 'Networking') net++;
      }
      expect(counts).toEqual({ easy: 3, medium: 3, hard: 3 });
      expect(sec).toBeGreaterThanOrEqual(2);
      expect(net).toBeGreaterThanOrEqual(2);
    }
  });
});
