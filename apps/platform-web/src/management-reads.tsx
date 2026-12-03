import { readBasicJson } from './basic-json';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useScopedQueryClient } from './workspace-query';
import { useEffect, useState, type ReactElement } from 'react';
import type { ManagementLink } from './management-shell';

type Dashboard = {
  ok: true;
  date: string;
  activeStudents?: number;
  dueMinor?: string;
  attendance?: { present: number; absent: number; excused: number; recorded: number };
  attendanceReview?: number;
  marksReview?: number;
  refundReview?: number;
};
type Profile = {
  ok: true;
  date: string;
  studentId: string;
  fees?: { number: string; date: string; total: string; balance: string; status: string }[];
  attendanceHistory?: { date: string; section: string; mark: string }[];
  results?: {
    exam: string;
    subject: string;
    date: string;
    maximum: number;
    score: number | null;
    state: string | null;
  }[];
  history?: {
    section: string;
    roll: number | null;
    joined: string;
    left: string | null;
    status: string;
  }[];
};
const money = (minor: string) => {
  if (!/^\d+$/.test(minor)) return '—';
  const n = BigInt(minor);
  return '৳' + (n / 100n).toLocaleString('bn-BD') + '.' + (n % 100n).toString().padStart(2, '0');
};
function useManagementRead<T extends { ok: true }>(studentId?: string) {
  const [record, setRecord] = useState<{ key: string; data: T }>();
  const key = studentId ?? 'dashboard';
  const data = record?.key === key ? record.data : undefined;
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setRefreshing(true);
    setError('');
    void fetch(
      '/auth/v1/school/management-read' +
        (studentId ? '?' + new URLSearchParams({ studentId }).toString() : ''),
      { credentials: 'include', cache: 'no-store', signal: c.signal },
    )
      .then(async (r) => {
        const v = await readBasicJson<T>(r);
        if (!r.ok || v.ok !== true) throw new Error();
        if (!c.signal.aborted) setRecord({ key, data: v });
      })
      .catch(() => {
        if (!c.signal.aborted) {
          setRecord(undefined);
          setError('তথ্য পাওয়া যায়নি অথবা দেখার অনুমতি নেই।');
        }
      })
      .finally(() => {
        if (!c.signal.aborted) setRefreshing(false);
      });
    return () => c.abort();
  }, [key, studentId, revision]);
  return { data, error, refreshing, retry: () => setRevision((v) => v + 1) };
}
export function canReadCampusSummary(
  capabilities: readonly string[],
  assurance: 'aal1' | 'aal2',
): boolean {
  return capabilities.some(
    (permission) =>
      ['sis.office.register', 'billing.payment.verify'].includes(permission) ||
      (assurance === 'aal2' &&
        ['attendance.daily.approve', 'academics.marks.approve', 'billing.refund.approve'].includes(
          permission,
        )),
  );
}

function dashboardOptions(epoch: number) {
  return {
    queryKey: ['management-campus-summary', epoch] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Dashboard> => {
      const response = await fetch('/auth/v1/school/management-read', {
        credentials: 'include',
        cache: 'no-store',
        signal,
      });
      const data = await readBasicJson<Dashboard>(response);
      if (!response.ok || data.ok !== true || typeof data.date !== 'string')
        throw new Error('summary unavailable');
      return data;
    },
  };
}

export function prefetchCampusSummary(client: QueryClient, epoch: number): void {
  void client.prefetchQuery({ ...dashboardOptions(epoch), staleTime: 5_000 });
}

function useCampusSummary() {
  const { client, epoch, enabled, shared } = useScopedQueryClient();
  const query = useQuery(
    {
      ...dashboardOptions(epoch),
      enabled,
      refetchOnMount: 'always',
      gcTime: shared ? 30_000 : 0,
    },
    client,
  );
  const data = enabled && !query.isError ? query.data : undefined;
  return {
    data,
    error: query.isError ? 'তথ্য পাওয়া যায়নি অথবা দেখার অনুমতি নেই।' : '',
    refreshing: query.isFetching,
    retry: () => {
      if (enabled) void query.refetch();
    },
  };
}

