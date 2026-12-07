import { describe, expect, it, vi } from 'vitest';

import { DatabaseMobileReadStore } from './database-mobile-read-store.js';

const tenantId = '40000000-0000-4000-8000-000000000002';
const campusId = '40000000-0000-4000-8000-000000000003';
const studentId = '40000000-0000-4000-8000-000000000010';
const identity = { issuer: 'https://id.example.test', subject: 'synthetic-guardian' };
const scope = { tenantId, campusId, persona: 'guardian' as const };

function payload(reports: unknown) {
  return {
    student: {
      studentId,
      campusId,
      displayName: 'Synthetic Student',
      gradeLabel: 'Current grade',
      relationshipLabel: 'Guardian',
    },
    timetable: [],
    attendance: null,
    publishedResults: [],
    publishedExamReports: reports,
    fees: null,
    messages: null,
    generatedAt: '2026-08-19T13:00:00.000Z',
  };
}

function storeWith(value: unknown) {
  const query = vi.fn().mockResolvedValue([{ payload: value, timeZoneId: 'Asia/Dhaka' }]);
  const store = new DatabaseMobileReadStore({ query });
  return { store, query };
}

describe('S05 verified-family published exam result response', () => {
  it('preserves the legacy dashboard contract while a migration is pending', async () => {
    const legacy = payload([]);
    const { store } = storeWith(legacy);
    const result = await store.familyDashboard(identity, scope, studentId);
    expect(result).toMatchObject({ publishedExamReports: [], publishedResults: [] });
  });

  it('returns the latest revised mark and GPA but no internal correction record', async () => {
    const originalHash = 'a'.repeat(64);
    const revisedHash = 'b'.repeat(64);
    const source = payload([
      {
        examId: '40000000-0000-4000-8000-000000000032',
        exam: 'Final Examination',
        publishedAt: '2026-08-18T12:00:00.000Z',
        originalHash,
        revision: 1,
        revisionHash: revisedHash,
        gpa: { status: 'calculated', gpa: 4.5, internalPolicy: 'not-for-mobile' },
        subjects: [
          {
            subjectId: '40000000-0000-4000-8000-000000000033',
            subject: 'Mathematics',
            percent: 92,
            label: 'A+',
            gradePoint: 5,
            passing: true,
            components: [{ code: 'WRITTEN', state: 'scored', score: 66, maxMarks: 70 }],
          },
        ],
        requestReason: 'not-for-mobile',
      },
    ]);
    const { store, query } = storeWith(source);
    const result = await store.familyDashboard(identity, scope, studentId);
    expect(result).toMatchObject({
      publishedExamReports: [
        {
          revision: 1,
          originalHash,
          revisionHash: revisedHash,
          gpa: { status: 'calculated', gpa: 4.5 },
          subjects: [{ label: 'A+', components: [{ code: 'WRITTEN', score: 66 }] }],
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('not-for-mobile');
    expect(query).toHaveBeenCalledOnce();
  });

  it('fails closed for a missing revision hash or unapproved report shape', async () => {
    const example = {
      examId: '40000000-0000-4000-8000-000000000032',
      exam: 'Synthetic Examination',
      publishedAt: '2026-08-18T12:00:00.000Z',
      originalHash: 'a'.repeat(64),
      revision: 1,
      revisionHash: null,
      gpa: { status: 'calculated', gpa: 5 },
      subjects: [
        {
          subjectId: '40000000-0000-4000-8000-000000000033',
          subject: 'Maths',
          percent: 90,
          label: 'A',
          gradePoint: 5,
          passing: true,
          components: [{ code: 'WRITTEN', state: 'scored', score: 60, maxMarks: 70 }],
        },
      ],
    };
    const { store } = storeWith(payload([example]));
    await expect(store.familyDashboard(identity, scope, studentId)).rejects.toThrow(
      'Mobile family dashboard returned an invalid database response.',
    );
  });
});
