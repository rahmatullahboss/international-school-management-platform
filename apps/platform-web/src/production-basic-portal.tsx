import { StrictMode, Suspense, lazy, useEffect, useMemo, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ProductionWorkspace } from './production-gateway';
import { installOfflineFetchBridge } from './offline-fetch-bridge';
import { clearAllLocalSchoolData } from './offline-local-db';
import { WorkspaceQueries } from './workspace-query';
import { ManagementTaskBoundary } from './management-task-boundary';
import { canReadCampusSummary } from './management-reads';
import { useProductionNavigation, useWorkspaceExpired } from './production-navigation';
import {
  ManagementShell,
  ManagementHome,
  managementGroup,
  specialistManagementLinks,
} from './management-shell';
const preloaders = new Map<string, () => Promise<unknown>>();
function lazyTask<P extends object>(
  key: string,
  load: () => Promise<{ default: (props: P) => ReactElement }>,
) {
  let pending: ReturnType<typeof load> | undefined;
  const prepare = () =>
    (pending ??= load().catch((error: unknown) => {
      pending = undefined;
      throw error;
    }));
  preloaders.set(key, prepare);
  return lazy(prepare);
}
function preloadTask(path: string) {
  const key = path.split('/').pop();
  if (key)
    void preloaders
      .get(key === 'refunds' ? 'cashier' : key)?.()
      .catch(() => undefined);
}
const BasicDailyAttendance = lazyTask<object>('attendance', () =>
  import('./basic-daily-attendance').then((module) => ({ default: module.BasicDailyAttendance })),
);
const BasicGateKiosks = lazyTask<object>('gate-kiosks', () =>
  import('./basic-gate-kiosks').then((module) => ({ default: module.BasicGateKiosks })),
);
const BasicExams = lazyTask<object>('exams', () =>
  import('./basic-exams').then((module) => ({ default: module.BasicExams })),
);
const BasicSchoolSetup = lazyTask<{ canFinance?: boolean }>('settings', () =>
  import('./school-setup-wizard').then((module) => ({ default: module.SchoolSetupExperience })),
);
const BasicFinanceSetup = lazyTask<object>('finance-setup', () =>
  import('./basic-finance-setup').then((module) => ({ default: module.BasicFinanceSetup })),
);
const SchoolStaffInvitations = lazyTask<object>('invitations', () =>
  import('./school-staff-invitations').then((module) => ({
    default: module.SchoolStaffInvitations,
  })),
);
const BasicStaff = lazyTask<{
  assurance?: 'aal1' | 'aal2';
  canManageRoles?: boolean;
}>('staff', () => import('./basic-staff').then((module) => ({ default: module.BasicStaff })));
const BasicExamMarks = lazyTask<object>('marks', () =>
  import('./basic-exam-marks').then((module) => ({ default: module.BasicExamMarks })),
);
const BasicTimetable = lazyTask<object>('timetable', () =>
  import('./basic-timetable').then((module) => ({ default: module.BasicTimetable })),
);
const BasicStudentLifecycle = lazyTask<object>('student-lifecycle', () =>
  import('./basic-student-lifecycle').then((module) => ({ default: module.BasicStudentLifecycle })),
);
const BasicExpenses = lazyTask<object>('expenses', () =>
  import('./basic-expenses').then((module) => ({ default: module.BasicExpenses })),
);
const BasicStaffAttendance = lazyTask<object>('staff-attendance', () =>
  import('./basic-staff-attendance').then((module) => ({ default: module.BasicStaffAttendance })),
);
const BasicFeeDemands = lazyTask<{
  capabilities: readonly string[];
  assurance: 'aal1' | 'aal2';
  cashierHref?: '/admin/cashier' | '/finance/cashier';
}>('fees', () =>
  import('./basic-fee-demands').then((module) => ({ default: module.BasicFeeDemands })),
);
const BasicCashCounter = lazyTask<{ capabilities: readonly string[]; assurance: 'aal1' | 'aal2' }>(
  'cashier',
  () => import('./basic-cash-counter').then((module) => ({ default: module.BasicCashCounter })),
);
const BasicOfficeStudents = lazyTask<object>('students', () =>
  import('./basic-office-students').then((module) => ({ default: module.BasicOfficeStudents })),
);
const BasicDonations = lazyTask<object>('donations', () =>
  import('./basic-donations').then((module) => ({ default: module.BasicDonations })),
);
const BasicHifz = lazyTask<object>('hifz', () =>
  import('./basic-hifz').then((module) => ({ default: module.BasicHifz })),
);
const BasicBoarding = lazyTask<object>('boarding', () =>
  import('./basic-boarding').then((module) => ({ default: module.BasicBoarding })),
);
const BasicNotices = lazyTask<object>('notices', () =>
  import('./basic-notices').then((module) => ({ default: module.BasicNotices })),
);
const SpecialistTask = lazyTask<{
  workspace: ProductionWorkspace;
  pathname: string;
  embedded?: boolean;
}>('specialist', () =>
  import('./production-operator-portal').then((module) => ({
    default: module.ProductionOperatorPortal,
  })),
);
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

  {
    path: '/admin/invitations',
    label: 'অ্যাকাউন্ট ও আমন্ত্রণ',
    permissions: ['school.basic.setup'],
  },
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
    path: '/admin/gate-kiosks',
    label: 'গেট QR স্ক্যানার',
    permissions: ['school.basic.setup', 'attendance.daily.approve'],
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
  { path: '/admin/cashier', label: 'ফি আদায় ও রসিদ', permissions: ['billing.payment.verify'] },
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
  { path: '/staff/students', label: 'শিক্ষার্থী নিবন্ধন', permissions: ['sis.office.register'] },
  {
    path: '/staff/attendance',
    label: 'দৈনিক হাজিরা',
    permissions: ['attendance.take', 'attendance.daily.approve'],
  },
  {
    path: '/staff/staff-attendance',
    label: 'কর্মচারীর হাজিরা',
    permissions: ['hr.attendance.manage', 'hr.attendance.correct'],
  },
  { path: '/staff/timetable', label: 'ক্লাস রুটিন', permissions: ['attendance.take'] },
  {
    path: '/staff/exams',
    label: 'পরীক্ষা ও প্রবেশপত্র',
    permissions: [
      'academics.exam.manage',
      'academics.exam.approve',
      'academics.exam.question.write',
    ],
  },
  {
    path: '/staff/marks',
    label: 'পরীক্ষার নম্বর',
    permissions: ['academics.marks.write', 'academics.marks.approve'],
  },
  {
    path: '/staff/fees',
    label: 'ফি অনুমোদন',
    permissions: [
      'billing.invoice.post',
      'billing.fee.write',
      'billing.invoice.write',
      'billing.opening-balance.write',
    ],
  },
  { path: '/staff/cashier', label: 'ফি আদায় ও রসিদ', permissions: ['billing.payment.verify'] },
  { path: '/staff/refunds', label: 'রিফান্ড অনুমোদন', permissions: ['billing.refund.approve'] },
  {
    path: '/staff/expenses',
    label: 'স্কুল আয়-ব্যয়',
    permissions: [
      'billing.expense.write',
      'billing.expense.approve',
      'hr.salary.write',
      'hr.salary.approve',
    ],
  },
  {
    path: '/admin/donations',
    label: 'অনুদান ও লিল্লাহ ফান্ড',
    permissions: [
      'billing.payment.verify',
      'billing.expense.write',
      'school.basic.finance.setup',
      'school.basic.setup',
    ],
  },
  {
    path: '/finance/donations',
    label: 'অনুদান ও লিল্লাহ ফান্ড',
    permissions: [
      'billing.payment.verify',
      'billing.expense.write',
      'school.basic.finance.setup',
    ],
  },
  {
    path: '/admin/hifz',
    label: 'হিফজ ও নাযেরা অগ্রগতি',
    permissions: ['school.basic.setup', 'attendance.take', 'academics.marks.write'],
  },
  {
    path: '/teacher/hifz',
    label: 'হিফজ ও নাযেরা অগ্রগতি',
    permissions: ['attendance.take', 'academics.marks.write'],
  },
  {
    path: '/admin/boarding',
    label: 'আবাসিক ও খুরুজ',
    permissions: ['school.basic.setup', 'sis.office.register'],
  },
  {
    path: '/staff/boarding',
    label: 'আবাসিক ও খুরুজ',
    permissions: ['sis.office.register', 'attendance.take'],
  },
  {
    path: '/admin/notices',
    label: 'নোটিশ ও SMS কেন্দ্র',
    permissions: ['school.basic.setup', 'attendance.take', 'sis.office.register'],
  },
  {
    path: '/staff/notices',
    label: 'নোটিশ ও SMS কেন্দ্র',
    permissions: ['sis.office.register', 'attendance.take'],
  },
] as const;
export function isBasicProductionPath(workspace: ProductionWorkspace, path: string): boolean {
  return (
    (workspace.role === 'admin' && path === '/admin') ||
    (workspace.role === 'teacher' && path === '/teacher') ||
    (workspace.role === 'staff' && path === '/staff') ||
    routes.some((r) => r.path === path && path.startsWith(workspace.path + '/'))
  );
}
export function canUseManagementShell(workspace: ProductionWorkspace, path: string): boolean {
  if (isBasicProductionPath(workspace, path)) return true;
  if (workspace.role !== 'admissions' && workspace.role !== 'finance') return false;
  return (
    path === workspace.path ||
    specialistManagementLinks(workspace.role, workspace.capabilities).some(
      (link) => link.href === path,
    )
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
  const specialistLinks =
    workspace.role === 'admissions' || workspace.role === 'finance'
      ? specialistManagementLinks(workspace.role, workspace.capabilities)
      : [];
  const specialistTask =
    !isBasicProductionPath(workspace, path) && specialistLinks.some((link) => link.href === path);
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
    ) : path.endsWith('/invitations') ? (
      <SchoolStaffInvitations />
    ) : path.endsWith('/staff') ? (
      <BasicStaff
        assurance={workspace.assurance}
        canManageRoles={workspace.capabilities.includes('school.basic.roles.manage')}
      />
    ) : path.endsWith('/attendance') ? (
      <BasicDailyAttendance />
    ) : path.endsWith('/gate-kiosks') ? (
      <BasicGateKiosks />
    ) : path.endsWith('/exams') ? (
      <BasicExams />
    ) : path.endsWith('/settings') ? (
      <BasicSchoolSetup
        canFinance={workspace.capabilities.includes('school.basic.finance.setup')}
      />
    ) : path.endsWith('/finance-setup') ? (
      <BasicFinanceSetup />
    ) : path.endsWith('/fees') ? (
      <BasicFeeDemands
        {...access}
        cashierHref={path.startsWith('/admin/') ? '/admin/cashier' : '/finance/cashier'}
      />
    ) : path.endsWith('/refunds') || path.endsWith('/cashier') ? (
      <BasicCashCounter {...access} />
    ) : path.endsWith('/donations') ? (
      <BasicDonations />
    ) : path.endsWith('/hifz') ? (
      <BasicHifz />
    ) : path.endsWith('/boarding') ? (
      <BasicBoarding />
    ) : path.endsWith('/notices') ? (
      <BasicNotices />
    ) : path.endsWith('/students') ? (
      <BasicOfficeStudents />
    ) : null
  ) : specialistTask ? (
    <SpecialistTask workspace={workspace} pathname={path} embedded />
  ) : null;
  const links =
    workspace.role === 'admissions' || workspace.role === 'finance'
      ? specialistLinks
      : permitted.map((r) => ({ href: r.path, label: r.label, group: managementGroup(r.path) }));
  const role =
    workspace.role === 'admin'
      ? 'স্কুল প্রশাসন'
      : workspace.role === 'teacher'
        ? 'শিক্ষকের কর্মক্ষেত্র'
        : workspace.role === 'finance'
          ? 'হিসাব অফিস'
          : workspace.role === 'staff'
            ? 'স্কুল কর্মীর কাজ'
            : 'স্কুল অফিস';
  const signOut = () => {
    void clearAllLocalSchoolData();
    window.dispatchEvent(new Event('school-session-ending'));
    void fetch('/auth/v1/logout', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: 'current' }),
    }).finally(() => window.location.assign('/'));
  };
  return (
    <ManagementShell
      home={workspace.path}
      path={path}
      role={role}
      links={links}
      signOut={signOut}
      prefetchSummary={canReadCampusSummary(workspace.capabilities, workspace.assurance)}
    >
      <ManagementTaskBoundary key={path} home={workspace.path}>
        <Suspense
          key={path}
          fallback={
            <div className="management-task-loading" role="status">
              কাজের পৃষ্ঠা লোড হচ্ছে…
              <span aria-hidden="true" />
            </div>
          }
        >
          <div key={path} className="management-task-region">
            {panel ??
              (path === workspace.path ? (
                <ManagementHome
                  home={workspace.path}
                  links={links}
                  capabilities={workspace.capabilities}
                  assurance={workspace.assurance}
                />
              ) : (
                <p role="alert">এই কাজের অনুমতি নেই।</p>
              ))}
          </div>
        </Suspense>
      </ManagementTaskBoundary>
    </ManagementShell>
  );
}

