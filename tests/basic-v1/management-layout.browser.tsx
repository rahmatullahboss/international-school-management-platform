import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { chromium } from '@playwright/test';
import { expect, it } from 'vitest';
import { ManagementShell, ManagementHome } from '../../apps/platform-web/src/management-shell';
import { TimetableWeek } from '../../apps/platform-web/src/basic-timetable';

const links = [
  { href: '/admin/students', label: 'শিক্ষার্থী তালিকা', group: 'শিক্ষার্থী' },
  { href: '/admin/fees', label: 'ফি অনুমোদন', group: 'ফি ব্যবস্থাপনা' },
  { href: '/admin/timetable', label: 'ক্লাস রুটিন', group: 'একাডেমিক' },
];
const rows = [
  {
    section: 'ষষ্ঠ শ্রেণি — ক শাখা',
    course: 'বাংলাদেশ ও বিশ্বপরিচয়',
    teacher: 'পরীক্ষামূলক দীর্ঘ বাংলা শিক্ষক নাম',
    weekday: 1,
    startsAt: '09:00',
    endsAt: '10:00',
  },
];
const css = ['pilot.css', 'styles.css', 'operator-route-workspace.css', 'management-shell.css']
  .map((n) => readFileSync('apps/platform-web/src/' + n, 'utf8'))
  .join('\n');

it('keeps desktop and mobile management layouts inside viewport', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    for (const width of [320, 360, 390, 430, 768, 1024, 1366, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      const html = renderToStaticMarkup(
        <ManagementShell
          home="/admin"
          path="/admin"
          role="স্কুল প্রশাসন"
          links={links}
          signOut={() => {}}
        >
          <ManagementHome
            home="/admin"
            links={links}
            capabilities={['sis.office.register']}
            assurance="aal2"
          />
          <section className="operator-register">
            <h2>শিক্ষার্থী তালিকা</h2>
            <div className="operator-register__table">
              <table>
                <thead>
                  <tr>
                    {['নাম', 'শ্রেণি', 'রোল', 'অভিভাবক', 'ফোন', 'অবস্থা', 'কাজ'].map((t) => (
                      <th key={t}>{t}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>পরীক্ষামূলক দীর্ঘ বাংলা শিক্ষার্থী নাম</td>
                    <td>ষষ্ঠ শ্রেণি</td>
                    <td>৩</td>
                    <td>পরীক্ষামূলক নাম</td>
                    <td>01234567890</td>
                    <td>সক্রিয়</td>
                    <td>
                      <button type="button">সংশোধন</button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <TimetableWeek rows={rows} />
          </section>
        </ManagementShell>,
      );
      await page.setContent(
        '<!doctype html><html lang="bn"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>' +
          css +
          '</style></head><body>' +
          html +
          '</body></html>',
      );
      const metrics = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        width: document.documentElement.scrollWidth,
      }));
      expect(metrics.width, 'page width at ' + width).toBeLessThanOrEqual(metrics.viewport + 1);
      expect(await page.locator('.management-menu').isVisible()).toBe(width < 768);
      expect(await page.locator('.management-nav').isVisible()).toBe(width >= 768);
      const shortcuts = page.locator('.management-mobile-shortcuts');
      expect(await shortcuts.isVisible()).toBe(width < 768);
      if (width < 768) {
        expect(await shortcuts.locator('a, button').count()).toBeLessThanOrEqual(5);
        const dimensions = await shortcuts
          .locator('a, button')
          .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
        expect(dimensions.every((height) => height >= 44)).toBe(true);
        expect(await shortcuts.locator('a[href="/admin/cashier"]').count()).toBe(0);
        await page.emulateMedia({ media: 'print' });
        expect(await shortcuts.isVisible()).toBe(false);
        await page.emulateMedia({ media: 'screen' });
      }
      expect(await page.getByRole('heading', { name: 'স্কুল কার্যক্রম' }).isVisible()).toBe(true);
    }
  } finally {
    await browser.close();
  }
}, 30000);

