// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { BasicStaffAccess } from './basic-staff-access';

const teacher = {
  id: 'staff-qa',
  number: 'T01',
  name: 'QA Teacher',
  status: 'active',
  loginStatus: 'active',
  linked: true,
  roleId: 'teacher-role',
  version: 3,
};
const readback = {
  ok: true,
  canRoles: true,
  singleCampus: true,
  roles: [
    {
      id: 'teacher-role',
      key: 'teacher',
      name: 'Teacher',
      editable: true,
      permissions: ['attendance.take'],
    },
    {
      id: 'cashier-role',
      key: 'cashier',
      name: 'Cashier',
      editable: true,
      permissions: ['billing.payment.verify'],
    },
    {
      id: 'custom-manager',
      key: 'custom-manager',
      name: 'Manager',
      editable: true,
      permissions: ['hr.attendance.manage'],
    },
    {
      id: 'personal-other',
      key: 'personal-other',
      name: 'Private other',
      editable: false,
      permissions: ['attendance.take'],
    },
    {
      id: 'admin-role',
      key: 'admin',
      name: 'Admin',
      editable: false,
      permissions: ['school.basic.roles.manage'],
    },
  ],
  permissions: [
    { key: 'attendance.take', description: 'Take attendance', assurance: 'aal1' },
    { key: 'hr.attendance.manage', description: 'Staff attendance', assurance: 'aal1' },
    { key: 'school.basic.roles.manage', description: 'Manage roles', assurance: 'aal2' },
  ],
};
let root: Root;
let host: HTMLDivElement;
const onMutation = vi.fn((_body: Record<string, string | number | boolean>) => {
  void _body;
});
async function settle() {
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
async function render(node: ReactElement) {
  await act(async () => {
    root.render(node);
    await settle();
  });
}
function formFor(label: string): HTMLFormElement {
  const button = Array.from(host.querySelectorAll('button')).find(
    (item) => item.textContent?.trim() === label,
  );
  if (!button) throw Error('Button not found: ' + label);
  const form = button.closest('form');
  if (!form) throw Error('Missing form');
  return form;
}
async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  });
}
async function typeIn(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
  });
}
async function submit(form: HTMLFormElement) {
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(Response.json(readback))),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  onMutation.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('staff role and individual permission UI', () => {
  it('shows only staff roles and allowed ordinary permissions, not admin or private peers', async () => {
    await render(<BasicStaffAccess staff={teacher} disabled={false} onMutation={onMutation} />);
    expect(host.textContent).toContain('Teacher');
    expect(host.textContent).toContain('Manager');
    expect(host.textContent).not.toContain('Private other');
    const assignment = formFor('ভূমিকা পরিবর্তন');
    const values = Array.from(assignment.querySelectorAll('option')).map((o) => o.value);
    expect(values).toContain('cashier-role');
    expect(values).toContain('custom-manager');
    expect(values).not.toContain('admin-role');
    expect(values).not.toContain('personal-other');
    const personal = formFor('অনুমতি চালু করুন');
    const permissionOptions = Array.from(personal.querySelectorAll('option')).map((o) => o.value);
    expect(permissionOptions).toContain('attendance.take');
    expect(permissionOptions).not.toContain('school.basic.roles.manage');
    expect(onMutation).not.toHaveBeenCalled();
  });
  it('uses exact role ID, version, previous role and explicit reason on reassignment', async () => {
    await render(<BasicStaffAccess staff={teacher} disabled={false} onMutation={onMutation} />);
    const form = formFor('ভূমিকা পরিবর্তন');
    const select = form.querySelector('select');
    const input = form.querySelector('input');
    if (!select || !input) throw Error('Missing role form controls');
    await choose(select, 'custom-manager');
    await typeIn(input, 'Approved change');
    await submit(form);
    expect(onMutation).toHaveBeenCalledWith({
      action: 'assign-role',
      staffId: 'staff-qa',
      version: 3,
      expectedRoleId: 'teacher-role',
      roleId: 'custom-manager',
      reason: 'Approved change',
    });
  });
  it('submits a personal grant with the exact current false state and audit reason', async () => {
    await render(<BasicStaffAccess staff={teacher} disabled={false} onMutation={onMutation} />);
    const form = formFor('অনুমতি চালু করুন');
    const select = form.querySelector('select');
    const input = form.querySelector('input');
    if (!select || !input) throw Error('Missing personal permission form');
    await choose(select, 'hr.attendance.manage');
    await typeIn(input, 'Approved individual HR scope');
    await submit(form);
    expect(onMutation).toHaveBeenCalledWith({
      action: 'personal-permission',
      staffId: 'staff-qa',
      version: 3,
      expectedRoleId: 'teacher-role',
      permission: 'hr.attendance.manage',
      enabled: true,
      expectedEnabled: false,
      reason: 'Approved individual HR scope',
    });
  });
  it('submits a personal revoke using the authoritative role grant state', async () => {
    await render(<BasicStaffAccess staff={teacher} disabled={false} onMutation={onMutation} />);
    const form = formFor('অনুমতি চালু করুন');
    const select = form.querySelector('select');
    const input = form.querySelector('input');
    if (!select || !input) throw Error('Missing personal permission form');
    await choose(select, 'attendance.take');
    await typeIn(input, 'Approved individual restriction');
    await submit(form);
    expect(onMutation).toHaveBeenCalledWith({
      action: 'personal-permission',
      staffId: 'staff-qa',
      version: 3,
      expectedRoleId: 'teacher-role',
      permission: 'attendance.take',
      enabled: false,
      expectedEnabled: true,
      reason: 'Approved individual restriction',
    });
  });
  it('keeps mutation controls locked on a denied setup read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(Response.json({ ok: false, reason: 'permission-denied' }, { status: 403 })),
      ),
    );
    await render(<BasicStaffAccess staff={teacher} disabled={false} onMutation={onMutation} />);
    expect(host.textContent).toContain('ভূমিকা ও অনুমতির তথ্য পাওয়া যায়নি');
    expect(host.querySelector('form')).toBeNull();
    expect(onMutation).not.toHaveBeenCalled();
  });
});
