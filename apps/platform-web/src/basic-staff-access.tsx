import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { readBasicJson } from './basic-json';

const setupEndpoint = '/auth/v1/school/setup';

interface StaffAccessRow {
  readonly id: string;
  readonly number: string;
  readonly name: string;
  readonly status: string;
  readonly loginStatus?: string;
  readonly linked: boolean;
  readonly roleId?: string | null;
  readonly version: number;
}

interface RoleReadback {
  readonly ok: true;
  readonly canRoles: boolean;
  readonly singleCampus: boolean;
  readonly roles: readonly {
    readonly id: string;
    readonly key: string;
    readonly name: string;
    readonly editable: boolean;
    readonly permissions: readonly string[];
  }[];
  readonly permissions: readonly {
    readonly key: string;
    readonly description: string;
    readonly assurance: string;
  }[];
}

type Mutation = Record<string, string | number | boolean>;

const ORDINARY_ROLE_KEYS = new Set(['teacher', 'admissions', 'finance', 'cashier']);
// This is a presentation filter only. The database independently checks every grant.
const PERSONAL_PERMISSION_KEYS = new Set([
  'sis.office.register',
  'attendance.take',
  'attendance.daily.approve',
  'academics.exam.manage',
  'academics.exam.approve',
  'academics.exam.question.write',
  'academics.marks.write',
  'academics.marks.approve',
  'hr.attendance.manage',
  'hr.attendance.correct',
  'hr.salary.write',
  'hr.salary.approve',
  'billing.expense.write',
  'billing.expense.approve',
  'billing.fee.write',
  'billing.invoice.write',
  'billing.invoice.post',
  'billing.account.write',
  'billing.opening-balance.write',
  'billing.payment.verify',
  'billing.allocation.write',
  'cashier.session.open',
  'cashier.session.close',
  'billing.refund.request',
  'billing.refund.approve',
  'billing.refund.settle',
]);

