import { describe, expect, it } from 'vitest';

import { formatOperatorMinorAmount } from './production-operator-money';

describe('authoritative operator money display', () => {
  it('shows BDT minor-unit strings as readable taka without changing the source', () => {
    const source = '125000';
    expect(formatOperatorMinorAmount('BDT', source)).toBe('৳১,২৫০.০০');
    expect(formatOperatorMinorAmount('BDT', '0')).toBe('৳০.০০');
    expect(formatOperatorMinorAmount('BDT', '-125')).toBe('−৳১.২৫');
    expect(source).toBe('125000');
  });

  it('uses ISO currency fraction precision rather than assuming all currencies have paisa', () => {
    expect(formatOperatorMinorAmount('JPY', '12500')).toBe('JPY ১২,৫০০');
    expect(formatOperatorMinorAmount('KWD', '12500')).toBe('KWD ১২.৫০০');
  });

  it('keeps exact digits even above JavaScript safe integer precision', () => {
    const minor = '900719925474099312345';
    const whole = (BigInt(minor) / 100n).toLocaleString('bn-BD');
    expect(formatOperatorMinorAmount('BDT', minor)).toBe(`৳${whole}.৪৫`);
    expect(formatOperatorMinorAmount('BDT', minor)).not.toContain('minor units');
  });

  it('does not silently guess invalid input amounts or currencies', () => {
    expect(formatOperatorMinorAmount('BDT', '12.50')).toBe('BDT 12.50 minor units');
    expect(formatOperatorMinorAmount('INVALID', '125000')).toBe('INVALID 125000 minor units');
  });
});
