import { readBasicJson } from './basic-json';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useScopedQueryClient } from './workspace-query';
import type { ReactElement } from 'react';
import { money } from './management-money';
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

/** Use only finalized, internally consistent attendance counts, never a school-wide estimate. */
export function attendanceDistribution(attendance: NonNullable<Dashboard['attendance']>) {
  const { present, absent, excused, recorded } = attendance;
  if (
    ![present, absent, excused, recorded].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ) ||
    recorded === 0 ||
    present + absent + excused !== recorded
  )
    return undefined;
  return {
    present: (present / recorded) * 100,
    absent: (absent / recorded) * 100,
    excused: (excused / recorded) * 100,
  };
}

function AttendanceOverview({ attendance }: { attendance: NonNullable<Dashboard['attendance']> }) {
  const distribution = attendanceDistribution(attendance);
  if (!distribution) return null;
  const { present, absent } = distribution;
  return (
    <div className="management-attendance-overview">
      <div
        className="management-attendance-ring"
        aria-hidden="true"
        style={{
          background: `conic-gradient(#188653 0% ${present}%, #c33e53 ${present}% ${present + absent}%, #d49a31 ${present + absent}% 100%)`,
        }}
      >
        <span>{Math.round(present)}%</span>
      </div>
      <div>
        <h3>চূড়ান্ত হাজিরার হার</h3>
        <p>
          <strong>{present.toLocaleString('bn-BD', { maximumFractionDigits: 1 })}%</strong> উপস্থিত
        </p>
        <p className="management-list-count">চূড়ান্ত রেকর্ডের ভিত্তিতে</p>
      </div>
    </div>
  );
}

export function ManagementCampusSnapshot({
  links,
}: {
  links: readonly ManagementLink[];
}): ReactElement {
  const { data, error, refreshing, retry } = useCampusSummary();
  const link = (suffix: string) => links.find((v) => v.href.endsWith('/' + suffix))?.href;
  const items: {
    label: string;
    value: string | number;
    href?: string | undefined;
    tone?: 'positive' | 'attention' | 'negative';
  }[] = [];
  if (data?.activeStudents !== undefined)
    items.push({ label: 'সক্রিয় শিক্ষার্থী', value: data.activeStudents, href: link('students') });
  if (data?.dueMinor !== undefined)
    items.push({
      label: 'বর্তমান মোট বকেয়া',
      value: money(data.dueMinor),
      tone: 'attention',
      href: link('cashier') ?? link('fees'),
    });
  if (data?.attendance)
    items.push(
      {
        label: 'আজ চূড়ান্ত হাজিরা — উপস্থিত',
        value: data.attendance.present,
        tone: 'positive',
        href: link('attendance'),
      },
      {
        label: 'আজ অনুপস্থিত',
        value: data.attendance.absent,
        href: link('attendance'),
        tone: 'negative',
      },
      {
        label: 'আজ ছুটি',
        value: data.attendance.excused,
        href: link('attendance'),
        tone: 'attention',
      },
      { label: 'আজ চূড়ান্ত রেকর্ড', value: data.attendance.recorded, href: link('attendance') },
    );
  const reviews: { label: string; value: number; href?: string | undefined }[] = [];
  for (const [label, value, href] of [
    ['হাজিরা সংশোধন অনুমোদন বাকি', data?.attendanceReview, link('attendance')],
    ['নম্বর সংশোধন অনুমোদন বাকি', data?.marksReview, link('marks')],
    ['রিফান্ড অনুমোদন বাকি', data?.refundReview, link('refunds') ?? link('cashier')],
  ] as const)
    if (value !== undefined) reviews.push({ label, value, href });
  // Show known pending work before zero counts. Omitted fields are not zero.
  reviews.sort((a, b) => Number(b.value > 0) - Number(a.value > 0));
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
      {reviews.length ? (
        <section className="management-review-queue" aria-label="অনুমোদনের অপেক্ষায়">
          <h3>অনুমোদনের অপেক্ষায়</h3>
          <dl>
            {reviews.map((item) => (
              <div key={item.label} data-pending={item.value > 0}>
                <dt>{item.href ? <a href={item.href}>{item.label}</a> : item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {items.length ? (
        <dl className="management-finance-summary">
          {items.map((item) => (
            <div key={item.label} data-tone={item.tone}>
              <dt>{item.href ? <a href={item.href}>{item.label}</a> : item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : reviews.length ? null : (
        <p role="status">{error || (data ? 'দেখানোর মতো সারাংশ নেই।' : 'সারাংশ লোড হচ্ছে…')}</p>
      )}
      {data?.attendance ? <AttendanceOverview attendance={data.attendance} /> : null}
      {data?.attendance ? (
        <p className="management-list-count">
          শুধু চূড়ান্ত দৈনিক হাজিরা; অসম্পূর্ণ বা চিহ্নিত না করা রেকর্ড গণনা করা হয়নি।
        </p>
      ) : null}
    </section>
  );
}
