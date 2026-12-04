import { readBasicJson } from './basic-json';
import { useEffect, useState, type ReactElement } from 'react';
import { money } from './management-money';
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
