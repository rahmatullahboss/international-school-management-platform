import { useEffect, useRef, useState, type ReactNode } from 'react';
import { brandLogo, usePrintBrand } from './basic-school-branding';
import { ManagementFinanceSnapshot } from './management-finance-snapshot';
import {
  ManagementCampusSnapshot,
  canReadCampusSummary,
  prefetchCampusSummary,
} from './management-reads';
import { useScopedQueryClient } from './workspace-query';
import { SchoolSetupChecklist } from './school-setup-checklist';
import './management-shell.css';

export interface ManagementLink {
  href: string;
  label: string;
  group: string;
}
const groupOrder = [
  'শিক্ষার্থী',
  'ফি ব্যবস্থাপনা',
  'হাজিরা',
  'একাডেমিক',
  'পরীক্ষা ও ফলাফল',
  'শিক্ষক ও কর্মচারী',
  'হিসাব',
  'সেটিংস',
  'অন্যান্য',
];
/** Select shortcuts only from the already-authorized navigation supplied by the caller. */
export function managementMobileShortcuts(
  home: string,
  links: readonly ManagementLink[],
): ManagementLink[] {
  const priorities =
    home === '/finance'
      ? ['cashier', 'invoices', 'expenses', 'reconciliation']
      : home === '/admissions'
        ? ['students', 'applications', 'enquiries', 'interviews']
        : home === '/teacher'
          ? ['attendance', 'timetable', 'marks', 'exams']
          : ['students', 'attendance', 'cashier', 'fees', 'marks', 'timetable', 'staff-attendance'];
  const selected: ManagementLink[] = [];
  for (const key of priorities) {
    const link = links.find((item) => item.href === home + '/' + key);
    if (link) selected.push(link);
    if (selected.length === 3) break;
  }
  return selected;
}

export function ManagementShell({
  home,
  path,
  role,
  links,
  children,
  signOut,
  prefetchSummary = false,
}: {
  home: string;
  path: string;
  role: string;
  links: readonly ManagementLink[];
  children: ReactNode;
  signOut: () => void;
  prefetchSummary?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const mobileMenuRef = useRef<HTMLButtonElement>(null);
  const menuOpener = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const { brand, refresh } = usePrintBrand();
  const scope = useScopedQueryClient();
  const prefetch = () => {
    if (
      prefetchSummary &&
      scope.shared &&
      scope.enabled &&
      navigator.onLine &&
      !(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    )
      prefetchCampusSummary(scope.client, scope.epoch);
  };
  useEffect(() => {
    const update = () => refresh();
    window.addEventListener('school-branding-updated', update);
    return () => window.removeEventListener('school-branding-updated', update);
  }, [refresh]);
  useEffect(() => {
    setOpen(false);
    setQuery('');
  }, [path]);
  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);
  const search = query.normalize('NFKC').trim().toLocaleLowerCase();
  const matches = links.filter(
    (link) =>
      link.href !== home &&
      (!search ||
        (link.label + ' ' + link.group + ' ' + link.href.replaceAll('-', ' '))
          .normalize('NFKC')
          .toLocaleLowerCase()
          .includes(search)),
  );
  const closeMobile = () => {
    setOpen(false);
    setQuery('');
    (menuOpener.current ?? mobileMenuRef.current)?.focus();
  };
  const palette = brand?.palette ?? 'navy';
  const logo = brandLogo(brand);
  const current = links.find((link) => link.href === path);
  const shortcuts = managementMobileShortcuts(home, links);
  return (
    <div
      className={'management-shell' + (collapsed ? ' is-collapsed' : '')}
      lang="bn"
      data-palette={palette}
    >
      <a className="management-skip" href="#management-content">
        মূল কাজে যান
      </a>
      <header className="management-topbar">
        <button
          className="management-menu"
          ref={mobileMenuRef}
          type="button"
          aria-controls="management-navigation"
          aria-expanded={open}
          onClick={(event) => {
            menuOpener.current = event.currentTarget;
            setOpen((v) => !v);
          }}
        >
          মেনু
        </button>
        <button
          className="management-desktop-menu"
          type="button"
          aria-controls="management-navigation"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed ? 'মেনু দেখুন' : 'মেনু লুকান'}
        </button>
        <div className="management-identity">
          {logo ? (
            <img src={logo} alt="" width="36" height="36" />
          ) : (
            <span className="management-brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M2 9l10-5 10 5-10 5zM6 11v6c4 3 8 3 12 0v-6M22 9v6" />
              </svg>
            </span>
          )}
          <div>
            <strong>{brand?.school || 'স্কুল ম্যানেজমেন্ট'}</strong>
            <small>
              {brand?.campus ? brand.campus + ' · ' : ''}
              {role}
            </small>
          </div>
        </div>
        <button className="management-logout" type="button" onClick={signOut}>
          লগ আউট
        </button>
      </header>
      <nav
        id="management-navigation"
        ref={navRef}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            closeMobile();
          }
        }}
        className={'management-nav' + (open ? ' is-open' : '')}
        aria-label="অনুমোদিত কাজ"
      >
        <label className="management-nav-search">
          কাজ খুঁজুন
          <input
            type="search"
            ref={searchRef}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter' && search && matches.length === 1) {
                event.preventDefault();
                Array.from(navRef.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
                  .find((link) => link.getAttribute('href') === matches[0]?.href)
                  ?.click();
              }
            }}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="মেনু খুঁজুন"
          />
        </label>
        <a
          href={home}
          aria-current={path === home ? 'page' : undefined}
          onPointerEnter={prefetch}
          onFocus={prefetch}
        >
          ড্যাশবোর্ড
        </a>
        <a href="/account-security">অ্যাকাউন্ট নিরাপত্তা</a>
        {search ? (
          <p className="management-nav-results" role="status">
            {matches.length
              ? matches.length.toLocaleString('bn-BD') + 'টি কাজ পাওয়া গেছে'
              : 'কোনো কাজ পাওয়া যায়নি'}
          </p>
        ) : null}
        {groupOrder.map((group) => {
          const items = matches.filter((link) => link.group === group);
          return items.length ? (
            <div key={group} className="management-nav-group">
              <p>
                <span className="management-group-dot" aria-hidden="true" />
                {group}
              </p>
              {items.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  aria-current={path === link.href ? 'page' : undefined}
                  onClick={(event) => {
                    if (
                      open &&
                      path === link.href &&
                      !event.ctrlKey &&
                      !event.metaKey &&
                      !event.shiftKey &&
                      !event.altKey
                    )
                      closeMobile();
                  }}
                >
                  {link.label}
                </a>
              ))}
            </div>
          ) : null;
        })}
      </nav>
      <main id="management-content" className="management-content" tabIndex={-1}>
        <div className="management-page-context">
          <a href={home}>হোম</a>
          {current && path !== home ? <span> / {current.label}</span> : null}
        </div>
        {children}
      </main>
      <nav className="management-mobile-shortcuts" aria-label="দ্রুত নেভিগেশন">
        <a
          href={home}
          aria-current={path === home ? 'page' : undefined}
          onPointerEnter={prefetch}
          onFocus={prefetch}
        >
          হোম
        </a>
        {shortcuts.map((link) => (
          <a
            key={link.href}
            href={link.href}
            aria-current={path === link.href ? 'page' : undefined}
          >
            {link.label}
          </a>
        ))}
        <button
          type="button"
          aria-controls="management-navigation"
          aria-expanded={open}
          onClick={(event) => {
            menuOpener.current = event.currentTarget;
            if (open) closeMobile();
            else setOpen(true);
          }}
        >
          আরও
        </button>
      </nav>
    </div>
  );
}

