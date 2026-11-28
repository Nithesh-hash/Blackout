import { describe, it, expect } from 'vitest';
import { isAngleWithinRange } from '../hooks/useDeviceTilt';
import { getFriendlyErrorMessage } from '../services/api';

describe('Mobile tilt unlock math', () => {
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
});
