import { Buffer } from 'node:buffer';
import { TimetableDocument } from '../../apps/platform-web/src/basic-timetable';
import { ExamMarksheet } from '../../apps/platform-web/src/basic-exam-marks';
import {
  ComponentReportCard,
  type PublishedResult,
} from '../../apps/platform-web/src/basic-component-report-card';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StudentIdCard } from '../../apps/platform-web/src/basic-student-cards';
import { AdmitCard, QuestionPaper } from '../../apps/platform-web/src/basic-exams';
import { CashReceiptDocument } from '../../apps/platform-web/src/basic-cash-counter';
import { MonthlyAttendanceTable } from '../../apps/platform-web/src/basic-daily-attendance';
import { SchoolPrintHeader } from '../../apps/platform-web/src/basic-school-branding';
const jpeg =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKoAH//Z';
const id = '96000000-0000-4000-8000-000000000015';
const school = 'পরীক্ষামূলক বিদ্যালয়';
const campus = 'মূল ক্যাম্পাস';
const name = 'মুহাম্মদ পরীক্ষামূলক শিক্ষার্থী আব্দুল্লাহ আল মাহমুদ';
const subjects = Array.from({ length: 5 }, (_, i) => ({
  id: String(i),
  courseId: id,
  name: ['বাংলা', 'গণিত', 'ইংরেজি', 'বিজ্ঞান', 'বাংলাদেশ ও বিশ্বপরিচয়'][i]!,
  teacherId: id,
  teacher: 'পরীক্ষামূলক শিক্ষক',
  date: '2026-12-0' + (i + 2),
  startsAt: '09:00:00',
  endsAt: '10:00:00',
  maxMarks: 100,
  canWrite: true,
  questionVersion: 2,
  questionFinal: true,
}));
const candidates = Array.from({ length: 12 }, (_, i) => ({
  studentId: String(i),
  studentNumber: 'QA-' + String(i + 1).padStart(3, '0'),
  name,
  roll: i + 1,
}));
const detail = {
  ok: true as const,
  school,
  campus,
  examId: id,
  title: 'বার্ষিক পরীক্ষা',
  section: 'ষষ্ঠ শ্রেণি — ক শাখা',
  state: 'published' as const,
  version: 6,
  subjects,
  courses: [],
  teachers: [],
  roster: [],
  candidates,
};
const brand = {
  ok: true as const,
  school,
  campus,
  canEdit: false,
  revision: 1,
  address: 'পরীক্ষামূলক ঠিকানা, বাংলাদেশ',
  phone: '01234567890',
  email: 'office@example.test',
  schoolCode: 'QA-1',
  motto: 'শিক্ষা ও শৃঙ্খলা',
  palette: 'green' as const,
  inkSaver: false,
  logoId: id,
  logoJpeg: jpeg,
  logoSha256: null,
};
const css = [
  'basic-school-branding.css',
  'basic-student-cards.css',
  'basic-exams.css',
  'basic-cash-counter.css',
  'basic-daily-attendance.css',
  'basic-exam-marks.css',
  'basic-timetable.css',
]
  .map((n) => readFileSync('apps/platform-web/src/' + n, 'utf8'))
  .join('\n');
