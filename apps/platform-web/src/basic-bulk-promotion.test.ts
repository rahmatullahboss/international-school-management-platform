import { describe, expect, it } from 'vitest';
import {
  bulkPromotionIdempotencyKey,
  bulkPromotionTargets,
  defaultBulkPromotionRolls,
  eligiblePromotionStudents,
  validateBulkPromotionPlan,
} from './basic-bulk-promotion';

const sections = [
  {
    id: 'sec-1',
    name: 'নূরানী প্রথম - ক',
    year: '2026',
    yearId: 'y1',
    programId: 'p1',
    gradeId: 'g1',
  },
  {
    id: 'sec-2',
    name: 'নূরানী প্রথম - খ',
    year: '2026',
    yearId: 'y1',
    programId: 'p1',
    gradeId: 'g1',
  },
  {
    id: 'sec-3',
    name: 'নূরানী দ্বিতীয় - ক',
    year: '2027',
    yearId: 'y2',
    programId: 'p1',
    gradeId: 'g2',
  },
  {
    id: 'sec-4',
    name: 'সাধারণ ২য় - ক',
    year: '2027',
    yearId: 'y2',
    programId: 'p2',
    gradeId: 'g9',
  },
];

const students = [
  {
    id: 's-2',
    rosterId: 'r-2',
    version: '1',
    name: 'রহিম',
    number: 'N-02',
    sectionId: 'sec-1',
    programId: 'p1',
    gradeId: 'g1',
    roll: 2,
    status: 'active',
    enrollmentStatus: 'active',
    leftOn: null,
  },
  {
    id: 's-1',
    rosterId: 'r-1',
    version: '1',
    name: 'করিম',
    number: 'N-01',
    sectionId: 'sec-1',
    programId: 'p1',
    gradeId: 'g1',
    roll: 1,
    status: 'active',
    enrollmentStatus: 'active',
    leftOn: null,
  },
  {
    id: 's-3',
    rosterId: 'r-3',
    version: '1',
    name: 'সালাম',
    number: 'N-03',
    sectionId: 'sec-1',
    programId: 'p1',
    gradeId: 'g1',
    roll: 3,
    status: 'withdrawn',
    enrollmentStatus: 'withdrawn',
    leftOn: '2026-10-01',
  },
];

describe('bulk class promotion helper', () => {
  it('filters active source students sorted by roll and valid same-program next-grade targets', () => {
    const eligible = eligiblePromotionStudents(students, 'sec-1');
    expect(eligible.map((s) => s.id)).toEqual(['s-1', 's-2']);
    expect(bulkPromotionTargets(sections, sections[0]).map((s) => s.id)).toEqual(['sec-3']);
  });

  it('assigns sequential default rolls and validates duplicate or invalid rolls', () => {
    const eligible = eligiblePromotionStudents(students, 'sec-1');
    const rolls = defaultBulkPromotionRolls(eligible);
    expect(rolls).toEqual({ 's-1': '1', 's-2': '2' });

    const ok = validateBulkPromotionPlan(
      eligible,
      new Set(['s-1', 's-2']),
      rolls,
      'sec-3',
      'বার্ষিক প্রমোশন ২০২৭',
    );
    expect(ok.error).toBeUndefined();
    expect(ok.entries.map((e) => [e.student.id, e.targetRoll])).toEqual([
      ['s-1', 1],
      ['s-2', 2],
    ]);

    const dup = validateBulkPromotionPlan(
      eligible,
      new Set(['s-1', 's-2']),
      { 's-1': '1', 's-2': '1' },
      'sec-3',
      'বার্ষিক প্রমোশন ২০২৭',
    );
    expect(dup.error).toContain('একাধিক');
  });

  it('produces deterministic idempotency keys', () => {
    expect(bulkPromotionIdempotencyKey('s-1', 'r-1', 'sec-3')).toBe('bulk-promote:s-1:r-1:sec-3');
  });
});
