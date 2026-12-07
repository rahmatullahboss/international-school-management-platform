// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicComponentMarks, type ComponentExamMode } from './basic-component-marks';

const examId = '97000000-0000-4000-8000-000000000001';
const subjectId = '97000000-0000-4000-8000-000000000002';
const studentId = '97000000-0000-4000-8000-000000000003';
let host: HTMLDivElement, root: Root;
let prepared = false,
  canApprove = true,
  canWrite = true,
  final = false;
let writes: Array<Record<string, unknown>>;
let rows: Array<{
  studentId: string;
  name: string;
  roll: number;
  state: 'scored' | 'missing' | null;
  score: number | null;
  absent: boolean;
  resultVersion: number | null;
}>;
let version = 1;
let sourceScore = 65;
let sourceRevision = 0;
const settle = () => new Promise((done) => setTimeout(done, 30));
const mode = (): ComponentExamMode => ({
  ok: true,
  examId,
  mode: 'component',
  prepared,
  examVersion: 3,
  canApprove,
  final,
});
function findButton(text: string) {
  return [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
}
async function render() {
  await act(async () => {
    root.render(
      <BasicComponentMarks
        examId={examId}
        initial={mode()}
        subjects={[{ id: subjectId, name: 'বাংলা', canWrite }]}
      />,
    );
    await settle();
  });
}
async function click(text: string) {
  const button = findButton(text);
  if (!button) throw Error('button missing ' + text);
  await act(async () => {
    button.click();
    await settle();
  });
}
async function select(element: HTMLSelectElement, value: string) {
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  });
}
async function score(element: HTMLInputElement, value: string) {
  await act(async () => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (descriptor?.set) descriptor.set.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  });
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  prepared = false;
  canApprove = true;
  canWrite = true;
  final = false;
  version = 1;
  sourceScore = 65;
  sourceRevision = 0;
  writes = [];
  rows = [
    {
      studentId,
      name: 'পরীক্ষার্থী',
      roll: 1,
      state: null,
      score: null,
      absent: false,
      resultVersion: null,
    },
  ];
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, options?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        'https://school.test',
      );
      if (url.pathname !== '/auth/v1/academics/component-marks') throw Error('Unexpected endpoint');
      if (options?.method === 'POST') {
        if (
          typeof options.body !== 'string' ||
          !new Headers(options.headers)
            .get('idempotency-key')
            ?.startsWith('school-component-marks:')
        )
          throw Error('Missing request');
        const data = JSON.parse(options.body) as Record<string, unknown>;
        writes.push(data);
        if (data.action === 'prepare') {
          prepared = true;
          return Promise.resolve(Response.json({ ok: true, prepared: true }));
        }
        if (data.action === 'correct-decide')
          return Promise.resolve(
            Response.json({
              ok: true,
              decision: data.decision,
              snapshotPublished: data.decision === 'approved',
              revision: data.decision === 'approved' ? 1 : null,
            }),
          );
        if (data.action === 'correct-request')
          return Promise.resolve(
            Response.json({ ok: true, status: 'pending', snapshotPublished: false }),
          );
        if (data.action === 'finalize') {
          final = true;
          return Promise.resolve(Response.json({ ok: true, snapshotPublished: true }));
        }
        if (data.action === 'save') {
          if (data.version !== version)
            return Promise.resolve(
              Response.json(
                {
                  ok: false,
                  reason: 'revision-conflict',
                },
                { status: 409 },
              ),
            );
          version += 1;
          const saved = data.lines as Array<{
            studentId: string;
            state: string;
            score: number | null;
          }>;
          rows = rows.map((row) => {
            const selected = saved.find((l) => l.studentId === row.studentId);
            if (!selected) return row;
            return {
              ...row,
              state: selected.state === 'absent' ? 'missing' : 'scored',
              score: selected.score,
              absent: selected.state === 'absent',
              resultVersion: (row.resultVersion ?? 0) + 1,
            };
          });
          return Promise.resolve(Response.json({ ok: true, version }));
        }
        throw Error('Unexpected action');
      }
      if (url.searchParams.get('view') === 'corrections')
        return Promise.resolve(
          Response.json({
            ok: true,
            examId,
            reviewOnly: true,
            totalCount: 1,
            hasMore: false,
            requests: [
              {
                requestId: '97000000-0000-4000-8000-000000000040',
                studentId,
                student: 'পরীক্ষার্থী',
                subjectId,
                subject: 'বাংলা',
                code: 'WRITTEN',
                releaseHash: 'a'.repeat(64),
                previousState: 'scored',
                previousScore: 65,
                requestedState: 'scored',
                requestedScore: 66,
                reason: 'ভুল নম্বর পুনরায় যাচাই',
                requestedAt: '2026-12-07T00:00:00Z',
                status: 'pending',
              },
            ],
          }),
        );
      if (url.searchParams.get('view') === 'release-plan')
        return Promise.resolve(
          Response.json({
            ok: true,
            evidenceHash: 'a'.repeat(64),
            evidence: {
              students: [{ studentId, gpa: { status: 'calculated', gpa: 5 } }],
              subjects: [{ studentId, subjectId, grade: { passing: true } }],
            },
          }),
        );
      if (url.searchParams.get('view') === 'published-result')
        return Promise.resolve(
          Response.json({
            ok: true,
            snapshotPublished: true,
            examId,
            studentId,
            exam: 'বার্ষিক পরীক্ষা',
            section: 'ষষ্ঠ',
            student: 'পরীক্ষার্থী',
            roll: 1,
            studentNumber: 'QA-1',
            publishedAt: '2026-12-07T00:00:00Z',
            evidenceHash: 'a'.repeat(64),
            gpa: { status: 'calculated', gpa: 5 },
            subjects: [
              {
                subjectId,
                subject: 'বাংলা',
                percent: 91,
                label: 'A+',
                gradePoint: 5,
                passing: true,
                components: [
                  { code: 'WRITTEN', label: 'লিখিত', score: 65, maxMarks: 70, state: 'scored' },
                ],
              },
            ],
          }),
        );
      if (url.searchParams.get('view') === 'correction-source')
        return Promise.resolve(
          Response.json({
            ok: true,
            examId,
            subjectId,
            studentId,
            code: 'WRITTEN',
            releaseHash: 'a'.repeat(64),
            expectedSourceHash: (sourceRevision > 0 ? 'b' : 'a').repeat(64),
            sourceRevision,
            expectedVersion: 2,
            state: 'scored',
            score: sourceScore,
            maxMarks: 70,
          }),
        );
      if (url.searchParams.has('studentId'))
        return Promise.resolve(
          Response.json({
            ok: true,
            snapshotPublished: false,
            preview: { status: 'graded', percent: 91, label: 'A+', gradePoint: 5, passing: true },
          }),
        );
      if (url.searchParams.has('subjectId'))
        return Promise.resolve(
          Response.json({
            ok: true,
            mode: 'component',
            examId,
            subjectId,
            prepared: true,
            final,
            subject: 'বাংলা',
            components: [
              {
                code: 'WRITTEN',
                label: 'লিখিত',
                weight: 70,
                maxMarks: 70,
                assessmentId: '97000000-0000-4000-8000-000000000009',
                version,
                rows,
              },
            ],
          }),
        );
      return Promise.resolve(Response.json(mode()));
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
describe('BASIC-31 component marks browser editor', () => {
  it('prepares only after approver confirmation, without claiming final publication', async () => {
    await render();
    expect(host.textContent).toContain('চূড়ান্ত GPA বা মার্কশিট নয়');
    expect(findButton('Component নম্বর এন্ট্রি প্রস্তুত করুন')).toBeDefined();
    vi.mocked(confirm).mockReturnValueOnce(false);
    await click('Component নম্বর এন্ট্রি প্রস্তুত করুন');
    expect(writes).toHaveLength(0);
    await click('Component নম্বর এন্ট্রি প্রস্তুত করুন');
    expect(writes[0]).toMatchObject({ action: 'prepare', examId, expectedVersion: 3 });
    expect(host.textContent).toContain('Component খাতা প্রস্তুত');
  });
  it('saves numeric component scores and previews grade but does not publish', async () => {
    prepared = true;
    await render();
    const subjectSelect = [...host.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === subjectId),
    );
    if (!subjectSelect) throw Error('subject selector missing');
    await select(subjectSelect, subjectId);
    const input = host.querySelector<HTMLInputElement>('input[data-component-mark-input]');
    if (!input) throw Error('mark input missing');
    await score(input, '65.25');
    expect(findButton('Component নম্বর সংরক্ষণ')?.disabled).toBe(false);
    await click('Component নম্বর সংরক্ষণ');
    expect(writes[0]).toMatchObject({
      action: 'save',
      examId,
      subjectId,
      code: 'WRITTEN',
      version: 1,
      lines: [{ studentId, state: 'scored', score: 65.25 }],
    });
    const previewSelect = [...host.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === studentId),
    );
    if (!previewSelect) throw Error('preview student missing');
    await select(previewSelect, studentId);
    expect(host.textContent).toContain('খসড়া: 91% · A+');
    expect(host.textContent).toContain('চূড়ান্ত GPA বা মার্কশিট নয়');
  });
  it('rejects impossible score values before making a server mutation', async () => {
    prepared = true;
    await render();
    const subjectSelect = [...host.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === subjectId),
    );
    if (!subjectSelect) throw Error('subject missing');
    await select(subjectSelect, subjectId);
    const input = host.querySelector<HTMLInputElement>('input[data-component-mark-input]');
    if (!input) throw Error('input missing');
    await score(input, '70.999');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(findButton('Component নম্বর সংরক্ষণ')?.disabled).toBe(true);
    expect(writes).toHaveLength(0);
  });
  it('requires checked evidence and explicit confirmation before publishing', async () => {
    prepared = true;
    await render();
    expect(findButton('চূড়ান্ত ফল প্রকাশ')).toBeUndefined();
    await click('ফল প্রকাশের প্রস্তুতি যাচাই');
    expect(findButton('চূড়ান্ত ফল প্রকাশ')).toBeDefined();
    vi.mocked(confirm).mockReturnValueOnce(false);
    await click('চূড়ান্ত ফল প্রকাশ');
    expect(writes).toHaveLength(0);
    await click('চূড়ান্ত ফল প্রকাশ');
    expect(writes[0]).toMatchObject({ action: 'finalize', examId, evidenceHash: 'a'.repeat(64) });
    expect(host.textContent).toContain('চূড়ান্ত ফল প্রকাশ সফল');
    expect(findButton('চূড়ান্ত ফল প্রকাশ')).toBeUndefined();
    const subjectSelect = [...host.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === subjectId),
    );
    if (!subjectSelect) throw Error('subject selector missing');
    await select(subjectSelect, subjectId);
    const studentSelect = host.querySelector<HTMLSelectElement>(
      'select[aria-label="প্রকাশিত ফলাফলের শিক্ষার্থী"]',
    );
    if (!studentSelect) throw Error('published-result student selector missing');
    await select(studentSelect, studentId);
    expect(host.textContent).toContain('GPA: 5');
  });
  it('shows only a request-only correction for the assigned teacher after final release', async () => {
    prepared = true;
    final = true;
    canApprove = false;
    canWrite = true;
    await render();
    const subjectSelect = [...host.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === subjectId),
    );
    if (!subjectSelect) throw Error('missing subject select');
    await select(subjectSelect, subjectId);
    expect(findButton('চূড়ান্ত ফল প্রকাশ')).toBeUndefined();
    expect(findButton('Component নম্বর সংরক্ষণ')).toBeUndefined();
    const studentSelect = host.querySelector<HTMLSelectElement>(
      'fieldset[aria-label="প্রকাশিত নম্বর সংশোধনের আবেদন"] select',
    );
    if (!studentSelect) throw Error('correction student select missing');
    await select(studentSelect, studentId);
    expect(host.textContent).toContain('বর্তমান প্রকাশিত নম্বর: 65 / 70');
    expect(findButton('সংশোধনের আবেদন জমা দিন')?.disabled).toBe(true);
    expect(writes).toHaveLength(0);
  });
  it('submits a second correction only against the latest approved source SHA', async () => {
    prepared = true;
    final = true;
    canApprove = false;
    canWrite = true;
    sourceScore = 66;
    sourceRevision = 1;
    await render();
    const subjectSelect = [...host.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === subjectId),
    );
    if (!subjectSelect) throw Error('missing subject select');
    await select(subjectSelect, subjectId);
    const studentSelect = host.querySelector<HTMLSelectElement>(
      'fieldset[aria-label="প্রকাশিত নম্বর সংশোধনের আবেদন"] select',
    );
    if (!studentSelect) throw Error('correction student select missing');
    await select(studentSelect, studentId);
    expect(host.textContent).toContain('বর্তমান প্রকাশিত নম্বর: 66 / 70');
    expect(host.textContent).toContain('সংশোধন সংস্করণ 1');
    const input = host.querySelector<HTMLInputElement>('input[aria-label="সংশোধিত নম্বর"]');
    const reason = host.querySelector<HTMLTextAreaElement>(
      'fieldset[aria-label="প্রকাশিত নম্বর সংশোধনের আবেদন"] textarea',
    );
    if (!input || !reason) throw Error('correction fields missing');
    await score(input, '67');
    await act(async () => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
      if (descriptor?.set) descriptor.set.call(reason, 'Second review confirmed revised source');
      reason.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(findButton('সংশোধনের আবেদন জমা দিন')?.disabled).toBe(false);
    await click('সংশোধনের আবেদন জমা দিন');
    expect(writes[0]).toMatchObject({
      action: 'correct-request',
      examId,
      subjectId,
      studentId,
      code: 'WRITTEN',
      state: 'scored',
      score: 67,
      expectedVersion: 2,
      releaseHash: 'a'.repeat(64),
      expectedSourceHash: 'b'.repeat(64),
    });
  });
  it('requires independent reason before approving or rejecting a correction', async () => {
    prepared = true;
    final = true;
    canApprove = true;
    canWrite = false;
    await render();
    expect(findButton('অপেক্ষমাণ আবেদন দেখুন')).toBeDefined();
    await click('অপেক্ষমাণ আবেদন দেখুন');
    expect(host.textContent).toContain('ভুল নম্বর পুনরায় যাচাই');
    expect(host.textContent).toContain('65');
    expect(host.textContent).toContain('66');
    expect(findButton('সংশোধন অনুমোদন')?.disabled).toBe(true);
    expect(findButton('আবেদন প্রত্যাখ্যান')?.disabled).toBe(true);
    expect(writes).toHaveLength(0);
    const note = host.querySelector<HTMLTextAreaElement>(
      'section[aria-label="সংশোধনের অপেক্ষমাণ আবেদন"] textarea',
    );
    if (!note) throw Error('independent decision note missing');
    await act(async () => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
      if (descriptor?.set) descriptor.set.call(note, 'Independently confirmed the score entry');
      note.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(findButton('সংশোধন অনুমোদন')?.disabled).toBe(false);
    await click('সংশোধন অনুমোদন');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.action).toBe('correct-decide');
    expect(writes[0]?.decision).toBe('approved');
    expect(writes[0]?.expectedReleaseHash).toBe('a'.repeat(64));
    expect(writes[0]?.requestId).toBe('97000000-0000-4000-8000-000000000040');
  });
  it('never offers prepare/save to role without permission or after final lock', async () => {
    prepared = true;
    canApprove = false;
    canWrite = false;
    final = true;
    await render();
    expect(findButton('Component নম্বর এন্ট্রি প্রস্তুত করুন')).toBeUndefined();
    const subjectSelect = [...host.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === subjectId),
    );
    if (!subjectSelect) throw Error('subject missing');
    await select(subjectSelect, subjectId);
    expect(findButton('Component নম্বর সংরক্ষণ')).toBeUndefined();
    expect(writes).toHaveLength(0);
  });
});
