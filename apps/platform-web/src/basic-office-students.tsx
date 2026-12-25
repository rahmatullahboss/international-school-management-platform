import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { ReportCsv } from './basic-report-csv';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { BasicStudentCards } from './basic-student-cards';
import { ManagementStudentHistory } from './management-student-history';
import {
  inspectOfficeStudentCsv,
  officeStudentCsvHeader,
  officeStudentCsvTemplate,
  officeStudentImportKey,
  type OfficeStudentCsvError,
  type OfficeStudentCsvRow,
} from './basic-office-student-csv';

interface Section {
  id: string;
  label: string;
  year: string;
}
interface Student {
  id: string;
  rosterId: string;
  studentNumber: string | null;
  editable: boolean;
  givenName: string;
  familyName: string;
  guardianName: string;
  phone: string;
  roll: number | null;
  section: string;
  admissionDate: string;
  birthDate: string | null;
  version: string;
}
interface ListResponse {
  ok: true;
  sections: Section[];
  students: Student[];
  pagination?: { page: number; pageSize: number; total: number; hasMore: boolean };
}
const endpoint = '/auth/v1/office/students';
const messages: Record<string, string> = {
  conflict: 'শিক্ষার্থী নম্বর, রোল অথবা একই অনুরোধের তথ্য ইতিমধ্যে ব্যবহৃত হয়েছে।',
  invalid: 'নিবন্ধনের তথ্য সঠিকভাবে পূরণ করুন।',
  'scope-not-found': 'এই শ্রেণি-শাখা বা শিক্ষাবর্ষে নিবন্ধনের অনুমতি নেই।',
  'permission-denied': 'নিবন্ধনের অনুমতি নেই।',
  'revision-conflict': 'তথ্য অন্য কেউ পরিবর্তন করেছেন। তালিকা রিফ্রেশ করে আবার চেষ্টা করুন।',
};
function today(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
export function BasicOfficeStudents(): ReactElement {
  const [list, setList] = useState<ListResponse>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  const inFlight = useRef(false);
  const [selected, setSelected] = useState<Student>();
  const [profileId, setProfileId] = useState<string>();
  const profileRef = useRef<HTMLElement>(null);
  const profileOpener = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (profileId) profileRef.current?.focus();
  }, [profileId]);
  const [showCards, setShowCards] = useState(false);
  const [showRegistration, setShowRegistration] = useState(false);
  const [registrationSection, setRegistrationSection] = useState('');
  const [draftStudentNumber, setDraftStudentNumber] = useState('');
  const [existingNumber, setExistingNumber] = useState<Student>();
  const [duplicateLookupError, setDuplicateLookupError] = useState(false);
  const correctionRetry = useRef<{ body: string; key: string } | undefined>(undefined);
  const [importSection, setImportSection] = useState('');
  const [importRows, setImportRows] = useState<OfficeStudentCsvRow[]>([]);
  const [importErrors, setImportErrors] = useState<OfficeStudentCsvError[]>([]);
  const importReadGeneration = useRef(0);
  function downloadStudentTemplate(): void {
    const blob = new Blob([officeStudentCsvTemplate], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'student-import-template.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  useEffect(() => {
    const candidate = draftStudentNumber.trim();
    if (!showRegistration || candidate.length < 3) {
      setExistingNumber(undefined);
      setDuplicateLookupError(false);
      return;
    }
    const abort = new AbortController();
    setExistingNumber(undefined);
    setDuplicateLookupError(false);
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search: candidate, page: '1' });
      void fetch(endpoint + '?' + params.toString(), {
        credentials: 'include',
        cache: 'no-store',
        signal: abort.signal,
      })
        .then(async (r) => {
          const response = await readBasicJson<ListResponse>(r);
          if (!r.ok || response.ok !== true || !Array.isArray(response.students))
            throw new Error('lookup unavailable');
          if (!abort.signal.aborted)
            setExistingNumber(
              response.students.find(
                (item) => item.studentNumber?.toLocaleLowerCase() === candidate.toLocaleLowerCase(),
              ),
            );
        })
        .catch(() => {
          if (!abort.signal.aborted) setDuplicateLookupError(true);
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [draftStudentNumber, showRegistration]);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setLoadError('');
    const params = new URLSearchParams({ search: query, page: String(page) });
    if (sectionFilter) params.set('sectionId', sectionFilter);
    void fetch(endpoint + '?' + params.toString(), {
      credentials: 'include',
      cache: 'no-store',
      signal: abort.signal,
    })
      .then(async (r) => {
        const value = await readBasicJson<ListResponse>(r);
        if (
          !r.ok ||
          value.ok !== true ||
          !Array.isArray(value.sections) ||
          !Array.isArray(value.students) ||
          (value.pagination !== undefined &&
            (!Number.isSafeInteger(value.pagination.page) ||
              value.pagination.page !== page ||
              value.pagination.pageSize !== 25 ||
              !Number.isSafeInteger(value.pagination.total) ||
              value.pagination.total < 0 ||
              typeof value.pagination.hasMore !== 'boolean'))
        )
          throw new Error();
        if (!abort.signal.aborted) setList(value);
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setList(undefined);
          setLoadError('শিক্ষার্থীর তালিকা পাওয়া যায়নি। পুনরায় চেষ্টা করুন।');
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [query, sectionFilter, page, revision]);
  async function register(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current || loading || !list || !!correctionRetry.current) return;
    const form = event.currentTarget;
    const fd = new FormData(form);
    const body = JSON.stringify({ ...Object.fromEntries(fd), roll: Number(fd.get('roll')) });
    if (retry.current && retry.current.body !== body) {
      setMessage('আগের অনুরোধের ফল অনিশ্চিত। একই তথ্য দিয়ে আবার চেষ্টা করুন।');
      return;
    }
    const key = retry.current?.key ?? 'office:' + crypto.randomUUID();
    retry.current = { body, key };
    inFlight.current = true;
    setPending(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const result = await readBasicJson<{ ok: boolean; reason?: string }>(response);
      if (response.ok && result.ok === true) {
        retry.current = undefined;
        form.reset();
        setDraftStudentNumber('');
        setExistingNumber(undefined);
        setQuery('');
        setSearch('');
        setSectionFilter('');
        setPage(1);
        setRevision((x) => x + 1);
        setMessage('শিক্ষার্থী নিবন্ধন সফল।');
      } else {
        if (response.status >= 400 && response.status < 500) retry.current = undefined;
        setMessage(messages[result.reason ?? ''] ?? 'নিবন্ধন সম্পন্ন হয়নি। আবার চেষ্টা করুন।');
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। একই তথ্য দিয়ে আবার চেষ্টা করুন।');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  async function correct(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current || loading || !list || !selected || !!retry.current) return;
    if (
      !list.students.some((s) => s.rosterId === selected.rosterId && s.version === selected.version)
    ) {
      setSelected(undefined);
      setMessage('শিক্ষার্থীর তথ্য পরিবর্তিত হয়েছে। তালিকা যাচাই করে আবার সংশোধন করুন।');
      return;
    }
    const fd = new FormData(event.currentTarget);
    const body = JSON.stringify({
      ...Object.fromEntries(fd),
      roll: Number(fd.get('roll')),
      studentId: selected.id,
      rosterId: selected.rosterId,
      expectedVersion: selected.version,
    });
    if (correctionRetry.current && correctionRetry.current.body !== body) {
      setMessage('আগের সংশোধনের ফল অনিশ্চিত। একই তথ্য দিয়ে পুনরায় চেষ্টা করুন।');
      return;
    }
    const key = correctionRetry.current?.key ?? 'office-edit:' + crypto.randomUUID();
    correctionRetry.current = { body, key };
    inFlight.current = true;
    setPending(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const result = await readBasicJson<{ ok: boolean; reason?: string }>(response);
      if (response.ok && result.ok === true) {
        correctionRetry.current = undefined;
        setSelected(undefined);
        setRevision((x) => x + 1);
        setMessage('শিক্ষার্থীর তথ্য সংশোধন সফল।');
      } else {
        if (response.status >= 400 && response.status < 500) {
          correctionRetry.current = undefined;
          if (result.reason === 'revision-conflict') {
            setSelected(undefined);
            setRevision((x) => x + 1);
          }
        }
        setMessage(messages[result.reason ?? ''] ?? 'সংশোধন হয়নি। আবার চেষ্টা করুন।');
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। একই তথ্য দিয়ে আবার চেষ্টা করুন।');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  async function importStudents(): Promise<void> {
    if (
      inFlight.current ||
      loading ||
      !list ||
      retry.current ||
      correctionRetry.current ||
      !importRows.length
    )
      return;
    inFlight.current = true;
    setPending(true);
    setMessage('');
    let saved = 0;
    let replayed = 0;
    const failed: number[] = [];
    try {
      for (const [index, row] of importRows.entries()) {
        const response = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': await officeStudentImportKey(row.studentNumber),
          },
          body: JSON.stringify(row),
        });
        const result = await readBasicJson<{ ok: boolean; replayed?: boolean }>(response);
        if (response.ok && result.ok) {
          if (result.replayed) replayed++;
          else saved++;
        } else if (response.status === 400 || response.status === 409 || response.status === 404) {
          failed.push(index + 2);
        } else {
          throw new Error('import interrupted');
        }
      }
      setMessage(
        'নতুন: ' +
          saved +
          '; আগেই আমদানি: ' +
          replayed +
          '; ব্যর্থ সারি: ' +
          (failed.join(', ') || '০') +
          '।',
      );
      if (failed.length === 0) setImportRows([]);
    } catch {
      setMessage(
        'আমদানি থেমেছে। সংরক্ষিত: ' +
          saved +
          '; আগেই আমদানি: ' +
          replayed +
          '। একই ফাইল দিয়ে পুনরায় চেষ্টা করুন।',
      );
    } finally {
      inFlight.current = false;
      setPending(false);
      setRevision((x) => x + 1);
    }
  }
  const profile = list?.students.find((s) => s.rosterId === profileId);
  const sectionLabel = list?.sections.find((s) => s.id === sectionFilter)?.label;
  const visibleStudents = (list?.students ?? []).filter(
    (s) => !!list?.pagination || !sectionFilter || s.section === sectionLabel,
  );
  const pageSize = 25;
  const totalMatched = list?.pagination?.total ?? visibleStudents.length;
  const pageCount = Math.max(1, Math.ceil(totalMatched / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageStudents = list?.pagination
    ? visibleStudents
    : visibleStudents.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const searchLocked = pending || !!retry.current || !!correctionRetry.current;
  const defaultRegistrationSection =
    registrationSection && list?.sections.some((item) => item.id === registrationSection)
      ? registrationSection
      : sectionFilter && list?.sections.some((item) => item.id === sectionFilter)
        ? sectionFilter
        : list?.sections.length === 1
          ? (list.sections[0]?.id ?? '')
          : '';
  return (
    <section className="operator-register" aria-label="শিক্ষার্থী নিবন্ধন" lang="bn">
      <div className="management-module-header">
        <div>
          <h2>শিক্ষার্থী তালিকা</h2>
          <p className="management-module-subtitle">
            নতুন ভর্তি, সিএসভি মাইগ্রেশন, প্রোফাইল আপডেট ও আইডি কার্ড প্রিন্ট এক জায়গায় পরিচালনা করুন।
          </p>
        </div>
        <div className="management-student-actions">
          <button
            type="button"
            aria-expanded={showRegistration}
            onClick={() => setShowRegistration((v) => !v)}
          >
            + নতুন শিক্ষার্থী
          </button>
          <button type="button" onClick={() => setShowCards((v) => !v)} aria-expanded={showCards}>
            {showCards ? 'আইডি কার্ড বন্ধ করুন' : 'আইডি কার্ড ও ছবি'}
          </button>
        </div>
      </div>
      <p role="status">{message}</p>
      <ManagementReadStatus
        loading={loading}
        error={loadError}
        onRetry={
          pending || retry.current || correctionRetry.current
            ? undefined
            : () => setRevision((x) => x + 1)
        }
      />
      <div hidden={!showRegistration}>
        <form onSubmit={(event) => void register(event)}>
          <fieldset
            disabled={
              pending || loading || !!correctionRetry.current || !list || list.sections.length === 0
            }
          >
            <legend>নতুন শিক্ষার্থী</legend>
            <label>
              শিক্ষার্থী নম্বর
              <input
                name="studentNumber"
                pattern={'[A-Za-z0-9][A-Za-z0-9._\\-]{0,39}'}
                maxLength={40}
                onChange={(event) => setDraftStudentNumber(event.target.value)}
                required
              />
            </label>
            {existingNumber ? (
              <p className="management-student-duplicate" role="status">
                সতর্কতা: {existingNumber.studentNumber} নম্বরটি ইতিমধ্যে {existingNumber.givenName}{' '}
                {existingNumber.familyName} নামে আছে। একই শিক্ষার্থী হলে নতুন নিবন্ধন না করে
                প্রোফাইল খুলুন।
              </p>
            ) : duplicateLookupError ? (
              <p role="status">
                দ্রুত নম্বর যাচাই করা যায়নি। নিবন্ধনের সময় সার্ভার আবার যাচাই করবে।
              </p>
            ) : null}
            <label>
              নাম
              <input name="givenName" maxLength={120} required />
            </label>
            <details className="management-student-optional">
              <summary>ঐচ্ছিক তথ্য: পদবি ও জন্মতারিখ</summary>
              <label>
                পদবি
                <input name="familyName" maxLength={120} />
              </label>
              <label>
                জন্মতারিখ
                <input name="birthDate" type="date" max={today()} />
              </label>
            </details>
            <label>
              অভিভাবকের নাম
              <input name="guardianName" maxLength={180} required />
            </label>
            <label>
              অভিভাবকের ফোন
              <input name="phone" type="tel" maxLength={17} required />
            </label>
            <label>
              শ্রেণি-শাখা
              <select
                name="sectionId"
                required
                value={defaultRegistrationSection}
                onChange={(event) => setRegistrationSection(event.target.value)}
              >
                <option value="">নির্বাচন করুন</option>
                {list?.sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} — {s.year}
                  </option>
                ))}
              </select>
            </label>
            <label>
              রোল
              <input name="roll" type="number" min={1} max={2147483647} step={1} required />
            </label>
            <label>
              ভর্তির তারিখ
              <input
                name="admissionDate"
                type="date"
                defaultValue={today()}
                max={today()}
                required
              />
            </label>
            <button type="submit">{pending ? 'সংরক্ষণ হচ্ছে…' : 'নিবন্ধন করুন'}</button>
          </fieldset>
        </form>
      </div>
      {list?.sections.length === 0 ? <p>প্রথমে অনুমোদিত শ্রেণি-শাখা সেটআপ করুন।</p> : null}
      <details>
        <summary>CSV দিয়ে শিক্ষার্থী আমদানি</summary>
        <fieldset
          disabled={
            pending ||
            loading ||
            !!retry.current ||
            !!correctionRetry.current ||
            !list ||
            list.sections.length === 0
          }
        >
          <label>
            আমদানির শ্রেণি-শাখা
            <select
              value={importSection}
              onChange={(e) => {
                importReadGeneration.current++;
                setImportSection(e.target.value);
                setImportRows([]);
                setImportErrors([]);
              }}
            >
              <option value="">নির্বাচন করুন</option>
              {list?.sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} — {s.year}
                </option>
              ))}
            </select>
          </label>
          <p>
            CSV হেডার: <code>{officeStudentCsvHeader}</code> (তারিখ <code>YYYY-MM-DD</code> বা{' '}
            <code>DD/MM/YYYY</code>){' '}
            <button type="button" onClick={downloadStudentTemplate}>
              নমুনা CSV ডাউনলোড
            </button>
          </p>
          <label>
            CSV ফাইল
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={!importSection || pending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                const section = importSection;
                const generation = ++importReadGeneration.current;
                setImportRows([]);
                setImportErrors([]);
                if (!file) return;
                if (file.size > 1024 * 1024) {
                  setMessage('CSV সর্বোচ্চ ১ MB।');
                  return;
                }
                void file
                  .text()
                  .then((source) => {
                    if (generation !== importReadGeneration.current) return;
                    const inspected = inspectOfficeStudentCsv(source, section);
                    if (inspected.headerError) {
                      setMessage(inspected.headerError);
                      return;
                    }
                    setImportErrors(inspected.errors);
                    if (inspected.errors.length > 0) {
                      setImportRows([]);
                      setMessage(
                        `CSV ফাইলে ${inspected.errors.length}টি সারিতে ভুল রয়েছে। সংশোধন করে পুনরায় আপলোড করুন।`,
                      );
                      return;
                    }
                    setImportRows(inspected.rows);
                    setMessage('CSV যাচাই হয়েছে। প্রিভিউ দেখে আমদানি নিশ্চিত করুন।');
                  })
                  .catch((error) => {
                    if (generation === importReadGeneration.current)
                      setMessage(error instanceof Error ? error.message : 'CSV পড়া যায়নি।');
                  });
              }}
            />
          </label>
          {importErrors.length > 0 ? (
            <ul aria-label="CSV ত্রুটির তালিকা">
              {importErrors.slice(0, 10).map((err) => (
                <li key={`${err.line}:${err.message}`}>
                  সারি {err.line}: {err.message}
                </li>
              ))}
            </ul>
          ) : null}
          {importRows.length > 0 ? (
            <>
              <p>
                যাচাইকৃত রেকর্ড: {importRows.length}টি (প্রথম {Math.min(5, importRows.length)}টি
                প্রিভিউ)
              </p>
              <div
                className="operator-register__table"
                role="region"
                aria-label="CSV আমদানি প্রিভিউ"
              >
                <table>
                  <thead>
                    <tr>
                      <th>আইডি</th>
                      <th>নাম</th>
                      <th>অভিভাবক</th>
                      <th>ফোন</th>
                      <th>রোল</th>
                      <th>ভর্তির তারিখ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importRows.slice(0, 5).map((r) => (
                      <tr key={r.studentNumber}>
                        <td>{r.studentNumber}</td>
                        <td>{[r.givenName, r.familyName].filter(Boolean).join(' ')}</td>
                        <td>{r.guardianName}</td>
                        <td>{r.phone}</td>
                        <td>{r.roll}</td>
                        <td>{r.admissionDate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button type="button" onClick={() => void importStudents()}>
                আমদানি নিশ্চিত করুন ({importRows.length} জন)
              </button>
            </>
          ) : null}
        </fieldset>
      </details>

      {showCards && list ? <BasicStudentCards sections={list.sections} /> : null}
      {selected ? (
        <form key={selected.id + selected.version} onSubmit={(event) => void correct(event)}>
          <fieldset disabled={pending || loading || !!retry.current}>
            <legend>তথ্য সংশোধন — {selected.studentNumber}</legend>
            <label>
              নাম
              <input name="givenName" defaultValue={selected.givenName} maxLength={120} required />
            </label>
            <label>
              পদবি
              <input name="familyName" defaultValue={selected.familyName} maxLength={120} />
            </label>
            <label>
              অভিভাবকের নাম
              <input
                name="guardianName"
                defaultValue={selected.guardianName}
                maxLength={180}
                required
              />
            </label>
            <label>
              অভিভাবকের ফোন
              <input
                name="phone"
                defaultValue={selected.phone}
                type="tel"
                maxLength={17}
                required
              />
            </label>
            <label>
              রোল
              <input
                name="roll"
                type="number"
                defaultValue={selected.roll ?? ''}
                min={1}
                max={2147483647}
                step={1}
                required
              />
            </label>
            <label>
              জন্মতারিখ
              <input
                name="birthDate"
                type="date"
                defaultValue={selected.birthDate ?? ''}
                max={today()}
              />
            </label>
            <button type="submit">সংশোধন সংরক্ষণ</button>
            <button
              type="button"
              onClick={() => {
                if (correctionRetry.current) {
                  setMessage('অনিশ্চিত সংশোধনের ফল পুনরায় যাচাই করুন।');
                  return;
                }
                setSelected(undefined);
              }}
            >
              বাতিল
            </button>
          </fieldset>
        </form>
      ) : null}

      <form
        className="management-filter-toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          if (pending || retry.current || correctionRetry.current) return;
          if (query !== search.trim()) {
            setSelected(undefined);
            setProfileId(undefined);
            setList(undefined);
            setSectionFilter('');
            setPage(1);
          }
          setQuery(search.trim());
          setRevision((x) => x + 1);
        }}
      >
        <label>
          নাম, শিক্ষার্থী নম্বর, অভিভাবকের ফোন বা রোল
          <input
            type="search"
            ref={searchRef}
            placeholder="নাম, নম্বর, ফোন বা রোল লিখুন"
            value={search}
            maxLength={120}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button type="submit" disabled={pending || !!retry.current || !!correctionRetry.current}>
          খুঁজুন / রিফ্রেশ
        </button>
        <button
          type="button"
          disabled={searchLocked || (!search && !query && !sectionFilter)}
          onClick={() => {
            if (inFlight.current || retry.current || correctionRetry.current) return;
            setSearch('');
            setQuery('');
            setSectionFilter('');
            setPage(1);
            setProfileId(undefined);
            setSelected(undefined);
            if (query || sectionFilter || page !== 1) {
              setList(undefined);
              setRevision((x) => x + 1);
            }
            searchRef.current?.focus();
          }}
        >
          অনুসন্ধান মুছুন
        </button>
        <label>
          লোড করা তালিকার শ্রেণি
          <select
            value={sectionFilter}
            onChange={(e) => {
              setSectionFilter(e.target.value);
              if (!showRegistration) setRegistrationSection(e.target.value);
              setPage(1);
              setList(undefined);
              setProfileId(undefined);
              setSelected(undefined);
            }}
          >
            <option value="">সব</option>
            {list?.sections.map((section) => (
              <option key={section.id} value={section.id}>
                {section.label} — {section.year}
              </option>
            ))}
          </select>
        </label>
      </form>
      {list ? (
        <>
          <p className="management-list-count">
            CSV-তে শুধু বর্তমান পৃষ্ঠার {pageStudents.length} জনের তথ্য থাকবে।
          </p>
          <ReportCsv
            name={'students-page-' + currentPage}
            rows={[
              ['Student number', 'Name', 'Section', 'Roll', 'Admission date'],
              ...pageStudents.map((s) => [
                s.studentNumber,
                [s.givenName, s.familyName].filter(Boolean).join(' '),
                s.section,
                s.roll,
                s.admissionDate,
              ]),
            ]}
          />
        </>
      ) : null}
      {list && visibleStudents.length === 0 ? (
        <p role="status">কোনো শিক্ষার্থী পাওয়া যায়নি।</p>
      ) : null}
      {profile ? (
        <section
          className="management-profile"
          ref={profileRef}
          tabIndex={-1}
          aria-label="শিক্ষার্থীর প্রোফাইল"
        >
          <header>
            <div>
              <h3>
                {profile.givenName} {profile.familyName}
              </h3>
              <p>
                {profile.studentNumber ?? 'নম্বর নেই'} · {profile.section} · রোল{' '}
                {profile.roll ?? '—'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setProfileId(undefined);
                profileOpener.current?.focus();
              }}
            >
              বন্ধ করুন
            </button>
          </header>
          <dl>
            <div>
              <dt>অভিভাবক</dt>
              <dd>{profile.guardianName || '—'}</dd>
            </div>
            <div>
              <dt>ফোন</dt>
              <dd>{profile.phone || '—'}</dd>
            </div>
            <div>
              <dt>জন্মতারিখ</dt>
              <dd>{profile.birthDate ?? '—'}</dd>
            </div>
            <div>
              <dt>ভর্তির তারিখ</dt>
              <dd>{profile.admissionDate}</dd>
            </div>
          </dl>
          {profile.editable ? (
            <button
              type="button"
              disabled={pending || loading || !!selected}
              onClick={() => {
                setSelected(profile);
                setProfileId(undefined);
              }}
            >
              তথ্য সংশোধন
            </button>
          ) : null}
          <ManagementStudentHistory key={profile.id} studentId={profile.id} />
        </section>
      ) : null}
      {list ? (
        <p className="management-list-count">
          এই পৃষ্ঠায়: {list.students.length} · মোট মিল: {totalMatched}
          {visibleStudents.length > 0
            ? ` · দেখাচ্ছে ${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, visibleStudents.length)}`
            : ''}
          {!list.pagination && list.students.length >= 100
            ? ' · পুরোনো API-এর সর্বোচ্চ ১০০ রেকর্ড; সম্পূর্ণ তালিকা নয়।'
            : ''}
        </p>
      ) : null}
      {list && visibleStudents.length > 0 ? (
        <div
          className="operator-register__table management-student-list"
          tabIndex={0}
          role="region"
          aria-label="শিক্ষার্থী তালিকা"
        >
          <table role="table" aria-label="শিক্ষার্থী তালিকা">
            <thead role="rowgroup">
              <tr role="row">
                {['নম্বর', 'নাম', 'শ্রেণি-শাখা', 'রোল', 'অভিভাবক', 'ফোন', 'কাজ'].map((h) => (
                  <th key={h} scope="col" role="columnheader">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">
              {pageStudents.map((s) => (
                <tr key={s.rosterId} role="row">
                  <td role="cell" data-field="নম্বর">
                    {s.studentNumber}
                  </td>
                  <td role="cell" data-field="নাম">
                    {s.givenName} {s.familyName}
                  </td>
                  <td role="cell" data-field="শ্রেণি-শাখা">
                    {s.section}
                  </td>
                  <td role="cell" data-field="রোল">
                    {s.roll}
                  </td>
                  <td role="cell" data-field="অভিভাবক">
                    {s.guardianName}
                  </td>
                  <td role="cell" data-field="ফোন">
                    {s.phone}
                  </td>
                  <td role="cell">
                    <button
                      type="button"
                      onClick={(event) => {
                        profileOpener.current = event.currentTarget;
                        setProfileId(s.rosterId);
                      }}
                    >
                      প্রোফাইল
                    </button>
                    <button
                      type="button"
                      disabled={pending || loading || !!selected || !s.editable}
                      onClick={() => setSelected(s)}
                    >
                      সংশোধন
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {pageCount > 1 ? (
        <nav className="management-student-pagination" aria-label="লোড করা শিক্ষার্থীর পৃষ্ঠা">
          <button
            type="button"
            disabled={currentPage === 1}
            onClick={() => {
              setProfileId(undefined);
              setList(undefined);
              setPage(currentPage - 1);
            }}
          >
            আগের পৃষ্ঠা
          </button>
          <span aria-live="polite">
            পৃষ্ঠা {currentPage} / {pageCount}
          </span>
          <button
            type="button"
            disabled={currentPage === pageCount}
            onClick={() => {
              setProfileId(undefined);
              setList(undefined);
              setPage(currentPage + 1);
            }}
          >
            পরের পৃষ্ঠা
          </button>
        </nav>
      ) : null}
    </section>
  );
}