export function BasicStaffAccess({
  staff,
  disabled,
  onMutation,
}: {
  readonly staff: StaffAccessRow;
  readonly disabled: boolean;
  readonly onMutation: (body: Mutation) => void;
}): ReactElement {
  const [readback, setReadback] = useState<RoleReadback>();
  const [readError, setReadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [roleId, setRoleId] = useState('');
  const [roleReason, setRoleReason] = useState('');
  const [permission, setPermission] = useState('');
  const [permissionReason, setPermissionReason] = useState('');
  const [reactivationReason, setReactivationReason] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReadError('');
    void fetch(setupEndpoint, {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const value = await readBasicJson<RoleReadback>(response);
        if (!response.ok || !value.ok || !value.canRoles || !value.singleCampus)
          throw Error('ভূমিকা পরিবর্তনের জন্য অনুমোদিত স্কুল সেটিংস পাওয়া যায়নি।');
        if (!controller.signal.aborted) setReadback(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setReadback(undefined);
          setReadError('ভূমিকা ও অনুমতির তথ্য পাওয়া যায়নি। রিফ্রেশ করুন।');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [revision, staff.id, staff.version]);

  const currentRole = readback?.roles.find((role) => role.id === staff.roleId);
  const selectableRoles =
    readback?.roles.filter(
      (role) =>
        ORDINARY_ROLE_KEYS.has(role.key) || /^custom-[a-z0-9][a-z0-9-]{0,31}$/u.test(role.key),
    ) ?? [];
  const managedPermissions =
    readback?.permissions.filter((item) => PERSONAL_PERMISSION_KEYS.has(item.key)) ?? [];
  const chosenPermission = managedPermissions.find((item) => item.key === permission);
  const currentlyEnabled = currentRole?.permissions.includes(permission) ?? false;
  const blocked =
    loading || disabled || staff.status !== 'active' || !staff.roleId || !currentRole || !readback;

  function assignRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || !roleId || roleId === staff.roleId || roleReason.trim().length < 3) return;
    if (!window.confirm('এই কর্মচারীর ভূমিকা পরিবর্তন করবেন? পুরোনো লগইন সেশন বন্ধ হবে।')) return;
    onMutation({
      action: 'assign-role',
      staffId: staff.id,
      version: staff.version,
      expectedRoleId: staff.roleId,
      roleId,
      reason: roleReason.trim(),
    });
  }

  function setPersonalPermission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || !chosenPermission || permissionReason.trim().length < 3) return;
    const enabled = !currentlyEnabled;
    if (
      !window.confirm(
        chosenPermission.description +
          ' — শুধু এই কর্মচারীর অনুমতি ' +
          (enabled ? 'চালু' : 'বন্ধ') +
          ' করবেন? লগইন সেশন বন্ধ হবে।',
      )
    )
      return;
    onMutation({
      action: 'personal-permission',
      staffId: staff.id,
      version: staff.version,
      expectedRoleId: staff.roleId,
      permission: chosenPermission.key,
      enabled,
      expectedEnabled: currentlyEnabled,
      reason: permissionReason.trim(),
    });
  }

  function reactivateLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      blocked ||
      staff.status !== 'active' ||
      staff.loginStatus !== 'suspended' ||
      reactivationReason.trim().length < 3
    )
      return;
    if (!window.confirm('এই কর্মচারীর লগইন আবার চালু করবেন? আগের সেশন ফিরবে না।')) return;
    onMutation({
      action: 'reactivate-login',
      staffId: staff.id,
      version: staff.version,
      reason: reactivationReason.trim(),
    });
  }

  return (
    <section className="management-settings-group" aria-label="কর্মচারীর ভূমিকা ও ব্যক্তিগত অনুমতি">
      <h3>ভূমিকা ও ব্যক্তিগত অনুমতি — {staff.name}</h3>
      <p>
        বর্তমান ভূমিকা: {currentRole?.name ?? 'সঠিক ভূমিকা পাওয়া যায়নি'}। প্রতিটি পরিবর্তনে নতুন
        লগইন প্রয়োজন।
      </p>
      {currentRole?.key.startsWith('personal-') ? (
        <p>
          ব্যক্তিগত অনুমতি একটি snapshot; মূল Role-এ পরবর্তী পরিবর্তন এখানে স্বয়ংক্রিয়ভাবে আসবে না।
          সাধারণ Role পুনরায় assign করলে তার বর্তমান অনুমতিগুলো ফিরবে।
        </p>
      ) : null}
      <button
        type="button"
        disabled={loading || disabled}
        onClick={() => setRevision((value) => value + 1)}
      >
        ভূমিকা ও অনুমতি রিফ্রেশ
      </button>
      {loading ? <p role="status">অনুমতি যাচাই হচ্ছে…</p> : null}
      {readError ? <p role="alert">{readError}</p> : null}
      {readback && staff.roleId && !currentRole ? (
        <p role="alert">বর্তমান ভূমিকা যাচাই হয়নি। কোনো পরিবর্তন পাঠানো যাবে না।</p>
      ) : null}
      {readback && currentRole ? (
        <>
          <form onSubmit={assignRole}>
            <fieldset disabled={blocked}>
              <legend>ভূমিকা পরিবর্তন / Shared Role-এ ফিরে যান</legend>
              <label>
                নতুন ভূমিকা
                <select value={roleId} required onChange={(event) => setRoleId(event.target.value)}>
                  <option value="">নির্বাচন করুন</option>
                  {selectableRoles
                    .filter((role) => role.id !== staff.roleId)
                    .map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                পরিবর্তনের কারণ
                <input
                  value={roleReason}
                  onChange={(event) => setRoleReason(event.target.value)}
                  required
                  minLength={3}
                  maxLength={500}
                />
              </label>
              <button type="submit" disabled={!roleId || roleReason.trim().length < 3}>
                ভূমিকা পরিবর্তন
              </button>
            </fieldset>
          </form>
          <form onSubmit={setPersonalPermission}>
            <fieldset disabled={blocked}>
              <legend>শুধু এই কর্মচারীর অনুমতি</legend>
              <label>
                কাজের অনুমতি
                <select
                  value={permission}
                  required
                  onChange={(event) => setPermission(event.target.value)}
                >
                  <option value="">নির্বাচন করুন</option>
                  {managedPermissions.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.description} ({item.key})
                    </option>
                  ))}
                </select>
              </label>
              {chosenPermission ? (
                <p>
                  বর্তমান অবস্থা: {currentlyEnabled ? 'চালু' : 'বন্ধ'}। পরিবর্তন করলে আলাদা
                  ব্যক্তিগত snapshot তৈরি/আপডেট হবে।
                </p>
              ) : null}
              <label>
                পরিবর্তনের কারণ
                <input
                  value={permissionReason}
                  onChange={(event) => setPermissionReason(event.target.value)}
                  required
                  minLength={3}
                  maxLength={500}
                />
              </label>
              <button
                type="submit"
                disabled={!chosenPermission || permissionReason.trim().length < 3}
              >
                {currentlyEnabled ? 'অনুমতি বন্ধ করুন' : 'অনুমতি চালু করুন'}
              </button>
            </fieldset>
          </form>
        </>
      ) : null}
      {staff.status === 'active' && staff.loginStatus === 'suspended' ? (
        <form onSubmit={reactivateLogin}>
          <fieldset disabled={blocked}>
            <legend>স্থগিত লগইন পুনরায় চালু</legend>
            <label>
              অনুমোদনের কারণ
              <input
                value={reactivationReason}
                onChange={(event) => setReactivationReason(event.target.value)}
                minLength={3}
                maxLength={500}
                required
              />
            </label>
            <button type="submit" disabled={reactivationReason.trim().length < 3}>
              লগইন পুনরায় চালু
            </button>
          </fieldset>
        </form>
      ) : null}
    </section>
  );
}