function MountedProductionBasicPortal({
  workspace,
  initialPath,
}: {
  workspace: ProductionWorkspace;
  initialPath: string;
}) {
  useEffect(() => installOfflineFetchBridge(workspace), [workspace]);
  const allowed = useMemo(
    () =>
      new Set([
        workspace.path,
        ...(workspace.role === 'admissions' || workspace.role === 'finance'
          ? specialistManagementLinks(workspace.role, workspace.capabilities).map(
              (link) => link.href,
            )
          : []),
        ...routes
          .filter(
            (route) =>
              route.path.startsWith(workspace.path + '/') &&
              route.permissions.some((permission) => workspace.capabilities.includes(permission)),
          )
          .map((route) => route.path),
      ]),
    [workspace],
  );
  const preload = useMemo(
    () => (target: string) => {
      if (isBasicProductionPath(workspace, target)) preloadTask(target);
      else if (target !== workspace.path)
        void preloaders
          .get('specialist')?.()
          .catch(() => undefined);
    },
    [workspace],
  );
  const path = useProductionNavigation(initialPath, allowed, workspace.expiresAt, preload);
  const expired = useWorkspaceExpired(workspace.expiresAt);
  if (expired)
    return (
      <main lang="bn" className="school-login-card">
        <h1>সেশনের মেয়াদ শেষ</h1>
        <p>কাজ চালিয়ে যেতে পুনরায় লগইন করুন।</p>
        <a href="/login">লগইন</a>
      </main>
    );
  return (
    <WorkspaceQueries workspace={workspace}>
      <ProductionBasicPortal workspace={workspace} path={path} />
    </WorkspaceQueries>
  );
}

export function mountProductionBasicPortal(workspace: ProductionWorkspace, path: string): void {
  const root = document.getElementById('root');
  if (!root) throw Error('Root element missing');
  createRoot(root).render(
    <StrictMode>
      <MountedProductionBasicPortal workspace={workspace} initialPath={path} />
    </StrictMode>,
  );
}
