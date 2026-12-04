import { describe, it, expect } from 'vitest';
import { schoolSetupDefaults, singleChoice, subjectPresets } from './school-setup-defaults';
describe('editable setup defaults', () => {
  it('suggests the campus calendar year and an editable starter program', () => {
    const d = schoolSetupDefaults('2026-12-03', [], 0);
    expect(d.year).toMatchObject({ startsOn: '2026-01-01', endsOn: '2026-12-31' });
    expect(d.program.grades.split(',')).toHaveLength(10);
    expect(d.term).toBeUndefined();
  });
  it('uses only an unambiguous parent year and never suggests overlapping existing terms', () => {
    const y = { id: 'year', startsOn: '2026-07-01', endsOn: '2027-06-30' };
    expect(schoolSetupDefaults('2026-12-03', [y], 0).term).toMatchObject({
      startsOn: y.startsOn,
      endsOn: y.endsOn,
    });
    expect(schoolSetupDefaults('2026-12-03', [y], 1).term).toBeUndefined();
    expect(schoolSetupDefaults('2026-12-03', [y, { ...y, id: 'other' }], 0).term).toBeUndefined();
    expect(schoolSetupDefaults('2026-12-03', [y], 0).year).toBeUndefined();
  });
  it('auto-selects only a single known reference', () => {
    expect(singleChoice([])).toBe('');
    expect(singleChoice([{ id: 'x' }])).toBe('x');
    expect(singleChoice([{ id: 'x' }, { id: 'y' }])).toBe('');
    expect(new Set(subjectPresets.map((p) => p.code)).size).toBe(subjectPresets.length);
  });
});
