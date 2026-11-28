import { describe, it, expect } from 'vitest';
import { isAngleWithinRange } from '../hooks/useDeviceTilt';
import { getFriendlyErrorMessage } from '../services/api';
import { generateValidatedQuizSets } from '../utils/quizEngine';

describe('Mobile tilt unlock & Spark Quiz Engine', () => {
  it('accepts tilt angles within configured target ± tolerance', () => {
    expect(isAngleWithinRange(25, 25, 12)).toBe(true);
    expect(isAngleWithinRange(13, 25, 12)).toBe(true);
    expect(isAngleWithinRange(37, 25, 12)).toBe(true);
  });

  it('rejects flat, vertical, or null angles outside tolerance', () => {
    expect(isAngleWithinRange(0, 25, 12)).toBe(false);
    expect(isAngleWithinRange(65, 25, 12)).toBe(false);
    expect(isAngleWithinRange(null, 25, 12)).toBe(false);
  });

  it('formats Firebase error messages cleanly', () => {
    expect(getFriendlyErrorMessage({ message: 'FirebaseError: Permission denied' })).toBe(
      'Permission denied'
    );
  });

  it('generates unique shuffled sets in browser-compatible Quiz Engine', () => {
    const bank = Array.from({ length: 12 }, (_, i) => ({
      id: `q_${i}`,
      prompt: `Question ${i}`,
      options: ['A', 'B', 'C', 'D'],
      correctOptionIndex: i % 4,
      marks: 1,
      difficulty: (['easy', 'medium', 'hard'] as const)[i % 3],
      topic: 'Security',
    }));
    const res = generateValidatedQuizSets(bank, {
      questionsPerStudent: 6,
      enrolledStudentCount: 15,
      difficultyDistribution: { easy: 2, medium: 2, hard: 2 },
    });
    expect(res.valid).toBe(true);
    expect(res.sets.length).toBe(15);
    expect(new Set(res.sets.map((s) => s.combinationSignature)).size).toBe(15);
  });
});