it('exercises the built management SPA using isolated synthetic reads and no real school data', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    const host = 'international-school-platform-web-production.rahmatullahzisan.workers.dev';
    const day = '2026-12-03';
    const branch = { id: 'section-fixture', name: 'ষষ্ঠ শ্রেণি ক' };
    const markExam = { id: 'exam-1', title: 'বার্ষিক পরীক্ষা', section: branch.name };
    const school = 'পরীক্ষামূলক বিদ্যালয়';
    const students = [
      {
        id: 'pupil-fixture',
        rosterId: 'roster-fixture',
        studentNumber: 'QA-1',
        editable: true,
        givenName: 'পরীক্ষামূলক',
        familyName: 'শিক্ষার্থী',
        guardianName: 'পরীক্ষামূলক অভিভাবক',
        phone: '01234567890',
        roll: 1,
        section: branch.name,
        admissionDate: day,
        birthDate: null,
        version: '1',
      },
    ];
    let role: 'admin' | 'finance' = 'admin';
    let cashOpen = true;
    let cashPaid = false;
    let refundState = '';
    let failReceipt = false;
    let failFeeRead = false;
    let expenseState: '' | 'pending' | 'approved' | 'paid' = '';
    const expenseWrites: {
      action: string;
      key: string | undefined;
      body: Record<string, unknown>;
    }[] = [];
    const cashWrites: { action: string; key: string | undefined; body: Record<string, unknown> }[] =
      [];
    const errors: string[] = [];
    let releaseAttendance: (() => void) | undefined;
    let holdAttendance: Promise<void> | undefined;
    let workspaceRequests = 0;
    let documentRequests = 0;
    page.on('request', (request) => {
      if (request.resourceType() === 'document') documentRequests++;
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== host) return route.abort();
      const json = (body: unknown) =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname === '/auth/v1/workspace') {
        workspaceRequests++;
        return json({
          schemaVersion: 1,
          workspace: {
            role,
            path: '/' + role,
            assurance: 'aal2',
            expiresAt: '2099-01-01T00:00:00Z',
            capabilities:
              role === 'admin'
                ? [
                    'sis.office.register',
                    'attendance.take',
                    'attendance.daily.approve',
                    'academics.exam.manage',
                    'academics.exam.approve',
                    'academics.marks.approve',
                    'billing.refund.approve',
                    'billing.expense.approve',
                    'billing.invoice.post',
                    'school.basic.setup',
                    'school.basic.roles.manage',
                    'hr.attendance.manage',
                  ]
                : [
                    'billing.payment.verify',
                    'billing.allocation.write',
                    'billing.refund.request',
                    'billing.refund.settle',
                    'billing.expense.write',
                    'cashier.session.open',
                    'cashier.session.close',
                  ],
          },
        });
      }
      if (url.pathname === '/auth/v1/school/management-read') {
        if (route.request().method() !== 'GET') throw Error('unexpected management mutation');
        const studentId = url.searchParams.get('studentId');
        if (studentId)
          return json({
            ok: true,
            date: day,
            studentId,
            fees: [
              { number: 'QA-INV-1', date: day, total: '12345', balance: '12345', status: 'posted' },
            ],
            attendanceHistory: [{ date: day, section: branch.name, mark: 'present' }],
            results: [
              {
                exam: 'বার্ষিক পরীক্ষা',
                subject: 'বাংলা',
                date: day,
                maximum: 100,
                score: 87,
                state: 'scored',
              },
            ],
            history: [{ section: branch.name, roll: 1, joined: day, left: null, status: 'active' }],
          });
        return json({
          ok: true,
          date: day,
          activeStudents: 150,
          dueMinor: '12345',
          attendance: { present: 32, absent: 3, excused: 1, recorded: 36 },
          attendanceReview: 0,
          marksReview: 2,
          refundReview: 1,
        });
      }
      if (url.pathname === '/auth/v1/school/branding')
        return json({ ok: true, school, campus: 'মূল ক্যাম্পাস', logoJpeg: null });
      if (url.pathname === '/auth/v1/office/students')
        return json({
          ok: true,
          sections: [{ id: branch.id, label: branch.name, year: '2026' }],
          students,
        });
      if (url.pathname === '/auth/v1/school/staff-attendance') {
        if (route.request().method() !== 'GET') throw Error('unexpected staff attendance mutation');
        if (url.searchParams.has('month'))
          return json({
            ok: true,
            date: day,
            month: '2026-12',
            rows: [
              {
                id: 'staff-fixture',
                number: 'T-1',
                name: 'পরীক্ষামূলক শিক্ষক',
                present: 1,
                late: 0,
                absent: 0,
                leave: 0,
                recorded: 1,
                minutes: 420,
              },
            ],
          });
        return json({
          ok: true,
          date: day,
          selectedDate: day,
          canManage: true,
          canCorrect: true,
          rows: [
            {
              id: 'staff-fixture',
              number: 'T-1',
              name: 'পরীক্ষামূলক শিক্ষক',
              employment: 'active',
              status: null,
              minutes: null,
              note: null,
              version: '0',
            },
          ],
        });
      }
      if (url.pathname === '/auth/v1/school/student-lifecycle') {
        if (route.request().method() !== 'GET')
          throw Error('unexpected student lifecycle mutation');
        return json({
          ok: true,
          date: day,
          sections: [
            {
              id: branch.id,
              name: branch.name,
              year: '2026',
              yearId: 'year-fixture',
              programId: 'program-fixture',
              gradeId: 'grade-fixture',
            },
          ],
          students: [
            {
              id: 'pupil-fixture',
              rosterId: 'roster-fixture',
              version: '1',
              name: 'পরীক্ষামূলক শিক্ষার্থী',
              number: 'QA-1',
              section: branch.name,
              sectionId: branch.id,
              yearId: 'year-fixture',
              programId: 'program-fixture',
              gradeId: 'grade-fixture',
              roll: 1,
              status: 'active',
              enrollmentStatus: 'active',
              joinedOn: day,
              leftOn: null,
              dueMinor: '5000',
            },
          ],
        });
      }
      if (url.pathname === '/auth/v1/school/setup') {
        if (route.request().method() !== 'GET') throw Error('unexpected settings mutation');
        return json({
          ok: true,
          school,
          campus: 'মূল ক্যাম্পাস',
          date: day,
          timezone: 'Asia/Dhaka',
          singleCampus: true,
          canSetup: true,
          canRoles: true,
          financeReady: true,
          dailyPolicyId: 'policy-fixture',
          years: [
            {
              id: 'year-fixture',
              name: '২০২৬',
              code: '2026',
              startsOn: '2026-01-01',
              endsOn: '2026-12-31',
            },
          ],
          terms: [
            {
              id: 'term-fixture',
              name: 'বার্ষিক',
              yearId: 'year-fixture',
              startsOn: '2026-01-01',
              endsOn: '2026-12-31',
              sequence: 1,
            },
          ],
          curricula: [{ id: 'curriculum-fixture', name: 'জাতীয়' }],
          programs: [
            {
              id: 'program-fixture',
              name: 'মাধ্যমিক',
              curriculumId: 'curriculum-fixture',
              grades: [{ id: 'grade-fixture', name: 'ষষ্ঠ' }],
            },
          ],
          courses: [{ id: 'course-fixture', name: 'বাংলা', curriculumId: 'curriculum-fixture' }],
          sections: [
            {
              ...branch,
              yearId: 'year-fixture',
              termId: 'term-fixture',
              courseId: 'course-fixture',
              programId: 'program-fixture',
              gradeId: 'grade-fixture',
              capacity: 40,
            },
          ],
          staff: [],
          assignments: [],
          policies: [{ id: 'policy-fixture', name: 'দৈনিক হাজিরা' }],
          permissions: [
            { key: 'attendance.take', description: 'Take attendance', assurance: 'aal1' },
          ],
          roles: [
            { id: 'role-fixture', key: 'teacher', name: 'শিক্ষক', editable: true, permissions: [] },
          ],
        });
      }
      if (url.pathname === '/auth/v1/finance/fee-demands') {
        if (route.request().method() !== 'GET') throw Error('unexpected fee mutation');
        if (failFeeRead)
          return route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ ok: false }),
          });
        return json({
          ok: true,
          date: day,
          openingCutover: null,
          students: [],
          sections: [branch],
          items: [],
          accounts: [],
          schedules: [],
          drafts: [],
        });
      }
      if (url.pathname === '/auth/v1/finance/expenses') {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON() as Record<string, unknown>;
          const action = typeof body.action === 'string' ? body.action : '';
          const key = route.request().headers()['idempotency-key'];
          expect(key).toBeTruthy();
          expenseWrites.push({ action, key, body });
          if (action === 'request' && role === 'finance' && !expenseState) {
            expect(body.amountMinor).toBe('2345');
            expect(body.accountId).toBe('expense-account');
            expenseState = 'pending';
            return json({ ok: true });
          }
          if (action === 'review' && role === 'admin' && expenseState === 'pending') {
            expect(body.decision).toBe('approve');
            expect(body.expenseId).toBe('expense-fixture');
            expenseState = 'approved';
            return json({ ok: true });
          }
          if (action === 'pay' && role === 'finance' && expenseState === 'approved') {
            expect(body.confirmedCashPaid).toBe(true);
            expect(body.cashierSessionId).toBe('cash-1');
            expenseState = 'paid';
            return json({ ok: true });
          }
          throw Error('unexpected synthetic expense command ' + action);
        }
        if (route.request().method() !== 'GET') throw Error('unexpected expense method');
        if (url.searchParams.has('month')) {
          const reportMonth = day.slice(0, 7);
          expect(url.searchParams.get('month')).toBe(reportMonth);
          expect(['admin', 'finance']).toContain(role);
          const [year, month] = reportMonth.split('-').map(Number);
          const months = Array.from({ length: 6 }, (_, i) => {
            const index = year! * 12 + month! - 1 - (5 - i);
            return {
              month:
                String(Math.floor(index / 12)).padStart(4, '0') +
                '-' +
                String((index % 12) + 1).padStart(2, '0'),
              incomeMinor: i === 5 ? '12345' : '0',
              expenseMinor: i === 5 && expenseState === 'paid' ? '2345' : '0',
            };
          });
          return json({ ok: true, reportMonth, asOf: day, months });
        }
        return json({
          ok: true,
          date: day,
          reportDate: day,
          canWrite: role === 'finance',
          canReview: role === 'admin',
          canSetup: false,
          salaryWrite: false,
          salaryReview: false,
          staff: [],
          totals: {
            cashInMinor: '12345',
            cashOutMinor: expenseState === 'paid' ? '2345' : '0',
            feeCollectionsMinor: '12345',
            refundsMinor: '0',
            cashExpensesMinor: expenseState === 'paid' ? '2345' : '0',
            incomeMinor: '12345',
            expenseMinor: expenseState === 'paid' ? '2345' : '0',
          },
          accounts: [{ id: 'expense-account', code: 'SUPPLIES', name: 'পরীক্ষামূলক খাত' }],
          cashierSession: role === 'finance' ? { id: 'cash-1', expectedMinor: '20000' } : null,
          expenses: expenseState
            ? [
                {
                  id: 'expense-fixture',
                  number: 'EXP-QA-1',
                  date: day,
                  description: 'পরীক্ষামূলক অফিস খরচ',
                  category: 'পরীক্ষামূলক খাত',
                  amountMinor: '2345',
                  own: role === 'finance',
                  salary: false,
                  ownReversal: false,
                  state: expenseState,
                },
              ]
            : [],
        });
      }
      if (url.pathname === '/auth/v1/finance/cash-counter') {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON() as Record<string, unknown>;
          const action = typeof body.action === 'string' ? body.action : '';
          const key = route.request().headers()['idempotency-key'];
          expect(key).toBeTruthy();
          cashWrites.push({ action, key, body });
          if (action === 'collect' && role === 'finance' && cashOpen && !cashPaid) {
            expect(body.amountMinor).toBe('12345');
            expect(body.invoiceId).toBe('invoice-1');
            expect(body.cashierSessionId).toBe('cash-1');
            cashPaid = true;
            return json({ ok: true, paymentId: 'pay-1', balanceMinor: '0' });
          }
          if (action === 'reverse-request' && role === 'finance' && cashPaid && !refundState) {
            expect(body.paymentId).toBe('pay-1');
            refundState = 'pending-approval';
            return json({ ok: true });
          }
          if (
            action === 'reverse-approve' &&
            role === 'admin' &&
            refundState === 'pending-approval'
          ) {
            expect(body.refundId).toBe('refund-1');
            refundState = 'approved';
            return json({ ok: true });
          }
          if (action === 'reverse-settle' && role === 'finance' && refundState === 'approved') {
            expect(body.confirmedCashReturn).toBe(true);
            refundState = 'settled';
            cashPaid = false;
            return json({ ok: true, balanceMinor: '12345', paymentId: 'pay-1' });
          }
          if (action === 'close' && role === 'finance' && cashOpen) {
            expect(body.amountMinor).toBe('5000');
            cashOpen = false;
            return json({ ok: true, varianceMinor: '0' });
          }
          if (action === 'open' && role === 'finance' && !cashOpen) {
            expect(body.amountMinor).toBe('5000');
            cashOpen = true;
            return json({ ok: true });
          }
          throw Error('unexpected synthetic cashier command ' + action);
        }
        if (route.request().method() !== 'GET') throw Error('unexpected cash method');
        if (url.searchParams.has('paymentId')) {
          if (failReceipt)
            return route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({ ok: false }),
            });
          return json({
            ok: true,
            paymentId: 'pay-1',
            receiptNumber: 'QA-RC-1',
            amountMinor: '12345',
            status: refundState === 'settled' ? 'reversed' : 'settled',
            currency: 'BDT',
            receivedAt: day + 'T08:00:00Z',
            invoiceNumber: 'QA-INV-1',
            studentName: 'পরীক্ষামূলক শিক্ষার্থী',
            schoolName: school,
          });
        }
        return json({
          ok: true,
          date: day,
          cashierSession:
            cashOpen && role === 'finance'
              ? { id: 'cash-1', expectedMinor: cashPaid ? '17345' : '5000', openingMinor: '5000' }
              : null,
          invoices: cashPaid
            ? []
            : [
                {
                  invoiceId: 'invoice-1',
                  invoiceNumber: 'QA-INV-1',
                  studentName: 'পরীক্ষামূলক শিক্ষার্থী',
                  totalMinor: '12345',
                  balanceMinor: '12345',
                  dueDate: day,
                },
              ],
          receipts:
            cashPaid || refundState === 'settled'
              ? [
                  {
                    paymentId: 'pay-1',
                    receiptNumber: 'QA-RC-1',
                    amountMinor: '12345',
                    status: refundState === 'settled' ? 'reversed' : 'settled',
                  },
                ]
              : [],
          refunds: refundState
            ? [
                {
                  refundId: 'refund-1',
                  refundNumber: 'QA-RF-1',
                  paymentId: 'pay-1',
                  receiptNumber: 'QA-RC-1',
                  amountMinor: '12345',
                  reason: 'পরীক্ষামূলক ভুল আদায়',
                  status: refundState,
                  own: role === 'finance',
                },
              ]
            : [],
        });
      }
      if (url.pathname === '/auth/v1/academics/exams') {
        if (route.request().method() !== 'GET') throw Error('unexpected exam write');
        const exam = {
          id: 'exam-1',
          title: 'বার্ষিক পরীক্ষা',
          section: branch.name,
          state: 'draft',
          version: 1,
        };
        const shared = { ok: true, school, campus: 'মূল ক্যাম্পাস' };
        if (url.searchParams.get('view') === 'list')
          return json({
            ...shared,
            date: day,
            canManage: true,
            canApprove: true,
            canWrite: true,
            sections: [branch],
            exams: [exam],
          });
        if (url.searchParams.get('view') === 'detail')
          return json({
            ...shared,
            examId: exam.id,
            title: exam.title,
            section: exam.section,
            state: exam.state,
            version: 1,
            subjects: [],
            courses: [],
            teachers: [],
            roster: [],
            candidates: [],
          });
      }
      if (url.pathname === '/auth/v1/academics/component-marks') {
        if (route.request().method() !== 'GET') throw Error('unexpected component mutation');
        return json({
          ok: true,
          examId: markExam.id,
          mode: 'legacy',
          prepared: true,
          examVersion: 1,
          canApprove: true,
        });
      }
      if (url.pathname === '/auth/v1/academics/marks') {
        if (route.request().method() !== 'GET') throw Error('unexpected synthetic marks mutation');
        if (!url.searchParams.has('examId'))
          return json({
            ok: true,
            canApprove: true,
            exams: [{ ...markExam, prepared: true }],
          });
        return json({
          ok: true,
          examId: markExam.id,
          title: markExam.title,
          section: markExam.section,
          prepared: true,
          version: 1,
          final: false,
          canApprove: true,
          subjects: [
            {
              id: 'subject-fixture',
              name: 'বাংলা',
              maxMarks: 100,
              version: 1,
              canWrite: true,
              rows: [
                {
                  studentId: 'pupil-fixture',
                  name: 'পরীক্ষামূলক শিক্ষার্থী',
                  number: 'QA-PUPIL-1',
                  roll: 1,
                  state: null,
                  score: null,
                },
              ],
            },
          ],
        });
      }
      if (url.pathname === '/auth/v1/attendance/daily') {
        if (route.request().method() !== 'GET') throw Error('unexpected write');
        const view = url.searchParams.get('view');
        if (view === 'sections') {
          if (holdAttendance) await holdAttendance;
          return json({ ok: true, date: day, canTake: true, canApprove: true, sections: [branch] });
        }
        if (view === 'register')
          return json({
            ok: true,
            date: day,
            sectionId: branch.id,
            sessionId: null,
            version: 0,
            state: 'open',
            policyReady: true,
            students: [
              {
                studentId: 'pupil-fixture',
                name: 'পরীক্ষামূলক শিক্ষার্থী',
                roll: 1,
                mark: null,
                version: 0,
              },
            ],
            corrections: [],
          });
        return json({ ok: true, month: '2026-12', rows: [] });
      }
      if (/^\/assets\/[A-Za-z0-9._-]+$/.test(url.pathname)) {
        return route.fulfill({
          status: 200,
          contentType: url.pathname.endsWith('.js')
            ? 'text/javascript'
            : url.pathname.endsWith('.css')
              ? 'text/css'
              : 'application/octet-stream',
          body: readFileSync('apps/platform-web/dist' + url.pathname),
        });
      }
      if (url.pathname.startsWith('/admin') || url.pathname.startsWith('/finance'))
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: readFileSync('apps/platform-web/dist/index.html', 'utf8'),
        });
      return route.fulfill({ status: 404, body: 'not found' });
    });
    await page.goto('https://' + host + '/admin');
    await page.getByText(school, { exact: true }).waitFor();
    await page
      .getByRole('region', { name: 'স্কুলের বর্তমান সারাংশ' })
      .getByText('150', { exact: true })
      .waitFor();
    expect(await page.locator('.management-nav').isVisible()).toBe(false);
    const shortcuts = page.locator('.management-mobile-shortcuts');
    const more = shortcuts.getByRole('button', { name: 'আরও' });
    const reviewQueue = page.locator('.management-review-queue');
    await reviewQueue.waitFor();
    expect(await reviewQueue.locator('dl > div[data-pending="true"]').count()).toBe(2);
    expect(await reviewQueue.locator('dl > div').first().getAttribute('data-pending')).toBe('true');
    expect(await reviewQueue.locator('dl > div').last().getAttribute('data-pending')).toBe('false');
    const homeLinks = await page
      .locator('.management-priority-actions a, .management-home-group a')
      .evaluateAll((items) => items.map((item) => item.getAttribute('href')));
    const priorityLinks = await page
      .locator('.management-priority-actions a')
      .evaluateAll((items) => items.map((item) => item.getAttribute('href')));
    const reportLinks = await page
      .locator('.management-report-shortcuts a')
      .evaluateAll((items) => items.map((item) => item.getAttribute('href')));
    expect(new Set(reportLinks).size).toBe(reportLinks.length);
    expect(homeLinks.length - new Set(homeLinks).size).toBe(
      reportLinks.filter((href) => priorityLinks.includes(href)).length,
    );
    await page.screenshot({ path: 'test-results/adaptive-mobile-dashboard.png' });
    await page.setViewportSize({ width: 1366, height: 900 });
    expect(await shortcuts.isVisible()).toBe(false);
    await page.screenshot({ path: 'test-results/adaptive-desktop-dashboard.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await more.focus();
    await more.press('Enter');
    expect(await page.locator('.management-nav').isVisible()).toBe(true);
    const search = page.getByRole('searchbox', { name: 'কাজ খুঁজুন' });
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
    await search.press('Escape');
    expect(await more.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await page.locator('.management-nav').isVisible()).toBe(false);
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    expect(await page.locator('.management-nav').isVisible()).toBe(true);
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
    await search.fill('not-a-module');
    expect(await page.getByText('কোনো কাজ পাওয়া যায়নি').isVisible()).toBe(true);
    await search.press('Escape');
    expect(await page.locator('.management-nav').isVisible()).toBe(false);
    expect(
      await page
        .getByRole('button', { name: 'মেনু', exact: true })
        .evaluate((el) => el === document.activeElement),
    ).toBe(true);
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await search.fill('STUDENTS');
    expect(await page.locator('.management-nav a[href="/admin/students"]').isVisible()).toBe(true);
    expect(await page.locator('.management-nav a[href="/admin/attendance"]').count()).toBe(0);
    await search.press('Enter');
    await page
      .getByRole('table', { name: 'শিক্ষার্থী তালিকা' })
      .getByRole('cell', { name: /পরীক্ষামূলক শিক্ষার্থী/ })
      .waitFor();
    expect(documentRequests).toBe(1);
    expect(workspaceRequests).toBe(1);
    expect(await page.locator('.management-nav').isVisible()).toBe(false);
    await page.goBack();
    await page.getByRole('heading', { name: 'স্কুল কার্যক্রম' }).waitFor();
    await page.goForward();
    await page.getByRole('table', { name: 'শিক্ষার্থী তালিকা' }).waitFor();
    expect(documentRequests).toBe(1);
    expect(workspaceRequests).toBe(1);
    await page.getByRole('button', { name: 'প্রোফাইল', exact: true }).click();
    expect(await page.locator('.management-profile').isVisible()).toBe(true);
    expect(await page.locator('.management-profile').getByText('01234567890').isVisible()).toBe(
      true,
    );
    await page
      .locator('.management-profile')
      .getByRole('button', { name: 'ফলাফল', exact: true })
      .click();
    expect(
      await page.locator('.management-profile').getByText('87', { exact: true }).isVisible(),
    ).toBe(true);
    await page
      .locator('.management-profile')
      .getByRole('button', { name: 'ফি', exact: true })
      .click();
    expect(
      await page.locator('.management-profile').getByText('QA-INV-1', { exact: true }).isVisible(),
    ).toBe(true);
    await page.locator('.management-profile').getByRole('button', { name: 'বন্ধ করুন' }).click();
    expect(await page.locator('.management-profile').count()).toBe(0);
    expect(await page.locator('input[name="studentNumber"]').isVisible()).toBe(false);
    await page.getByRole('button', { name: '+ নতুন শিক্ষার্থী' }).click();
    expect(await page.locator('input[name="studentNumber"]').isVisible()).toBe(true);
    const optionalDetails = page.locator('.management-student-optional');
    expect(await optionalDetails.isVisible()).toBe(true);
    expect(await optionalDetails.getAttribute('open')).toBeNull();
    expect(await page.locator('input[name="familyName"]').count()).toBe(1);
    expect(await page.locator('input[name="birthDate"]').count()).toBe(1);
    await page.locator('input[name="studentNumber"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'test-results/admission-mobile-form.png' });
    await page.getByRole('button', { name: '+ নতুন শিক্ষার্থী' }).click();
    expect(await page.locator('input[name="studentNumber"]').isVisible()).toBe(false);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow).toBe(false);
    holdAttendance = new Promise<void>((resolve) => {
      releaseAttendance = resolve;
    });
    const attendanceRequest = page.waitForRequest(
      (request) =>
        request.url().includes('/auth/v1/attendance/daily') &&
        request.url().includes('view=sections'),
    );
    await shortcuts.locator('a[href="/admin/attendance"]').click();
    await attendanceRequest;
    try {
      expect(await page.locator('.management-topbar').isVisible()).toBe(true);
      expect(await page.getByRole('button', { name: 'মেনু', exact: true }).isEnabled()).toBe(true);
      expect(
        await page.locator('.management-content').evaluate((el) => el === document.activeElement),
      ).toBe(true);
      expect(await page.getByRole('table', { name: 'শিক্ষার্থী তালিকা' }).count()).toBe(0);
    } finally {
      releaseAttendance?.();
      holdAttendance = undefined;
    }
    expect(documentRequests).toBe(1);
    expect(workspaceRequests).toBe(1);
    const marks = page.getByRole('group', { name: 'পরীক্ষামূলক শিক্ষার্থী হাজিরা' });
    await marks.waitFor();
    await page.screenshot({ path: 'test-results/operational-attendance-mobile.png' });
    const buttonGeometry = await marks.evaluate((el) =>
      Array.from(el.querySelectorAll('button')).map((button) => ({
        label: button.textContent,
        right: button.getBoundingClientRect().right,
        windowWidth: window.innerWidth,
      })),
    );
    expect(buttonGeometry.filter((item) => item.right > item.windowWidth + 1)).toEqual([]);
    const attendanceActions = page.locator('.daily-attendance-actions');
    expect(await attendanceActions.isVisible()).toBe(true);
    expect(await attendanceActions.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    expect(
      await attendanceActions.getByRole('button', { name: 'হাজিরা জমা দিন' }).isDisabled(),
    ).toBe(true);
    await page.screenshot({ path: 'test-results/operational-attendance-mobile.png' });
    await marks.getByRole('button', { name: 'উপস্থিত', exact: true }).click();
    expect(
      await marks
        .getByRole('button', { name: 'উপস্থিত', exact: true })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    await marks.getByRole('button', { name: 'অনুপস্থিত', exact: true }).click();
    expect(
      await marks
        .getByRole('button', { name: 'উপস্থিত', exact: true })
        .getAttribute('aria-pressed'),
    ).toBe('false');
    expect(
      await marks
        .getByRole('button', { name: 'অনুপস্থিত', exact: true })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    await marks.getByRole('button', { name: 'চিহ্নিত হয়নি', exact: true }).click();
    expect(await page.getByRole('button', { name: 'হাজিরা জমা দিন' }).isDisabled()).toBe(true);
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await page.locator('.management-nav a[href="/admin/exams"]').click();
    expect(documentRequests).toBe(1);
    expect(workspaceRequests).toBe(1);
    await page
      .locator('.basic-exam-workspace select')
      .filter({ has: page.locator('option[value="exam-1"]') })
      .selectOption('exam-1');
    await page.getByRole('button', { name: '২. পরীক্ষার্থী ও প্রবেশপত্র' }).click();
    expect(await page.getByRole('heading', { name: 'পরীক্ষার্থী অনুমোদন' }).isVisible()).toBe(true);
    await page.getByRole('button', { name: '৩. প্রশ্নপত্র' }).click();
    expect(await page.locator('.basic-question-editor').isVisible()).toBe(true);
    expect(await page.getByRole('heading', { name: 'পরীক্ষার্থী অনুমোদন' }).isVisible()).toBe(
      false,
    );
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await page.locator('.management-nav a[href="/admin/marks"]').click();
    await page.getByRole('heading', { name: 'পরীক্ষার নম্বর ও মার্কশিট' }).waitFor();
    await page
      .locator('select')
      .filter({ has: page.locator('option[value="' + markExam.id + '"]') })
      .selectOption(markExam.id);
    await page
      .locator('select')
      .filter({ has: page.locator('option[value="subject-fixture"]') })
      .selectOption('subject-fixture');
    const markInput = page.locator('input[data-mark-input]');
    await markInput.waitFor();
    await markInput.fill('120');
    expect(await markInput.getAttribute('aria-invalid')).toBe('true');
    expect(await page.getByRole('button', { name: 'নম্বর সংরক্ষণ' }).isDisabled()).toBe(true);
    await markInput.fill('85');
    expect(await markInput.getAttribute('aria-invalid')).toBe('false');
    expect(await page.getByRole('button', { name: 'নম্বর সংরক্ষণ' }).isDisabled()).toBe(false);
    const marksRoster = page.locator('.marks-entry-roster');
    expect(
      await marksRoster.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 1),
    ).toBe(true);
    await page.screenshot({ path: 'test-results/academic-marks-mobile.png' });
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await page.locator('.management-nav a[href="/admin/settings"]').click();
    await page.getByRole('heading', { name: 'আপনার স্কুল প্রস্তুত করুন' }).waitFor();
    expect(
      await page.getByRole('navigation', { name: 'সেটআপ ধাপ' }).getByRole('button').count(),
    ).toBe(8);
    expect(await page.locator('.wizard-steps button[aria-current="step"]').innerText()).toContain(
      'শিক্ষক ও হাজিরা',
    );
    await page.locator('.wizard-steps button').filter({ hasText: 'শিক্ষাবর্ষ ও টার্ম' }).click();
    const calendarPreview = page.locator('details.wizard-calendar-preview');
    await calendarPreview.locator('summary').click();
    await page.setViewportSize({ width: 320, height: 844 });
    const fridayPreview = calendarPreview.getByRole('checkbox', { name: 'শুক্রবার' });
    expect(await fridayPreview.isChecked()).toBe(false);
    await fridayPreview.click();
    expect(await fridayPreview.isChecked()).toBe(true);
    expect(
      await calendarPreview
        .getByText('প্রকাশ না করা পর্যন্ত বন্ধের দিনগুলো সার্ভারে সংরক্ষিত হবে না।')
        .isVisible(),
    ).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      ),
    ).toBe(false);
    await page.screenshot({ path: 'test-results/school-calendar-preview-320.png' });
    await page.getByRole('button', { name: 'শ্রেণি-শাখা', exact: false }).first().click();
    expect(await page.getByRole('heading', { name: 'শ্রেণি-শাখা', exact: true }).isVisible()).toBe(
      true,
    );
    await page.setViewportSize({ width: 320, height: 844 });
    const rolloverPreview = page.locator('details.wizard-rollover');
    await rolloverPreview.locator('summary').click();
    expect(
      await rolloverPreview
        .getByText('অন্তত দুটি সংরক্ষিত শিক্ষাবর্ষ থাকলে', { exact: false })
        .isVisible(),
    ).toBe(true);
    expect(
      await rolloverPreview.getByRole('button', { name: 'শুধু শাখার কাঠামো কপি করুন' }).count(),
    ).toBe(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      ),
    ).toBe(false);
    await page.screenshot({ path: 'test-results/school-guided-setup-320.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'বিস্তারিত সেটিংস', exact: true }).click();
    await page.getByRole('heading', { name: 'স্কুল সেটিংস' }).waitFor();
    // The detailed Settings view fetches multiple authorized previews. Give its
    // async section time to settle without weakening the visible-content assertion.
    await page.getByText('স্কুল চালুর প্রস্তুতি', { exact: true }).waitFor({ timeout: 10000 });
    const settingsJump = page.getByRole('navigation', { name: 'সেটিংসের অংশে যান' });
    expect(await settingsJump.getByRole('button').count()).toBe(8);
    const navigationTargets = await settingsJump.getByRole('button').evaluateAll((items) =>
      items.map((item) => {
        const box = item.getBoundingClientRect();
        return { top: box.top, right: box.right, height: box.height };
      }),
    );
    expect(navigationTargets[0]?.top).toBe(navigationTargets[1]?.top);
    expect(navigationTargets.every((item) => item.height >= 44 && item.right <= 391)).toBe(true);
    await page.screenshot({ path: 'test-results/settings-quick-navigation-mobile.png' });
    await page.setViewportSize({ width: 320, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      ),
    ).toBe(false);
    await page.screenshot({ path: 'test-results/settings-quick-navigation-320.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await settingsJump.getByRole('button', { name: 'বর্তমান অবস্থা' }).click();
    const settingsOverview = page.locator('#school-settings-overview');
    expect(await settingsOverview.getAttribute('open')).not.toBeNull();
    expect(
      await settingsOverview.locator('summary').evaluate((el) => document.activeElement === el),
    ).toBe(true);
    const currentSettingsTable = settingsOverview.getByRole('table', {
      name: 'শ্রেণি-শাখার বর্তমান অবস্থা',
    });
    expect(await currentSettingsTable.isVisible()).toBe(true);
    expect(
      await currentSettingsTable.evaluate(
        (el) => el.getBoundingClientRect().right <= window.innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({ path: 'test-results/settings-overview-mobile.png' });
    await settingsJump.getByRole('button', { name: 'কাজের অনুমতি' }).click();
    const permissionsGroup = page.locator('#school-settings-permissions');
    expect(await permissionsGroup.getAttribute('open')).not.toBeNull();
    await permissionsGroup.locator('select').selectOption('role-fixture');
    const permissionTable = permissionsGroup.getByRole('table', { name: 'ভূমিকার অনুমতি' });
    expect(await permissionTable.isVisible()).toBe(true);
    const permissionSearch = permissionsGroup.getByLabel('অনুমতি খুঁজুন');
    await permissionSearch.fill('unmatched permission');
    expect(await permissionTable.count()).toBe(0);
    await permissionSearch.fill('attendance.take');
    expect(await permissionTable.isVisible()).toBe(true);
    await permissionsGroup.getByLabel('শুধু চালু অনুমতি').check();
    expect(await permissionTable.count()).toBe(0);
    await permissionsGroup.getByLabel('শুধু চালু অনুমতি').uncheck();
    expect(await permissionTable.isVisible()).toBe(true);
    expect(
      await permissionTable.evaluate(
        (el) => el.getBoundingClientRect().right <= window.innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({ path: 'test-results/settings-permissions-mobile.png' });
    await settingsJump.getByRole('button', { name: 'পরিচিতি ও প্রিন্ট' }).click();
    await page.getByText('স্কুলের নাম ও ক্যাম্পাস', { exact: true }).click();
    expect(await page.getByLabel('স্কুলের নাম', { exact: true }).isVisible()).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      ),
    ).toBe(false);
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await page.locator('.management-nav a[href="/admin/staff-attendance"]').click();
    await page.getByRole('heading', { name: 'শিক্ষক ও কর্মচারীর হাজিরা' }).waitFor();
    const staffRoster = page.getByRole('region', { name: 'দৈনিক কর্মচারী হাজিরা' });
    await staffRoster.waitFor();
    const staffTabs = page.getByRole('group', { name: 'হাজিরা রিপোর্টের ধরন' });
    const staffTabCoordinates = await staffTabs
      .getByRole('button')
      .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
    expect(staffTabCoordinates[0]).toBe(staffTabCoordinates[1]);
    expect(staffTabCoordinates[0]).toBe(staffTabCoordinates[2]);
    expect(await staffRoster.locator('td[data-field="নাম"]').isVisible()).toBe(true);
    expect(
      await staffRoster.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 1),
    ).toBe(true);
    const staffSave = page.getByRole('button', { name: 'হাজিরা সংরক্ষণ' });
    expect(await staffSave.isDisabled()).toBe(true);
    expect(await staffSave.evaluate((el) => getComputedStyle(el).position)).not.toBe('sticky');
    await page.screenshot({ path: 'test-results/staff-attendance-mobile.png' });
    await page.setViewportSize({ width: 320, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      ),
    ).toBe(false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'মাসিক', exact: true }).click();
    const monthlyRoster = page.getByRole('region', { name: 'মাসিক কর্মচারী হাজিরা' });
    await monthlyRoster.waitFor();
    expect(await monthlyRoster.locator('td[data-field="মোট মিনিট"]').isVisible()).toBe(true);
    expect(
      await monthlyRoster.evaluate(
        (el) => el.getBoundingClientRect().right <= window.innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({ path: 'test-results/staff-attendance-month-mobile.png' });
    await page.getByRole('button', { name: 'দৈনিক', exact: true }).click();
    await page.getByRole('combobox', { name: 'পরীক্ষামূলক শিক্ষক অবস্থা' }).selectOption('present');
    expect(await page.getByText('সংরক্ষণ করা হয়নি ১', { exact: false }).isVisible()).toBe(true);
    expect(await staffSave.isEnabled()).toBe(true);
    expect(await staffSave.evaluate((el) => getComputedStyle(el).position)).toBe('sticky');
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await page.locator('.management-nav a[href="/admin/student-lifecycle"]').click();
    await page.getByRole('heading', { name: 'শিক্ষার্থীর শ্রেণি পরিবর্তন ও প্রস্থান' }).waitFor();
    const lifecycleRoster = page.getByRole('region', {
      name: 'শিক্ষার্থীর শ্রেণি পরিবর্তন তালিকা',
    });
    await lifecycleRoster.waitFor();
    expect(await lifecycleRoster.locator('td[data-field="বকেয়া"]').isVisible()).toBe(true);
    expect(
      await lifecycleRoster.evaluate(
        (el) => el.getBoundingClientRect().right <= window.innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({ path: 'test-results/student-lifecycle-mobile.png' });
    const lifecycleOpen = lifecycleRoster.getByRole('button', { name: 'পরিবর্তন' });
    await lifecycleOpen.click();
    const lifecycleForm = page.getByRole('form', { name: 'শিক্ষার্থী অবস্থার পরিবর্তন' });
    await lifecycleForm.waitFor();
    expect(await lifecycleForm.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(
      await lifecycleForm.getByText('পুরোনো বকেয়া সংরক্ষিত থাকবে', { exact: false }).isVisible(),
    ).toBe(true);
    await lifecycleForm.getByRole('button', { name: 'বাতিল' }).click();
    expect(await lifecycleOpen.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    failFeeRead = true;
    await page.locator('.management-nav a[href="/admin/fees"]').click();
    await page.getByText('ফি সেটআপের তথ্য পাওয়া যায়নি।').waitFor();
    expect(await page.getByRole('button', { name: 'চূড়ান্ত করুন' }).count()).toBe(0);
    failFeeRead = false;
    await page.getByRole('button', { name: 'আবার চেষ্টা করুন' }).click();
    await page.getByText('এখন কোনো ফি দাবি অনুমোদনের অপেক্ষায় নেই।').waitFor();
    expect(await page.getByRole('table', { name: 'অনুমোদনের অপেক্ষায় থাকা ফি দাবি' }).count()).toBe(
      0,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      ),
    ).toBe(false);
    expect(documentRequests).toBe(1);
    expect(workspaceRequests).toBe(1);
    role = 'finance';
    await page.goto('https://' + host + '/finance/cashier');
    await page.getByRole('button', { name: 'নগদ', exact: true }).click();
    const amount = page.locator('.management-payment-panel input');
    expect(await amount.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(
      await page.locator('.management-payment-context').getByText('এখন বকেয়া').isVisible(),
    ).toBe(true);
    await amount.fill('200.00');
    expect(await page.getByRole('button', { name: 'জমা গ্রহণ ও রশিদ' }).isDisabled()).toBe(true);
    expect(
      await page.getByText('নির্বাচিত ইনভয়েসের বকেয়ার বেশি আদায় করা যাবে না।').isVisible(),
    ).toBe(true);
    await page.getByRole('button', { name: 'সম্পূর্ণ বকেয়া' }).click();
    await page.screenshot({ path: 'test-results/operational-cashier-mobile.png' });
    expect(await amount.inputValue()).toBe('123.45');
    await page.getByRole('button', { name: 'রশিদ', exact: true }).click();
    expect(await page.getByRole('heading', { name: 'রশিদ পুনর্মুদ্রণ' }).isVisible()).toBe(true);
    expect(await amount.isVisible()).toBe(false);
    await page.getByRole('button', { name: 'ফি আদায়', exact: true }).click();
    expect(await amount.inputValue()).toBe('123.45');
    await page.getByRole('button', { name: 'সংশোধন ও অনুমোদন', exact: true }).click();
    expect(await page.getByRole('heading', { name: 'সংশোধন ও অনুমোদন' }).isVisible()).toBe(true);
    const beforeDocuments = documentRequests;
    const beforeWorkspaces = workspaceRequests;
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await page.locator('.management-nav a[href="/finance"]').click();
    await page.getByRole('heading', { name: 'স্কুল কার্যক্রম' }).waitFor();
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await page.locator('.management-nav a[href="/finance/cashier"]').click();
    await page.getByRole('button', { name: 'নগদ', exact: true }).waitFor();
    expect(documentRequests).toBe(beforeDocuments);
    expect(workspaceRequests).toBe(beforeWorkspaces);
    await page.getByRole('button', { name: 'নগদ', exact: true }).click();
    await page.getByRole('button', { name: 'সম্পূর্ণ বকেয়া' }).click();
    failReceipt = true;
    await page.getByRole('button', { name: 'জমা গ্রহণ ও রশিদ' }).click();
    await page.getByText(/আদায় সফল/).waitFor();
    await page.getByText(/রশিদ পাওয়া যায়নি/).waitFor();
    failReceipt = false;
    await page.getByRole('button', { name: 'আবার চেষ্টা করুন' }).click();
    const receipt = page.getByRole('region', { name: 'নগদ রশিদ' });
    await receipt.getByText('রশিদ নং: QA-RC-1').waitFor();
    expect(cashWrites.map((w) => w.action)).toEqual(['collect']);
    await page.emulateMedia({ media: 'print' });
    expect(await receipt.isVisible()).toBe(true);
    expect(await page.locator('.management-topbar').isVisible()).toBe(false);
    expect(await receipt.getByRole('button', { name: 'প্রিন্ট / PDF' }).isVisible()).toBe(false);
    await page.emulateMedia({ media: 'screen' });
    await receipt.getByRole('button', { name: 'বন্ধ', exact: true }).click();
    await page.getByRole('button', { name: 'রশিদ', exact: true }).click();
    await page.getByRole('button', { name: 'রশিদ দেখুন' }).click();
    await receipt.getByText('রশিদ নং: QA-RC-1').waitFor();
    await receipt.getByRole('button', { name: 'বন্ধ', exact: true }).click();
    await page.getByRole('button', { name: 'সংশোধন ও অনুমোদন', exact: true }).click();
    await page.getByText('ভুল আদায় সংশোধনের আবেদন', { exact: true }).click();
    await page.getByLabel('সংশোধনের রশিদ', { exact: true }).selectOption('pay-1');
    await page.getByLabel('সংশোধনের কারণ').fill('পরীক্ষামূলক ভুল আদায়');
    await page.getByRole('button', { name: 'অনুমোদনের অনুরোধ' }).click();
    await page.getByText(/সংশোধনের অনুরোধ অনুমোদনের জন্য/).waitFor();
    expect(await page.getByRole('button', { name: 'অনুমোদন', exact: true }).count()).toBe(0);
    role = 'admin';
    await page.goto('https://' + host + '/admin/refunds');
    await page.getByRole('button', { name: 'অনুমোদন', exact: true }).click();
    await page.getByText(/সংশোধন অনুমোদিত/).waitFor();
    role = 'finance';
    await page.goto('https://' + host + '/finance/cashier');
    await page.getByRole('button', { name: 'সংশোধন ও অনুমোদন', exact: true }).click();
    const settle = page.getByRole('button', { name: 'ফেরত সম্পন্ন করুন' });
    expect(await settle.isDisabled()).toBe(true);
    await page.getByLabel('নগদ ফেরত দিয়েছি').check();
    await settle.click();
    await page.getByText(/নগদ ফেরত সম্পন্ন/).waitFor();
    await receipt.getByText('রশিদ নং: QA-RC-1').waitFor();
    await receipt.getByRole('button', { name: 'বন্ধ', exact: true }).click();
    await page.getByRole('button', { name: 'কাউন্টার হিসাব', exact: true }).click();
    await page.getByText('দিনের হিসাব বন্ধ করুন', { exact: true }).click();
    await page.getByLabel('গণনাকৃত নগদ (টাকা)').fill('50.00');
    await page.getByRole('button', { name: 'কাউন্টার বন্ধ করুন' }).click();
    await page.getByText(/কাউন্টার বন্ধ। নগদ পার্থক্য/).waitFor();
    await page.getByLabel('প্রারম্ভিক নগদ (টাকা)').fill('50.00');
    await page.getByRole('button', { name: 'কাউন্টার খুলুন' }).click();
    await page.getByText('কাউন্টার খোলা হয়েছে।', { exact: true }).waitFor();
    expect(cashWrites.map((w) => w.action)).toEqual([
      'collect',
      'reverse-request',
      'reverse-approve',
      'reverse-settle',
      'close',
      'open',
    ]);
    expect(new Set(cashWrites.map((w) => w.key)).size).toBe(6);
    const beforeExpenseDocuments = documentRequests;
    const beforeExpenseWorkspaces = workspaceRequests;
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    await page.locator('.management-nav a[href="/finance/expenses"]').click();
    await page.getByText('এই তারিখে কোনো খরচ বা বেতনের অনুরোধ নেই।').waitFor();
    const monthly = page.getByRole('region', { name: 'মাসভিত্তিক আয়-ব্যয়' });
    await monthly.getByText('৳123.45', { exact: true }).waitFor();
    expect(await monthly.locator('.management-monthly-row').count()).toBe(6);
    expect(documentRequests).toBe(beforeExpenseDocuments);
    expect(workspaceRequests).toBe(beforeExpenseWorkspaces);
    await page.getByLabel('খরচের খাত', { exact: true }).selectOption('expense-account');
    await page.getByLabel('বিবরণ / প্রাপক').fill('পরীক্ষামূলক অফিস খরচ');
    await page.getByLabel('পরিমাণ (টাকা)').fill('23.45');
    await page.getByRole('button', { name: 'অনুমোদনের জন্য পাঠান' }).click();
    await page.getByText('সংরক্ষণ সফল।', { exact: true }).waitFor();
    expect(expenseWrites.map((w) => w.action)).toEqual(['request']);
    expect(await page.getByRole('button', { name: 'পর্যালোচনা', exact: true }).count()).toBe(0);
    role = 'admin';
    await page.goto('https://' + host + '/admin/expenses');
    await page.getByRole('button', { name: 'পর্যালোচনা', exact: true }).click();
    await page.getByLabel('কারণ', { exact: true }).fill('পরীক্ষামূলক নথি যাচাই');
    await page.getByRole('button', { name: 'সিদ্ধান্ত সংরক্ষণ' }).click();
    await page.getByText('সংরক্ষণ সফল।', { exact: true }).waitFor();
    role = 'finance';
    await page.goto('https://' + host + '/finance/expenses');
    await page.getByRole('button', { name: 'পরিশোধ নিশ্চিত' }).waitFor();
    page.once('dialog', (dialog) => {
      void dialog.accept();
    });
    await page.getByRole('button', { name: 'পরিশোধ নিশ্চিত' }).click();
    await page.getByText('সংরক্ষণ সফল।', { exact: true }).waitFor();
    await monthly.getByText('৳23.45', { exact: true }).waitFor();
    expect(expenseWrites.map((w) => w.action)).toEqual(['request', 'review', 'pay']);
    expect(new Set(expenseWrites.map((w) => w.key)).size).toBe(3);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 30000);

it('searches and refreshes only scoped interview records without stale rows', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(5000);
    const host = 'international-school-platform-web-production.rahmatullahzisan.workers.dev';
    let reads = 0;
    let denied = false;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== host) return route.abort();
      const json = (body: unknown, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (url.pathname === '/auth/v1/workspace')
        return json({
          schemaVersion: 1,
          workspace: {
            role: 'admissions',
            path: '/admissions',
            assurance: 'aal1',
            expiresAt: '2099-01-01T00:00:00Z',
            capabilities: ['admissions.interview.manage'],
          },
        });
      if (url.pathname === '/auth/v1/operator/route-read') {
        expect(route.request().method()).toBe('GET');
        expect(url.searchParams.get('route')).toBe('/admissions/interviews');
        reads++;
        if (denied) return json({ error: { message: 'Read denied' } }, 403);
        return json({
          schemaVersion: 1,
          role: 'admissions',
          route: '/admissions/interviews',
          items: (reads === 1 ? ['Alpha', 'Beta'] : ['Gamma']).map((name) => ({
            interviewId: 'fixture-' + name,
            applicationNumber: 'QA-' + name,
            applicantName: name,
            scheduledAt: '2026-12-06T09:00:00Z',
            interviewerCount: 1,
            status: 'scheduled',
          })),
        });
      }
      if (url.pathname === '/auth/v1/school/branding')
        return json({ ok: true, school: 'Fixture school', campus: 'Main', logoJpeg: null });
      if (/^\/assets\/[A-Za-z0-9._-]+$/.test(url.pathname))
        return route.fulfill({
          contentType: url.pathname.endsWith('.js')
            ? 'text/javascript'
            : url.pathname.endsWith('.css')
              ? 'text/css'
              : 'application/octet-stream',
          body: readFileSync('apps/platform-web/dist' + url.pathname),
        });
      if (url.pathname.startsWith('/admissions'))
        return route.fulfill({
          contentType: 'text/html',
          body: readFileSync('apps/platform-web/dist/index.html', 'utf8'),
        });
      return route.fulfill({ status: 404, body: 'not found' });
    });
    await page.goto('https://' + host + '/admissions/interviews');
    await page.getByText('লোড করা 2টি রেকর্ডের মধ্যে 2টি দেখানো হচ্ছে').waitFor();
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({ width, height: 844 });
      const cell = page.locator('.production-operator-route td[data-label="আবেদন"]').first();
      await cell.waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
      if (width <= 390) {
        expect(await cell.evaluate((element) => getComputedStyle(element).display)).toBe('grid');
      } else {
        expect(await cell.evaluate((element) => getComputedStyle(element).display)).toBe(
          'table-cell',
        );
      }
    }
    await page.setViewportSize({ width: 320, height: 844 });
    await page.screenshot({ path: 'test-results/operator-register-mobile-cards-320.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    const search = page.getByRole('searchbox', { name: 'লোড করা রেকর্ডে খুঁজুন' });
    await search.fill('ALPHA');
    await page.getByText('লোড করা 2টি রেকর্ডের মধ্যে 1টি দেখানো হচ্ছে').waitFor();
    expect(await page.getByText('QA-Beta', { exact: true }).count()).toBe(0);
    await search.fill('unknown');
    await page.getByText('অনুসন্ধানের সঙ্গে কোনো লোড করা রেকর্ড মেলেনি।').waitFor();
    expect(reads).toBe(1);
    await search.fill('');
    await page.getByRole('button', { name: 'তালিকা রিফ্রেশ' }).click();
    await page.getByText('QA-Gamma', { exact: true }).waitFor();
    expect(await page.getByText('QA-Alpha', { exact: true }).count()).toBe(0);
    denied = true;
    await page.getByRole('button', { name: 'তালিকা রিফ্রেশ' }).click();
    await page.getByText('Read denied', { exact: true }).waitFor();
    expect(await page.getByText('QA-Gamma', { exact: true }).count()).toBe(0);
    expect(await search.isDisabled()).toBe(true);
    expect(reads).toBe(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      391,
    );
  } finally {
    await browser.close();
  }
}, 15000);

it.each([
  {
    route: '/finance/invoices',
    capability: 'finance.invoice.read',
    column: 'মোট',
    record: {
      invoiceId: 'fixture-invoice',
      invoiceNumber: 'QA-INV-001',
      accountHolderRef: 'QA School',
      dueDate: '2026-12-31',
      currency: 'BDT',
      totalMinor: '125000',
      balanceMinor: '50000',
      status: 'open',
    },
  },
  {
    route: '/finance/cashier',
    capability: 'finance.cash-session.manage',
    column: 'প্রত্যাশিত নগদ',
    record: {
      cashierSessionId: 'fixture-session',
      cashierId: 'QA Cashier',
      openedAt: '2026-12-06T09:00:00Z',
      currency: 'BDT',
      expectedCashMinor: '125000',
      countedCashMinor: null,
      varianceMinor: null,
      status: 'open',
    },
  },
] as const)(
  'reuses responsive, exact-money cards on $route',
  async ({ route, capability, column, record }) => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 320, height: 844 } });
      page.setDefaultTimeout(6000);
      const host = 'international-school-platform-web-production.rahmatullahzisan.workers.dev';
      await page.route('**/*', async (requestRoute) => {
        const url = new URL(requestRoute.request().url());
        if (url.hostname !== host) return requestRoute.abort();
        const json = (body: unknown, status = 200) =>
          requestRoute.fulfill({
            status,
            contentType: 'application/json',
            body: JSON.stringify(body),
          });
        if (url.pathname === '/auth/v1/workspace') {
          return json({
            schemaVersion: 1,
            workspace: {
              role: 'finance',
              path: '/finance',
              assurance: 'aal1',
              expiresAt: '2099-01-01T00:00:00Z',
              capabilities: [capability],
            },
          });
        }
        if (url.pathname === '/auth/v1/operator/route-read') {
          expect(url.searchParams.get('route')).toBe(route);
          return json({ schemaVersion: 1, role: 'finance', route, items: [record] });
        }
        if (url.pathname === '/auth/v1/school/branding')
          return json({ ok: true, school: 'Fixture school', campus: 'Main', logoJpeg: null });
        if (/^\/assets\/[A-Za-z0-9._-]+$/.test(url.pathname))
          return requestRoute.fulfill({
            contentType: url.pathname.endsWith('.js')
              ? 'text/javascript'
              : url.pathname.endsWith('.css')
                ? 'text/css'
                : 'application/octet-stream',
            body: readFileSync('apps/platform-web/dist' + url.pathname),
          });
        if (url.pathname.startsWith('/finance'))
          return requestRoute.fulfill({
            contentType: 'text/html',
            body: readFileSync('apps/platform-web/dist/index.html', 'utf8'),
          });
        return requestRoute.fulfill({ status: 404, body: 'not found' });
      });
      await page.goto('https://' + host + route);
      const valueCell = page
        .locator(`.production-operator-route td[data-label="${column}"]`)
        .first();
      await valueCell.waitFor();
      expect((await valueCell.innerText()).trim()).toBe('৳১,২৫০.০০');
      expect(await valueCell.evaluate((element) => getComputedStyle(element).display)).toBe('grid');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        321,
      );
      await page.setViewportSize({ width: 768, height: 844 });
      expect(await valueCell.evaluate((element) => getComputedStyle(element).display)).toBe(
        'table-cell',
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        769,
      );
    } finally {
      await browser.close();
    }
  },
  20000,
);
