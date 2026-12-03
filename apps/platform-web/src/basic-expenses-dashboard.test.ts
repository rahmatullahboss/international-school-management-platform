import { describe, expect, it } from 'vitest';
import { financeReadFailure } from './basic-expenses';

describe('finance dashboard failure classification', () => {
  it('distinguishes configuration from permission, session and transport failures', () => {
    expect(financeReadFailure(409, 'posting-config-required')).toBe('setup');
    expect(financeReadFailure(409, 'opening-period-required')).toBe('setup');
    expect(financeReadFailure(403, 'permission-denied')).toBe('permission');
    expect(financeReadFailure(401)).toBe('session');
    expect(financeReadFailure(503)).toBe('unavailable');
    expect(financeReadFailure(409, 'unknown')).toBe('unavailable');
  });
});
