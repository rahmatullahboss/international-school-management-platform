import { ManagementReadStatus } from './management-read-status';
import { readBasicJson } from './basic-json';
import { BasicStaffAccess } from './basic-staff-access';
import { useConfirmDialog } from './confirm-dialog';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
const endpoint = '/auth/v1/school/staff';
type State = {
  ok: true;
  date: string;
  staff: {
    id: string;
    name: string;
    number: string;
    email: string;
    status: string;
    joinedOn: string;
    linked: boolean;
    version: number;
    roleId?: string | null;
    loginStatus?: string;
  }[];
  identities: { id: string; email: string; role: string }[];
};
export function BasicStaff({
  assurance = 'aal2',
  canManageRoles = false,
}: {
  assurance?: 'aal1' | 'aal2';
  canManageRoles?: boolean;
}): ReactElement {
  const [staffQuery, setStaffQuery] = useState('');
  const [staffStatus, setStaffStatus] = useState('');
  const [data, setData] = useState<State>();
  const [selected, setSelected] = useState('');
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const editFormRef = useRef<HTMLFormElement>(null);
  const editOpenerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) editFormRef.current?.focus();
  }, [selected]);
  const current = data?.staff.find((s) => s.id === selected);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ body: string; key: string } | undefined>(undefined);
  const active = useRef(false);
  useEffect(() => {
    const c = new AbortController();
    setLoading(true);
    setReadError('');
    void fetch(endpoint, { credentials: 'include', cache: 'no-store', signal: c.signal })
      .then(async (r) => {
        const v = await readBasicJson<State>(r);
        if (!r.ok || !v.ok) throw Error('কর্মচারীর তালিকা পাওয়া যায়নি। অনুমতি যাচাই করুন।');
        if (!c.signal.aborted) setData(v);
      })
      .catch((e: unknown) => {
        if (!c.signal.aborted) {
          setData(undefined);
          setReadError(e instanceof Error ? e.message : 'তথ্য পাওয়া যায়নি।');
        }
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [revision]);
  async function save(body: string) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    const key = pending.current?.key ?? 'staff:' + crypto.randomUUID();
    pending.current = { body, key };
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
        pending.current = undefined;
        setError('সংরক্ষণ সফল।');
        setRevision((x) => x + 1);
      } else {
        if (r.status >= 400 && r.status < 500) pending.current = undefined;
        setError(
          v.reason === 'cashier-close-required'
            ? 'প্রথমে কর্মচারীর খোলা ক্যাশ কাউন্টার বন্ধ করুন।'
            : v.reason === 'linked-email-review'
              ? 'সংযুক্ত লগইনের ইমেইল আলাদাভাবে অনুমোদিত প্রক্রিয়ায় পরিবর্তন করুন।'
              : v.reason === 'revision-conflict'
                ? 'তথ্য পরিবর্তিত হয়েছে বা চাকরি শেষ হয়েছে। রিফ্রেশ করুন।'
                : 'সংরক্ষণ হয়নি। তথ্য ও অনুমতি যাচাই করুন।',
        );
      }
    } catch {
      setError('আগের অনুরোধ পুনরায় যাচাই করুন।');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  function submitReactivation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      assurance !== 'aal2' ||
      !canManageRoles ||
      loading ||
      busy ||
      pending.current ||
      !current?.linked ||
      current.status !== 'active' ||
      current.loginStatus !== 'suspended'
    )
      return;
    const reason = new FormData(event.currentTarget).get('reason');
    if (typeof reason !== 'string' || reason.trim().length < 3) return;
    const body = JSON.stringify({
      action: 'reactivate-login',
      staffId: current.id,
      version: current.version,
      reason: reason.trim(),
    });
    void confirm({
      title: 'লগইন পুনরায় চালু করবেন?',
      message: 'স্থগিত কর্মচারীর লগইন পুনরায় চালু করবেন? আগের সেশন ফিরবে না।',
    }).then((ok) => {
      if (ok) void save(body);
    });
  }
  function submit(e: FormEvent<HTMLFormElement>, action: string) {
    e.preventDefault();
    if (loading || pending.current || (action !== 'create' && assurance !== 'aal2')) return;
    const values = Object.fromEntries(new FormData(e.currentTarget));
    if (action === 'link') {
      const body = JSON.stringify({ action, ...values });
      void confirm({
        title: 'অ্যাকাউন্ট যুক্ত করবেন?',
        message: 'অনুমোদিত অ্যাকাউন্টটি এই কর্মচারীর সঙ্গে যুক্ত করবেন?',
      }).then((ok) => {
        if (ok) void save(body);
      });
      return;
    }
    if (action === 'update') {
      if (!current) return;
      const body = JSON.stringify({
        action,
        staffId: current.id,
        version: current.version,
        ...values,
      });
      void confirm({
        title: 'কর্মচারীর তথ্য পরিবর্তন',
        message:
          'কর্মচারীর তথ্য পরিবর্তন করবেন? স্থগিত বা চাকরি শেষ করলে সংশ্লিষ্ট স্কুলের লগইন বন্ধ হবে।',
        tone: 'danger',
      }).then((ok) => {
        if (ok) void save(body);
      });
      return;
    }
    void save(JSON.stringify({ action, ...values }));
  }
  const visibleStaff =
    data?.staff.filter(
      (s) =>
        (!staffQuery.trim() ||
          [s.name, s.number, s.email].some((v) =>
            v
              .normalize('NFKC')
              .toLocaleLowerCase()
              .includes(staffQuery.normalize('NFKC').trim().toLocaleLowerCase()),
          )) &&
        (!staffStatus || s.status === staffStatus),
    ) ?? [];
  return (
    <section className="operator-register" aria-label="শিক্ষক ও কর্মচারী">
      <div className="management-module-header">
        <div>
          <h2>শিক্ষক ও কর্মচারী</h2>
          <p className="management-module-subtitle">
            নতুন কর্মচারীর প্রোফাইল তৈরি করুন। পরিচয় প্রদানকারীর অনুমোদিত, একই স্কুলের অ্যাকাউন্ট
            আলাদাভাবে সংযুক্ত করুন। এতে নতুন লগইন বা ভূমিকা তৈরি হয় না।
          </p>
        </div>
        <a className="management-module-link-btn" href="/admin/invitations">
          কর্মচারী যোগ ও লগইন আমন্ত্রণ
        </a>
      </div>
      {assurance === 'aal1' && (
        <p>
          লগইন সংযোগ, সংশোধন ও চাকরির অবস্থা পরিবর্তনের জন্য{' '}
          <a href="/account-security">অতিরিক্ত নিরাপত্তা চালু করুন</a>।
        </p>
      )}
      <button
        type="button"
        disabled={loading || busy || !!pending.current}
        onClick={() => setRevision((x) => x + 1)}
      >
        রিফ্রেশ
      </button>
      <ManagementReadStatus
        loading={loading}
        error={readError}
        onRetry={loading || busy || !!pending.current ? undefined : () => setRevision((x) => x + 1)}
      />
      {data ? (
        <>
          {!loading && !readError ? (
            <dl className="management-finance-summary" aria-label="লোড করা কর্মচারীর সারাংশ">
              <div>
                <dt>লোড করা কর্মচারী</dt>
                <dd>{data.staff.length}</dd>
              </div>
              <div data-tone="positive">
                <dt>সক্রিয় কর্মচারী</dt>
                <dd>{data.staff.filter((staff) => staff.status === 'active').length}</dd>
              </div>
              <div data-tone="attention">
                <dt>ছুটিতে কর্মচারী</dt>
                <dd>{data.staff.filter((staff) => staff.status === 'on-leave').length}</dd>
              </div>
            </dl>
          ) : null}
          <div className="management-student-actions management-filter-toolbar">
            <label>
              নাম, কর্মচারী নম্বর বা ইমেইল
              <input
                type="search"
                value={staffQuery}
                onChange={(e) => setStaffQuery(e.target.value)}
              />
            </label>
            <label>
              চাকরির অবস্থা
              <select value={staffStatus} onChange={(e) => setStaffStatus(e.target.value)}>
                <option value="">সব</option>
                <option value="active">সক্রিয়</option>
                <option value="on-leave">ছুটিতে</option>
                <option value="suspended">স্থগিত</option>
                <option value="ended">চাকরি শেষ</option>
              </select>
            </label>
          </div>
          <details>
            <summary>+ নতুন কর্মচারী</summary>{' '}
            <form onSubmit={(e) => submit(e, 'create')}>
              <fieldset disabled={loading || busy || !!pending.current}>
                <legend>নতুন কর্মচারী</legend>
                <label>
                  কর্মচারী নম্বর
                  <input name="number" required maxLength={40} />
                </label>
                <label>
                  নাম
                  <input name="name" required maxLength={180} />
                </label>
                <label>
                  অফিস ইমেইল
                  <input name="email" type="email" required maxLength={254} />
                </label>
                <label>
                  যোগদানের তারিখ
                  <input
                    name="joinedOn"
                    type="date"
                    defaultValue={data.date}
                    max={data.date}
                    required
                  />
                </label>
                <button type="submit">কর্মচারী নিবন্ধন</button>
              </fieldset>
            </form>
          </details>
          {assurance === 'aal2' && (
            <details>
              <summary>লগইন সংযোগ</summary>{' '}
              <form onSubmit={(e) => submit(e, 'link')}>
                <fieldset
                  disabled={loading || busy || !!pending.current || !data.identities.length}
                >
                  <legend>অনুমোদিত লগইন সংযোগ</legend>
                  <label>
                    কর্মচারী
                    <select name="staffId" required>
                      <option value="">নির্বাচন করুন</option>
                      {data.staff
                        .filter((s) => !s.linked && s.status === 'active')
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} · {s.email}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    বিদ্যমান পরিচয়
                    <select name="accountId" required>
                      <option value="">নির্বাচন করুন</option>
                      {data.identities.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.email} · {i.role}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit">সংযোগ করুন</button>
                </fieldset>
              </form>
            </details>
          )}
          <p role="status">
            {visibleStaff.length
              ? visibleStaff.length.toLocaleString('bn-BD') + ' জন কর্মচারী পাওয়া গেছে'
              : 'কোনো কর্মচারী পাওয়া যায়নি।'}
          </p>
          {visibleStaff.length ? (
            <div
              className="operator-register__table management-student-list"
              role="region"
              aria-label="কর্মচারী তালিকা"
              tabIndex={0}
            >
              {' '}
              <table aria-label="কর্মচারী তালিকা">
                <thead>
                  <tr>
                    <th>নম্বর</th>
                    <th>নাম</th>
                    <th>ইমেইল</th>
                    <th>অবস্থা</th>
                    <th>লগইন</th>
                    <th>পরিবর্তন</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleStaff.map((s) => (
                    <tr key={s.id}>
                      <td data-field="নম্বর">{s.number}</td>
                      <td data-field="নাম">{s.name}</td>
                      <td data-field="ইমেইল">{s.email}</td>
                      <td data-field="অবস্থা">
                        {{
                          active: 'সক্রিয়',
                          'on-leave': 'ছুটিতে',
                          suspended: 'স্থগিত',
                          ended: 'চাকরি শেষ',
                        }[s.status] ?? s.status}
                      </td>
                      <td data-field="লগইন">{s.linked ? 'সংযুক্ত' : 'সংযোগ বাকি'}</td>
                      <td data-field="কাজ">
                        <button
                          type="button"
                          disabled={
                            assurance !== 'aal2' ||
                            loading ||
                            busy ||
                            !!pending.current ||
                            s.status === 'ended'
                          }
                          onClick={(event) => {
                            editOpenerRef.current = event.currentTarget;
                            setSelected(s.id);
                          }}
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
          {assurance === 'aal2' && current && current.status !== 'ended' ? (
            <form
              ref={editFormRef}
              tabIndex={-1}
              aria-label="কর্মচারী সংশোধন"
              key={current.id + ':' + current.version}
              onSubmit={(e) => submit(e, 'update')}
            >
              <fieldset disabled={loading || busy || !!pending.current}>
                <legend>কর্মচারী সংশোধন — {current.number}</legend>
                <label>
                  নাম
                  <input name="name" defaultValue={current.name} required maxLength={180} />
                </label>
                <label>
                  অফিস ইমেইল
                  <input
                    name="email"
                    type="email"
                    defaultValue={current.email}
                    readOnly={current.linked}
                    required
                    maxLength={254}
                  />
                </label>
                <label>
                  চাকরির অবস্থা
                  <select name="status" defaultValue={current.status}>
                    <option value="active">সক্রিয়</option>
                    <option value="on-leave">ছুটিতে</option>
                    <option value="suspended">স্থগিত</option>
                    <option value="ended">চাকরি শেষ</option>
                  </select>
                </label>
                <label>
                  পরিবর্তনের কারণ
                  <input name="reason" required minLength={3} maxLength={500} />
                </label>
                <p>স্থগিত কর্মচারীকে সক্রিয় করলেও লগইন স্বয়ংক্রিয়ভাবে চালু হবে না।</p>
                <button type="submit">পরিবর্তন সংরক্ষণ</button>
                <button
                  type="button"
                  onClick={() => {
                    setSelected('');
                    editOpenerRef.current?.focus();
                  }}
                >
                  বন্ধ করুন
                </button>
              </fieldset>
            </form>
          ) : null}
          {assurance === 'aal2' &&
          canManageRoles &&
          current?.linked &&
          current.status === 'active' &&
          current.loginStatus === 'suspended' ? (
            <form
              key={'reactivate:' + current.id + ':' + current.version}
              onSubmit={submitReactivation}
            >
              <fieldset disabled={loading || busy || !!pending.current}>
                <legend>স্থগিত লগইন পুনরায় চালু — {current.number}</legend>
                <p>কর্মচারীর প্রোফাইল সক্রিয় থাকলেও লগইন আলাদাভাবে অনুমোদন করতে হবে।</p>
                <label>
                  অনুমোদনের কারণ
                  <input name="reason" minLength={3} maxLength={500} required />
                </label>
                <button type="submit">লগইন পুনরায় চালু</button>
              </fieldset>
            </form>
          ) : null}
          {assurance === 'aal2' &&
          canManageRoles &&
          current?.linked &&
          current.roleId &&
          current.status === 'active' ? (
            <BasicStaffAccess
              key={current.id + ':' + current.version}
              staff={current}
              disabled={loading || busy || !!pending.current}
              onMutation={(payload) => void save(JSON.stringify(payload))}
            />
          ) : null}
        </>
      ) : null}
      <p role="status">{error}</p>
      {pending.current && !busy ? (
        <button
          type="button"
          onClick={() => {
            if (pending.current) void save(pending.current.body);
          }}
        >
          আগের অনুরোধ যাচাই
        </button>
      ) : null}
      {confirmDialog}
    </section>
  );
}
