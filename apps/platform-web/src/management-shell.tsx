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
import {
  listOutboxEntries,
  removeOutboxEntry,
  retryOutboxEntry,
  subscribeOfflineDb,
  type OutboxEntry,
} from './offline-local-db';
import { triggerLocalOutboxSync } from './offline-fetch-bridge';
import { readBasicJson } from './basic-json';
import { money } from './management-money';
import { endpoint as financeSummaryEndpoint, type Totals } from './finance-summary-shared';
import {
  getTerminology,
  useInstitutionMode,
  useUiLocale,
} from './school-terminology';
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
  const [networkState, setNetworkState] = useState<'online' | 'offline' | 'reconnected'>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online',
  );
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const [outboxOpen, setOutboxOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [uiLocale, setUiLocale] = useUiLocale();
  const institutionMode = useInstitutionMode();
  const terms = getTerminology(institutionMode, uiLocale);
  const cmdInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCmdOpen((prev) => !prev);
        setCmdQuery('');
      } else if (event.key === 'Escape' && cmdOpen) {
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cmdOpen]);
  useEffect(() => {
    if (cmdOpen) cmdInputRef.current?.focus();
  }, [cmdOpen]);
  useEffect(() => {
    let active = true;
    const refreshOutbox = () => {
      void listOutboxEntries().then((items) => {
        if (active) setOutbox(items);
      });
    };
    refreshOutbox();
    const unsub = subscribeOfflineDb(refreshOutbox);
    return () => {
      active = false;
      unsub();
    };
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onOffline = () => {
      if (timer) clearTimeout(timer);
      setNetworkState('offline');
    };
    const onOnline = () => {
      setNetworkState('reconnected');
      timer = setTimeout(() => setNetworkState('online'), 3500);
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);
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
  const pendingOutboxCount = outbox.filter((item) => item.status !== 'conflict').length;
  const conflictOutboxCount = outbox.filter((item) => item.status === 'conflict').length;
  return (
    <div
      className={'management-shell' + (collapsed ? ' is-collapsed' : '')}
      lang={uiLocale}
      data-palette={palette}
    >
      <a className="management-skip" href="#management-content">
        {uiLocale === 'en' ? 'Skip to main workspace' : 'মূল কাজে যান'}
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
          {uiLocale === 'en' ? 'Menu' : 'মেনু'}
        </button>
        <button
          className="management-desktop-menu"
          type="button"
          aria-controls="management-navigation"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((v) => !v)}
        >
          {collapsed
            ? uiLocale === 'en'
              ? 'Show menu'
              : 'মেনু দেখুন'
            : uiLocale === 'en'
              ? 'Hide menu'
              : 'মেনু লুকান'}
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
            <strong>
              {brand?.school ||
                (uiLocale === 'en'
                  ? `${terms.institution} Management`
                  : `${terms.institution} ম্যানেজমেন্ট`)}
            </strong>
            <small>
              {brand?.campus ? brand.campus + ' · ' : ''}
              {role}
            </small>
          </div>
        </div>
        <div className="management-topbar-actions">
          <button
            className="management-cmd-trigger"
            type="button"
            aria-label={uiLocale === 'en' ? 'Quick search' : 'দ্রুত কাজ খুঁজুন'}
            onClick={() => {
              setCmdOpen(true);
              setCmdQuery('');
            }}
          >
            <span>{uiLocale === 'en' ? 'Quick find' : 'দ্রুত খুঁজুন'}</span>
            <kbd>Ctrl+K</kbd>
          </button>
          <button
            className="management-lang-toggle"
            type="button"
            aria-label={uiLocale === 'en' ? 'Switch language to Bangla' : 'Switch language to English'}
            onClick={() => setUiLocale(uiLocale === 'bn' ? 'en' : 'bn')}
          >
            {uiLocale === 'bn' ? 'বাং / EN' : 'EN / বাং'}
          </button>
          <span
            className="management-status-chip"
            data-online={networkState === 'offline' ? 'no' : 'yes'}
            title={
              networkState === 'offline'
                ? 'অফলাইন লোকাল ডাটাবেস মোড'
                : pendingOutboxCount > 0
                  ? `${pendingOutboxCount}টি কাজ সিঙ্কের অপেক্ষায়`
                  : 'অনলাইন সংযুক্ত'
            }
          >
            <span className="management-status-dot" aria-hidden="true" />
            <span>
              {networkState === 'offline'
                ? uiLocale === 'en'
                  ? 'Offline'
                  : 'অফলাইন'
                : uiLocale === 'en'
                  ? 'Online'
                  : 'অনলাইন'}
              {pendingOutboxCount + conflictOutboxCount > 0
                ? ` (${(pendingOutboxCount + conflictOutboxCount).toLocaleString(uiLocale === 'en' ? 'en-BD' : 'bn-BD')})`
                : ''}
            </span>
          </span>
          <button className="management-logout" type="button" onClick={signOut}>
            {uiLocale === 'en' ? 'Sign out' : 'লগ আউট'}
          </button>
        </div>
      </header>
      {cmdOpen ? (
        <div
          className="management-cmd-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="দ্রুত কাজ ও মডিউল খুঁজুন"
          onClick={(event) => {
            if (event.target === event.currentTarget) setCmdOpen(false);
          }}
        >
          <div className="management-cmd-dialog">
            <div className="management-cmd-header">
              <input
                ref={cmdInputRef}
                type="search"
                value={cmdQuery}
                placeholder="যেকোনো কাজ খুঁজুন — যেমন: হাজিরা, ফি, শিক্ষার্থী, রুটিন…"
                onChange={(event) => setCmdQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setCmdOpen(false);
                }}
              />
              <button type="button" onClick={() => setCmdOpen(false)}>
                বন্ধ
              </button>
            </div>
            <ul className="management-cmd-list">
              {[
                { href: home, label: 'ড্যাশবোর্ড', group: 'হোম' },
                ...links.filter((link) => link.href !== home),
              ]
                .filter((item) => {
                  const q = cmdQuery.normalize('NFKC').trim().toLocaleLowerCase();
                  if (!q) return true;
                  return (item.label + ' ' + item.group + ' ' + item.href)
                    .normalize('NFKC')
                    .toLocaleLowerCase()
                    .includes(q);
                })
                .map((item) => (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      aria-current={path === item.href ? 'page' : undefined}
                      onClick={() => setCmdOpen(false)}
                    >
                      <strong>{item.label}</strong>
                      <small>{item.group}</small>
                    </a>
                  </li>
                ))}
            </ul>
          </div>
        </div>
      ) : null}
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
        {(() => {
          const pendingCount = outbox.filter((item) => item.status !== 'conflict').length;
          const conflictCount = outbox.filter((item) => item.status === 'conflict').length;
          const showBanner = networkState !== 'online' || pendingCount > 0 || conflictCount > 0;
          if (!showBanner) return null;
          const bannerState =
            conflictCount > 0
              ? 'conflict'
              : networkState === 'offline'
                ? 'offline'
                : pendingCount > 0
                  ? 'pending'
                  : 'reconnected';
          const text =
            conflictCount > 0
              ? `${conflictCount.toLocaleString('bn-BD')}টি অফলাইন কাজে কনফ্লিক্ট হয়েছে — নিচে যাচাই করুন।`
              : networkState === 'offline'
                ? pendingCount > 0
                  ? `অফলাইন মোড চালু — লোকাল ডাটাবেস থেকে কাজ চলছে (${pendingCount.toLocaleString('bn-BD')}টি কাজ সিঙ্কের অপেক্ষায়)।`
                  : 'অফলাইন মোড চালু — লোকাল ডাটাবেস থেকে কাজ চলছে। আপনার নতুন কাজগুলো সংরক্ষিত থাকবে এবং ইন্টারনেট ফিরলে স্বয়ংক্রিয়ভাবে সিঙ্ক হবে।'
                : pendingCount > 0
                  ? `${pendingCount.toLocaleString('bn-BD')}টি অফলাইন কাজ সার্ভারে সিঙ্কের অপেক্ষায় আছে।`
                  : 'ইন্টারনেট সংযোগ ফিরে এসেছে। লোকাল ডাটাবেস সিঙ্ক সম্পন্ন।';
          return (
            <div
              className="management-network-banner"
              data-state={bannerState}
              role="status"
              aria-live="polite"
            >
              <div className="management-network-bar">
                <div className="management-network-copy">
                  <span className="management-network-dot" aria-hidden="true" />
                  <span>{text}</span>
                </div>
                {outbox.length > 0 ? (
                  <div className="management-network-actions">
                    {networkState !== 'offline' && pendingCount > 0 ? (
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => {
                          setSyncing(true);
                          void triggerLocalOutboxSync().finally(() => setSyncing(false));
                        }}
                      >
                        {syncing ? 'সিঙ্ক হচ্ছে…' : 'এখনই সিঙ্ক করুন'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-expanded={outboxOpen}
                      onClick={() => setOutboxOpen((v) => !v)}
                    >
                      {outboxOpen ? 'তালিকা লুকান' : `বিস্তারিত (${outbox.length.toLocaleString('bn-BD')})`}
                    </button>
                  </div>
                ) : null}
              </div>
              {outboxOpen && outbox.length > 0 ? (
                <ul className="management-outbox-list">
                  {outbox.map((entry) => (
                    <li key={entry.id} className="management-outbox-item">
                      <div>
                        <strong>{entry.summary}</strong>
                        <small>
                          {entry.status === 'conflict'
                            ? `কনফ্লিক্ট: ${entry.lastError ?? 'যাচাই প্রয়োজন'}`
                            : entry.status === 'syncing'
                              ? 'সার্ভারে পাঠানো হচ্ছে…'
                              : 'অপেক্ষমান · ইন্টারনেট ফিরলে স্বয়ংক্রিয়ভাবে সিঙ্ক হবে'}
                        </small>
                      </div>
                      <div className="management-outbox-item-actions">
                        {entry.status === 'conflict' ? (
                          <button
                            type="button"
                            onClick={() => {
                              void retryOutboxEntry(entry.id).then(() => {
                                if (networkState !== 'offline') void triggerLocalOutboxSync();
                              });
                            }}
                          >
                            পুনরায় চেষ্টা
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            void removeOutboxEntry(entry.id);
                          }}
                        >
                          মুছুন
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          );
        })()}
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

function managementReportIcon(key: string) {
  switch (key) {
    case 'students':
      return 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75';
    case 'attendance':
    case 'staff-attendance':
      return 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11';
    case 'marks':
      return 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5';
    case 'timetable':
      return 'M3 4h18v18H3zM16 2v4M8 2v4M3 10h18';
    case 'expenses':
      return 'M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6';
    default:
      return 'M4 6h16M4 12h16M4 18h10';
  }
}

/** Report shortcuts reuse authorized workspaces, not a new permission surface. */
export function managementReportLinks(links: readonly ManagementLink[]): ManagementLink[] {
  const keys = ['students', 'attendance', 'staff-attendance', 'marks', 'timetable', 'expenses'];
  return keys.flatMap((key) => links.filter((link) => link.href.endsWith('/' + key)));
}

function ManagementExecutiveKpis({
  links,
  canReadCampus,
  canReadFinance,
  locale,
}: {
  links: readonly ManagementLink[];
  canReadCampus: boolean;
  canReadFinance: boolean;
  locale: 'bn' | 'en';
}) {
  const [campus, setCampus] = useState<{
    date?: string;
    dueMinor?: string;
    attendance?: { present: number; recorded: number };
  }>();
  const [finance, setFinance] = useState<{ reportDate?: string; totals?: Totals }>();
  useEffect(() => {
    const controller = new AbortController();
    if (canReadCampus) {
      void fetch('/auth/v1/school/management-read', {
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok) return;
          const v = await readBasicJson<{
            ok?: boolean;
            date?: string;
            dueMinor?: string;
            attendance?: { present: number; recorded: number };
          }>(r);
          if (!controller.signal.aborted && v.ok) {
            const next: {
              date?: string;
              dueMinor?: string;
              attendance?: { present: number; recorded: number };
            } = {};
            if (typeof v.date === 'string') next.date = v.date;
            if (typeof v.dueMinor === 'string') next.dueMinor = v.dueMinor;
            if (v.attendance) next.attendance = v.attendance;
            setCampus(next);
          }
        })
        .catch(() => {});
    }
    if (canReadFinance) {
      void fetch(financeSummaryEndpoint, {
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok) return;
          const v = await readBasicJson<{ ok?: boolean; reportDate?: string; totals?: Totals }>(r);
          if (!controller.signal.aborted && v.ok && v.totals) {
            const next: { reportDate?: string; totals?: Totals } = { totals: v.totals };
            if (typeof v.reportDate === 'string') next.reportDate = v.reportDate;
            setFinance(next);
          }
        })
        .catch(() => {});
    }
    return () => controller.abort();
  }, [canReadCampus, canReadFinance]);

  const findHref = (suffix: string) => links.find((v) => v.href.endsWith('/' + suffix))?.href;
  const att = campus?.attendance;
  const attPct =
    att && att.recorded > 0 ? Math.round((att.present / att.recorded) * 100) + '%' : '—';
  const attSub =
    att && att.recorded > 0
      ? locale === 'en'
        ? `${att.present}/${att.recorded} present`
        : `${att.present.toLocaleString('bn-BD')}/${att.recorded.toLocaleString('bn-BD')} উপস্থিত`
      : locale === 'en'
        ? 'No finalized record today'
        : 'আজকের চূড়ান্ত রেকর্ড নেই';
  const collectionValue = finance?.totals ? money(finance.totals.feeCollectionsMinor) : '—';
  const expenseValue = finance?.totals ? money(finance.totals.cashExpensesMinor) : '—';
  const netCashSub = finance?.totals
    ? (locale === 'en' ? 'Net cash: ' : 'নিট নগদ: ') +
      money(String(BigInt(finance.totals.cashInMinor) - BigInt(finance.totals.cashOutMinor)))
    : locale === 'en'
      ? 'Today cashbook'
      : 'আজকের ক্যাশবুক';
  const dueValue = campus?.dueMinor !== undefined ? money(campus.dueMinor) : '—';
  const stamp = finance?.reportDate ?? campus?.date ?? '';

  const cards = [
    {
      label: locale === 'en' ? "Today's Attendance" : 'আজকের হাজিরা',
      value: attPct,
      sub: attSub,
      href: findHref('attendance'),
      tone: 'positive' as const,
    },
    {
      label: locale === 'en' ? "Today's Collection" : 'আজকের ফি ও অনুদান আদায়',
      value: collectionValue,
      sub: stamp || (locale === 'en' ? 'BDT counter' : 'আজকের কাউন্টার'),
      href: findHref('cashier') ?? findHref('fees'),
      tone: 'positive' as const,
    },
    {
      label: locale === 'en' ? "Today's Expenses" : 'আজকের ব্যয় ও নিট নগদ',
      value: expenseValue,
      sub: netCashSub,
      href: findHref('expenses'),
      tone: 'attention' as const,
    },
    {
      label: locale === 'en' ? 'Total Outstanding Dues' : 'মোট বকেয়া',
      value: dueValue,
      sub: stamp || (locale === 'en' ? 'Active dues' : 'সক্রিয় বকেয়া'),
      href: findHref('cashier') ?? findHref('fees'),
      tone: 'negative' as const,
    },
  ];
  return (
    <div
      className="management-kpi-strip"
      aria-label={locale === 'en' ? 'Executive KPIs' : 'দৈনিক মূল সূচক'}
    >
      {cards.map((card) => {
        const inner = (
          <>
            <span className="management-kpi-label">{card.label}</span>
            <strong className="management-kpi-value">{card.value}</strong>
            <small className="management-kpi-sub">{card.sub}</small>
          </>
        );
        return card.href ? (
          <a key={card.label} href={card.href} className="management-kpi-card" data-tone={card.tone}>
            {inner}
          </a>
        ) : (
          <div key={card.label} className="management-kpi-card" data-tone={card.tone}>
            {inner}
          </div>
        );
      })}
    </div>
  );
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
  const [uiLocale] = useUiLocale();
  const institutionMode = useInstitutionMode();
  const terms = getTerminology(institutionMode, uiLocale);
  const allowed = links.filter((link) => link.href !== home);
  const finance = allowed.find((link) => link.href === home + '/expenses');
  const quickActionDefs = [
    {
      key: 'attendance',
      label: uiLocale === 'en' ? 'Take Attendance' : 'হাজিরা নিন',
    },
    {
      key: 'cashier',
      label: uiLocale === 'en' ? 'Collect Fee' : 'ফি আদায়',
    },
    {
      key: 'students',
      label: uiLocale === 'en' ? `New ${terms.studentLabel}` : `নতুন ${terms.studentLabel}`,
    },
  ];
  const quickActions = quickActionDefs
    .map((item) => {
      const match = allowed.find((link) => link.href === home + '/' + item.key);
      return match ? { href: match.href, label: item.label } : undefined;
    })
    .filter((v): v is { href: string; label: string } => Boolean(v));
  const priority = quickActions.length > 0 ? quickActions : managementMobileShortcuts(home, allowed);
  const nonPriority = allowed.filter((link) => !priority.some((item) => item.href === link.href));
  const reports = managementReportLinks(allowed);
  const remaining = nonPriority.filter((link) => !reports.some((item) => item.href === link.href));
  const showCampus = canReadCampusSummary(capabilities, assurance);
  const todayLabel = new Intl.DateTimeFormat(uiLocale === 'en' ? 'en-BD' : 'bn-BD', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
  return (
    <section className="management-home">
      <div className="management-home-hero">
        <div className="management-home-hero-copy">
          <span className="management-home-date">{todayLabel}</span>
          <h1>
            {uiLocale === 'en'
              ? `${terms.institution} Operations`
              : `${terms.institution} কার্যক্রম`}
          </h1>
          <p>
            {home === '/finance'
              ? uiLocale === 'en'
                ? 'Open authorized fee collection, receipts, and daily accounts.'
                : 'ফি আদায়, রসিদ ও দৈনিক হিসাবের অনুমোদিত কাজগুলো এখান থেকে খুলুন।'
              : home === '/admissions'
                ? uiLocale === 'en'
                  ? `Open authorized admission and ${terms.studentLabel.toLowerCase()} workflows.`
                  : `ভর্তি ও ${terms.studentLabel} ব্যবস্থাপনার অনুমোদিত কাজগুলো এখান থেকে খুলুন।`
                : uiLocale === 'en'
                  ? 'Open your authorized daily operations from here.'
                  : 'আপনার অনুমোদিত দৈনন্দিন কাজগুলো এখান থেকে খুলুন।'}
          </p>
        </div>
        <div
          className="management-priority-actions"
          aria-label={uiLocale === 'en' ? 'Quick actions' : 'দ্রুত কাজ'}
        >
          {priority.map((link) => (
            <a key={link.href} href={link.href}>
              {link.label}
              <span aria-hidden="true">›</span>
            </a>
          ))}
        </div>
      </div>
      {showCampus || finance ? (
        <ManagementExecutiveKpis
          links={allowed}
          canReadCampus={showCampus}
          canReadFinance={Boolean(finance)}
          locale={uiLocale}
        />
      ) : null}
      {showCampus || finance ? (
        <div
          className={
            'management-overview-grid' + (showCampus && finance ? ' has-two-columns' : '')
          }
        >
          {showCampus ? <ManagementCampusSnapshot links={allowed} /> : null}
          {finance ? (
            <ManagementFinanceSnapshot
              href={finance.href}
              setupHref={allowed.find((link) => link.href === home + '/finance-setup')?.href}
            />
          ) : null}
        </div>
      ) : null}
      {home === '/admin' &&
      capabilities.includes('school.basic.setup') &&
      allowed.some((link) => link.href === '/admin/settings') ? (
        <SchoolSetupChecklist allowed={allowed.map((link) => link.href)} />
      ) : null}
      {reports.length ? (
        <section
          className="management-home-group management-report-shortcuts"
          aria-label="রিপোর্ট ও রপ্তানি"
        >
          <h2>রিপোর্ট ও রপ্তানি</h2>
          <p>অনুমোদিত তালিকা, হিসাব ও ফলাফল দেখতে সংশ্লিষ্ট পেজ খুলুন।</p>
          <div className="management-quick-grid">
            {reports.map((link) => {
              const key = link.href.split('/').pop() ?? '';
              return (
                <a key={link.href} href={link.href}>
                  <span className="management-report-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <path d={managementReportIcon(key)} />
                    </svg>
                  </span>
                  <span className="management-report-copy">
                    <strong>{link.label}</strong>
                    <small>{reportDescriptions[key]}</small>
                  </span>
                  <span className="management-report-arrow" aria-hidden="true">
                    ›
                  </span>
                </a>
              );
            })}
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
    ['students', 'student-lifecycle', 'boarding', 'enquiries', 'applications', 'interviews'].includes(
      key || '',
    )
  )
    return 'শিক্ষার্থী';
  if (['fees', 'refunds', 'invoices', 'cashier'].includes(key || '')) return 'ফি ব্যবস্থাপনা';
  if (['attendance', 'staff-attendance', 'gate-kiosks'].includes(key || '')) return 'হাজিরা';
  if (key === 'timetable' || key === 'hifz') return 'একাডেমিক';
  if (['exams', 'marks'].includes(key || '')) return 'পরীক্ষা ও ফলাফল';
  if (key === 'staff' || key === 'invitations') return 'শিক্ষক ও কর্মচারী';
  if (key === 'expenses' || key === 'donations' || key === 'reconciliation') return 'হিসাব';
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
