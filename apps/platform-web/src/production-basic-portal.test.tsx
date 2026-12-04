import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { ProductionBasicPortal, isBasicProductionPath } from './production-basic-portal';
import { specialistManagementLinks } from './management-shell';
import type { ProductionWorkspace } from './production-gateway';
const workspace = (
  role: ProductionWorkspace['role'],
  capabilities: string[],
  assurance: 'aal1' | 'aal2' = 'aal2',
): ProductionWorkspace => ({
  role,
  path: '/' + role,
  capabilities,
  assurance,
  expiresAt: '2099-01-01T00:00:00Z',
});
describe('Production Basic V1 role navigation', () => {
  it('makes independent fee and refund review reachable without cashier permission', () => {
    const admin = workspace('admin', ['billing.invoice.post', 'billing.refund.approve']);
    const home = renderToStaticMarkup(<ProductionBasicPortal workspace={admin} path="/admin" />);
    expect(home).toContain('/admin/fees');
    expect(home).toContain('/admin/refunds');
    expect(home).not.toContain('/admin/students');
    expect(home).not.toContain('Amina Chowdhury');
    const fee = renderToStaticMarkup(
      <ProductionBasicPortal workspace={admin} path="/admin/fees" />,
    );
    expect(fee).toContain('ফি');
    expect(fee).not.toContain('কাউন্টার খুলুন');
    const refunds = renderToStaticMarkup(
      <ProductionBasicPortal workspace={admin} path="/admin/refunds" />,
    );
    expect(refunds).toContain('রিফান্ড অনুমোদন');
  });
  it('exposes an explicit cash-counter route only to owners with payment permission', () => {
    const owner = workspace('admin', ['billing.payment.verify'], 'aal1');
    const noCash = workspace('admin', ['school.basic.setup'], 'aal1');
    const teacher = workspace('teacher', ['attendance.take'], 'aal1');
    expect(
      renderToStaticMarkup(<ProductionBasicPortal workspace={owner} path="/admin" />),
    ).toContain('/admin/cashier');
    expect(
      renderToStaticMarkup(<ProductionBasicPortal workspace={noCash} path="/admin" />),
    ).not.toContain('/admin/cashier');
    expect(isBasicProductionPath(teacher, '/admin/cashier')).toBe(false);
    expect(
      renderToStaticMarkup(<ProductionBasicPortal workspace={noCash} path="/admin/cashier" />),
    ).toContain('এই কাজের অনুমতি নেই।');
  });
  it('exposes teacher attendance and question entry and denies unauthorized paths', () => {
    const teacher = workspace(
      'teacher',
      ['attendance.take', 'academics.exam.question.write'],
      'aal1',
    );
    expect(isBasicProductionPath(teacher, '/teacher/attendance')).toBe(true);
    expect(isBasicProductionPath(teacher, '/admin/settings')).toBe(false);
    const home = renderToStaticMarkup(
      <ProductionBasicPortal workspace={teacher} path="/teacher" />,
    );
    expect(home).toContain('/teacher/attendance');
    expect(home).toContain('/teacher/exams');
    expect(home).not.toContain('Nusrat Rahman');
    const denied = renderToStaticMarkup(
      <ProductionBasicPortal workspace={teacher} path="/admin/settings" />,
    );
    expect(denied).toContain('এই কাজের অনুমতি নেই।');
    expect(denied).not.toContain('স্কুলের লোগো');
  });
  it('makes examination preparation available to authorized admissions staff', () => {
    const office = workspace('admissions', ['academics.exam.manage'], 'aal1');
    expect(isBasicProductionPath(office, '/admissions/exams')).toBe(true);
    const html = renderToStaticMarkup(
      <ProductionBasicPortal workspace={office} path="/admissions/exams" />,
    );
    expect(html).toContain('/admissions/exams');
    expect(html).not.toContain('এই কাজের অনুমতি নেই।');
  });
});

describe('canonical custom staff workspace', () => {
  it('offers only capabilities granted by IAM; never aliases a custom role to admin', () => {
    const custom = workspace('staff', ['attendance.take', 'hr.attendance.manage'], 'aal1');
    const home = renderToStaticMarkup(<ProductionBasicPortal workspace={custom} path="/staff" />);
    expect(home).toContain('/staff/attendance');
    expect(home).toContain('/staff/staff-attendance');
    expect(home).not.toContain('/staff/fees');
    expect(home).not.toContain('/admin/settings');
    expect(home).not.toContain('/admin/staff');
    expect(isBasicProductionPath(custom, '/staff')).toBe(true);
    expect(isBasicProductionPath(custom, '/admin')).toBe(false);
    const denied = renderToStaticMarkup(
      <ProductionBasicPortal workspace={custom} path="/staff/fees" />,
    );
    expect(denied).toContain('এই কাজের অনুমতি নেই।');
    expect(denied).not.toContain('ফি দাবি অনুমোদন');
  });
  it('allows an individually granted cashier workspace without exposing finance approval or setup', () => {
    const cashier = workspace('staff', ['billing.payment.verify']);
    const home = renderToStaticMarkup(<ProductionBasicPortal workspace={cashier} path="/staff" />);
    expect(home).toContain('/staff/cashier');
    expect(home).not.toContain('/staff/expenses');
    expect(home).not.toContain('/admin/settings');
  });
});

describe('specialist navigation across Basic and operator routes', () => {
  it('keeps cashier and fee navigation reachable from finance expense and staff attendance', () => {
    const w = workspace('finance', [
      'billing.payment.verify',
      'billing.expense.write',
      'hr.attendance.manage',
    ]);
    for (const path of ['/finance/expenses', '/finance/staff-attendance']) {
      const html = renderToStaticMarkup(<ProductionBasicPortal workspace={w} path={path} />);
      expect(html).toContain('/finance/cashier');
      expect(html).toContain('/finance/expenses');
      expect(html).toContain('/finance/staff-attendance');
      expect(html).not.toContain('/finance/reconciliation');
    }
  });
});

describe('least privilege cashier navigation', () => {
  it('shows the canonical cash counter without exposing expenses, salary or role setup', () => {
    const grants = [
      'billing.payment.verify',
      'billing.allocation.write',
      'cashier.session.open',
      'cashier.session.close',
    ];
    const cashier = workspace('finance', grants, 'aal1');
    expect(specialistManagementLinks('finance', grants).map((link) => link.href)).toEqual([
      '/finance/cashier',
    ]);
    expect(
      renderToStaticMarkup(<ProductionBasicPortal workspace={cashier} path="/finance/expenses" />),
    ).toContain('এই কাজের অনুমতি নেই।');
    expect(isBasicProductionPath(cashier, '/admin/settings')).toBe(false);
  });
});
