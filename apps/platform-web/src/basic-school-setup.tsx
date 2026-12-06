import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { BasicSchoolBranding } from './basic-school-branding';
import { BasicFinanceSetup } from './basic-finance-setup';
import { schoolSetupDefaults, singleChoice, subjectPresets } from './school-setup-defaults';
import { generatedSubjectCode } from './school-subject-identity';
import {
  applySchoolAutoSetup,
  schoolAutoSetupPreview,
  type SchoolAutoSetupTask,
} from './school-setup-auto';
const endpoint = '/auth/v1/school/setup';
export type Action =
  | 'profile'
  | 'year'
  | 'term'
  | 'curriculum'
  | 'program'
  | 'course'
  | 'section'
  | 'placement'
  | 'teacher'
  | 'policy'
  | 'policy-select'
  | 'permission'
  | 'role-create';
type Option = { id: string; name: string };
export type Setup = {
  ok: true;
  school: string;
  campus: string;
  date: string;
  timezone: string;
  singleCampus: boolean;
  canSetup: boolean;
  canRoles: boolean;
  financeReady: boolean;
  dailyPolicyId: string | null;
  years: (Option & { code: string; startsOn: string; endsOn: string })[];
  terms: (Option & { yearId: string; startsOn: string; endsOn: string; sequence: number })[];
  curricula: Option[];
  programs: (Option & { curriculumId: string; grades: Option[] })[];
  courses: (Option & { curriculumId: string })[];
  sections: (Option & {
    yearId: string;
    termId: string;
    courseId: string;
    programId: string | null;
    gradeId: string | null;
    capacity: number;
  })[];
  staff: (Option & { number: string; loginLinked: boolean })[];
  assignments: {
    id: string;
    sectionId: string;
    staffId: string;
    role: string;
    from: string;
    to: string | null;
  }[];
  policies: Option[];
  permissions: { key: string; description: string; assurance: string }[];
  roles: (Option & { key: string; editable: boolean; permissions: string[] })[];
};
const errors: Record<string, string> = {
  'permission-denied': 'এই কাজের জন্য উচ্চতর নিরাপত্তার অনুমোদন প্রয়োজন।',
  'tenant-admin-required':
    'একাধিক ক্যাম্পাসের যৌথ সেটিংস কেন্দ্রীয় প্রশাসনের মাধ্যমে পরিবর্তন করুন।',
  'scope-not-found': 'নির্বাচিত তথ্য অনুমোদিত পরিসরে নেই অথবা পরস্পর সামঞ্জস্যপূর্ণ নয়।',
  'revision-conflict': 'তথ্য ইতিমধ্যে পরিবর্তিত হয়েছে। রিফ্রেশ করে আবার চেষ্টা করুন।',
  'schedule-conflict': 'বিদ্যমান শিক্ষাবর্ষ বা টার্মের সঙ্গে তারিখ মিলে যাচ্ছে।',
  conflict: 'একই তথ্য ইতিমধ্যে রয়েছে।',
  invalid: 'তথ্য সঠিকভাবে পূরণ করুন।',
};
function Choice({
  name,
  label,
  items,
  autoSelect = false,
}: {
  name: string;
  label: string;
  items: readonly Option[];
  autoSelect?: boolean;
}): ReactElement {
  return (
    <label>
      {label}
      <select
        name={name}
        required
        defaultValue={autoSelect ? singleChoice(items) : ''}
        key={autoSelect ? singleChoice(items) : name}
      >
        <option value="">নির্বাচন করুন</option>
        {items.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}
function CodeName({
  nameLabel = 'নাম',
  defaults,
}: {
  nameLabel?: string;
  defaults?: { code: string; name: string } | undefined;
}): ReactElement {
  return (
    <>
      <label>
        কোড
        <input
          name="code"
          key={defaults?.code ?? 'custom-code'}
          defaultValue={defaults?.code ?? ''}
          required
          maxLength={40}
          pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{0,39}"
        />
      </label>
      <label>
        {nameLabel}
        <input
          name="name"
          key={defaults?.name ?? 'custom-name'}
          defaultValue={defaults?.name ?? ''}
          required
          maxLength={160}
        />
      </label>
    </>
  );
}
function Dates({
  today,
  end = true,
  endsOn = '',
}: {
  today: string;
  end?: boolean;
  endsOn?: string;
}): ReactElement {
  return (
    <>
      <label>
        শুরুর তারিখ
        <input name="startsOn" type="date" key={today} defaultValue={today} required />
      </label>
      {end ? (
        <label>
          শেষ তারিখ
          <input name="endsOn" type="date" key={endsOn} defaultValue={endsOn} required />
        </label>
      ) : null}
    </>
  );
}
function CoursePreset({ first }: { first: boolean }): ReactElement {
  const [code, setCode] = useState('');
  const [name, setName] = useState(first ? 'বাংলা' : '');
  return (
    <>
      <label>
        বিষয়ের প্রস্তাবিত তালিকা
        <select
          value=""
          onChange={(e) => {
            const item = subjectPresets.find((p) => p.code === e.target.value);
            if (item) {
              setCode('');
              setName(item.name);
            }
          }}
        >
          <option value="">বিষয় নির্বাচন করুন / নিজে লিখুন</option>
          {subjectPresets.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        কোড (ঐচ্ছিক — ফাঁকা রাখলে স্বয়ংক্রিয়)
        <input
          name="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="পাঠ্যক্রম অনুযায়ী স্বয়ংক্রিয় কোড"
          maxLength={40}
          pattern="[A-Za-z0-9][A-Za-z0-9._\\-]{0,39}"
        />
      </label>
      <label>
        বিষয়ের নাম
        <input
          name="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={160}
        />
      </label>
    </>
  );
}
function GradeChoice({ programs }: { programs: Setup['programs'] }): ReactElement {
  return (
    <label>
      প্রোগ্রাম ও শ্রেণি
      <select name="gradeChoice" required defaultValue="">
        <option value="">নির্বাচন করুন</option>
        {programs.map((p) => (
          <optgroup key={p.id} label={p.name}>
            {p.grades.map((g) => (
              <option key={g.id} value={p.id + '|' + g.id}>
                {p.name} · {g.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
function SetupForm({
  title,
  action,
  disabled,
  send,
  children,
}: {
  title: string;
  action: Action;
  disabled: boolean;
  send: (action: Action, payload: Record<string, unknown>) => void;
  children: ReactNode;
}): ReactElement {
  const [prepareError, setPrepareError] = useState('');
  function submit(e: FormEvent<HTMLFormElement>): void {
    setPrepareError('');
    e.preventDefault();
    const payload: Record<string, unknown> = Object.fromEntries(new FormData(e.currentTarget));
    if (typeof payload.gradeChoice === 'string') {
      const [programId, gradeId] = payload.gradeChoice.split('|');
      delete payload.gradeChoice;
      payload.programId = programId;
      payload.gradeId = gradeId;
    }
    for (const field of ['sequence', 'capacity'])
      if (Object.hasOwn(payload, field)) payload[field] = Number(payload[field]);
    if (typeof payload.grades === 'string')
      payload.grades = payload.grades
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    const code = payload.code;
    if (action === 'course' && (typeof code !== 'string' || !code.trim())) {
      const curriculumId = payload.curriculumId;
      const name = payload.name;
      if (typeof curriculumId !== 'string' || typeof name !== 'string') {
        setPrepareError('আগে পাঠ্যক্রম ও বিষয়ের নাম নির্বাচন করুন।');
        return;
      }
      void generatedSubjectCode(curriculumId, name)
        .then((value) => send(action, { ...payload, code: value }))
        .catch(() => setPrepareError('বিষয়ের কোড তৈরি হয়নি। আবার চেষ্টা করুন।'));
      return;
    }
    send(action, payload);
  }
  return (
    <details>
      <summary>{title}</summary>
      <form onSubmit={submit}>
        <fieldset disabled={disabled}>
          {children}
          {prepareError ? <p role="alert">{prepareError}</p> : null}
          <button type="submit">সংরক্ষণ</button>
        </fieldset>
      </form>
    </details>
  );
}
export function BasicSchoolSetup(): ReactElement {
  const [data, setData] = useState<Setup>();
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [pending, setPending] = useState(false);
  const [roleId, setRoleId] = useState('');
  const [permissionQuery, setPermissionQuery] = useState('');
  const [onlyEnabledPermissions, setOnlyEnabledPermissions] = useState(false);
  const [financeOpened, setFinanceOpened] = useState(false);
  const [autoProgress, setAutoProgress] = useState('');
  const [autoMessage, setAutoMessage] = useState('');
  const settingsRef = useRef<HTMLElement>(null);
  const openSetting = (id: string) => {
    const section = settingsRef.current?.querySelector<HTMLDetailsElement>('#' + id);
    if (!section) return;
    section.open = true;
    section.querySelector<HTMLElement>(':scope > summary')?.focus();
    section.scrollIntoView({ block: 'start' });
  };
  const inFlight = useRef(false);
  const retry = useRef<{ body: string; key: string } | undefined>(undefined);
  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setReadError('');
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: ctrl.signal })
      .then(async (r) => {
        const v = await readBasicJson<Setup & { reason?: string }>(r);
        if (!r.ok || !v.ok) throw new Error(errors[v.reason ?? ''] ?? 'স্কুল সেটিংস পাওয়া যায়নি।');
        if (!ctrl.signal.aborted) {
          setData(v);
          setRoleId((id) => (v.roles.some((x) => x.id === id) ? id : ''));
        }
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) {
          setData(undefined);
          setReadError(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [revision]);
  async function execute(body: string): Promise<void> {
    if (inFlight.current) return;
    if (retry.current && retry.current.body !== body) {
      setMessage('আগের অনিশ্চিত অনুরোধ পুনরায় যাচাই করুন।');
      return;
    }
    const key = retry.current?.key ?? 'school-setup:' + crypto.randomUUID();
    retry.current = { body, key };
    inFlight.current = true;
    setPending(true);
    setMessage('');
    try {
      const r = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
      });
      const v = await readBasicJson<{ ok: boolean; reason?: string }>(r);
      if (r.ok && v.ok) {
        retry.current = undefined;
        setRevision((x) => x + 1);
        setMessage('সেটিংস সংরক্ষিত হয়েছে।');
      } else {
        if (r.status >= 400 && r.status < 500) retry.current = undefined;
        setMessage(errors[v.reason ?? ''] ?? 'সেটিংস সংরক্ষণ হয়নি।');
      }
    } catch {
      setMessage('সংযোগ বিচ্ছিন্ন। একই অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  async function applyDefaults(): Promise<void> {
    if (
      !data?.canSetup ||
      !data.singleCampus ||
      loading ||
      pending ||
      inFlight.current ||
      retry.current
    )
      return;
    const preview = schoolAutoSetupPreview(data);
    if (!preview.length) return;
    if (
      !window.confirm(
        'নিচের প্রস্তাবিত ডিফল্টগুলো তৈরি করবেন?\n' +
          preview.map((item) => '• ' + item).join('\n') +
          '\n\nবিদ্যমান তথ্য অপরিবর্তিত থাকবে। ফি, হিসাব, শিক্ষক/শিক্ষার্থী, শাখা ও অনুমতি নিজে সেট করবেন।',
      )
    )
      return;
    inFlight.current = true;
    setPending(true);
    setAutoProgress('সর্বশেষ সেটিংস যাচাই হচ্ছে…');
    setAutoMessage('');
    setMessage('');
    try {
      const total = await applySchoolAutoSetup({
        read: async () => {
          const r = await fetch(endpoint, { credentials: 'include', cache: 'no-store' });
          const v = await readBasicJson<Setup & { reason?: string }>(r);
          if (
            !r.ok ||
            !v.ok ||
            !Array.isArray(v.years) ||
            !Array.isArray(v.curricula) ||
            !Array.isArray(v.terms) ||
            !Array.isArray(v.policies)
          )
            throw new Error(errors[v.reason ?? ''] ?? 'স্কুল সেটিংস যাচাই করা যাচ্ছে না।');
          return v;
        },
        write: async (task: SchoolAutoSetupTask) => {
          setAutoProgress('তৈরি হচ্ছে: ' + task.label);
          const body = JSON.stringify({ action: task.action, ...task.payload });
          const r = await fetch(endpoint, {
            method: 'POST',
            credentials: 'include',
            cache: 'no-store',
            headers: {
              'content-type': 'application/json',
              'idempotency-key': 'school-defaults:' + crypto.randomUUID(),
            },
            body,
          });
          const v = await readBasicJson<{ ok: boolean; reason?: string }>(r);
          if (!r.ok || !v.ok)
            throw new Error(errors[v.reason ?? ''] ?? task.label + ' সংরক্ষণ হয়নি।');
        },
        onProgress: (completed, task) => {
          setAutoProgress(completed + 'টি ধাপ সম্পন্ন · সর্বশেষ: ' + task.label);
        },
      });
      setAutoMessage(
        total
          ? total + 'টি ডিফল্ট ধাপ সম্পন্ন। বাকি স্কুলভিত্তিক সেটিংস নিজে যাচাই করুন।'
          : 'প্রস্তাবিত ডিফল্টগুলো ইতিমধ্যে আছে। কোনো তথ্য পরিবর্তন হয়নি।',
      );
    } catch (error) {
      setAutoMessage(
        (error instanceof Error ? error.message : 'সেটআপ অসম্পূর্ণ।') +
          ' সংরক্ষিত ধাপগুলো থাকবে; আবার ডিফল্ট সেটআপ চালালে বাকি ধাপ সম্পন্ন হবে।',
      );
    } finally {
      inFlight.current = false;
      setPending(false);
      setAutoProgress('');
      setRevision((x) => x + 1);
    }
  }
  const send = (action: Action, payload: Record<string, unknown>) =>
    !loading && void execute(JSON.stringify({ action, ...payload }));
  const defaults = data ? schoolSetupDefaults(data.date, data.years, data.terms.length) : undefined;
  const disabled = loading || pending || !!retry.current;
  const sharedDisabled = disabled || !data?.singleCampus;
  const role = data?.roles.find((r) => r.id === roleId);
  const normalizedPermissionQuery = permissionQuery.normalize('NFKC').trim().toLocaleLowerCase();
  const visiblePermissions = (data?.permissions ?? []).filter(
    (permission) =>
      (!normalizedPermissionQuery ||
        (permission.description + ' ' + permission.key)
          .normalize('NFKC')
          .toLocaleLowerCase()
          .includes(normalizedPermissionQuery)) &&
      (!onlyEnabledPermissions || !!role?.permissions.includes(permission.key)),
  );
  const form = (title: string, action: Action, children: ReactNode, shared = true) => (
    <SetupForm
      title={title}
      action={action}
      send={send}
      disabled={shared ? sharedDisabled : disabled}
    >
      {children}
    </SetupForm>
  );
  return (
    <section
      ref={settingsRef}
      className="operator-register basic-school-setup"
      lang="bn"
      aria-label="স্কুল সেটিংস"
    >
      <header>
        <h2>স্কুল সেটিংস</h2>
        <p>স্কুলের পরিচিতি, শিক্ষাবর্ষ, শ্রেণি, শিক্ষক বরাদ্দ ও অনুমতি।</p>
      </header>
      <button type="button" disabled={disabled} onClick={() => setRevision((x) => x + 1)}>
        রিফ্রেশ
      </button>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        onRetry={pending || !!retry.current ? undefined : () => setRevision((x) => x + 1)}
      />
      {data ? (
        <>
          <p>
            {data.school} · {data.campus} · {data.timezone}
          </p>
          {data.canSetup || data.canRoles ? (
            <nav className="management-settings-jump" aria-label="সেটিংসের অংশে যান">
              <strong>দ্রুত সেটিংসে যান</strong>
              <div className="management-settings-jump__links">
                {data.canSetup ? (
                  <>
                    <button type="button" onClick={() => openSetting('school-settings-profile')}>
                      পরিচিতি ও প্রিন্ট
                    </button>
                    <button type="button" onClick={() => openSetting('school-settings-academics')}>
                      শিক্ষাবর্ষ ও শ্রেণি
                    </button>
                    <button type="button" onClick={() => openSetting('school-settings-teachers')}>
                      শিক্ষক বরাদ্দ
                    </button>
                    <button type="button" onClick={() => openSetting('school-settings-attendance')}>
                      হাজিরা নীতি
                    </button>
                    <button type="button" onClick={() => openSetting('school-settings-finance')}>
                      হিসাব সেটআপ
                    </button>
                    <button type="button" onClick={() => openSetting('school-settings-overview')}>
                      বর্তমান অবস্থা
                    </button>
                  </>
                ) : null}
                {data.canRoles ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openSetting('school-settings-role-create')}
                    >
                      নতুন দায়িত্ব
                    </button>
                    <button
                      type="button"
                      onClick={() => openSetting('school-settings-permissions')}
                    >
                      কাজের অনুমতি
                    </button>
                  </>
                ) : null}
              </div>
            </nav>
          ) : null}
          {data.canSetup && data.singleCampus ? (
            <section className="management-settings-group" aria-label="ডিফল্ট স্কুল সেটআপ">
              <h3>এক ক্লিকে ডিফল্ট সেটআপ</h3>
              <p>
                আগে থেকে থাকা তথ্য না বদলে প্রস্তাবিত শিক্ষাবর্ষ, টার্ম, পাঠ্যক্রম, শ্রেণি, বিষয় ও
                হাজিরা নীতি তৈরি হবে। স্কুলের ধরন অনুযায়ী পরে পরিবর্তন করতে পারবেন।
              </p>
              {schoolAutoSetupPreview(data).length > 0 ? (
                <>
                  <p>এখন যে ডিফল্টগুলো দেওয়া যাবে:</p>
                  <ul>
                    {schoolAutoSetupPreview(data).map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                  <button type="button" disabled={disabled} onClick={() => void applyDefaults()}>
                    {pending ? 'ডিফল্ট সেটআপ চলছে…' : 'ডিফল্ট সেটআপ করুন'}
                  </button>
                </>
              ) : (
                <p>
                  প্রস্তাবিত ডিফল্টগুলো দেওয়া আছে, অথবা একাধিক বিকল্প থেকে নিজে নির্বাচন প্রয়োজন।
                </p>
              )}
              {autoProgress ? <p role="status">{autoProgress}</p> : null}
              {autoMessage ? <p role="status">{autoMessage}</p> : null}
              <p>
                শিক্ষাবর্ষের তারিখ, বাস্তব শ্রেণি-শাখা, ফি/হিসাব, কর্মী ও শিক্ষক বরাদ্দ, স্কুলের
                পরিচিতি এবং অনুমতি অবশ্যই যাচাই করতে হবে। একাধিক পাঠ্যক্রম বা নীতি থাকলে সিস্টেম
                নিজে অনুমান করবে না।
              </p>
            </section>
          ) : null}
          {data.canSetup ? (
            <section className="management-settings-group" aria-label="স্কুল চালুর প্রস্তুতি">
              <h3>স্কুল চালুর প্রস্তুতি</h3>
              <p>
                নিচের সেটিংস থেকে ক্রমানুসারে তথ্য দিন। এই তালিকা বর্তমান স্কুলের তথ্য অনুযায়ী আপডেট
                হয়।
              </p>
              <ol>
                {[
                  ['স্কুল পরিচিতি ও প্রিন্ট সেটিংস যাচাই করুন', null],
                  ['শিক্ষাবর্ষ ও টার্ম', data.years.length > 0 && data.terms.length > 0],
                  [
                    'কারিকুলাম, বিষয় ও শ্রেণি–শাখা',
                    data.curricula.length > 0 &&
                      data.courses.length > 0 &&
                      data.sections.length > 0,
                  ],
                  ['স্টাফ ও শিক্ষক বরাদ্দ', data.staff.length > 0 && data.assignments.length > 0],
                  ['দৈনিক হাজিরা নীতি', data.dailyPolicyId !== null],
                  ['ফি ও হিসাবের সেটআপ', data.financeReady],
                ].map(([label, ready]) => (
                  <li key={String(label)}>
                    {label} —{' '}
                    <strong>
                      {ready === null
                        ? 'নিজে যাচাই করুন'
                        : ready
                          ? 'প্রাথমিক তথ্য আছে'
                          : 'সেটআপ প্রয়োজন'}
                    </strong>
                  </li>
                ))}
              </ol>
              <p>
                তথ্য থাকলেই সম্পূর্ণ অনুমোদন বা লাইভ ব্যবহার নিশ্চিত হয় না। ব্যবহারকারীর অনুমতি ও
                বাস্তব কার্যপ্রবাহ আলাদাভাবে যাচাই করুন।
              </p>
            </section>
          ) : null}
          {!data.singleCampus ? (
            <p>
              একাধিক ক্যাম্পাস: যৌথ সেটিংস পরিবর্তন বন্ধ। নিজ ক্যাম্পাসের বরাদ্দ ও বিদ্যমান নীতি
              নির্বাচন করা যাবে।
            </p>
          ) : null}
          {data.canSetup ? (
            <>
              <details id="school-settings-profile" className="management-settings-group" open>
                <summary>স্কুল পরিচিতি ও প্রিন্ট সেটিংস</summary>
                <div className="management-settings-body">
                  {' '}
                  {form(
                    'স্কুলের নাম ও ক্যাম্পাস',
                    'profile',
                    <>
                      <input type="hidden" name="expectedSchool" value={data.school} />
                      <input type="hidden" name="expectedCampus" value={data.campus} />
                      <label>
                        স্কুলের নাম
                        <input
                          name="name"
                          key={data.school}
                          defaultValue={data.school}
                          maxLength={160}
                          required
                        />
                      </label>
                      <label>
                        ক্যাম্পাস
                        <input
                          name="campusName"
                          key={data.campus}
                          defaultValue={data.campus}
                          maxLength={160}
                          required
                        />
                      </label>
                    </>,
                  )}
                  <BasicSchoolBranding />
                </div>
              </details>
              <details id="school-settings-academics" className="management-settings-group">
                <summary>শিক্ষাবর্ষ, শ্রেণি ও বিষয়</summary>
                <div className="management-settings-body">
                  {' '}
                  {form(
                    'নতুন শিক্ষাবর্ষ',
                    'year',
                    <>
                      <CodeName defaults={defaults?.year} />
                      <Dates
                        today={defaults?.year?.startsOn ?? data.date}
                        endsOn={defaults?.year?.endsOn ?? ''}
                      />
                    </>,
                  )}
                  {form(
                    'টার্ম / সেমিস্টার',
                    'term',
                    <>
                      <Choice name="yearId" label="শিক্ষাবর্ষ" items={data.years} autoSelect />
                      <CodeName defaults={defaults?.term} />
                      <Dates
                        today={defaults?.term?.startsOn ?? data.date}
                        endsOn={defaults?.term?.endsOn ?? ''}
                      />
                      <label>
                        ক্রম
                        <input
                          name="sequence"
                          type="number"
                          min={1}
                          max={12}
                          required
                          defaultValue={1}
                        />
                      </label>
                    </>,
                  )}
                  {form(
                    'পাঠ্যক্রম',
                    'curriculum',
                    <>
                      <CodeName
                        defaults={data.curricula.length === 0 ? defaults?.curriculum : undefined}
                      />
                      <Dates today={data.date} end={false} />
                    </>,
                  )}
                  {form(
                    'প্রোগ্রাম ও শ্রেণি',
                    'program',
                    <>
                      <Choice
                        name="curriculumId"
                        label="পাঠ্যক্রম"
                        items={data.curricula}
                        autoSelect
                      />
                      <CodeName
                        defaults={data.programs.length === 0 ? defaults?.program : undefined}
                      />
                      <label>
                        শ্রেণিগুলো (কমা দিয়ে লিখুন)
                        <input
                          name="grades"
                          key={data.programs.length === 0 ? 'preset' : 'custom'}
                          defaultValue={data.programs.length === 0 ? defaults?.program.grades : ''}
                          placeholder="6, 7, 8"
                          maxLength={819}
                          required
                        />
                      </label>
                    </>,
                  )}
                  {form(
                    'বিষয়',
                    'course',
                    <>
                      <Choice
                        name="curriculumId"
                        label="পাঠ্যক্রম"
                        items={data.curricula}
                        autoSelect
                      />
                      <CoursePreset key={data.courses.length} first={data.courses.length === 0} />
                    </>,
                  )}
                  {form(
                    'নতুন শ্রেণি-শাখা',
                    'section',
                    <>
                      <CodeName />
                      <Choice
                        name="termId"
                        label="টার্ম"
                        items={data.terms.map((t) => ({
                          ...t,
                          name:
                            (data.years.find((y) => y.id === t.yearId)?.name ?? '') +
                            ' · ' +
                            t.name,
                        }))}
                      />
                      <GradeChoice programs={data.programs} />
                      <Choice name="courseId" label="রোস্টারের মূল বিষয়" items={data.courses} />
                      <label>
                        সর্বোচ্চ শিক্ষার্থী
                        <input
                          name="capacity"
                          type="number"
                          min={1}
                          max={500}
                          defaultValue={40}
                          required
                        />
                      </label>
                    </>,
                    false,
                  )}
                  {data.sections.some((s) => !s.programId)
                    ? form(
                        'বিদ্যমান শাখার শ্রেণি ম্যাপিং',
                        'placement',
                        <>
                          <Choice
                            name="sectionId"
                            label="শ্রেণি-শাখা"
                            items={data.sections.filter((s) => !s.programId)}
                          />
                          <GradeChoice programs={data.programs} />
                        </>,
                        false,
                      )
                    : null}
                </div>
              </details>
              <details id="school-settings-teachers" className="management-settings-group">
                <summary>শিক্ষক বরাদ্দ</summary>
                <div className="management-settings-body">
                  {' '}
                  {form(
                    'শিক্ষক / সহকারী শ্রেণিশিক্ষক বরাদ্দ',
                    'teacher',
                    <>
                      <Choice name="sectionId" label="শ্রেণি-শাখা" items={data.sections} />
                      <Choice
                        name="staffId"
                        label="শিক্ষক"
                        items={data.staff.map((s) => ({
                          ...s,
                          name:
                            s.name + ' · ' + s.number + (s.loginLinked ? '' : ' (লগইন সংযোগ বাকি)'),
                        }))}
                      />
                      <Dates today={data.date} end={false} />
                      <label>
                        দায়িত্ব
                        <select name="role">
                          <option value="teacher">শ্রেণিশিক্ষক</option>
                          <option value="co-teacher">সহকারী শ্রেণিশিক্ষক</option>
                        </select>
                      </label>
                    </>,
                    false,
                  )}
                  <div className="operator-register__table management-settings-table">
                    <table aria-label="শিক্ষক বরাদ্দ তালিকা">
                      <thead>
                        <tr>
                          <th>শাখা</th>
                          <th>শিক্ষক</th>
                          <th>দায়িত্ব</th>
                          <th>শুরু</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.assignments.map((a) => (
                          <tr key={a.id}>
                            <td data-field="শাখা">
                              {data.sections.find((s) => s.id === a.sectionId)?.name ?? '—'}
                            </td>
                            <td data-field="শিক্ষক">
                              {data.staff.find((s) => s.id === a.staffId)?.name ?? '—'}
                            </td>
                            <td data-field="দায়িত্ব">
                              {a.role === 'teacher' ? 'শ্রেণিশিক্ষক' : 'সহকারী'}
                            </td>
                            <td data-field="শুরু">{a.from}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </details>
              <details id="school-settings-attendance" className="management-settings-group">
                <summary>হাজিরা নীতিমালা</summary>
                <div className="management-settings-body">
                  {' '}
                  <p>
                    নির্বাচিত নীতি:{' '}
                    {data.policies.find((p) => p.id === data.dailyPolicyId)?.name ??
                      (data.policies.length === 1 ? data.policies[0]?.name : 'নির্বাচন প্রয়োজন')}
                  </p>
                  {form(
                    'বিদ্যমান হাজিরা নীতি নির্বাচন',
                    'policy-select',
                    <Choice name="policyId" label="নীতি" items={data.policies} autoSelect />,
                    false,
                  )}
                  {form(
                    'নতুন দৈনিক হাজিরা নীতি তৈরি',
                    'policy',
                    <>
                      <CodeName
                        nameLabel="সংস্করণ"
                        defaults={data.policies.length === 0 ? defaults?.policy : undefined}
                      />
                      <p>উপস্থিত, অনুপস্থিত ও ছুটি — এই তিনটি দৈনিক চিহ্ন থাকবে।</p>
                    </>,
                  )}
                </div>
              </details>
              <details
                id="school-settings-finance"
                className="management-settings-group"
                onToggle={(event) => {
                  if (event.currentTarget.open) setFinanceOpened(true);
                }}
              >
                <summary>হিসাব সেটআপ</summary>
                <div className="management-settings-body">
                  {financeOpened ? <BasicFinanceSetup /> : null}
                </div>
              </details>
              <details id="school-settings-overview" className="management-settings-group">
                <summary>বর্তমান সেটআপ ও অবস্থা</summary>
                <div className="management-settings-body">
                  {' '}
                  <p>
                    শিক্ষাবর্ষ {data.years.length} · টার্ম {data.terms.length} · বিষয়{' '}
                    {data.courses.length} · শাখা {data.sections.length} · শিক্ষক বরাদ্দ{' '}
                    {data.assignments.length}
                  </p>
                  <div className="operator-register__table management-settings-table">
                    <table aria-label="শ্রেণি-শাখার বর্তমান অবস্থা">
                      <thead>
                        <tr>
                          <th>শ্রেণি-শাখা</th>
                          <th>শিক্ষাবর্ষ</th>
                          <th>শ্রেণি ম্যাপিং</th>
                          <th>ধারণক্ষমতা</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.sections.map((s) => (
                          <tr key={s.id}>
                            <td data-field="শ্রেণি-শাখা">{s.name}</td>
                            <td data-field="শিক্ষাবর্ষ">
                              {data.years.find((y) => y.id === s.yearId)?.name ?? '—'}
                            </td>
                            <td data-field="শ্রেণি ম্যাপিং">
                              {s.programId
                                ? (data.programs
                                    .find((p) => p.id === s.programId)
                                    ?.grades.find((g) => g.id === s.gradeId)?.name ??
                                  'যাচাই প্রয়োজন')
                                : 'ম্যাপিং প্রয়োজন'}
                            </td>
                            <td data-field="ধারণক্ষমতা">{s.capacity}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p>
                    ফি/ক্যাশ হিসাব:{' '}
                    {data.financeReady
                      ? 'পোস্টিং রুল ও নম্বর সিরিজ পাওয়া গেছে; হিসাব যাচাই প্রয়োজন'
                      : 'অ্যাকাউন্টিং রুল ও নম্বর সিরিজ সেটআপ প্রয়োজন'}
                    ।
                  </p>
                </div>
              </details>
            </>
          ) : null}
          {!data.canRoles && data.canSetup ? (
            <p>
              ভূমিকা ও অনুমতি পরিবর্তনের জন্য <a href="/account-security">অতিরিক্ত নিরাপত্তা</a>{' '}
              চালু করে পুনরায় লগইন করুন।
            </p>
          ) : null}
          {data.canRoles ? (
            <details id="school-settings-role-create" className="management-settings-group">
              <summary>নতুন দায়িত্ব ও Permission Preset</summary>
              <div className="management-settings-body">
                <p>
                  নতুন দায়িত্ব তৈরি করলে কারও লগইন বা অনুমতি স্বয়ংক্রিয়ভাবে বদলাবে না। নিচের অনুমতি
                  তালিকা থেকে পরে পরিবর্তন করতে পারবেন।
                </p>
                {form(
                  'নিজস্ব দায়িত্ব তৈরি',
                  'role-create',
                  <>
                    <label>
                      Role Code (custom- দিয়ে শুরু)
                      <input
                        name="code"
                        required
                        maxLength={39}
                        pattern="custom-[a-z0-9][a-z0-9-]{0,31}"
                        placeholder="custom-principal"
                      />
                    </label>
                    <label>
                      দায়িত্বের নাম
                      <input
                        name="name"
                        required
                        maxLength={160}
                        placeholder="Principal / HR Manager"
                      />
                    </label>
                    <label>
                      প্রাথমিক Permission Preset
                      <select name="preset" defaultValue="blank" required>
                        <option value="blank">ফাঁকা — নিজে নির্বাচন করব</option>
                        <option value="principal">Principal</option>
                        <option value="manager">Manager</option>
                        <option value="hr">HR</option>
                      </select>
                    </label>
                  </>,
                )}
              </div>
            </details>
          ) : null}
          {data.canRoles ? (
            <details id="school-settings-permissions" className="management-settings-group">
              <summary>কাজের অনুমতি</summary>
              <div className="management-settings-body">
                <p>
                  শুধু বিদ্যমান ভূমিকার অনুমোদিত স্কুল কার্যক্রম চালু বা বন্ধ করা যাবে। নিজের এবং
                  সেটআপ প্রশাসকের ভূমিকা পরিবর্তন করা যাবে না।
                </p>
                <label>
                  ভূমিকা
                  <select
                    value={roleId}
                    disabled={disabled}
                    onChange={(e) => {
                      setRoleId(e.target.value);
                      setPermissionQuery('');
                      setOnlyEnabledPermissions(false);
                    }}
                  >
                    <option value="">নির্বাচন করুন</option>
                    {data.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                        {r.editable ? '' : ' (সুরক্ষিত)'}
                      </option>
                    ))}
                  </select>
                </label>
                {role ? (
                  <>
                    <div className="management-permission-filters">
                      <label>
                        অনুমতি খুঁজুন
                        <input
                          type="search"
                          value={permissionQuery}
                          onChange={(event) => setPermissionQuery(event.target.value)}
                          placeholder="অনুমতির নাম বা কোড"
                          maxLength={120}
                        />
                      </label>
                      <label className="management-permission-filter-toggle">
                        <input
                          type="checkbox"
                          checked={onlyEnabledPermissions}
                          onChange={(event) => setOnlyEnabledPermissions(event.target.checked)}
                        />
                        শুধু চালু অনুমতি
                      </label>
                    </div>
                    <p role="status" className="management-permission-count">
                      {visiblePermissions.length.toLocaleString('bn-BD')}টি অনুমতি দেখানো হচ্ছে ·{' '}
                      চালু {role.permissions.length.toLocaleString('bn-BD')}
                    </p>
                    {visiblePermissions.length ? (
                      <div className="operator-register__table management-settings-table">
                        <table aria-label="ভূমিকার অনুমতি">
                          <thead>
                            <tr>
                              <th>অনুমতি</th>
                              <th>নিরাপত্তা</th>
                              <th>চালু</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visiblePermissions.map((p) => (
                              <tr key={p.key}>
                                <td data-field="অনুমতি">
                                  {p.description}
                                  <br />
                                  <code>{p.key}</code>
                                </td>
                                <td data-field="নিরাপত্তা">
                                  {p.assurance === 'aal2' ? 'উচ্চতর যাচাই' : 'সাধারণ লগইন'}
                                </td>
                                <td data-field="চালু">
                                  <input
                                    type="checkbox"
                                    aria-label={p.description}
                                    checked={role.permissions.includes(p.key)}
                                    disabled={disabled || !role.editable}
                                    onChange={(e) => {
                                      const enabled = e.target.checked;
                                      if (
                                        window.confirm(
                                          p.description +
                                            ' — ' +
                                            (enabled ? 'চালু' : 'বন্ধ') +
                                            ' করবেন?',
                                        )
                                      )
                                        send('permission', {
                                          roleId: role.id,
                                          permission: p.key,
                                          enabled,
                                          expectedEnabled: !enabled,
                                        });
                                    }}
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p role="status">এই অনুসন্ধানে কোনো অনুমতি পাওয়া যায়নি।</p>
                    )}
                  </>
                ) : null}
              </div>
            </details>
          ) : null}
        </>
      ) : null}
      <p role="status">{message}</p>
      {retry.current && !pending ? (
        <button
          type="button"
          onClick={() => {
            if (retry.current) void execute(retry.current.body);
          }}
        >
          আগের অনুরোধ পুনরায় যাচাই
        </button>
      ) : null}
    </section>
  );
}