export function ManagementCampusSnapshot({
  links,
}: {
  links: readonly ManagementLink[];
}): ReactElement {
  const { data, error, refreshing, retry } = useCampusSummary();
  const link = (suffix: string) => links.find((v) => v.href.endsWith('/' + suffix))?.href;
  const items: { label: string; value: string | number; href?: string | undefined }[] = [];
  if (data?.activeStudents !== undefined)
    items.push({ label: 'সক্রিয় শিক্ষার্থী', value: data.activeStudents, href: link('students') });
  if (data?.dueMinor !== undefined)
    items.push({
      label: 'বর্তমান মোট বকেয়া',
      value: money(data.dueMinor),
      href: link('cashier') ?? link('fees'),
    });
  if (data?.attendance)
    items.push(
      {
        label: 'আজ চূড়ান্ত হাজিরা — উপস্থিত',
        value: data.attendance.present,
        href: link('attendance'),
      },
      { label: 'আজ অনুপস্থিত', value: data.attendance.absent, href: link('attendance') },
      { label: 'আজ ছুটি', value: data.attendance.excused, href: link('attendance') },
      { label: 'আজ চূড়ান্ত রেকর্ড', value: data.attendance.recorded, href: link('attendance') },
    );
  for (const [label, value, href] of [
    ['হাজিরা সংশোধন অনুমোদন বাকি', data?.attendanceReview, link('attendance')],
    ['নম্বর সংশোধন অনুমোদন বাকি', data?.marksReview, link('marks')],
    ['রিফান্ড অনুমোদন বাকি', data?.refundReview, link('refunds') ?? link('cashier')],
  ] as const)
    if (value !== undefined) items.push({ label, value, href });
  return (
    <section className="management-dashboard-finance" aria-label="স্কুলের বর্তমান সারাংশ">
      <header>
        <div className="management-summary-heading">
          <h2>স্কুলের বর্তমান সারাংশ</h2>
          {data && <time dateTime={data.date}>{data.date}</time>}
        </div>
        <button
          className="management-summary-action"
          type="button"
          onClick={retry}
          disabled={refreshing}
        >
          {refreshing && data ? 'আপডেট হচ্ছে…' : 'রিফ্রেশ'}
        </button>
      </header>
      {items.length ? (
        <dl className="management-finance-summary">
          {items.map((item) => (
            <div key={item.label}>
              <dt>{item.href ? <a href={item.href}>{item.label}</a> : item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p role="status">{error || 'সারাংশ লোড হচ্ছে…'}</p>
      )}
      {data?.attendance ? (
        <p className="management-list-count">
          শুধু চূড়ান্ত দৈনিক হাজিরা; অসম্পূর্ণ বা চিহ্নিত না করা রেকর্ড গণনা করা হয়নি।
        </p>
      ) : null}
    </section>
  );
}
function ReadTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: (string | number | null)[][];
}): ReactElement {
  return rows.length ? (
    <>
      <div className="operator-register__table">
        <table>
          <thead>
            <tr>
              {headers.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c ?? '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="management-list-count">সর্বশেষ সর্বোচ্চ ১০০ রেকর্ড।</p>
    </>
  ) : (
    <p role="status">কোনো রেকর্ড নেই।</p>
  );
}
export function ManagementStudentHistory({ studentId }: { studentId: string }): ReactElement {
  const { data, error, retry } = useManagementRead<Profile>(studentId);
  const [tab, setTab] = useState('fees');
  const scoped = data?.studentId === studentId ? data : undefined;
  const tabs = [
    { key: 'fees', label: 'ফি', allowed: scoped?.fees !== undefined },
    { key: 'attendance', label: 'হাজিরা', allowed: scoped?.attendanceHistory !== undefined },
    { key: 'results', label: 'ফলাফল', allowed: scoped?.results !== undefined },
    { key: 'history', label: 'শ্রেণির ইতিহাস', allowed: scoped?.history !== undefined },
  ].filter((x) => x.allowed);
  const active = tabs.some((x) => x.key === tab) ? tab : tabs[0]?.key;
  if (!scoped)
    return (
      <p role="status">
        {error || 'প্রোফাইলের অতিরিক্ত তথ্য লোড হচ্ছে…'}{' '}
        {error ? (
          <button type="button" onClick={retry}>
            আবার চেষ্টা
          </button>
        ) : null}
      </p>
    );
  if (!tabs.length) return <p>অতিরিক্ত তথ্য দেখার অনুমতি নেই।</p>;
  return (
    <section className="management-profile-history">
      <nav className="management-work-tabs" aria-label="শিক্ষার্থীর রেকর্ড">
        {tabs.map((x) => (
          <button
            type="button"
            key={x.key}
            aria-pressed={active === x.key}
            onClick={() => setTab(x.key)}
          >
            {x.label}
          </button>
        ))}
      </nav>
      {active === 'fees' && scoped.fees ? (
        <ReadTable
          headers={['ইনভয়েস', 'তারিখ', 'দাবি', 'বকেয়া', 'অবস্থা']}
          rows={scoped.fees.map((r) => [
            r.number,
            r.date,
            money(r.total),
            money(r.balance),
            (
              { posted: 'বকেয়া', 'partially-paid': 'আংশিক', paid: 'পরিশোধিত' } as Record<
                string,
                string
              >
            )[r.status] ?? r.status,
          ])}
        />
      ) : null}
      {active === 'attendance' && scoped.attendanceHistory ? (
        <ReadTable
          headers={['তারিখ', 'শ্রেণি', 'হাজিরা']}
          rows={scoped.attendanceHistory.map((r) => [
            r.date,
            r.section,
            (
              { present: 'উপস্থিত', absent: 'অনুপস্থিত', excused: 'ছুটি' } as Record<string, string>
            )[r.mark] ?? r.mark,
          ])}
        />
      ) : null}
      {active === 'results' && scoped.results ? (
        <ReadTable
          headers={['পরীক্ষা', 'বিষয়', 'তারিখ', 'পূর্ণমান', 'নম্বর']}
          rows={scoped.results.map((r) => [
            r.exam,
            r.subject,
            r.date,
            r.maximum,
            r.state === 'missing' ? 'অনুপস্থিত' : (r.score ?? 'বাকি'),
          ])}
        />
      ) : null}
      {active === 'history' && scoped.history ? (
        <ReadTable
          headers={['শ্রেণি', 'রোল', 'শুরু', 'শেষ', 'অবস্থা']}
          rows={scoped.history.map((r) => [r.section, r.roll, r.joined, r.left, r.status])}
        />
      ) : null}
    </section>
  );
}
