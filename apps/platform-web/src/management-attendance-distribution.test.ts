import { describe, expect, it } from 'vitest';
import { attendanceDistribution } from './management-reads';

describe('management attendance distribution', () => {
  it('uses only the recorded final attendance as the denominator', () => {
    expect(attendanceDistribution({ present: 18, absent: 1, excused: 1, recorded: 20 })).toEqual({
      present: 90,
      absent: 5,
      excused: 5,
    });
  });

  it('does not invent a percentage for an empty register', () => {
    expect(
      attendanceDistribution({ present: 0, absent: 0, excused: 0, recorded: 0 }),
    ).toBeUndefined();
  });

  it('does not chart invalid or inconsistent counts', () => {
    for (const attendance of [
      { present: 18, absent: 1, excused: 1, recorded: 30 },
      { present: -1, absent: 2, excused: 0, recorded: 1 },
      { present: 1.5, absent: 0.5, excused: 0, recorded: 2 },
      { present: Number.NaN, absent: 1, excused: 0, recorded: 1 },
    ]) {
      expect(attendanceDistribution(attendance)).toBeUndefined();
    }
  });
});