const reportDescriptions: Readonly<Record<string, string>> = {
  students: 'শিক্ষার্থীর তথ্য, তালিকা ও ইতিহাস',
  attendance: 'দৈনিক ও মাসিক হাজিরার তথ্য',
  'staff-attendance': 'কর্মচারীর হাজিরা ও মাসিক হিসাব',
  marks: 'পরীক্ষার নম্বর ও ফলাফল',
  timetable: 'শ্রেণি ও সাপ্তাহিক রুটিন',
  expenses: 'দৈনিক হিসাব ও মাসিক আয়-ব্যয়',
};

/** Report shortcuts reuse authorized workspaces, not a new permission surface. */
export function managementReportLinks(links: readonly ManagementLink[]): ManagementLink[] {
  const keys = ['students', 'attendance', 'staff-attendance', 'marks', 'timetable', 'expenses'];
  return keys.flatMap((key) => links.filter((link) => link.href.endsWith('/' + key)));
}

export function ManagementHome({
  links,
  home,
  capabilities = [],
  assurance = 'aal1',
}: {
  links: readonly ManagementLink[];
  home: string;
  capabilities?: readonly string[];
  assurance?: 'aal1' | 'aal2';
}) {
  const allowed = links.filter((link) => link.href !== home);
  const finance = allowed.find((link) => link.href === home + '/expenses');
  const priority = managementMobileShortcuts(home, allowed);
  const nonPriority = allowed.filter((link) => !priority.some((item) => item.href === link.href));
  const reports = managementReportLinks(allowed);
  const remaining = nonPriority.filter((link) => !reports.some((item) => item.href === link.href));
  return (
    <section className="management-home">
      <h1>স্কুল কার্যক্রম</h1>
      <p>
        {home === '/finance'
          ? 'ফি আদায়, রসিদ ও দৈনিক হিসাবের অনুমোদিত কাজগুলো এখান থেকে খুলুন।'
          : home === '/admissions'
            ? 'ভর্তি ও শিক্ষার্থী ব্যবস্থাপনার অনুমোদিত কাজগুলো এখান থেকে খুলুন।'
            : 'আপনার অনুমোদিত দৈনন্দিন কাজগুলো এখান থেকে খুলুন।'}
      </p>
      <div className="management-priority-actions" aria-label="দ্রুত কাজ">
        {priority.map((link) => (
          <a key={link.href} href={link.href}>
            {link.label}
            <span aria-hidden="true">›</span>
          </a>
        ))}
      </div>
      {canReadCampusSummary(capabilities, assurance) ? (
        <ManagementCampusSnapshot links={allowed} />
      ) : null}
      {home === '/admin' &&
      capabilities.includes('school.basic.setup') &&
      allowed.some((link) => link.href === '/admin/settings') ? (
        <SchoolSetupChecklist allowed={allowed.map((link) => link.href)} />
      ) : null}
      {finance ? (
        <ManagementFinanceSnapshot
          href={finance.href}
          setupHref={allowed.find((link) => link.href === home + '/finance-setup')?.href}
        />
      ) : null}
      {reports.length ? (
        <section
          className="management-home-group management-report-shortcuts"
          aria-label="রিপোর্ট ও রপ্তানি"
        >
          <h2>রিপোর্ট ও রপ্তানি</h2>
          <p>অনুমোদিত তালিকা, হিসাব ও ফলাফল দেখতে সংশ্লিষ্ট পেজ খুলুন।</p>
          <div className="management-quick-grid">
            {reports.map((link) => (
              <a key={link.href} href={link.href}>
                <span className="management-report-copy">
                  <strong>{link.label}</strong>
                  <small>{reportDescriptions[link.href.split('/').pop() ?? '']}</small>
                </span>
                <span aria-hidden="true">›</span>
              </a>
            ))}
          </div>
        </section>
      ) : null}
      {allowed.length ? (
        groupOrder.map((group) => {
          const items = remaining.filter((link) => link.group === group);
          return items.length ? (
            <section key={group} className="management-home-group">
              <h2>{group}</h2>
              <div className="management-quick-grid">
                {items.map((link) => (
                  <a key={link.href} href={link.href}>
                    {link.label}
                    <span aria-hidden="true">›</span>
                  </a>
                ))}
              </div>
            </section>
          ) : null;
        })
      ) : (
        <p role="status">এই অ্যাকাউন্টে কোনো কাজ বরাদ্দ নেই।</p>
      )}
    </section>
  );
}
export function managementGroup(path: string): string {
  const key = path.split('/').pop();
  if (
    ['students', 'student-lifecycle', 'enquiries', 'applications', 'interviews'].includes(key || '')
  )
    return 'শিক্ষার্থী';
  if (['fees', 'refunds', 'invoices', 'cashier'].includes(key || '')) return 'ফি ব্যবস্থাপনা';
  if (['attendance', 'staff-attendance'].includes(key || '')) return 'হাজিরা';
  if (key === 'timetable') return 'একাডেমিক';
  if (['exams', 'marks'].includes(key || '')) return 'পরীক্ষা ও ফলাফল';
  if (key === 'staff' || key === 'invitations') return 'শিক্ষক ও কর্মচারী';
  if (key === 'expenses' || key === 'reconciliation') return 'হিসাব';
  if (['settings', 'finance-setup'].includes(key || '')) return 'সেটিংস';
  return 'অন্যান্য';
}

