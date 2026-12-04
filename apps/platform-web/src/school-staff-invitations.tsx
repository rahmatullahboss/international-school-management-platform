import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';

function readText(fields: FormData, name: string): string {
  const value = fields.get(name);
  return typeof value === 'string' ? value : '';
}

interface Staff {
  id: string;
  name: string;
  email: string;
}
interface Invitation {
  id: string;
  staffId: string;
  email: string;
  role: string;
  status: string;
  delivery: string;
  expiresAt: string;
}
interface Snapshot {
  staff: Staff[];
  invitations: Invitation[];
  date?: string;
}
const roles = [
  {
    key: 'cashier',
    name: 'Cashier — ক্যাশিয়ার',
    description: 'ফি আদায়, রসিদ ও নিজের ক্যাশ কাউন্টার।',
  },
  {
    key: 'finance',
    name: 'Accountant — হিসাবরক্ষক',
    description: 'ফি, হিসাব ও অনুমোদিত আয়-ব্যয়ের কাজ।',
  },
  {
    key: 'admissions',
    name: 'Office Staff — অফিস সহকারী',
    description: 'শিক্ষার্থী নিবন্ধন ও অনুমোদিত অফিসের কাজ।',
  },
  {
    key: 'teacher',
    name: 'Teacher — শিক্ষক',
    description: 'নির্ধারিত ক্লাসের হাজিরা ও পরীক্ষার কাজ।',
  },
] as const;
const roleLabels: Record<string, string> = Object.fromEntries(
  roles.map((role) => [role.key, role.name]),
);
const statusLabels: Record<string, string> = {
  pending: 'অপেক্ষমাণ',
  accepted: 'গৃহীত',
  expired: 'মেয়াদ শেষ',
  revoked: 'বাতিল',
  sent: 'পাঠানো হয়েছে',
  failed: 'পাঠানো যায়নি',
};
class RequestFailure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
async function request(fields: Record<string, string>): Promise<Record<string, unknown>> {
  const response = await fetch('/auth/v1/native/invitations', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!response.ok)
    throw new RequestFailure(
      response.status === 401
        ? 'সেশনের মেয়াদ শেষ। আবার লগইন করুন।'
        : response.status === 429
          ? 'অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'
          : 'আমন্ত্রণের কাজটি সম্পন্ন হয়নি। অনুমতি ও কর্মচারীর অবস্থা যাচাই করুন।',
      response.status,
    );
  return await readBasicJson<Record<string, unknown>>(response);
}
export async function createInvitationStaff(body: string, key: string): Promise<string> {
  const response = await fetch('/auth/v1/school/staff', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body,
  });
  const value = await readBasicJson<{ ok?: boolean; id?: string; reason?: string }>(response);
  if (!response.ok || value.ok !== true || typeof value.id !== 'string')
    throw new RequestFailure(
      value.reason === 'conflict'
        ? 'এই কর্মচারী নম্বর বা ইমেইল আগে থেকেই আছে। বিদ্যমান কর্মী নির্বাচন করুন।'
        : 'কর্মচারী নিবন্ধন যাচাই করুন।',
      response.status,
    );
  return value.id;
}
export function SchoolStaffInvitations(): ReactElement {
  const [snapshot, setSnapshot] = useState<Snapshot>({ staff: [], invitations: [] });
  const [status, setStatus] = useState('লোড হচ্ছে…');
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const pendingCreate = useRef<{ body: string; key: string; role: string } | undefined>(undefined);
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [role, setRole] = useState<string>('cashier');
  const [selected, setSelected] = useState('');
  async function reload(): Promise<void> {
    try {
      const value = await request({ action: 'list' });
      if (!Array.isArray(value.staff) || !Array.isArray(value.invitations))
        throw new Error('Invalid response');
      setSnapshot({
        staff: value.staff as Staff[],
        invitations: value.invitations as Invitation[],
        ...(typeof value.date === 'string' ? { date: value.date } : {}),
      });
      setStatus('');
    } catch {
      setStatus('আমন্ত্রণের তালিকা পাওয়া যাচ্ছে না।');
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  async function change(fields: Record<string, string>): Promise<void> {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    try {
      const value = await request(fields);
      await reload();
      setStatus(
        value.delivery === 'failed'
          ? 'ইমেইল পাঠানো যায়নি। তালিকা থেকে আবার পাঠান।'
          : fields.action === 'revoke'
            ? 'আমন্ত্রণ বাতিল হয়েছে।'
            : 'আমন্ত্রণ পাঠানো হয়েছে।',
      );
    } catch (error) {
      await reload();
      setStatus(error instanceof Error ? error.message : 'আমন্ত্রণের কাজ ব্যর্থ।');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  async function createAndInvite(pending: {
    body: string;
    key: string;
    role: string;
  }): Promise<void> {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    pendingCreate.current = pending;
    let staffId: string | undefined;
    try {
      staffId = await createInvitationStaff(pending.body, pending.key);
      pendingCreate.current = undefined;
      setMode('existing');
      setSelected(staffId);
      setRole(pending.role);
      const value = await request({ action: 'issue', staffId, role: pending.role });
      await reload();
      setStatus(
        value.delivery === 'failed'
          ? 'কর্মচারী তৈরি হয়েছে, কিন্তু ইমেইল পাঠানো যায়নি। তালিকা থেকে আবার পাঠান।'
          : 'কর্মচারী যোগ হয়েছে এবং লগইন আমন্ত্রণ পাঠানো হয়েছে।',
      );
    } catch (error) {
      if (!staffId && error instanceof RequestFailure && error.status >= 400 && error.status < 500)
        pendingCreate.current = undefined;
      await reload();
      setStatus(
        staffId
          ? 'কর্মচারী তৈরি হয়েছে। আমন্ত্রণের অবস্থা তালিকায় যাচাই করুন; নতুন প্রোফাইল তৈরি করবেন না।'
          : error instanceof Error
            ? error.message
            : 'নিবন্ধনের ফল যাচাই করা যায়নি। একই অনুরোধ পুনরায় যাচাই করুন।',
      );
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (active.current || pendingCreate.current) return;
    const fields = new FormData(event.currentTarget);
    if (mode === 'existing') {
      void change({ action: 'issue', staffId: selected, role });
      return;
    }
    const body = JSON.stringify({
      action: 'create',
      number: readText(fields, 'number').trim(),
      name: readText(fields, 'name').trim(),
      email: readText(fields, 'email').trim(),
      joinedOn: readText(fields, 'joinedOn'),
    });
    void createAndInvite({ body, key: 'staff-invite:' + crypto.randomUUID(), role });
  }
  return (
    <section className="operator-register school-invitation-panel">
      <h1>কর্মীদের অ্যাকাউন্ট ও আমন্ত্রণ</h1>
      <p>কর্মচারীর প্রোফাইল ও লগইন আমন্ত্রণ একই জায়গা থেকে পরিচালনা করুন।</p>
      <p>
        <a href="/admin/staff">সব কর্মচারী ও চাকরির তথ্য</a>
      </p>
      <nav className="management-work-tabs" aria-label="কর্মচারীর ধরন">
        <button
          type="button"
          aria-pressed={mode === 'new'}
          disabled={busy || !!pendingCreate.current}
          onClick={() => setMode('new')}
        >
          নতুন কর্মচারী
        </button>
        <button
          type="button"
          aria-pressed={mode === 'existing'}
          disabled={busy || !!pendingCreate.current}
          onClick={() => setMode('existing')}
        >
          বিদ্যমান কর্মচারী
        </button>
      </nav>
      <form onSubmit={submit} className="school-invitation-form">
        {mode === 'new' ? (
          <>
            <label>
              কর্মচারীর নাম
              <input name="name" required maxLength={180} />
            </label>
            <label>
              কর্মচারী নম্বর
              <input
                name="number"
                required
                pattern="[A-Za-z0-9][A-Za-z0-9._-]{0,39}"
                maxLength={40}
              />
            </label>
            <label>
              ইমেইল
              <input name="email" type="email" required maxLength={254} />
            </label>
            <label>
              যোগদানের তারিখ
              <input
                name="joinedOn"
                type="date"
                key={snapshot.date ?? 'date'}
                defaultValue={snapshot.date ?? ''}
                max={snapshot.date}
                required
              />
            </label>
          </>
        ) : (
          <label>
            কর্মী
            <select
              name="staffId"
              required
              value={selected}
              onChange={(event) => setSelected(event.target.value)}
            >
              <option value="">কর্মী নির্বাচন করুন</option>
              {snapshot.staff.map((staff) => (
                <option key={staff.id} value={staff.id}>
                  {staff.name} — {staff.email}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          ভূমিকা
          <select
            name="role"
            required
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            {roles.map((item) => (
              <option key={item.key} value={item.key}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <p className="school-role-preview">
          ডিফল্ট ভূমিকা: {roles.find((item) => item.key === role)?.description} বিদ্যমান অনুমতি
          স্কুল সেটিংস অনুযায়ী প্রযোজ্য।
        </p>
        <button
          type="submit"
          disabled={busy || !!pendingCreate.current || (mode === 'existing' && !selected)}
        >
          {mode === 'new' ? 'কর্মচারী যোগ করুন ও আমন্ত্রণ পাঠান' : 'আমন্ত্রণ পাঠান'}
        </button>
      </form>
      {pendingCreate.current && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (pendingCreate.current) void createAndInvite(pendingCreate.current);
          }}
        >
          আগের নিবন্ধন পুনরায় যাচাই করুন
        </button>
      )}
      {status && <p role="status">{status}</p>}
      <div className="operator-register__table">
        <table>
          <thead>
            <tr>
              <th>ইমেইল</th>
              <th>ভূমিকা</th>
              <th>অবস্থা</th>
              <th>ডেলিভারি</th>
              <th>কার্যক্রম</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.invitations.map((invite) => (
              <tr key={invite.id}>
                <td>{invite.email}</td>
                <td>{roleLabels[invite.role] ?? invite.role}</td>
                <td>{statusLabels[invite.status] ?? invite.status}</td>
                <td>{statusLabels[invite.delivery] ?? invite.delivery}</td>
                <td>
                  {['pending', 'expired', 'revoked'].includes(invite.status) &&
                    snapshot.staff.some((staff) => staff.id === invite.staffId) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void change({
                            action: 'issue',
                            staffId: invite.staffId,
                            role: invite.role,
                          })
                        }
                      >
                        আবার পাঠান
                      </button>
                    )}
                  {invite.status === 'pending' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void change({ action: 'revoke', invitationId: invite.id })}
                    >
                      বাতিল
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!snapshot.invitations.length && <p>এখনো কোনো আমন্ত্রণ নেই।</p>}
    </section>
  );
}
