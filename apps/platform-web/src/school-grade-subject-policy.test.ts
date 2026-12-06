import { describe, expect, it } from 'vitest';
import type { Setup } from './basic-school-setup';
import {
  availableGradeSubjects,
  validateGradeSubjectDraft,
  type GradeSubjectAllocation,
} from './school-grade-subject-policy';

const data = (): Setup => ({
  ok: true,
  school: 'QA Institution',
  campus: 'Main',
  date: '2026-12-06',
  timezone: 'Asia/Dhaka',
  singleCampus: true,
  canSetup: true,
  canRoles: true,
  financeReady: false,
  dailyPolicyId: null,
  years: [],
  terms: [],
  curricula: [
    { id: 'general', name: 'General' },
    { id: 'noorani', name: 'Noorani' },
  ],
  programs: [
    {
      id: 'general-program',
      name: 'General',
      curriculumId: 'general',
      grades: [
        { id: 'g1', name: '1' },
        { id: 'g10', name: '10' },
      ],
    },
    {
      id: 'noorani-program',
      name: 'Noorani',
      curriculumId: 'noorani',
      grades: [{ id: 'ng1', name: 'Noorani First' }],
    },
  ],
  courses: [
    { id: 'bangla', name: 'বাংলা', curriculumId: 'general' },
    { id: 'math', name: 'গণিত', curriculumId: 'general' },
    { id: 'physics', name: 'পদার্থবিজ্ঞান', curriculumId: 'general' },
    { id: 'arabic', name: 'আরবি', curriculumId: 'noorani' },
    { id: 'quran', name: 'কুরআন', curriculumId: 'noorani' },
  ],
  sections: [],
  staff: [],
  assignments: [],
  policies: [],
  permissions: [],
  roles: [],
});
const row = (overrides: Partial<GradeSubjectAllocation> = {}): GradeSubjectAllocation => ({
  programId: 'general-program',
  gradeId: 'g1',
  courseId: 'bangla',
  requirement: 'required',
  ...overrides,
});
describe('S04 class-wise subject allocation preflight (not persisted)', () => {
  it('accepts same-curriculum subjects with required/optional/fourth types without mutating snapshot', () => {
    const snapshot = data();
    const before = structuredClone(snapshot);
    const result = validateGradeSubjectDraft(snapshot, [
      row(),
      row({ courseId: 'math', requirement: 'optional' }),
      row({ courseId: 'physics', requirement: 'fourth' }),
    ]);
    expect(result.map((item) => item.requirement)).toEqual(['required', 'optional', 'fourth']);
    expect(snapshot).toEqual(before);
  });
  it('denies subjects from another education track', () => {
    expect(() => validateGradeSubjectDraft(data(), [row({ courseId: 'quran' })])).toThrow(
      'পাঠ্যক্রম',
    );
  });
  it('denies grades from another program, and unknown programs', () => {
    expect(() => validateGradeSubjectDraft(data(), [row({ gradeId: 'ng1' })])).toThrow('প্রোগ্রাম');
    expect(() => validateGradeSubjectDraft(data(), [row({ programId: 'alien' })])).toThrow(
      'প্রোগ্রাম',
    );
  });
  it('denies repeated assignments and unexpected policy kinds', () => {
    expect(() =>
      validateGradeSubjectDraft(data(), [row(), row({ requirement: 'optional' })]),
    ).toThrow('পুনরাবৃত্তি');
    expect(() =>
      validateGradeSubjectDraft(data(), [row({ requirement: 'other' as 'required' })]),
    ).toThrow('ধরন');
  });
  it('denies unauthorized or multi-campus configuration and empty requests', () => {
    const snapshot = data();
    snapshot.canSetup = false;
    expect(() => validateGradeSubjectDraft(snapshot, [row()])).toThrow('অনুমতি');
    snapshot.canSetup = true;
    snapshot.singleCampus = false;
    expect(() => validateGradeSubjectDraft(snapshot, [row()])).toThrow('অনুমতি');
    snapshot.singleCampus = true;
    expect(() => validateGradeSubjectDraft(snapshot, [])).toThrow('১–১০০');
  });
  it('keeps all same-curriculum courses for legacy unconfigured grades', () => {
    const res = availableGradeSubjects(data(), 'general-program', 'g10', [row()]);
    expect(res.mode).toBe('legacy-curriculum');
    expect(res.courses.map((subject) => subject.id)).toEqual(['bangla', 'math', 'physics']);
  });
  it('filters mapped grade choices without affecting other curricula', () => {
    const policy = [
      row(),
      row({ courseId: 'math', requirement: 'elective' }),
      row({ programId: 'noorani-program', gradeId: 'ng1', courseId: 'arabic' }),
    ];
    const first = availableGradeSubjects(data(), 'general-program', 'g1', policy);
    expect(first.mode).toBe('allocated');
    expect(first.courses.map((item) => item.id)).toEqual(['bangla', 'math']);
    const other = availableGradeSubjects(data(), 'noorani-program', 'ng1', policy);
    expect(other.courses.map((item) => item.id)).toEqual(['arabic']);
  });
  it('denies invalid lookups instead of showing unrelated subjects', () => {
    expect(() => availableGradeSubjects(data(), 'noorani-program', 'g1', [])).toThrow('যাচাই');
  });
});
