// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ManagementShell,
  ManagementHome,
  managementGroup,
  managementMobileShortcuts,
  managementReportLinks,
  specialistManagementLinks,
} from './management-shell';
import { ManagementCampusSnapshot } from './management-reads';
import { ManagementStudentHistory } from './management-student-history';
import { ManagementFinanceSnapshot, BasicExpenses } from './basic-expenses';
import { BasicOfficeStudents } from './basic-office-students';
import { BasicStaff } from './basic-staff';
import { BasicFinanceSetup } from './basic-finance-setup';
import { BasicCashCounter } from './basic-cash-counter';
import { BasicFeeDemands } from './basic-fee-demands';
import { BasicStaffAttendance } from './basic-staff-attendance';
import { BasicStudentLifecycle } from './basic-student-lifecycle';
import { BasicTimetable } from './basic-timetable';
import { BasicExamMarks } from './basic-exam-marks';
import { BasicExams } from './basic-exams';
import { BasicDailyAttendance } from './basic-daily-attendance';
import { BasicSchoolSetup } from './basic-school-setup';
import { ProductionBasicPortal } from './production-basic-portal';

const day = '2026-12-03';
const section = { id: 'section-1', name: 'ষষ্ঠ শ্রেণি ক' };
const person = {
  id: 'staff-1',
  name: 'QA Teacher',
  number: 'T-1',
  email: 'teacher@example.test',
  status: 'active',
  joinedOn: day,
  linked: false,
  version: 1,
};
const pupil = {
  id: 'pupil-1',
  rosterId: 'roster-1',
  studentNumber: 'QA-1',
  givenName: 'QA',
  familyName: 'Pupil',
  guardianName: 'QA Guardian',
  phone: '01234567890',
  roll: 1,
  section: section.name,
  admissionDate: day,
  birthDate: null,
  editable: true,
  version: '1',
};
const totals = {
  cashInMinor: '12000',
  cashOutMinor: '2000',
  feeCollectionsMinor: '12000',
  refundsMinor: '0',
  cashExpensesMinor: '2000',
  incomeMinor: '12000',
  expenseMinor: '2000',
};
const links = [
  { href: '/admin/students', label: 'শিক্ষার্থী তালিকা', group: 'শিক্ষার্থী' },
  { href: '/admin/expenses', label: 'হিসাব', group: 'হিসাব' },
  { href: '/admin/attendance', label: 'হাজিরা', group: 'হাজিরা' },
];
const term = { id: 'term-1', name: '২০২৬', startsOn: '2026-01-01', endsOn: '2026-12-31' };
const course = { id: 'course-1', name: 'বাংলা' };
const version = {
  id: 'version-1',
  name: 'সাপ্তাহিক রুটিন',
  startsOn: day,
  endsOn: '2026-12-31',
  termId: term.id,
  version: 1,
  canReplace: true,
};
const exam = {
  id: 'exam-1',
  title: 'বার্ষিক পরীক্ষা',
  section: section.name,
  state: 'draft',
  version: 1,
  prepared: true,
};
const candidate = {
  studentId: pupil.id,
  studentNumber: pupil.studentNumber,
  name: 'QA Pupil',
  roll: 1,
};
const subject = {
  id: 'subject-1',
  courseId: course.id,
  name: course.name,
  teacherId: person.id,
  teacher: person.name,
  date: day,
  startsAt: '09:00',
  endsAt: '10:00',
  maxMarks: 100,
  canWrite: true,
  questionVersion: 1,
  questionFinal: false,
};
const row = {
  ...candidate,
  number: pupil.studentNumber,
  score: 75,
  state: 'scored',
  resultVersion: 1,
};
let root: Root, host: HTMLDivElement;
let requests: { path: string; body: unknown; key: string | null }[];
let deny = false;
let failWrite = false;
let finalize = false;
function fixture(url: URL): unknown {
  const path = url.pathname;
  if (path.endsWith('/branding'))
    return {
      ok: true,
      school: 'QA School',
      campus: 'QA Campus',
      logoJpeg: null,
      address: '',
      phone: '',
      email: '',
      schoolCode: '',
      motto: '',
      palette: 'navy',
      inkSaver: false,
      revision: 1,
      editable: true,
    };
  if (path.endsWith('/management-read')) {
    const studentId = url.searchParams.get('studentId');
    return studentId
      ? {
          ok: true,
          date: day,
          studentId,
          fees: [
            { number: 'QA-INV', date: day, total: '12345', balance: '12345', status: 'posted' },
          ],
          attendanceHistory: [{ date: day, section: section.name, mark: 'present' }],
          results: [
            {
              exam: exam.title,
              subject: course.name,
              date: day,
              maximum: 100,
              score: 75,
              state: 'scored',
            },
          ],
          history: [{ section: section.name, roll: 1, joined: day, left: null, status: 'active' }],
        }
      : {
          ok: true,
          date: day,
          activeStudents: 150,
          dueMinor: '12345',
          attendance: { present: 32, absent: 3, excused: 1, recorded: 36 },
          attendanceReview: 1,
          marksReview: 2,
          refundReview: 1,
        };
  }
  if (path.endsWith('/students'))
    return {
      ok: true,
      sections: [{ id: section.id, label: section.name, year: '2026' }],
      students: [pupil],
    };
  if (path.endsWith('/staff'))
    return {
      ok: true,
      date: day,
      staff: [person],
      identities: [{ id: 'identity-1', email: 'teacher@example.test', role: 'teacher' }],
    };
  if (path.endsWith('/fee-demands'))
    return {
      ok: true,
      date: day,
      openingCutover: null,
      students: [],
      sections: [section],
      items: [],
      accounts: [],
      schedules: [],
      drafts: [],
    };
  if (path.endsWith('/finance-setup'))
    return {
      ok: true,
      date: day,
      eligible: true,
      empty: true,
      ready: false,
      bookCount: 0,
      openingCutover: null,
      lastPeriod: null,
    };
  if (path.endsWith('/expenses'))
    return {
      ok: true,
      date: day,
      reportDate: day,
      canWrite: true,
      canReview: true,
      canSetup: true,
      salaryWrite: true,
      salaryReview: true,
      staff: [person],
      totals,
      accounts: [{ id: 'expense-1', code: 'SUPPLIES', name: 'QA Supplies' }],
      cashierSession: { id: 'cash-1', expectedMinor: '12000' },
      expenses: [
        {
          id: 'exp-1',
          number: 'EXP-1',
          date: day,
          description: 'QA paper',
          category: 'Supplies',
          amountMinor: '2000',
          own: false,
          salary: false,
          ownReversal: false,
          state: 'pending',
        },
      ],
    };
  if (path.endsWith('/cash-counter')) {
    if (url.searchParams.has('paymentId'))
      return {
        ok: true,
        paymentId: 'pay-1',
        receiptNumber: 'RC-1',
        amountMinor: '12345',
        status: 'settled',
        currency: 'BDT',
        receivedAt: day + 'T08:00:00Z',
        invoiceNumber: 'QA-INV',
        studentName: 'QA Pupil',
        schoolName: 'QA School',
      };
    return {
      ok: true,
      date: day,
      cashierSession: { id: 'cash-1', expectedMinor: '12000', openingMinor: '0' },
      invoices: [
        {
          invoiceId: 'invoice-1',
          invoiceNumber: 'QA-INV',
          studentName: 'QA Pupil',
          totalMinor: '12345',
          balanceMinor: '12345',
          dueDate: day,
        },
      ],
      receipts: [
        { paymentId: 'pay-1', receiptNumber: 'RC-1', amountMinor: '12345', status: 'settled' },
      ],
      refunds: [],
    };
  }
  if (path.endsWith('/staff-attendance'))
    return url.searchParams.has('month')
      ? {
          ok: true,
          date: day,
          month: '2026-12',
          rows: [
            {
              id: person.id,
              number: person.number,
              name: person.name,
              present: 1,
              late: 0,
              absent: 0,
              leave: 0,
              recorded: 1,
              minutes: 420,
            },
          ],
        }
      : {
          ok: true,
          date: day,
          selectedDate: day,
          canManage: true,
          canCorrect: true,
          rows: [
            {
              id: person.id,
              number: person.number,
              name: person.name,
              employment: 'active',
              status: null,
              minutes: null,
              note: null,
              version: '0',
            },
          ],
        };
  if (path.endsWith('/student-lifecycle'))
    return {
      ok: true,
      date: day,
      students: [
        {
          id: pupil.id,
          rosterId: pupil.rosterId,
          version: '1',
          name: 'QA Pupil',
          number: pupil.studentNumber,
          section: section.name,
          sectionId: section.id,
          yearId: 'year-1',
          programId: 'program-1',
          gradeId: 'grade-1',
          roll: 1,
          status: 'active',
          enrollmentStatus: 'active',
          joinedOn: day,
          leftOn: null,
          dueMinor: '12345',
        },
      ],
      sections: [
        {
          id: 'section-2',
          name: 'ষষ্ঠ শ্রেণি খ',
          year: '2026',
          yearId: 'year-1',
          programId: 'program-1',
          gradeId: 'grade-1',
        },
      ],
    };
  if (path.endsWith('/timetable'))
    return url.searchParams.has('versionId')
      ? {
          ok: true,
          rows: [
            {
              section: section.name,
              course: course.name,
              teacher: person.name,
              sectionId: section.id,
              courseId: course.id,
              teacherId: person.id,
              weekday: 4,
              startsAt: '09:00',
              endsAt: '10:00',
            },
          ],
        }
      : {
          ok: true,
          date: day,
          canManage: true,
          terms: [term],
          sections: [{ ...section, termId: term.id, courses: [course], teachers: [person] }],
          versions: [version],
        };
  if (path.endsWith('/component-marks'))
    return {
      ok: true,
      examId: exam.id,
      mode: 'legacy',
      prepared: true,
      examVersion: 1,
      canApprove: true,
    };
  if (path.endsWith('/marks'))
    return url.searchParams.has('examId')
      ? {
          ok: true,
          examId: exam.id,
          title: exam.title,
          section: exam.section,
          prepared: true,
          version: 1,
          final: finalize,
          canApprove: true,
          subjects: [{ ...subject, version: 1, rows: [row] }],
          corrections: [],
        }
      : { ok: true, canApprove: true, exams: [exam] };
  if (path.endsWith('/exams')) {
    const view = url.searchParams.get('view');
    if (view === 'detail')
      return {
        ok: true,
        school: 'QA School',
        campus: 'QA Campus',
        examId: exam.id,
        title: exam.title,
        section: exam.section,
        state: 'draft',
        version: 1,
        subjects: [subject],
        courses: [course],
        teachers: [person],
        roster: [candidate],
        candidates: [],
      };
    if (view === 'question')
      return {
        ok: true,
        subjectId: subject.id,
        version: 1,
        body: 'QA question',
        final: false,
        own: true,
      };
    return {
      ok: true,
      school: 'QA School',
      campus: 'QA Campus',
      date: day,
      canManage: true,
      canApprove: true,
      canWrite: true,
      sections: [section],
      exams: [exam],
    };
  }
  if (path.endsWith('/attendance/daily')) {
    if (url.searchParams.get('view') === 'register')
      return {
        ok: true,
        date: day,
        sectionId: section.id,
        sessionId: null,
        version: 0,
        state: 'open',
        policyReady: true,
        students: [{ studentId: pupil.id, name: 'QA Pupil', roll: 1, mark: null, version: 0 }],
        corrections: [],
      };
    if (url.searchParams.get('view') === 'monthly') return { ok: true, month: '2026-12', rows: [] };
    return { ok: true, date: day, canTake: true, canApprove: true, sections: [section] };
  }
  if (path.endsWith('/setup'))
    return {
      ok: true,
      school: 'QA School',
      campus: 'QA Campus',
      date: day,
      timezone: 'Asia/Dhaka',
      singleCampus: true,
      canSetup: true,
      canRoles: true,
      financeReady: true,
      dailyPolicyId: 'policy-1',
      years: [
        { id: 'year-1', name: '2026', code: '2026', startsOn: term.startsOn, endsOn: term.endsOn },
      ],
      terms: [{ ...term, yearId: 'year-1', sequence: 1 }],
      curricula: [{ id: 'curriculum-1', name: 'জাতীয়' }],
      programs: [
        {
          id: 'program-1',
          name: 'মাধ্যমিক',
          curriculumId: 'curriculum-1',
          grades: [{ id: 'grade-1', name: 'ষষ্ঠ' }],
        },
      ],
      courses: [{ ...course, curriculumId: 'curriculum-1' }],
      sections: [
        {
          ...section,
          yearId: 'year-1',
          termId: term.id,
          courseId: course.id,
          programId: 'program-1',
          gradeId: 'grade-1',
          capacity: 40,
        },
      ],
      staff: [{ ...person, loginLinked: true }],
      assignments: [],
      policies: [{ id: 'policy-1', name: 'Daily' }],
      permissions: [{ key: 'attendance.take', description: 'Take attendance', assurance: 'aal1' }],
      roles: [{ id: 'role-1', name: 'Teacher', key: 'teacher', editable: true, permissions: [] }],
    };
  throw Error('Unexpected fixture path ' + path);
}
async function settle() {
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
async function render(node: ReactElement) {
  await act(async () => {
    root.render(node);
    await settle();
  });
}
function element<T extends Element>(selector: string, parent: ParentNode = host): T {
  const el = parent.querySelector<T>(selector);
  if (!el) throw Error('Missing element: ' + selector);
  return el;
}
function button(label: string, parent: ParentNode = host) {
  const b = Array.from(parent.querySelectorAll('button')).find(
    (v) => v.textContent?.trim() === label,
  );
  if (!b) throw Error('Missing button: ' + label);
  return b;
}
async function click(label: string, parent: ParentNode = host) {
  await act(async () => {
    button(label, parent).click();
    await settle();
  });
}
async function select(el: HTMLSelectElement, value: string) {
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  });
}
function fill(form: HTMLFormElement, values: Record<string, string>) {
  for (const [name, value] of Object.entries(values))
    element<HTMLInputElement | HTMLSelectElement>('[name="' + name + '"]', form).value = value;
}
async function submit(form: HTMLFormElement) {
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
  });
}
function formByButton(label: string) {
  const form = button(label).closest('form');
  if (!form) throw Error('Missing form');
  return form;
}
function lastBody() {
  const item = requests.at(-1);
  expect(item?.key).toBeTruthy();
  return item?.body;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  requests = [];
  deny = false;
  failWrite = false;
  finalize = false;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const url = new URL(input, 'https://school.fixture.test');
      if (init?.method === 'POST' || init?.method === 'PATCH') {
        const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : null;
        requests.push({
          path: url.pathname,
          body,
          key: new Headers(init.headers).get('idempotency-key'),
        });
        return Promise.resolve(
          Response.json(
            failWrite
              ? { ok: false, reason: 'revision-conflict' }
              : {
                  ok: true,
                  id: 'new-1',
                  version: 2,
                  paymentId: 'pay-1',
                  balanceMinor: '0',
                  dueMinor: '12345',
                },
            { status: failWrite ? 409 : 200 },
          ),
        );
      }
      if (deny) return Promise.resolve(Response.json({ ok: false }, { status: 403 }));
      return Promise.resolve(Response.json(fixture(url)));
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
    await settle();
  });
  host.remove();
  vi.unstubAllGlobals();
});
describe('Basic V1 mounted UI interactions', () => {
  it('shows every authorized task and permits report shortcuts to repeat priority actions', async () => {
    await render(<ManagementHome home="/admin" links={links} />);
    const taskLinks = Array.from(
      host.querySelectorAll('.management-priority-actions a, .management-home-group a'),
    ).map((link) => link.getAttribute('href'));
    expect([...new Set(taskLinks)].sort()).toEqual(links.map((link) => link.href).sort());
    const reportLinks = Array.from(host.querySelectorAll('.management-report-shortcuts a')).map(
      (link) => link.getAttribute('href'),
    );
    expect(new Set(reportLinks).size).toBe(reportLinks.length);
    expect(taskLinks.filter((href) => href === '/admin/expenses')).toHaveLength(1);
    expect(
      host.querySelector('.management-priority-actions a[href="/admin/students"]'),
    ).not.toBeNull();
    expect(host.querySelector('.management-priority-actions a[href="/admin/expenses"]')).toBeNull();
  });

  it('prioritizes known pending approvals without inventing missing counts or routes', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ ok: true, date: day, attendanceReview: 0, marksReview: 2 }),
    );
    await render(<ManagementCampusSnapshot links={links} />);
    await vi.waitFor(async () => {
      await act(settle);
      expect(host.querySelector('.management-review-queue')).not.toBeNull();
    });
    const queue = element('.management-review-queue');
    const items = Array.from(queue.querySelectorAll('dl > div'));
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('নম্বর সংশোধন অনুমোদন বাকি');
    expect(items[0]?.querySelector('dd')?.textContent).toBe('2');
    expect(items[0]?.querySelector('a')).toBeNull();
    expect(items[1]?.querySelector('dd')?.textContent).toBe('0');
    expect(items[1]?.querySelector('a')?.getAttribute('href')).toBe('/admin/attendance');
    expect(queue.textContent).not.toContain('রিফান্ড');
    expect(host.textContent).not.toContain('সারাংশ লোড হচ্ছে');
  });

  it('selects at most three authorized role-local mobile shortcuts', () => {
    const candidates = [
      ...links,
      { href: '/admin/cashier', label: 'ফি আদায়', group: 'ফি ব্যবস্থাপনা' },
      { href: '/admin/marks', label: 'ফলাফল', group: 'পরীক্ষা ও ফলাফল' },
      { href: '/finance/cashier', label: 'ফি আদায়', group: 'ফি ব্যবস্থাপনা' },
    ];
    expect(managementMobileShortcuts('/admin', candidates).map((link) => link.href)).toEqual([
      '/admin/students',
      '/admin/attendance',
      '/admin/cashier',
    ]);
    expect(managementMobileShortcuts('/finance', candidates).map((link) => link.href)).toEqual([
      '/finance/cashier',
    ]);
    expect(managementMobileShortcuts('/teacher', candidates)).toEqual([]);
    expect(managementMobileShortcuts('/admin', [])).toEqual([]);
    const reportLinks = [
      { href: '/admin/students', label: 'Students', group: 'Students' },
      { href: '/admin/settings', label: 'Settings', group: 'Settings' },
      { href: '/finance/expenses', label: 'Expenses', group: 'Finance' },
    ];
    expect(managementReportLinks(reportLinks).map((link) => link.href)).toEqual([
      '/admin/students',
      '/finance/expenses',
    ]);
    expect(managementReportLinks([])).toEqual([]);
  });

  it('keeps authorized report shortcuts even when they are also priority actions', async () => {
    await render(<ManagementHome home="/admin" links={links} />);
    const reports = element('.management-report-shortcuts');
    expect(
      Array.from(reports.querySelectorAll('a')).map((link) => link.getAttribute('href')),
    ).toEqual(['/admin/students', '/admin/attendance', '/admin/expenses']);
    expect(reports.querySelector('a[href="/admin/marks"]')).toBeNull();
    expect(reports.textContent).toContain('দৈনিক হিসাব ও মাসিক আয়-ব্যয়');
    expect(
      element('.management-priority-actions').querySelector('a[href="/admin/students"]'),
    ).not.toBeNull();
  });

  it('opens the existing authorized menu from mobile More and exposes the current shortcut', async () => {
    await render(
      <ManagementShell
        home="/admin"
        path="/admin/students"
        role="Admin"
        links={links}
        signOut={vi.fn()}
      >
        <p>শিক্ষার্থী</p>
      </ManagementShell>,
    );
    const navigation = element('.management-mobile-shortcuts');
    expect(navigation.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe(
      '/admin/students',
    );
    expect(navigation.querySelector('a[href="/admin/cashier"]')).toBeNull();
    await click('আরও');
    expect(element('.management-nav').className).toContain('is-open');
    expect(navigation.querySelector('button')?.getAttribute('aria-expanded')).toBe('true');
    await click('আরও');
    expect(element('.management-nav').className).not.toContain('is-open');
    expect(navigation.querySelector('button')?.getAttribute('aria-expanded')).toBe('false');
  });

  it('loads permitted dashboard totals, toggles navigation and retries a denied read', async () => {
    const logout = vi.fn();
    await render(
      <ManagementShell home="/admin" path="/admin" role="Admin" links={links} signOut={logout}>
        <ManagementHome
          home="/admin"
          links={links}
          capabilities={['sis.office.register']}
          assurance="aal2"
        />
      </ManagementShell>,
    );
    expect(host.textContent).toContain('QA School');
    expect(host.textContent).toContain('150');
    expect(host.textContent).toContain('দৈনিক হিসাব — ' + day);
    await click('মেনু');
    expect(element('.management-nav').className).toContain('is-open');
    await click('মেনু লুকান');
    expect(element('.management-shell').className).toContain('is-collapsed');
    await click('লগ আউট');
    expect(logout).toHaveBeenCalledOnce();
    expect(managementGroup('/admin/marks')).toBe('পরীক্ষা ও ফলাফল');
    expect(
      specialistManagementLinks('finance', ['billing.payment.verify']).map((x) => x.href),
    ).toEqual(['/finance/cashier']);
    deny = true;
    await render(<ManagementCampusSnapshot links={links} />);
    await vi.waitFor(async () => {
      await act(settle);
      expect(host.textContent).toContain('দেখার অনুমতি নেই');
    });
    expect(host.textContent).not.toContain('150');
    deny = false;
    await click('রিফ্রেশ');
    await vi.waitFor(async () => {
      await act(settle);
      expect(host.textContent).toContain('150');
    });
  });
  it('reads all four profile tabs and never displays a previous pupil after a failed scoped read', async () => {
    await render(<ManagementStudentHistory studentId={pupil.id} />);
    expect(host.textContent).toContain('QA-INV');
    await click('হাজিরা');
    expect(host.textContent).toContain('উপস্থিত');
    await click('ফলাফল');
    expect(host.textContent).toContain('75');
    await click('শ্রেণির ইতিহাস');
    expect(host.textContent).toContain('active');
    deny = true;
    await render(<ManagementStudentHistory studentId="other" />);
    expect(host.textContent).not.toContain('QA-INV');
    expect(host.textContent).toContain('আবার চেষ্টা');
    deny = false;
    await click('আবার চেষ্টা');
    expect(host.textContent).toContain('শ্রেণির ইতিহাস');
  });
  it('pages the full campus search on the server and restores profile focus', async () => {
    const sectionTwo = { id: 'section-2', name: 'সপ্তম শ্রেণি' };
    const students = Array.from({ length: 52 }, (_, index) => ({
      ...pupil,
      id: 'pupil-' + (index + 1),
      rosterId: 'roster-' + (index + 1),
      studentNumber: 'QA-' + (index + 1),
      roll: index + 1,
      section: index < 50 ? section.name : sectionTwo.name,
    }));
    vi.mocked(fetch).mockImplementation((input: string | URL | Request) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.href,
        'https://school.fixture.test',
      );
      if (url.pathname.endsWith('/office/students')) {
        const page = Number(url.searchParams.get('page') ?? 1);
        const sectionId = url.searchParams.get('sectionId');
        const selected = students.filter(
          (s) =>
            !sectionId || s.section === (sectionId === section.id ? section.name : sectionTwo.name),
        );
        return Promise.resolve(
          Response.json({
            ok: true,
            sections: [
              { id: section.id, label: section.name, year: '2026' },
              { id: sectionTwo.id, label: sectionTwo.name, year: '2026' },
            ],
            students: selected.slice((page - 1) * 25, page * 25),
            pagination: {
              page,
              pageSize: 25,
              total: selected.length,
              hasMore: selected.length > page * 25,
            },
          }),
        );
      }
      return Promise.resolve(Response.json(fixture(url)));
    });
    await render(<BasicOfficeStudents />);
    const countRows = () => host.querySelectorAll('tbody tr').length;
    expect(countRows()).toBe(25);
    expect(host.textContent).toContain('মোট মিল: 52');
    await click('পরের পৃষ্ঠা');
    expect(countRows()).toBe(25);
    expect(host.textContent).toContain('পৃষ্ঠা 2 / 3');
    await click('পরের পৃষ্ঠা');
    expect(countRows()).toBe(2);
    expect(button('পরের পৃষ্ঠা').disabled).toBe(true);
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([input]) =>
          (typeof input === 'string'
            ? input
            : input instanceof Request
              ? input.url
              : input.href
          ).includes('page=3'),
        ),
    ).toBe(true);
    const opener = button('প্রোফাইল');
    await click('প্রোফাইল');
    expect(element('.management-profile')).toBe(document.activeElement);
    await click('বন্ধ করুন');
    expect(document.activeElement).toBe(opener);
    const filter = element<HTMLSelectElement>(
      'select',
      element('input[type="search"]').closest('form')!,
    );
    await select(filter, section.id);
    expect(countRows()).toBe(25);
    expect(host.textContent).toContain('পৃষ্ঠা 1 / 2');
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([input]) =>
          (typeof input === 'string'
            ? input
            : input instanceof Request
              ? input.url
              : input.href
          ).includes('sectionId=section-1'),
        ),
    ).toBe(true);
    await click('অনুসন্ধান মুছুন');
    expect(countRows()).toBe(25);
    expect(host.textContent).toContain('পৃষ্ঠা 1 / 3');
    expect(document.activeElement).toBe(element('input[type="search"]'));
  });

  it('uses progressive admission fields, an authorized class default and advisory duplicate lookup', async () => {
    await render(<BasicOfficeStudents />);
    await click('+ নতুন শিক্ষার্থী');
    const form = formByButton('নিবন্ধন করুন');
    expect(element<HTMLSelectElement>('[name="sectionId"]', form).value).toBe(section.id);
    expect(form.querySelectorAll('input[name="familyName"]')).toHaveLength(1);
    expect(form.querySelectorAll('input[name="birthDate"]')).toHaveLength(1);
    const optional = element<HTMLDetailsElement>('.management-student-optional', form);
    expect(optional.open).toBe(false);
    const number = element<HTMLInputElement>('[name="studentNumber"]', form);
    const inputSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set?.bind(number);
    expect(inputSetter).toBeDefined();
    await act(async () => {
      inputSetter?.('QA-1');
      number.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 420));
      await settle();
    });
    expect(form.textContent).toContain('সতর্কতা: QA-1');
    expect(
      vi
        .mocked(fetch)
        .mock.calls.some(([input]) =>
          (typeof input === 'string'
            ? input
            : input instanceof Request
              ? input.url
              : input.href
          ).includes('search=QA-1&page=1'),
        ),
    ).toBe(true);
    expect(requests).toHaveLength(0);
    await act(async () => {
      inputSetter?.('NEW-123');
      number.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    await vi.waitFor(
      async () => {
        await act(settle);
        expect(form.textContent).not.toContain('সতর্কতা: QA-1');
      },
      { timeout: 2000 },
    );
  });

  it('registers and edits a student with the canonical payload and opens scoped history', async () => {
    await render(<BasicOfficeStudents />);
    expect(host.textContent).toContain('QA Pupil');
    await click('প্রোফাইল');
    expect(host.textContent).toContain('QA Guardian');
    await click('বন্ধ করুন');
    await click('+ নতুন শিক্ষার্থী');
    const form = formByButton('নিবন্ধন করুন');
    fill(form, {
      studentNumber: 'QA-2',
      givenName: 'New Pupil',
      guardianName: 'Guardian',
      phone: '01234567890',
      sectionId: section.id,
      roll: '2',
      admissionDate: day,
    });
    await submit(form);
    expect(lastBody()).toMatchObject({ studentNumber: 'QA-2', sectionId: section.id, roll: 2 });
    await click('সংশোধন');
    const correction = formByButton('সংশোধন সংরক্ষণ');
    fill(correction, { givenName: 'Updated' });
    await submit(correction);
    expect(lastBody()).toMatchObject({ studentId: pupil.id, givenName: 'Updated' });
  });
  it('denies student-list reads without exposing prior rows and recovers on explicit retry', async () => {
    deny = true;
    await render(<BasicOfficeStudents />);
    expect(element('[role="alert"]').textContent).toContain('শিক্ষার্থীর তালিকা পাওয়া যায়নি');
    expect(host.textContent).not.toContain('QA Pupil');
    expect(host.querySelector('table[aria-label="শিক্ষার্থী তালিকা"]')).toBeNull();
    expect(requests).toHaveLength(0);
    deny = false;
    await click('আবার চেষ্টা করুন');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('QA Pupil');
  });
  it('locks student correction on refresh and rejects a stale roster revision', async () => {
    await render(<BasicOfficeStudents />);
    await click('সংশোধন');
    const correction = formByButton('সংশোধন সংরক্ষণ');
    fill(correction, { givenName: 'No stale writes' });
    let resolveRead: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRead = resolve;
        }),
    );
    await click('খুঁজুন / রিফ্রেশ');
    expect(host.textContent).toContain('তথ্য লোড হচ্ছে');
    expect(button('সংশোধন সংরক্ষণ').closest('fieldset')?.disabled).toBe(true);
    await submit(correction);
    expect(requests).toHaveLength(0);
    const fresh = fixture(new URL('https://school.fixture.test/auth/v1/office/students')) as {
      ok: boolean;
      sections: unknown[];
      students: { version: string }[];
    };
    fresh.students[0]!.version = '2';
    await act(async () => {
      resolveRead(Response.json(fresh));
      await settle();
    });
    await submit(formByButton('সংশোধন সংরক্ষণ'));
    expect(host.textContent).toContain('শিক্ষার্থীর তথ্য পরিবর্তিত হয়েছে');
    expect(requests).toHaveLength(0);
    expect(host.querySelector('button[type="submit"][disabled]')).toBeNull();
  });
  it('creates and links staff only after explicit confirmation', async () => {
    await render(<BasicStaff />);
    expect(host.textContent).toContain(person.name);
    const form = formByButton('কর্মচারী নিবন্ধন');
    fill(form, { number: 'T-2', name: 'New Teacher', email: 'new@example.test', joinedOn: day });
    await submit(form);
    expect(lastBody()).toMatchObject({ action: 'create', number: 'T-2' });
    const link = formByButton('সংযোগ করুন');
    fill(link, { staffId: person.id, accountId: 'identity-1' });
    await submit(link);
    await click('নিশ্চিত করুন');
    expect(lastBody()).toMatchObject({
      action: 'link',
      staffId: person.id,
      accountId: 'identity-1',
    });
  });
  it('keeps staff visible but locks stale mutation controls during refresh', async () => {
    await render(<BasicStaff />);
    let resolveRead: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRead = resolve;
        }),
    );
    await click('রিফ্রেশ');
    expect(host.textContent).toContain(person.name);
    expect(host.textContent).toContain('তথ্য লোড হচ্ছে');
    expect(button('কর্মচারী নিবন্ধন').closest('fieldset')?.disabled).toBe(true);
    await submit(formByButton('কর্মচারী নিবন্ধন'));
    expect(requests).toHaveLength(0);
    await act(async () => {
      resolveRead(
        Response.json(fixture(new URL('https://school.fixture.test/auth/v1/school/staff'))),
      );
      await settle();
    });
    expect(host.textContent).not.toContain('তথ্য লোড হচ্ছে');
    expect(button('কর্মচারী নিবন্ধন').closest('fieldset')?.disabled).toBe(false);
  });
  it('reuses accessible mobile staff cards and restores the edit opener focus', async () => {
    await render(<BasicStaff />);
    expect(host.querySelector('.management-student-list td[data-field="ইমেইল"]')).not.toBeNull();
    const opener = button('সংশোধন');
    await click('সংশোধন');
    const form = element<HTMLFormElement>('form[aria-label="কর্মচারী সংশোধন"]');
    expect(document.activeElement).toBe(form);
    expect(form.textContent).toContain('কর্মচারী সংশোধন');
    await click('বন্ধ করুন');
    expect(host.querySelector('form[aria-label="কর্মচারী সংশোধন"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('shows a staff empty-filter state and restores the authorized list', async () => {
    await render(<BasicStaff />);
    const status = element<HTMLSelectElement>('select', host);
    await select(status, 'ended');
    expect(host.textContent).toContain('কোনো কর্মচারী পাওয়া যায়নি');
    expect(host.querySelector('table[aria-label="কর্মচারী তালিকা"]')).toBeNull();
    await select(status, '');
    expect(host.textContent).toContain(person.name);
    expect(element('table[aria-label="কর্মচারী তালিকা"]')).toBeTruthy();
  });
  it('recovers denied finance setup reads without enabling mutations', async () => {
    deny = true;
    await render(<BasicFinanceSetup />);
    expect(element('[role="alert"]').textContent).toContain('পৃথক অনুমতি');
    expect(host.querySelector('form')).toBeNull();
    deny = false;
    await click('আবার চেষ্টা করুন');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(button('হিসাব কাঠামো তৈরি')).toBeTruthy();
    expect(requests).toHaveLength(0);
  });
  it('submits finance bootstrap and handles an independent conflict', async () => {
    await render(<BasicFinanceSetup />);
    const form = formByButton('হিসাব কাঠামো তৈরি');
    await submit(form);
    expect(lastBody()).toMatchObject({
      action: 'bootstrap',
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
    });
    failWrite = true;
    await submit(formByButton('হিসাব কাঠামো তৈরি'));
    expect(host.textContent).toContain('সেটআপ হয়নি');
  });
  it('shows the authorized empty fee approval state without a blank table', async () => {
    await render(
      <BasicFeeDemands
        capabilities={['billing.fee.write', 'billing.invoice.write', 'billing.invoice.post']}
        assurance="aal2"
      />,
    );
    expect(host.textContent).toContain('এখন কোনো ফি দাবি অনুমোদনের অপেক্ষায় নেই');
    expect(host.querySelector('table[aria-label="অনুমোদনের অপেক্ষায় থাকা ফি দাবি"]')).toBeNull();
    expect(requests).toHaveLength(0);
    expect(host.querySelector('a[href="/finance/cashier"]')).toBeNull();
    expect(host.querySelector('a[href="/admin/cashier"]')).toBeNull();
  });
  it('links admin fee approval to authorized admin cashier instead of finance workspace', async () => {
    await render(
      <BasicFeeDemands
        capabilities={['billing.invoice.post', 'billing.payment.verify']}
        assurance="aal2"
        cashierHref="/admin/cashier"
      />,
    );
    expect(host.querySelector('a[href="/admin/cashier"]')?.textContent).toBe('নগদ ফি আদায়');
    expect(host.querySelector('a[href="/finance/cashier"]')).toBeNull();
  });
  it('blocks fee demand submission during refresh and retries a denied read', async () => {
    await render(
      <BasicFeeDemands
        capabilities={['billing.fee.write', 'billing.invoice.write', 'billing.invoice.post']}
        assurance="aal2"
      />,
    );
    let resolveRead: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRead = resolve;
        }),
    );
    await click('রিফ্রেশ');
    expect(host.textContent).toContain('তথ্য লোড হচ্ছে');
    expect(button('শ্রেণির দাবি তৈরি').disabled).toBe(true);
    await submit(formByButton('শ্রেণির দাবি তৈরি'));
    expect(requests).toHaveLength(0);
    await act(async () => {
      resolveRead(
        Response.json(fixture(new URL('https://school.fixture.test/auth/v1/finance/fee-demands'))),
      );
      await settle();
    });
    deny = true;
    await click('রিফ্রেশ');
    expect(element('[role="alert"]').textContent).toContain('ফি সেটআপের তথ্য পাওয়া যায়নি');
    expect(host.querySelector('table')).toBeNull();
    deny = false;
    await click('আবার চেষ্টা করুন');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('অনুমোদনের অপেক্ষায়');
    expect(requests).toHaveLength(0);
  });
  it('loads cash account and uses exact full balance before collecting', async () => {
    await render(
      <BasicCashCounter
        capabilities={[
          'billing.allocation.write',
          'billing.payment.verify',
          'billing.refund.request',
          'cashier.session.open',
          'cashier.session.close',
        ]}
        assurance="aal2"
      />,
    );
    await click('নগদ');
    await click('সম্পূর্ণ বকেয়া');
    expect(element<HTMLInputElement>('.management-payment-panel input').value).toBe('123.45');
    await click('রশিদ');
    expect(host.textContent).toContain('রশিদ পুনর্মুদ্রণ');
    await click('ফি আদায়');
    expect(element<HTMLInputElement>('.management-payment-panel input').value).toBe('123.45');
    await click('সংশোধন ও অনুমোদন');
    expect(host.textContent).toContain('সংশোধন ও অনুমোদন');
  });
  it('shows the selected invoice breakdown and blocks over-collection before a write', async () => {
    await render(
      <BasicCashCounter
        capabilities={['billing.allocation.write', 'billing.payment.verify']}
        assurance="aal2"
      />,
    );
    await click('নগদ');
    expect(host.textContent).toContain('মোট দাবি');
    expect(host.textContent).toContain('আগে আদায়');
    expect(host.textContent).toContain('এখন বকেয়া');
    const send = button('জমা গ্রহণ ও রশিদ');
    expect(send.disabled).toBe(true);
    await click('সম্পূর্ণ বকেয়া');
    expect(host.textContent).toContain('আনুমানিক বাকি ৳০.০০');
    expect(send.disabled).toBe(false);
    const field = element<HTMLInputElement>('.management-payment-panel input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.bind(
      field,
    );
    expect(setter).toBeDefined();
    await act(async () => {
      setter?.('200.00');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(host.textContent).toContain('বকেয়ার বেশি আদায় করা যাবে না');
    expect(send.disabled).toBe(true);
    expect(requests).toHaveLength(0);
    await click('নির্বাচন বাতিল');
    expect(host.querySelector('.management-payment-context')).toBeNull();
    expect(document.activeElement).toBe(element('input[type="search"][maxlength="120"]'));
  });

  it('locks cashier collection while the invoice list refreshes', async () => {
    await render(
      <BasicCashCounter
        capabilities={['billing.allocation.write', 'billing.payment.verify']}
        assurance="aal2"
      />,
    );
    await click('নগদ');
    await click('সম্পূর্ণ বকেয়া');
    let resolveRead: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRead = resolve;
        }),
    );
    await click('খুঁজুন / রিফ্রেশ');
    expect(host.textContent).toContain('তথ্য লোড হচ্ছে');
    expect(button('জমা গ্রহণ ও রশিদ').disabled).toBe(true);
    await submit(formByButton('জমা গ্রহণ ও রশিদ'));
    expect(requests).toHaveLength(0);
    await act(async () => {
      resolveRead(
        Response.json(fixture(new URL('https://school.fixture.test/auth/v1/finance/cash-counter'))),
      );
      await settle();
    });
    expect(button('জমা গ্রহণ ও রশিদ').disabled).toBe(false);
  });
  it('keeps confirmed collection success separate from a failed receipt read', async () => {
    await render(
      <BasicCashCounter
        capabilities={['billing.allocation.write', 'billing.payment.verify']}
        assurance="aal2"
      />,
    );
    await click('নগদ');
    await click('সম্পূর্ণ বকেয়া');
    const original = vi.mocked(fetch).getMockImplementation();
    if (!original) throw Error('missing fixture');
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (
        (typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url
        ).includes('paymentId=')
      )
        return Promise.resolve(Response.json({ ok: false }, { status: 503 }));
      return original(input, init);
    });
    await submit(formByButton('জমা গ্রহণ ও রশিদ'));
    expect(host.textContent).toContain('আদায় সফল');
    expect(host.textContent).toContain('রশিদ পাওয়া যায়নি');
    expect(requests).toHaveLength(1);
    vi.mocked(fetch).mockImplementation(original);
    await click('আবার চেষ্টা করুন');
    expect(host.textContent).toContain('RC-1');
    expect(requests).toHaveLength(1);
  });
  it('renders real daily totals and submits expense request in integer minor units', async () => {
    await render(<ManagementFinanceSnapshot href="/admin/expenses" />);
    expect(host.textContent).toContain('দৈনিক হিসাব — ' + day);
    expect(host.textContent).toContain('৳120.00');
    await render(<BasicExpenses />);
    expect(host.textContent).toContain('QA paper');
    const form = formByButton('অনুমোদনের জন্য পাঠান');
    fill(form, { accountId: 'expense-1', description: 'QA books', amount: '23.45' });
    await submit(form);
    expect(lastBody()).toMatchObject({
      action: 'request',
      amountMinor: '2345',
      accountId: 'expense-1',
    });
  });
  it('distinguishes denied expense reads from empty data and retries without a write', async () => {
    deny = true;
    await render(<BasicExpenses />);
    expect(element('[role="alert"]').textContent).toContain('হিসাব পাওয়া যায়নি');
    expect(host.querySelector('form')).toBeNull();
    deny = false;
    await click('আবার চেষ্টা করুন');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('দৈনিক হিসাব');
    expect(requests).toHaveLength(0);
  });
  it('does not expose stale expense actions when refreshing finance data', async () => {
    await render(<BasicExpenses />);
    expect(host.textContent).toContain('QA paper');
    let resolveRead: (response: Response) => void = () => {};
    vi.mocked(fetch).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRead = resolve;
        }),
    );
    await click('রিফ্রেশ');
    expect(host.textContent).toContain('তথ্য লোড হচ্ছে');
    expect(host.querySelector('form')).toBeNull();
    expect(host.querySelector('table[aria-label="খরচ ও বেতন অনুরোধ তালিকা"]')).toBeNull();
    await act(async () => {
      resolveRead(
        Response.json(fixture(new URL('https://school.fixture.test/auth/v1/finance/expenses'))),
      );
      await settle();
    });
    expect(host.textContent).toContain('QA paper');
    expect(requests).toHaveLength(0);
  });
  it('rechecks an uncertain expense write with the original idempotency key only', async () => {
    await render(<BasicExpenses />);
    const form = formByButton('অনুমোদনের জন্য পাঠান');
    fill(form, { accountId: 'expense-1', description: 'QA books', amount: '23.45' });
    let firstKey: string | null = null;
    vi.mocked(fetch).mockImplementationOnce((_input, init) => {
      firstKey = new Headers(init?.headers).get('idempotency-key');
      return Promise.reject(new Error('synthetic network failure'));
    });
    await submit(form);
    expect(host.textContent).toContain('আগের অনুরোধ পুনরায় যাচাই করুন');
    expect(requests).toHaveLength(0);
    await click('আগের অনুরোধ যাচাই');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.key).toBe(firstKey);
    expect(requests[0]?.body).toMatchObject({ action: 'request', amountMinor: '2345' });
    expect(host.textContent).toContain('সংরক্ষণ সফল');
  });
  it('records staff attendance and switches to the monthly report', async () => {
    await render(<BasicStaffAttendance />);
    expect(host.textContent).toContain(person.name);
    expect(host.textContent).toContain('বাকি ১');
    expect(element('.staff-attendance-roster td[data-field="অবস্থা"]')).not.toBeNull();
    expect(button('হাজিরা সংরক্ষণ').disabled).toBe(true);
    await select(element<HTMLSelectElement>('select[aria-label="QA Teacher অবস্থা"]'), 'present');
    expect(host.textContent).toContain('সংরক্ষণ করা হয়নি ১');
    expect(button('হাজিরা সংরক্ষণ').disabled).toBe(false);
    expect(requests).toHaveLength(0);
    await click('হাজিরা সংরক্ষণ');
    expect(lastBody()).toMatchObject({
      action: 'save',
      date: day,
      lines: [{ staffId: person.id, status: 'present' }],
    });
    await click('মাসিক');
    expect(host.textContent).toContain('মাসিক');
    expect(element('.staff-attendance-roster td[data-field="মোট মিনিট"]')).not.toBeNull();
  });
  it('restores the selected lifecycle opener on cancel without creating a write', async () => {
    await render(<BasicStudentLifecycle />);
    expect(element('.management-student-list td[data-field="বকেয়া"]')).not.toBeNull();
    const opener = button('পরিবর্তন');
    await click('পরিবর্তন');
    const form = element<HTMLFormElement>('form[aria-label="শিক্ষার্থী অবস্থার পরিবর্তন"]');
    expect(document.activeElement).toBe(form);
    expect(form.textContent).toContain('পুরোনো বকেয়া সংরক্ষিত থাকবে');
    await click('বাতিল');
    expect(host.querySelector('form[aria-label="শিক্ষার্থী অবস্থার পরিবর্তন"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(requests).toHaveLength(0);
  });

  it('loads student lifecycle and submits an explicit withdrawal', async () => {
    await render(<BasicStudentLifecycle />);
    expect(host.textContent).toContain('QA Pupil');
    await act(async () => {
      element<HTMLButtonElement>('tbody button').click();
      await settle();
    });
    const form = formByButton('অনুমোদিত পরিবর্তন সংরক্ষণ');
    await select(element<HTMLSelectElement>('select', form), 'withdraw');
    const updated = formByButton('অনুমোদিত পরিবর্তন সংরক্ষণ');
    fill(updated, { reason: 'QA withdrawal' });
    await submit(updated);
    await click('নিশ্চিত করুন');
    expect(lastBody()).toMatchObject({
      action: 'withdraw',
      studentId: pupil.id,
      rosterId: pupil.rosterId,
      reason: 'QA withdrawal',
    });
  });
  it('does not invent a zero previous balance when lifecycle success omits balance proof', async () => {
    await render(<BasicStudentLifecycle />);
    await click('পরিবর্তন');
    const form = formByButton('অনুমোদিত পরিবর্তন সংরক্ষণ');
    await select(element<HTMLSelectElement>('select', form), 'withdraw');
    const updated = formByButton('অনুমোদিত পরিবর্তন সংরক্ষণ');
    fill(updated, { reason: 'QA withdrawal' });
    vi.mocked(fetch).mockImplementationOnce((_input, init) => {
      expect(init?.method).toBe('POST');
      return Promise.resolve(Response.json({ ok: true }));
    });
    await submit(updated);
    await click('নিশ্চিত করুন');
    expect(host.textContent).toContain('পুরোনো বকেয়া আবার যাচাই করুন');
    expect(host.textContent).not.toContain('পুরোনো বকেয়া: ৳0.00');
  });

  it('distinguishes denied reads from empty staff attendance and retries successfully', async () => {
    deny = true;
    await render(<BasicStaffAttendance />);
    expect(element('[role="alert"]').textContent).toContain('হাজিরা পাওয়া যায়নি');
    expect(host.querySelector('table')).toBeNull();
    deny = false;
    await click('আবার চেষ্টা করুন');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain(person.name);
    expect(element('table').getAttribute('aria-label')).toBe('দৈনিক কর্মচারী হাজিরা');
  });
  it('recovers a denied student lifecycle read without showing a misleading empty table', async () => {
    deny = true;
    await render(<BasicStudentLifecycle />);
    expect(element('[role="alert"]').textContent).toContain('তালিকা পাওয়া যায়নি');
    expect(host.querySelector('table')).toBeNull();
    deny = false;
    await click('আবার চেষ্টা করুন');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('QA Pupil');
    expect(element('table').getAttribute('aria-label')).toBe('শিক্ষার্থীর শ্রেণি পরিবর্তন তালিকা');
  });
  it('loads a timetable and displays its weekly grid', async () => {
    await render(<BasicTimetable />);
    const versionSelect = Array.from(host.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === version.id),
    );
    if (!versionSelect) throw Error('Version missing');
    await select(versionSelect, version.id);
    expect(host.textContent).toContain('সাপ্তাহিক রুটিন');
    expect(host.textContent).toContain(course.name);
    deny = true;
    await click('রিফ্রেশ');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('রুটিনের তথ্য পাওয়া যায়নি');
    expect(host.textContent).not.toContain(course.name);
    deny = false;
    await click('আবার চেষ্টা করুন');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain(course.name);
  });
  it('loads an exam, switches candidate and question stages, and selects a subject', async () => {
    await render(<BasicExams />);
    const examSelect = Array.from(host.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === exam.id),
    );
    if (!examSelect) throw Error('Exam missing');
    await select(examSelect, exam.id);
    await click('২. পরীক্ষার্থী ও প্রবেশপত্র');
    expect(host.textContent).toContain('পরীক্ষার্থী অনুমোদন');
    await click('৩. প্রশ্নপত্র');
    const subjectSelect = Array.from(host.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === subject.id),
    );
    if (!subjectSelect) throw Error('Subject missing');
    await select(subjectSelect, subject.id);
    expect(element<HTMLTextAreaElement>('textarea').value).toBe('QA question');
  });
  it('keeps attendance save/submit visible with an unmarked counter and no automatic submit', async () => {
    await render(<BasicDailyAttendance />);
    const options = element('[role="group"][aria-label="QA Pupil হাজিরা"]');
    const actions = element('.daily-attendance-actions');
    expect(actions.textContent).toContain('বাকি 1 জন');
    expect(button('হাজিরা জমা দিন', actions).disabled).toBe(true);
    expect(requests).toHaveLength(0);
    await click('উ · উপস্থিত', options);
    expect(actions.textContent).toContain('সবাই চিহ্নিত');
    expect(actions.textContent).toContain('পরিবর্তন বাকি');
    expect(button('হাজিরা জমা দিন', actions).disabled).toBe(false);
    expect(requests).toHaveLength(0);
    await click('চিহ্নিত হয়নি', options);
    expect(button('হাজিরা জমা দিন', actions).disabled).toBe(true);
  });

  it('highlights invalid exam marks and never submits without an explicit action', async () => {
    await render(<BasicExamMarks />);
    const examSelect = Array.from(host.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === exam.id),
    );
    if (!examSelect) throw Error('Missing exam');
    await select(examSelect, exam.id);
    const subjectSelect = Array.from(host.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === subject.id),
    );
    if (!subjectSelect) throw Error('Missing subject');
    await select(subjectSelect, subject.id);
    const markInput = element<HTMLInputElement>('input[data-mark-input]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.bind(
      markInput,
    );
    expect(setter).toBeDefined();
    await act(async () => {
      setter?.('120.00');
      markInput.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(markInput.getAttribute('aria-invalid')).toBe('true');
    expect(host.textContent).toContain('ভুল নম্বর 1');
    expect(button('নম্বর সংরক্ষণ').disabled).toBe(true);
    expect(requests).toHaveLength(0);
    await act(async () => {
      setter?.('85.25');
      markInput.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(markInput.getAttribute('aria-invalid')).toBe('false');
    expect(button('নম্বর সংরক্ষণ').disabled).toBe(false);
    expect(host.textContent).toContain('বাকি 0');
    expect(requests).toHaveLength(0);
  });

  it('loads marks and daily attendance for the selected school class', async () => {
    await render(<BasicExamMarks />);
    const examSelect = Array.from(host.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === exam.id),
    );
    if (!examSelect) throw Error('Missing exam');
    await select(examSelect, exam.id);
    const subjectSelect = Array.from(host.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === subject.id),
    );
    if (!subjectSelect) throw Error('Missing subject');
    await select(subjectSelect, subject.id);
    expect(host.textContent).toContain('QA Pupil');
    await render(<BasicDailyAttendance />);
    const sectionSelect = Array.from(host.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.value === section.id),
    );
    if (!sectionSelect) throw Error('Missing section');
    await select(sectionSelect, section.id);
    const group = element('[role="group"][aria-label="QA Pupil হাজিরা"]');
    await click('উ · উপস্থিত', group);
    expect(button('উ · উপস্থিত', group).getAttribute('aria-pressed')).toBe('true');
  });
  it('loads the permitted lazy exam route and rejects a cross-role route', async () => {
    const workspace = {
      role: 'admissions' as const,
      path: '/admissions',
      assurance: 'aal1' as const,
      expiresAt: '2099-01-01T00:00:00.000Z',
      capabilities: ['academics.exam.manage'],
    };
    await render(<ProductionBasicPortal workspace={workspace} path="/admissions/exams" />);
    await act(async () => {
      await vi.waitFor(() =>
        expect(host.textContent).toContain('পরীক্ষা, প্রবেশপত্র ও প্রশ্নপত্র'),
      );
    });
    await render(<ProductionBasicPortal workspace={workspace} path="/admin/settings" />);
    expect(host.textContent).toContain('এই কাজের অনুমতি নেই।');
  });
  it('recovers denied school setup reads without displaying unauthorized data', async () => {
    deny = true;
    await render(<BasicSchoolSetup />);
    expect(element('[role="alert"]').textContent).toBeTruthy();
    expect(host.textContent).not.toContain('QA School');
    deny = false;
    await click('আবার চেষ্টা করুন');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('QA School');
    expect(requests).toHaveLength(0);
  });
  it('opens the selected settings group without eager finance loading or any write', async () => {
    await render(<BasicSchoolSetup />);
    const financialReads = () =>
      vi.mocked(fetch).mock.calls.filter(([input]) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        return url.includes('/auth/v1/school/finance-setup');
      });
    expect(financialReads()).toHaveLength(0);
    const navigation = element<HTMLElement>('nav[aria-label="সেটিংসের অংশে যান"]');
    expect(navigation.textContent).toContain('শিক্ষাবর্ষ ও শ্রেণি');
    expect(navigation.querySelectorAll('button')).toHaveLength(8);
    await click('শিক্ষাবর্ষ ও শ্রেণি', navigation);
    const academic = element<HTMLDetailsElement>('#school-settings-academics');
    expect(academic.open).toBe(true);
    expect(document.activeElement).toBe(element('summary', academic));
    await click('হিসাব সেটআপ', navigation);
    expect(element<HTMLDetailsElement>('#school-settings-finance').open).toBe(true);
    await act(async () => {
      await settle();
    });
    expect(financialReads()).toHaveLength(1);
    await click('কাজের অনুমতি', navigation);
    expect(element<HTMLDetailsElement>('#school-settings-permissions').open).toBe(true);
    expect(host.querySelector('table[aria-label="ভূমিকার অনুমতি"]')).toBeNull();
    expect(requests).toHaveLength(0);
    await click('বর্তমান অবস্থা', navigation);
    const sections = element<HTMLDetailsElement>('#school-settings-overview');
    expect(sections.open).toBe(true);
    expect(
      sections.querySelector('table[aria-label="শ্রেণি-শাখার বর্তমান অবস্থা"]'),
    ).not.toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('filters only the selected role permissions without mutation or permission leakage', async () => {
    await render(<BasicSchoolSetup />);
    await click('কাজের অনুমতি', element('nav[aria-label="সেটিংসের অংশে যান"]'));
    const group = element<HTMLDetailsElement>('#school-settings-permissions');
    await select(element<HTMLSelectElement>('select', group), 'role-1');
    const table = () => group.querySelector('table[aria-label="ভূমিকার অনুমতি"]');
    expect(table()).not.toBeNull();
    const search = element<HTMLInputElement>('input[type="search"]', group);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.bind(
      search,
    );
    await act(async () => {
      setter?.('unmatched permission');
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(table()).toBeNull();
    expect(group.textContent).toContain('এই অনুসন্ধানে কোনো অনুমতি পাওয়া যায়নি');
    await act(async () => {
      setter?.('attendance.take');
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
    });
    expect(table()).not.toBeNull();
    await act(async () => {
      element<HTMLInputElement>('.management-permission-filter-toggle input', group).click();
      await settle();
    });
    expect(table()).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('loads complete school settings and role-scoped master data', async () => {
    await render(<BasicSchoolSetup />);
    expect(host.textContent).toContain('QA School');
    expect(host.textContent).toContain('QA Campus');
    expect(host.textContent).toContain('2026');
  });
});
