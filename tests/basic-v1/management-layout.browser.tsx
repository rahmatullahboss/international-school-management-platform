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
    for (const width of [360, 390, 430, 768, 1366, 1920]) {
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
                  ]
                : [
                    'billing.payment.verify',
                    'billing.allocation.write',
                    'billing.refund.request',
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
      if (url.pathname === '/auth/v1/finance/cash-counter') {
        if (route.request().method() !== 'GET') throw Error('unexpected cash write');
        return json({
          ok: true,
          date: day,
          cashierSession: { id: 'cash-1', expectedMinor: '5000', openingMinor: '5000' },
          invoices: [
            {
              invoiceId: 'invoice-1',
              invoiceNumber: 'QA-INV-1',
              studentName: 'পরীক্ষামূলক শিক্ষার্থী',
              totalMinor: '12345',
              balanceMinor: '12345',
              dueDate: day,
            },
          ],
          receipts: [],
          refunds: [],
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
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    expect(await page.locator('.management-nav').isVisible()).toBe(true);
    const search = page.getByRole('searchbox', { name: 'কাজ খুঁজুন' });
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
    await page.getByRole('button', { name: '+ নতুন শিক্ষার্থী' }).click();
    expect(await page.locator('input[name="studentNumber"]').isVisible()).toBe(false);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(overflow).toBe(false);
    await page.getByRole('button', { name: 'মেনু', exact: true }).click();
    holdAttendance = new Promise<void>((resolve) => {
      releaseAttendance = resolve;
    });
    const attendanceRequest = page.waitForRequest(
      (request) =>
        request.url().includes('/auth/v1/attendance/daily') &&
        request.url().includes('view=sections'),
    );
    await page.locator('.management-nav a[href="/admin/attendance"]').click();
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
    role = 'finance';
    await page.goto('https://' + host + '/finance/cashier');
    await page.getByRole('button', { name: 'নগদ', exact: true }).click();
    const amount = page.locator('.management-payment-panel input');
    expect(await amount.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.getByRole('button', { name: 'সম্পূর্ণ বকেয়া' }).click();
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
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 30000);
