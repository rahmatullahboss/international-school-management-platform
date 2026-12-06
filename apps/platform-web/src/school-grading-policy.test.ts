import { describe, expect, it } from 'vitest';
import {
  suggestedGradingPolicy,
  validateSchoolGradingPolicy,
  evaluateSchoolGrade,
  evaluateSchoolGpa,
  type SchoolGradingPolicy,
  type GradingOutcome,
} from './school-grading-policy';
const base = () => suggestedGradingPolicy();
const component = (earned: number | null, absent = false) => [
  { code: 'WRITTEN', earned, max: 100, absent },
];
const graded = (gradePoint: number | null, passing = true): GradingOutcome => ({
  status: 'graded',
  percent: 75,
  label: 'A',
  gradePoint,
  passing,
  componentFailures: [],
  componentPercentages: { WRITTEN: 75 },
});

describe('S05 editable institution grading policy validation', () => {
  it('accepts a general numeric scale and explicit qualitative scale without GPA', () => {
    expect(validateSchoolGradingPolicy(base())).toEqual([]);
    const q: SchoolGradingPolicy = {
      ...base(),
      mode: 'qualitative',
      bands: [
        { label: 'চর্চা প্রয়োজন', minPercent: 0, gradePoint: null, passing: false },
        { label: 'অগ্রগতি', minPercent: 40, gradePoint: null, passing: true },
      ],
    };
    expect(validateSchoolGradingPolicy(q)).toEqual([]);
    expect(evaluateSchoolGrade(q, component(88))).toMatchObject({
      status: 'graded',
      label: 'অগ্রগতি',
      passing: true,
      gradePoint: null,
    });
    expect(evaluateSchoolGpa(q, [{ role: 'required', outcome: graded(5) }])).toEqual({
      status: 'not-applicable',
    });
  });
  it('rejects duplicate components, invalid percentage sums, NaN weights and unknown threshold bands', () => {
    const p = base();
    expect(
      validateSchoolGradingPolicy({
        ...p,
        components: [
          { ...p.components[0]!, weight: 70 },
          { ...p.components[0]!, weight: 30 },
        ],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateSchoolGradingPolicy({
        ...p,
        components: [{ ...p.components[0]!, weight: Number.NaN }],
      }).length,
    ).toBeGreaterThan(0);
    expect(validateSchoolGradingPolicy({ ...p, bands: p.bands.slice(1) }).length).toBeGreaterThan(
      0,
    );
    expect(
      validateSchoolGradingPolicy({ ...p, bands: [p.bands[0]!, { ...p.bands[1]!, minPercent: 0 }] })
        .length,
    ).toBeGreaterThan(0);
    expect(
      validateSchoolGradingPolicy({ ...p, optionalBonus: { cap: -1, threshold: 2 } }).length,
    ).toBeGreaterThan(0);
  });
  it('rejects fractional precision beyond two decimal places before publishing', () => {
    const p = base();
    expect(
      validateSchoolGradingPolicy({
        ...p,
        components: [
          { code: 'WRITTEN', label: 'Written', weight: 33.333, minimumPass: 0 },
          { code: 'MCQ', label: 'Multiple choice', weight: 66.667, minimumPass: 0 },
        ],
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateSchoolGradingPolicy({
        ...p,
        bands: [p.bands[0]!, { ...p.bands[1]!, minPercent: 33.333 }, ...p.bands.slice(2)],
      }).length,
    ).toBeGreaterThan(0);
  });
  it('maps exact threshold boundaries and rounds before band lookup', () => {
    const p = base();
    expect(evaluateSchoolGrade(p, component(32.994))).toMatchObject({
      status: 'graded',
      percent: 32.99,
      label: 'F',
      passing: false,
      gradePoint: null,
    });
    expect(evaluateSchoolGrade(p, component(33))).toMatchObject({
      status: 'graded',
      percent: 33,
      label: 'D',
      passing: true,
      gradePoint: 1,
    });
    expect(evaluateSchoolGrade(p, component(80))).toMatchObject({
      status: 'graded',
      label: 'A+',
      passing: true,
      gradePoint: 5,
    });
  });
  it('keeps unrecorded and absent results incomplete, unless explicit zero-for-absent is chosen', () => {
    const p = base();
    expect(evaluateSchoolGrade(p, [])).toEqual({ status: 'incomplete', missing: ['WRITTEN'] });
    expect(evaluateSchoolGrade(p, component(null, true))).toEqual({
      status: 'incomplete',
      missing: ['WRITTEN'],
    });
    expect(evaluateSchoolGrade({ ...p, missing: 'zero' }, component(null, true))).toMatchObject({
      status: 'graded',
      percent: 0,
      passing: false,
    });
    expect(evaluateSchoolGrade({ ...p, missing: 'zero' }, component(null))).toEqual({
      status: 'incomplete',
      missing: ['WRITTEN'],
    });
  });
  it('uses weighted written/MCQ/practical marks and independent minimum pass', () => {
    const p: SchoolGradingPolicy = {
      ...base(),
      components: [
        { code: 'WRITTEN', label: 'লিখিত', weight: 50, minimumPass: 33 },
        { code: 'MCQ', label: 'বহুনির্বাচনী', weight: 30, minimumPass: 33 },
        { code: 'PRACTICAL', label: 'ব্যবহারিক', weight: 20, minimumPass: 50 },
      ],
    };
    expect(validateSchoolGradingPolicy(p)).toEqual([]);
    const result = evaluateSchoolGrade(p, [
      { code: 'WRITTEN', earned: 45, max: 50 },
      { code: 'MCQ', earned: 28, max: 30 },
      { code: 'PRACTICAL', earned: 3, max: 20 },
    ]);
    expect(result).toMatchObject({
      status: 'graded',
      percent: 76,
      label: 'A',
      passing: false,
      componentFailures: ['PRACTICAL'],
      gradePoint: null,
    });
  });
  it('throws on forged, duplicated or impossible score data rather than silently fixing it', () => {
    const p = base();
    expect(() => evaluateSchoolGrade(p, [{ code: 'WRITTEN', earned: 101, max: 100 }])).toThrow(
      'invalid-score',
    );
    expect(() =>
      evaluateSchoolGrade(p, [{ code: 'WRITTEN', earned: Number.POSITIVE_INFINITY, max: 100 }]),
    ).toThrow('invalid-score');
    expect(() => evaluateSchoolGrade(p, [...component(40), ...component(50)])).toThrow(
      'invalid-score',
    );
    expect(() => evaluateSchoolGrade(p, [{ code: 'OTHER', earned: 4, max: 5 }])).toThrow(
      'unknown-component',
    );
  });
  it('caps optional fourth subject GPA contribution and never raises a failed core result', () => {
    const p = { ...base(), optionalBonus: { threshold: 2, cap: 3 } };
    const results = [
      { role: 'required' as const, outcome: graded(4) },
      { role: 'required' as const, outcome: graded(3) },
      { role: 'fourth' as const, outcome: graded(5) },
    ];
    expect(evaluateSchoolGpa(p, results)).toEqual({
      status: 'calculated',
      gpa: 5,
      compulsorySubjects: 2,
      bonus: 3,
    });
    expect(
      evaluateSchoolGpa(p, [
        ...results.slice(0, 1),
        { role: 'required', outcome: graded(null, false) },
        results[2]!,
      ]),
    ).toEqual({ status: 'failed' });
    expect(
      evaluateSchoolGpa(p, [
        { role: 'required', outcome: { status: 'incomplete', missing: ['WRITTEN'] } },
      ]),
    ).toEqual({ status: 'incomplete' });
  });
  it('refuses to infer optional fourth-subject rules when institution did not configure them', () => {
    const p = base();
    expect(
      evaluateSchoolGpa(p, [
        { role: 'required', outcome: graded(4) },
        { role: 'fourth', outcome: graded(5) },
      ]),
    ).toEqual({ status: 'calculated', gpa: 4, compulsorySubjects: 1, bonus: 0 });
    expect(
      evaluateSchoolGpa(p, [
        { role: 'required', outcome: graded(4) },
        { role: 'fourth', outcome: graded(5) },
        { role: 'fourth', outcome: graded(4) },
      ]),
    ).toEqual({ status: 'not-applicable' });
  });
});
