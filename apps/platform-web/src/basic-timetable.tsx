import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { scopedBasicReportName } from './basic-report-name';
import { useEffect, useRef, useState, type ReactElement, type FormEvent } from 'react';
import { SchoolPrintHeader, usePrintBrand, type PrintBrand } from './basic-school-branding';
import './basic-timetable.css';
const endpoint = '/auth/v1/academics/timetable';
const weekdays = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
type Option = { id: string; name: string };
type Term = Option & { startsOn: string; endsOn: string };
type Section = Option & { termId: string; courses: Option[]; teachers: Option[] };
type Line = {
  sectionId: string;
  courseId: string;
  teacherId: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
};
type Listing = {
  ok: true;
  date: string;
  canManage: boolean;
  terms: Term[];
  sections: Section[];
  versions: (Option & {
    startsOn: string;
    endsOn: string;
    termId: string;
    version: number;
    canReplace: boolean;
  })[];
};
type Row = {
  section: string;
  course: string;
  teacher: string;
  sectionId?: string;
  courseId?: string;
  teacherId?: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
};
export function TimetableDocument({
  rows,
  version,
  brand,
}: {
  rows: Row[];
  version?: (Option & { startsOn: string; endsOn: string; version?: number }) | undefined;
  brand?: PrintBrand | undefined;
}): ReactElement {
  return (
    <section className="basic-timetable-print" data-ready={brand ? 'yes' : 'no'}>
      {brand ? (
        <SchoolPrintHeader school={brand.school} campus={brand.campus} brand={brand} />
      ) : null}
      <h3>{version?.name}</h3>
      {version?.version ? <p>প্রকাশিত রুটিন সংস্করণ: {version.version}</p> : null}
      <p>
        {version?.startsOn} – {version?.endsOn}
      </p>
      <table>
        <thead>
          <tr>
            <th>দিন</th>
            <th>সময়</th>
            <th>শ্রেণি</th>
            <th>বিষয়</th>
            <th>শিক্ষক</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{weekdays[r.weekday]}</td>
              <td>
                {r.startsAt}–{r.endsAt}
              </td>
              <td>{r.section}</td>
              <td>{r.course}</td>
              <td>{r.teacher}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" disabled={!brand} onClick={() => window.print()}>
        রুটিন প্রিন্ট
      </button>
    </section>
  );
}
export function TimetableWeek({ rows }: { rows: Row[] }): ReactElement {
  const [section, setSection] = useState('');
  const [teacher, setTeacher] = useState('');
  const [day, setDay] = useState(new Date().getDay());
  const sections = [...new Set(rows.map((r) => r.section))].sort();
  const teachers = [...new Set(rows.map((r) => r.teacher))].sort();
  const filtered = rows.filter(
    (r) => (!section || r.section === section) && (!teacher || r.teacher === teacher),
  );
  return (
    <section className="management-week" aria-label="সাপ্তাহিক রুটিন">
      <h3>সাপ্তাহিক রুটিন</h3>
      <div className="management-student-actions management-filter-toolbar">
        <label>
          শ্রেণি ও শাখা
          <select value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">সব শ্রেণি</option>
            {sections.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label>
          শিক্ষক
          <select value={teacher} onChange={(e) => setTeacher(e.target.value)}>
            <option value="">সব শিক্ষক</option>
            {teachers.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="management-week-day">
          দিন
          <select value={day} onChange={(e) => setDay(Number(e.target.value))}>
            {weekdays.map((v, i) => (
              <option key={v} value={i}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="management-week-grid">
        {weekdays.map((name, i) => (
          <section key={name} className={day === i ? 'is-selected' : ''}>
            <h4>{name}</h4>
            {filtered
              .filter((r) => r.weekday === i)
              .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
              .map((r, j) => (
                <div className="management-week-period" key={j}>
                  <small>
                    {r.startsAt}–{r.endsAt}
                  </small>
                  <strong>{r.course}</strong>
                  <span>
                    {r.section} · {r.teacher}
                  </span>
                </div>
              ))}
            {!filtered.some((r) => r.weekday === i) ? <p>ক্লাস নেই</p> : null}
          </section>
        ))}
      </div>
    </section>
  );
}
export function BasicTimetable(): ReactElement {
  const [data, setData] = useState<Listing>();
  const [term, setTerm] = useState('');
  const [section, setSection] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [selected, setSelected] = useState('');
  const [replacement, setReplacement] = useState<Listing['versions'][number]>();
  const [record, setRecord] = useState<{ versionId: string; rows: Row[] }>();
  const rows =
    data?.versions.some((version) => version.id === selected) && record?.versionId === selected
      ? record.rows
      : undefined;
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  const running = useRef(false);
  const { brand } = usePrintBrand();
  useEffect(() => {
    const c = new AbortController();
    setLoading(true);
    setReadError('');
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: c.signal })
      .then(async (r) => {
        const v = await readBasicJson<Listing>(r);
        if (!r.ok || !v.ok) throw Error();
        if (!c.signal.aborted) setData(v);
      })
      .catch(() => {
        if (!c.signal.aborted) {
          setData(undefined);
          setRecord(undefined);
          setReadError('রুটিনের তথ্য পাওয়া যায়নি।');
        }
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [revision]);
  useEffect(() => {
    setRecord(undefined);
    setDetailError('');
    if (!selected) {
      setDetailLoading(false);
      return;
    }
    setDetailLoading(true);
    const c = new AbortController();
    void fetch(endpoint + '?' + new URLSearchParams({ versionId: selected }).toString(), {
      credentials: 'include',
      cache: 'no-store',
      signal: c.signal,
    })
      .then(async (r) => {
        const v = await readBasicJson<{ ok: boolean; rows: Row[] }>(r);
        if (!r.ok || !v.ok) throw Error();
        if (!c.signal.aborted) setRecord({ versionId: selected, rows: v.rows });
      })
      .catch(() => {
        if (!c.signal.aborted) setDetailError('নির্বাচিত রুটিন পাওয়া যায়নি।');
      })
      .finally(() => {
        if (!c.signal.aborted) setDetailLoading(false);
      });
    return () => c.abort();
  }, [selected, revision]);
  const current = data?.sections.find((s) => s.id === section);
  const selectedTerm = data?.terms.find((t) => t.id === term);
  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.currentTarget));
    const line: Line = {
      sectionId: section,
      courseId: typeof v.courseId === 'string' ? v.courseId : '',
      teacherId: typeof v.teacherId === 'string' ? v.teacherId : '',
      weekday: typeof v.weekday === 'string' ? Number(v.weekday) : -1,
      startsAt: typeof v.startsAt === 'string' ? v.startsAt : '',
      endsAt: typeof v.endsAt === 'string' ? v.endsAt : '',
    };
    if (
      !current ||
      !current.courses.some((c) => c.id === line.courseId) ||
      !current.teachers.some((t) => t.id === line.teacherId) ||
      line.startsAt >= line.endsAt ||
      lines.length >= 120 ||
      lines.some(
        (l) =>
          l.weekday === line.weekday &&
          l.startsAt < line.endsAt &&
          l.endsAt > line.startsAt &&
          (l.sectionId === line.sectionId || l.teacherId === line.teacherId),
      )
    ) {
      setMessage('সময়, বিষয়, শিক্ষক বা শ্রেণির সংঘর্ষ যাচাই করুন।');
      return;
    }
    setLines((x) => [...x, line]);
    setMessage('');
  }
  async function send(body: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const key = retry.current?.key ?? 'timetable:' + crypto.randomUUID();
    retry.current = { body, key };
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const v = await readBasicJson<{ ok: boolean; id?: string; reason?: string }>(r);
      if (r.ok && v.ok && v.id) {
        retry.current = undefined;
        setLines([]);
        setReplacement(undefined);
        setSelected(v.id);
        setRevision((x) => x + 1);
        setMessage('রুটিন প্রকাশিত হয়েছে।');
      } else {
        if (r.status >= 400 && r.status < 500) retry.current = undefined;
        setMessage(
          v.reason === 'schedule-conflict'
            ? 'একই সময়ে শিক্ষক বা শ্রেণির অন্য ক্লাস রয়েছে।'
            : 'রুটিন প্রকাশ হয়নি; মেয়াদ, বরাদ্দ ও তথ্য যাচাই করুন।',
        );
      }
    } catch {
      setMessage('আগের অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const disabled = busy || !!retry.current;
  function publish(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (disabled || !lines.length) return;
    const v = Object.fromEntries(new FormData(e.currentTarget));
    if (window.confirm('এই মেয়াদের রুটিন প্রকাশ করবেন? প্রকাশিত রুটিন সংরক্ষিত থাকবে।'))
      void send(
        JSON.stringify({
          action: replacement ? 'replace' : 'publish',
          termId: term,
          ...v,
          lines,
          ...(replacement ? { replaceId: replacement.id, version: replacement.version } : {}),
        }),
      );
  }
  return (
    <section className="operator-register">
      <div className="management-module-header">
        <div>
          <h2>ক্লাস রুটিন</h2>
          <p className="management-module-subtitle">
            সাপ্তাহিক সময়সূচি। স্কুলের প্রয়োজন অনুযায়ী দিন ও সময় নির্বাচন করুন।
          </p>
        </div>
        <button
          type="button"
          className="management-module-refresh"
          disabled={disabled}
          onClick={() => setRevision((x) => x + 1)}
        >
          রিফ্রেশ
        </button>
      </div>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        onRetry={disabled ? undefined : () => setRevision((x) => x + 1)}
      />
      {data?.canManage ? (
        <>
          <label>
            টার্ম
            <select
              value={term}
              disabled={disabled}
              onChange={(e) => {
                if (
                  lines.length &&
                  !window.confirm('অসম্পূর্ণ রুটিন বাদ দিয়ে টার্ম পরিবর্তন করবেন?')
                )
                  return;
                setTerm(e.target.value);
                setSection('');
                setLines([]);
              }}
            >
              <option value="">নির্বাচন করুন</option>
              {data.terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {selectedTerm ? (
            <>
              <form onSubmit={add}>
                <fieldset disabled={disabled}>
                  <legend>ক্লাস যোগ করুন</legend>
                  <label>
                    শ্রেণি ও শাখা
                    <select value={section} onChange={(e) => setSection(e.target.value)} required>
                      <option value="">নির্বাচন করুন</option>
                      {data.sections
                        .filter((s) => s.termId === term)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    বিষয়
                    <select key={section + 'course'} name="courseId" required>
                      <option value="">নির্বাচন করুন</option>
                      {current?.courses.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    শিক্ষক
                    <select key={section + 'teacher'} name="teacherId" required>
                      <option value="">নির্বাচন করুন</option>
                      {current?.teachers.map((t, i) => (
                        <option key={t.id + i} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    দিন
                    <select name="weekday">
                      {weekdays.map((d, i) => (
                        <option key={d} value={i}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    শুরু
                    <input name="startsAt" type="time" required />
                  </label>
                  <label>
                    শেষ
                    <input name="endsAt" type="time" required />
                  </label>
                  <button type="submit">যোগ করুন</button>
                </fieldset>
              </form>
              <table>
                <thead>
                  <tr>
                    <th>দিন</th>
                    <th>শ্রেণি</th>
                    <th>বিষয়</th>
                    <th>শিক্ষক</th>
                    <th>সময়</th>
                    <th>অপসারণ</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => {
                    const s = data.sections.find((s) => s.id === l.sectionId);
                    return (
                      <tr key={i}>
                        <td>{weekdays[l.weekday]}</td>
                        <td>{s?.name}</td>
                        <td>{s?.courses.find((c) => c.id === l.courseId)?.name}</td>
                        <td>{s?.teachers.find((t) => t.id === l.teacherId)?.name}</td>
                        <td>
                          {l.startsAt}–{l.endsAt}
                        </td>
                        <td>
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={() => setLines((x) => x.filter((_, j) => j !== i))}
                          >
                            বাদ দিন
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <form key={term + ':' + (replacement?.id ?? '')} onSubmit={publish}>
                <fieldset disabled={disabled || !lines.length}>
                  <legend>{replacement ? 'ভবিষ্যতের রুটিন পরিবর্তন' : 'রুটিন প্রকাশ'}</legend>
                  {replacement ? (
                    <>
                      <p>
                        পুরোনো রুটিন: {replacement.name} · শেষ: {replacement.endsOn}
                      </p>
                      <label>
                        পরিবর্তনের কারণ
                        <input name="reason" required minLength={8} maxLength={500} />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setReplacement(undefined);
                          setLines([]);
                        }}
                      >
                        পরিবর্তন বাতিল
                      </button>
                    </>
                  ) : null}
                  <label>
                    রুটিনের নাম
                    <input
                      name="name"
                      defaultValue={replacement?.name ?? ''}
                      required
                      maxLength={160}
                    />
                  </label>
                  <label>
                    কার্যকর শুরু
                    <input
                      name="startsOn"
                      type="date"
                      min={data.date > selectedTerm.startsOn ? data.date : selectedTerm.startsOn}
                      max={selectedTerm.endsOn}
                      required
                    />
                  </label>
                  <label>
                    কার্যকর শেষ
                    <input
                      name="endsOn"
                      type="date"
                      defaultValue={replacement?.endsOn ?? ''}
                      readOnly={!!replacement}
                      min={data.date > selectedTerm.startsOn ? data.date : selectedTerm.startsOn}
                      max={selectedTerm.endsOn}
                      required
                    />
                  </label>
                  <button type="submit">প্রকাশ করুন</button>
                </fieldset>
              </form>
            </>
          ) : null}
        </>
      ) : null}
      <label>
        প্রকাশিত রুটিন
        <select
          value={selected}
          disabled={!data || loading || disabled}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">নির্বাচন করুন</option>
          {data?.versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} · {v.startsOn} – {v.endsOn}
            </option>
          ))}
        </select>
      </label>
      {selected && data ? (
        <ManagementReadStatus
          loading={detailLoading || (!rows && !detailError)}
          error={detailError}
          empty={rows?.length === 0 ? 'এই রুটিনে কোনো ক্লাস নেই।' : undefined}
          onRetry={disabled ? undefined : () => setRevision((x) => x + 1)}
        />
      ) : null}
      {data?.canManage && rows && data.versions.some((v) => v.id === selected && v.canReplace) ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            const v = data.versions.find((v) => v.id === selected);
            if (
              !v ||
              !rows.every((r) => r.sectionId && r.courseId && r.teacherId) ||
              !window.confirm('পুরোনো রুটিনের ভিত্তিতে ভবিষ্যৎ রুটিন পরিবর্তন করবেন?')
            )
              return;
            setReplacement(v);
            setTerm(v.termId);
            setSection('');
            setLines(
              rows.map((r) => ({
                sectionId: r.sectionId!,
                courseId: r.courseId!,
                teacherId: r.teacherId!,
                weekday: r.weekday,
                startsAt: r.startsAt,
                endsAt: r.endsAt,
              })),
            );
          }}
        >
          এই রুটিন পরিবর্তন
        </button>
      ) : null}
      {rows ? (
        <ReportCsv
          name={scopedBasicReportName(
            'class-routine',
            [selected],
            data?.versions.find((v) => v.id === selected)?.version,
          )}
          rows={[
            ['Weekday', 'Start', 'End', 'Section', 'Subject', 'Teacher'],
            ...rows.map((r) => [
              weekdays[r.weekday] ?? '',
              r.startsAt,
              r.endsAt,
              r.section,
              r.course,
              r.teacher,
            ]),
          ]}
        />
      ) : null}
      {rows ? <TimetableWeek key={selected} rows={rows} /> : null}
      {rows ? (
        <TimetableDocument
          rows={rows}
          version={data?.versions.find((v) => v.id === selected)}
          brand={brand}
        />
      ) : null}
      <p role="status">{message}</p>
      {retry.current && !busy ? (
        <button
          type="button"
          onClick={() => {
            if (retry.current) void send(retry.current.body);
          }}
        >
          আগের অনুরোধ যাচাই
        </button>
      ) : null}
    </section>
  );
}
