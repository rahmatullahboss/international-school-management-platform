import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInvitationStaff, SchoolStaffInvitations } from './school-staff-invitations';

afterEach(() => vi.unstubAllGlobals());
describe('unified staff invitation form', () => {
  it('reuses the canonical staff endpoint with a stable retry idempotency key', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, id: 'fixture-staff' })));
    vi.stubGlobal('fetch', fetcher);
    const body = JSON.stringify({
      action: 'create',
      number: 'CASH01',
      name: 'Fixture cashier',
      email: 'fixture@example.test',
      joinedOn: '2026-12-03',
    });
    expect(await createInvitationStaff(body, 'staff-invite:fixture')).toBe('fixture-staff');
    expect(fetcher).toHaveBeenCalledWith(
      '/auth/v1/school/staff',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body,
        headers: { 'content-type': 'application/json', 'idempotency-key': 'staff-invite:fixture' },
      }),
    );
  });
  it('rejects conflicting or malformed creation instead of issuing an invitation', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: false, reason: 'conflict' }), { status: 409 }),
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }))),
    );
    await expect(createInvitationStaff('{}', 'fixture')).rejects.toThrow(
      'বিদ্যমান কর্মী নির্বাচন করুন',
    );
    await expect(createInvitationStaff('{}', 'fixture')).rejects.toThrow();
  });
  it('shows cashier, existing staff and integrated invitation workflow', () => {
    const html = renderToStaticMarkup(<SchoolStaffInvitations />);
    expect(html).toContain('Cashier');
    expect(html).toContain('বিদ্যমান কর্মচারী');
    expect(html).toContain('কর্মচারী যোগ করুন ও আমন্ত্রণ পাঠান');
  });
});