let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});
async function render(html: string): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  await page.route('https://school.fixture.test/**', (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/auth/v1/office/student-cards')
      return r.fulfill({
        contentType: 'image/jpeg',
        body: (Buffer as unknown as { from(value: string, encoding: 'base64'): Uint8Array }).from(
          jpeg,
          'base64',
        ),
      });
    return r.fulfill({
      contentType: 'text/html; charset=utf-8',
      body:
        '<!doctype html><html lang="bn"><head><meta charset="utf-8"><style>' +
        css +
        '</style></head><body><div><aside>NOT-PRINTED-NAV</aside><main>' +
        html +
        '</main></div></body></html>',
    });
  });
  await page.goto('https://school.fixture.test/');
  await page.evaluate(() => document.fonts.ready);
  await page.emulateMedia({ media: 'print' });
  return page;
}
async function pages(page: Page): Promise<number> {
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect(pdf.length).toBeGreaterThan(5000);
  return (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length;
}
describe('Chromium Basic V1 print rendering (synthetic fixtures, no live device/DB)', () => {
  it('renders private-photo card grid across pages and hides navigation', async () => {
    const html = renderToStaticMarkup(
      <div className="basic-id-print-sheet" data-ready="yes">
        {candidates.map((c) => (
          <StudentIdCard
            key={c.studentId}
            school={school}
            campus={campus}
            brand={brand}
            sectionId={id}
            card={{ ...c, section: detail.section, year: '২০২৬', photoId: id, photoReady: true }}
            onReady={() => {}}
            onError={() => {}}
          />
        ))}
      </div>,
    );
    const page = await render(html);
    try {
      await page
        .locator('.id-card-student-photo')
        .first()
        .evaluate((img: HTMLImageElement) => img.decode());
      expect(await page.locator('.basic-id-card').count()).toBe(12);
      await page
        .locator('.school-print-logo')
        .first()
        .evaluate((img: HTMLImageElement) => img.decode());
      expect(await page.locator('.school-print-logo').count()).toBe(12);
      expect(await page.locator('aside').isVisible()).toBe(false);
      expect(
        await page
          .locator('.basic-id-card')
          .evaluateAll((items) =>
            items.every(
              (x) => x.scrollHeight <= x.clientHeight + 2 && x.scrollWidth <= x.clientWidth + 2,
            ),
          ),
      ).toBe(true);
      expect(await pages(page)).toBeGreaterThanOrEqual(2);
    } finally {
      await page.close();
    }
  });
  it('renders admit snapshot/routine as multipage A4 without clipping', async () => {
    const html = renderToStaticMarkup(
      <div className="basic-exam-print-sheet" data-mode="admit">
        {candidates.map((c) => (
          <AdmitCard key={c.studentId} detail={detail} candidate={c} brand={brand} />
        ))}
      </div>,
    );
    const page = await render(html);
    try {
      expect(await page.locator('.basic-admit-card').count()).toBe(12);
      expect(await page.locator('.school-print-logo').count()).toBe(12);
      expect(await page.locator('.school-print-identity').first().textContent()).toContain(
        brand.address,
      );
      expect(await page.locator('aside').isVisible()).toBe(false);
      expect(await pages(page)).toBeGreaterThanOrEqual(6);
    } finally {
      await page.close();
    }
  });
  it('preserves Bengali question lines in final-only multipage print', async () => {
    const subject = subjects[0]!;
    const body = Array.from(
      { length: 70 },
      (_, i) => String(i + 1) + '। বাংলাদেশের ভাষা ও সংস্কৃতি সম্পর্কে একটি অনুচ্ছেদ লিখ।',
    ).join('\n');
    const html = renderToStaticMarkup(
      <div className="basic-exam-print-sheet" data-mode="question">
        <QuestionPaper
          detail={detail}
          brand={{ ...brand, inkSaver: true }}
          subject={subject}
          paper={{ ok: true, subjectId: subject.id, version: 2, body, final: true, own: false }}
        />
      </div>,
    );
    const page = await render(html);
    try {
      expect(await page.locator('.basic-question-body').textContent()).toBe(body);
      expect(
        await page.locator('.basic-question-body').evaluate((x) => getComputedStyle(x).whiteSpace),
      ).toBe('pre-wrap');
      expect(await pages(page)).toBeGreaterThanOrEqual(2);
    } finally {
      await page.close();
    }
  });
  it('prints branded cash receipt on a single A5 page without surrounding controls', async () => {
    const html = renderToStaticMarkup(
      <div className="basic-cash-counter">
        <div>PRIVATE-INVOICE-LIST</div>
        <section className="basic-cash-receipt" data-ready="yes">
          <CashReceiptDocument
            brand={brand}
            receipt={{
              paymentId: id,
              receiptNumber: 'QA-R-001',
              amountMinor: '40000',
              status: 'settled',
              currency: 'BDT',
              receivedAt: '2026-12-02T08:00:00Z',
              invoiceNumber: 'QA-I-001',
              studentName: name,
              schoolName: school,
            }}
          />
          <div className="basic-cash-print-actions">
            <button>Print</button>
          </div>
        </section>
      </div>,
    );
    const page = await render(html);
    try {
      expect(await page.locator('aside').isVisible()).toBe(false);
      expect(await page.getByText('PRIVATE-INVOICE-LIST').isVisible()).toBe(false);
      expect(await page.locator('.basic-cash-print-actions').isVisible()).toBe(false);
      expect(await page.locator('.cash-receipt-document').textContent()).toContain('QA-R-001');
      await page.locator('.school-print-logo').evaluate((img: HTMLImageElement) => img.decode());
      expect(await pages(page)).toBe(1);
    } finally {
      await page.close();
    }
  });
  it('prints a full multipage attendance roster without scrolling or controls', async () => {
    const monthly = {
      ok: true as const,
      month: '2026-12',
      rows: Array.from({ length: 100 }, (_, i) => ({
        studentId: String(i),
        name: name + ' ' + (i + 1),
        present: 10,
        absent: 1,
        excused: 1,
        late: i % 3 === 0 ? 1 : 0,
        remote: i % 5 === 0 ? 1 : 0,
        days: 12,
      })),
    };
    const html = renderToStaticMarkup(
      <section className="basic-daily-attendance">
        <div>PRIVATE-DRAFT-CONTROLS</div>
        <section className="daily-attendance-monthly" data-ready="yes">
          <SchoolPrintHeader school={school} campus={campus} brand={brand} />
          <h3>মাসিক হাজিরা সারাংশ</h3>
          <label>
            মাস
            <input type="month" />
          </label>
          <MonthlyAttendanceTable monthly={monthly} />
          <button>Print</button>
        </section>
      </section>,
    );
    const page = await render(html);
    try {
      expect(await page.locator('aside').isVisible()).toBe(false);
      expect(await page.getByText('PRIVATE-DRAFT-CONTROLS').isVisible()).toBe(false);
      expect(await page.locator('.daily-attendance-monthly input').isVisible()).toBe(false);
      expect(await page.locator('.daily-attendance-print-table tbody tr').count()).toBe(100);
      expect(await page.locator('.daily-attendance-print-table th').count()).toBe(7);
      expect(
        await page
          .locator('.daily-attendance-print-table')
          .getByText('বিলম্বে উপস্থিত')
          .isVisible(),
      ).toBe(true);
      expect(
        await page
          .locator('.daily-attendance-print-table')
          .getByText('দূরবর্তী উপস্থিতি')
          .isVisible(),
      ).toBe(true);
      expect(
        await page
          .locator('.daily-attendance-print-table')
          .evaluate((el) => getComputedStyle(el).overflow),
      ).toBe('visible');
      expect(
        await page
          .locator('.daily-attendance-print-table thead')
          .evaluate((el) => getComputedStyle(el).display),
      ).toBe('table-header-group');
      expect(await pages(page)).toBeGreaterThanOrEqual(3);
    } finally {
      await page.close();
    }
  });
  it('prints approved marksheet, totals and absence without exposing other students', async () => {
    const detail = {
      ok: true as const,
      examId: id,
      title: 'বার্ষিক পরীক্ষা',
      section: 'ষষ্ঠ শ্রেণি',
      prepared: true,
      version: 5,
      final: true,
      canApprove: true,
      subjects: [
        {
          id: 'bangla',
          name: 'বাংলা',
          maxMarks: 100,
          version: 2,
          canWrite: false,
          rows: [
            {
              studentId: '1',
              name,
              roll: 1,
              number: 'QA-001',
              score: 75.5,
              state: 'scored' as const,
            },
            {
              studentId: '2',
              name: 'OTHER-PRIVATE-STUDENT',
              roll: 2,
              number: 'QA-002',
              score: null,
              state: 'missing' as const,
            },
          ],
        },
        {
          id: 'math',
          name: 'গণিত',
          maxMarks: 100,
          version: 2,
          canWrite: false,
          rows: [
            {
              studentId: '1',
              name,
              roll: 1,
              number: 'QA-001',
              score: 80,
              state: 'scored' as const,
            },
            {
              studentId: '2',
              name: 'OTHER-PRIVATE-STUDENT',
              roll: 2,
              number: 'QA-002',
              score: 50,
              state: 'scored' as const,
            },
          ],
        },
      ],
    };
    const page = await render(
      renderToStaticMarkup(
        <>
          <div>PRIVATE-MARKS-ENTRY</div>
          <ExamMarksheet detail={detail} student="1" brand={brand} />
        </>,
      ),
    );
    try {
      expect(await page.locator('.basic-marksheet').textContent()).toContain('155.50 / 200');
      expect(await page.locator('.basic-marksheet').textContent()).toContain('77.75%');
      expect(await page.locator('.basic-marksheet').textContent()).toContain(
        'পরীক্ষার রেকর্ড সংস্করণ: 5',
      );
      expect(await page.locator('.basic-marksheet').textContent()).not.toContain(
        'OTHER-PRIVATE-STUDENT',
      );
      expect(await page.getByText('PRIVATE-MARKS-ENTRY').isVisible()).toBe(false);
      expect(await pages(page)).toBe(1);
    } finally {
      await page.close();
    }
    const absent = renderToStaticMarkup(
      <ExamMarksheet detail={detail} student="2" brand={brand} />,
    );
    expect(absent).toContain('অনুপস্থিত');
    expect(absent).not.toContain('মোট: ');
    expect(
      renderToStaticMarkup(
        <ExamMarksheet detail={{ ...detail, final: false }} student="1" brand={brand} />,
      ),
    ).toBe('');
  });
  it('prints one published component report card with school branding and no private draft controls', async () => {
    const result: PublishedResult = {
      ok: true,
      snapshotPublished: true,
      examId: id,
      studentId: '1',
      exam: 'বার্ষিক পরীক্ষা',
      section: 'ষষ্ঠ শ্রেণি',
      student: name,
      roll: 1,
      studentNumber: 'QA-001',
      publishedAt: '2026-12-07T00:00:00Z',
      evidenceHash: 'a'.repeat(64),
      gpa: { status: 'calculated', gpa: 5 },
      subjects: [
        {
          subjectId: '1',
          subject: 'বাংলা',
          percent: 91,
          label: 'A+',
          gradePoint: 5,
          passing: true,
          components: [
            { code: 'WRITTEN', label: 'লিখিত', score: 65, maxMarks: 70, state: 'scored' },
            { code: 'MCQ', label: 'MCQ', score: 26, maxMarks: 30, state: 'scored' },
          ],
        },
      ],
    };
    const page = await render(
      renderToStaticMarkup(
        <>
          <div>PRIVATE-DRAFT-MARKS</div>
          <ComponentReportCard result={result} brand={brand} />
        </>,
      ),
    );
    try {
      expect(await page.getByText('PRIVATE-DRAFT-MARKS').isVisible()).toBe(false);
      expect(await page.locator('.component-report-card').textContent()).toContain('GPA: 5.00');
      expect(await page.locator('.component-report-card').textContent()).toContain('65 / 70');
      expect(await page.getByRole('button', { name: 'রিপোর্ট কার্ড প্রিন্ট' }).isVisible()).toBe(
        false,
      );
      expect(await pages(page)).toBe(1);
    } finally {
      await page.close();
    }
    const noBrand = renderToStaticMarkup(<ComponentReportCard result={result} />);
    expect(noBrand).not.toContain('data-ready="yes"');
    expect(noBrand).not.toContain('রিপোর্ট কার্ড প্রিন্ট');
    const qualitative = renderToStaticMarkup(
      <ComponentReportCard
        result={{ ...result, gpa: { status: 'not-applicable' } }}
        brand={brand}
      />,
    );
    expect(qualitative).toContain('GPA প্রযোজ্য নয়');
    const revisedResult: PublishedResult = {
      ...result,
      revised: true,
      revision: 1,
      revisionHash: 'b'.repeat(64),
      subjects: [
        {
          ...result.subjects[0]!,
          percent: 92,
          components: [
            { ...result.subjects[0]!.components[0]!, score: 66 },
            result.subjects[0]!.components[1]!,
          ],
        },
      ],
    };
    const revisedPage = await render(
      renderToStaticMarkup(
        <>
          <div>PRIVATE-ORIGINAL-SCORE</div>
          <ComponentReportCard result={revisedResult} brand={brand} />
        </>,
      ),
    );
    try {
      const content = await revisedPage.locator('.component-report-card').textContent();
      expect(content).toContain('সংশোধিত প্রকাশিত ফলাফল');
      expect(content).toContain('সংশোধনের সংস্করণ: 1');
      expect(content).toContain('66 / 70');
      expect(content).toContain('মূল প্রকাশনা রেফারেন্স: ' + 'a'.repeat(64));
      expect(content).toContain('সংশোধিত ফল রেফারেন্স: ' + 'b'.repeat(64));
      expect(await revisedPage.getByText('PRIVATE-ORIGINAL-SCORE').isVisible()).toBe(false);
      expect(await pages(revisedPage)).toBe(1);
    } finally {
      await revisedPage.close();
    }
    const secondRevision: PublishedResult = {
      ...revisedResult,
      revision: 2,
      revisionHash: 'c'.repeat(64),
      subjects: [
        {
          ...revisedResult.subjects[0]!,
          components: [
            { ...revisedResult.subjects[0]!.components[0]!, score: 67 },
            revisedResult.subjects[0]!.components[1]!,
          ],
        },
      ],
    };
    const revisionPage = await render(
      renderToStaticMarkup(<ComponentReportCard result={secondRevision} brand={brand} />),
    );
    try {
      const content = await revisionPage.locator('.component-report-card').textContent();
      expect(content).toContain('সংশোধনের সংস্করণ: 2');
      expect(content).toContain('67 / 70');
      expect(content).toContain('মূল প্রকাশনা রেফারেন্স: ' + 'a'.repeat(64));
      expect(content).toContain('সংশোধিত ফল রেফারেন্স: ' + 'c'.repeat(64));
      expect(content).not.toContain('PRIVATE-DRAFT-MARKS');
      expect(await pages(revisionPage)).toBe(1);
    } finally {
      await revisionPage.close();
    }
  });
  it('prints the weekly timetable without editing controls', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      section: 'ষষ্ঠ শ্রেণি',
      course: 'বাংলা',
      teacher: 'পরীক্ষামূলক শিক্ষক',
      weekday: i % 7,
      startsAt: '09:00',
      endsAt: '10:00',
    }));
    const page = await render(
      renderToStaticMarkup(
        <>
          <div>PRIVATE-TIMETABLE-EDITOR</div>
          <TimetableDocument
            rows={rows}
            version={{
              id,
              name: 'সাপ্তাহিক রুটিন',
              startsOn: '2026-12-02',
              endsOn: '2026-12-31',
              version: 3,
            }}
            brand={brand}
          />
        </>,
      ),
    );
    try {
      expect(await page.getByText('PRIVATE-TIMETABLE-EDITOR').isVisible()).toBe(false);
      expect(await page.locator('.basic-timetable-print tbody tr').count()).toBe(20);
      expect(await page.locator('.basic-timetable-print').textContent()).toContain(
        'প্রকাশিত রুটিন সংস্করণ: 3',
      );
      expect(await page.getByRole('button', { name: 'রুটিন প্রিন্ট' }).isVisible()).toBe(false);
      expect(await page.locator('.basic-timetable-print').textContent()).toContain(
        'সাপ্তাহিক রুটিন',
      );
      expect(await pages(page)).toBeGreaterThanOrEqual(1);
    } finally {
      await page.close();
    }
  });
});
