import { StrictMode, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ProductionWorkspace } from './production-gateway';
import { BasicDailyAttendance } from './basic-daily-attendance';
import { BasicExams } from './basic-exams';
import { BasicSchoolSetup } from './basic-school-setup';
import { BasicFinanceSetup } from './basic-finance-setup';
import { BasicStaff } from './basic-staff';
import { BasicExamMarks } from './basic-exam-marks';
import { BasicTimetable } from './basic-timetable';
import { BasicStudentLifecycle } from './basic-student-lifecycle';
import { BasicExpenses } from './basic-expenses';
import { BasicStaffAttendance } from './basic-staff-attendance';
import { BasicFeeDemands } from './basic-fee-demands';
import { BasicCashCounter } from './basic-cash-counter';
import { BasicOfficeStudents } from './basic-office-students';
const routes = [
  {
    path: '/admissions/staff-attendance',
    label: 'কর্মচারীর হাজিরা',
    permissions: ['hr.attendance.manage', 'hr.attendance.correct'],
  },
  {
    path: '/finance/staff-attendance',
    label: 'কর্মচারীর হাজিরা',
    permissions: ['hr.attendance.manage', 'hr.attendance.correct'],
  },
  {
    path: '/teacher/staff-attendance',
    label: 'কর্মচারীর হাজিরা',
    permissions: ['hr.attendance.manage', 'hr.attendance.correct'],
  },

  {
    path: '/admin/staff-attendance',
    label: 'কর্মচারীর হাজিরা',
    permissions: ['hr.attendance.manage', 'hr.attendance.correct'],
  },

  {
    path: '/admin/expenses',
    label: 'স্কুল আয়-ব্যয়',
    permissions: [
      'billing.expense.write',
      'billing.expense.approve',
      'school.basic.finance.setup',
      'hr.salary.write',
      'hr.salary.approve',
    ],
  },
  {
    path: '/finance/expenses',
    label: 'স্কুল আয়-ব্যয়',
    permissions: [
      'billing.expense.write',
      'billing.expense.approve',
      'school.basic.finance.setup',
      'hr.salary.write',
      'hr.salary.approve',
    ],
  },

  {
    path: '/admin/student-lifecycle',
    label: 'শ্রেণি পরিবর্তন ও প্রস্থান',
    permissions: ['school.basic.setup'],
  },

  { path: '/admin/timetable', label: 'ক্লাস রুটিন', permissions: ['school.basic.setup'] },
  { path: '/teacher/timetable', label: 'ক্লাস রুটিন', permissions: ['attendance.take'] },

  { path: '/admin/marks', label: 'ফলাফল ও মার্কশিট', permissions: ['academics.marks.approve'] },
  { path: '/teacher/marks', label: 'পরীক্ষার নম্বর', permissions: ['academics.marks.write'] },

  { path: '/admin/staff', label: 'শিক্ষক ও কর্মচারী', permissions: ['school.basic.setup'] },

  {
    path: '/admin/settings',
    label: 'স্কুল সেটিংস',
    permissions: ['school.basic.setup', 'school.basic.roles.manage'],
  },
  {
    path: '/admin/finance-setup',
    label: 'প্রাথমিক হিসাব সেটআপ',
    permissions: ['school.basic.finance.setup'],
  },
  {
    path: '/admin/attendance',
    label: 'হাজিরা অনুমোদন',
    permissions: ['attendance.daily.approve', 'attendance.take'],
  },
  {
    path: '/admin/exams',
    label: 'পরীক্ষা ও প্রবেশপত্র',
    permissions: [
      'academics.exam.manage',
      'academics.exam.approve',
      'academics.exam.question.write',
    ],
  },
  {
    path: '/admin/fees',
    label: 'ফি অনুমোদন',
    permissions: [
      'billing.invoice.post',
      'billing.fee.write',
      'billing.invoice.write',
      'billing.opening-balance.write',
    ],
  },
  { path: '/admin/refunds', label: 'রিফান্ড অনুমোদন', permissions: ['billing.refund.approve'] },
  { path: '/admin/students', label: 'শিক্ষার্থী নিবন্ধন', permissions: ['sis.office.register'] },
  {
    path: '/teacher/attendance',
    label: 'দৈনিক হাজিরা',
    permissions: ['attendance.take', 'attendance.daily.approve'],
  },
  {
    path: '/teacher/exams',
    label: 'প্রশ্নপত্র',
    permissions: [
      'academics.exam.question.write',
      'academics.exam.manage',
      'academics.exam.approve',
    ],
  },
  {
    path: '/admissions/exams',
    label: 'পরীক্ষা ও প্রবেশপত্র',
    permissions: ['academics.exam.manage', 'academics.exam.approve'],
  },
] as const;
export function isBasicProductionPath(workspace: ProductionWorkspace, path: string): boolean {
  return (
    (workspace.role === 'admin' && path === '/admin') ||
    (workspace.role === 'teacher' && path === '/teacher') ||
    routes.some((r) => r.path === path && path.startsWith(workspace.path + '/'))
  );
}
export function ProductionBasicPortal({
  workspace,
  path,
}: {
  workspace: ProductionWorkspace;
  path: string;
}): ReactElement {
  const permitted = routes.filter(
    (r) =>
      r.path.startsWith(workspace.path + '/') &&
      r.permissions.some((p) => workspace.capabilities.includes(p)),
  );
  const active = permitted.find((r) => r.path === path);
  const access = { capabilities: workspace.capabilities, assurance: workspace.assurance };
  const panel = active ? (
    path.endsWith('/staff-attendance') ? (
      <BasicStaffAttendance />
    ) : path.endsWith('/expenses') ? (
      <BasicExpenses />
    ) : path.endsWith('/student-lifecycle') ? (
      <BasicStudentLifecycle />
    ) : path.endsWith('/timetable') ? (
      <BasicTimetable />
    ) : path.endsWith('/marks') ? (
      <BasicExamMarks />
    ) : path.endsWith('/staff') ? (
      <BasicStaff />
    ) : path.endsWith('/attendance') ? (
      <BasicDailyAttendance />
    ) : path.endsWith('/exams') ? (
      <BasicExams />
    ) : path.endsWith('/settings') ? (
      <BasicSchoolSetup />
    ) : path.endsWith('/finance-setup') ? (
      <BasicFinanceSetup />
    ) : path.endsWith('/fees') ? (
      <BasicFeeDemands {...access} />
    ) : path.endsWith('/refunds') ? (
      <BasicCashCounter {...access} />
    ) : path.endsWith('/students') ? (
      <BasicOfficeStudents />
    ) : null
  ) : null;
  return (
    <div className="pilot-entry" lang="bn">
      <header className="pilot-entry__masthead">
        <div>
          <h1>
            {workspace.role === 'admin'
              ? 'স্কুল প্রশাসন'
              : workspace.role === 'teacher'
                ? 'শিক্ষকের কর্মক্ষেত্র'
                : 'স্কুল অফিস'}
          </h1>
          <p>অনুমোদিত স্কুল কার্যক্রম</p>
        </div>
        <button
          type="button"
          onClick={() => {
            void fetch('/auth/v1/logout', {
              method: 'POST',
              credentials: 'include',
              cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ scope: 'current' }),
            }).finally(() => window.location.assign('/'));
          }}
        >
          লগ আউট
        </button>
      </header>
      <main className="pilot-entry__main">
        <nav className="pilot-actions" aria-label="অনুমোদিত কাজ">
          <a href={workspace.path}>হোম</a>
          {permitted.map((r) => (
            <a key={r.path} href={r.path} aria-current={path === r.path ? 'page' : undefined}>
              {r.label}
            </a>
          ))}
          {workspace.role === 'admissions' ? <a href="/admissions/students">শিক্ষার্থী</a> : null}
        </nav>
        {panel ??
          (path === workspace.path ? (
            <p>উপরের অনুমোদিত কাজ নির্বাচন করুন।</p>
          ) : (
            <p role="alert">এই কাজের অনুমতি নেই।</p>
          ))}
      </main>
    </div>
  );
}
export function mountProductionBasicPortal(workspace: ProductionWorkspace, path: string): void {
  const root = document.getElementById('root');
  if (!root) throw Error('Root element missing');
  createRoot(root).render(
    <StrictMode>
      <ProductionBasicPortal workspace={workspace} path={path} />
    </StrictMode>,
  );
}
