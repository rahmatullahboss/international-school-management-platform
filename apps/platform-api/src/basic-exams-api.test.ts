import { describe, expect, it } from 'vitest';
import { handleBasicCashCounter, parseBasicExamMutation } from './basic-cash-counter-api.js';
const id = '96000000-0000-4000-8000-000000000015';
const url = 'https://web.example.test/auth/v1/academics/exams';
const env = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/test',
  AUTH_SESSION_SECRET: 'x'.repeat(40),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
  RUNTIME_MUTATION_SOURCE: 'database',
  AUTH_ALLOWED_WEB_ORIGINS: 'https://web.example.test',
};
const create = { action: 'create', sectionId: id, title: 'বার্ষিক পরীক্ষা' };
const subject = {
  action: 'subject',
  examId: id,
  version: 1,
  courseId: id,
  teacherId: id,
  date: '2026-12-02',
  startsAt: '09:00',
  endsAt: '10:00',
  maxMarks: 100,
};
const publish = { action: 'publish', examId: id, version: 2, studentIds: [id] };
const question = {
  action: 'question-save',
  examId: id,
  subjectId: id,
  version: 0,
  body: '১। বাংলা ভাষার গুরুত্ব লিখ।\n২। একটি অনুচ্ছেদ লিখ।',
};
const post = (body: unknown, origin = 'https://web.example.test') =>
  new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'idempotency-key': 'exam-test-001' },
    body: JSON.stringify(body),
  });
describe('Basic exam HTTP boundary', () => {
  it('validates exact command contracts and rejects spoofed authority', () => {
    for (const body of [
      create,
      subject,
      publish,
      question,
      { action: 'question-finalize', examId: id, subjectId: id, version: 1 },
    ])
      expect(parseBasicExamMutation(body)).toBeDefined();
    for (const body of [
      { ...create, tenantId: id },
      { ...subject, endsAt: '08:00' },
      { ...subject, maxMarks: 0 },
      { ...publish, studentIds: [id, id] },
      { ...publish, studentIds: [] },
      { ...question, body: '' },
      { ...question, body: 'ক'.repeat(24001) },
      { ...question, approvedBy: id },
    ])
      expect(parseBasicExamMutation(body)).toBeUndefined();
  });
  it('requires production DB-backed signed session, trusted origin and exact read scope', async () => {
    expect((await handleBasicCashCounter(new Request(url), env))?.status).toBe(401);
    expect(
      (await handleBasicCashCounter(new Request(url + '?view=detail&examId=' + id), env))?.status,
    ).toBe(401);
    expect(
      (
        await handleBasicCashCounter(
          new Request(url + '?view=question&examId=' + id + '&subjectId=' + id),
          env,
        )
      )?.status,
    ).toBe(401);
    expect(
      (await handleBasicCashCounter(new Request(url + '?view=question&examId=' + id), env))?.status,
    ).toBe(400);
    expect((await handleBasicCashCounter(post(question), env))?.status).toBe(401);
    expect(
      (await handleBasicCashCounter(post(question, 'https://evil.example.test'), env))?.status,
    ).toBe(403);
    expect((await handleBasicCashCounter(post({ ...question, campusId: id }), env))?.status).toBe(
      400,
    );
    expect(
      (await handleBasicCashCounter(post(question), { ...env, RUNTIME_MUTATION_SOURCE: 'memory' }))
        ?.status,
    ).toBe(503);
  });
});