/** Shared specialist navigation: production entry dispatch may switch between Basic and operator surfaces. */
export function specialistManagementLinks(
  role: 'admissions' | 'finance',
  grants: readonly string[],
): ManagementLink[] {
  const routes =
    role === 'admissions'
      ? ([
          ['/admissions/students', 'শিক্ষার্থী তালিকা', ['sis.office.register']],
          [
            '/admissions/exams',
            'পরীক্ষা ও প্রবেশপত্র',
            ['academics.exam.manage', 'academics.exam.approve'],
          ],
          [
            '/admissions/staff-attendance',
            'কর্মচারীর হাজিরা',
            ['hr.attendance.manage', 'hr.attendance.correct'],
          ],
          ['/admissions/enquiries', 'ভর্তির অনুসন্ধান', ['admissions.enquiry.read']],
          ['/admissions/applications', 'ভর্তির আবেদন', ['admissions.application.review']],
          ['/admissions/interviews', 'সাক্ষাৎকার', ['admissions.interview.manage']],
        ] as const)
      : ([
          [
            '/finance/invoices',
            'ফি ও ইনভয়েস',
            [
              'finance.invoice.read',
              'billing.fee.write',
              'billing.invoice.write',
              'billing.invoice.post',
              'billing.opening-balance.write',
            ],
          ],
          [
            '/finance/cashier',
            'ফি আদায়',
            ['finance.cash-session.manage', 'billing.payment.verify'],
          ],
          [
            '/finance/staff-attendance',
            'কর্মচারীর হাজিরা',
            ['hr.attendance.manage', 'hr.attendance.correct'],
          ],
          [
            '/finance/expenses',
            'স্কুল আয়-ব্যয়',
            [
              'billing.expense.write',
              'billing.expense.approve',
              'school.basic.finance.setup',
              'hr.salary.write',
              'hr.salary.approve',
            ],
          ],
          ['/finance/reconciliation', 'হিসাব সমন্বয়', ['finance.reconciliation.write']],
        ] as const);
  return routes
    .filter(([, , permissions]) => permissions.some((p) => grants.includes(p)))
    .map(([href, label]) => ({ href, label, group: managementGroup(href) }));
}
