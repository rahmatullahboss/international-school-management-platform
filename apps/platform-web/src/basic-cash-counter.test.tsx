import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { takaToMinor } from './basic-cash-counter';
import { ProductionOperatorPortal } from './production-operator-portal';
import type { ProductionWorkspace } from './production-gateway';
describe('Basic V1 cash counter', () => {
  it('converts BDT without floating point or rounding', () => {
    expect(takaToMinor('400')).toBe('40000');
    expect(takaToMinor('0.01')).toBe('1');
    expect(takaToMinor('1000.10')).toBe('100010');
    for (const value of ['-1', '1.001', '1e3', 'NaN', '', '10000000000'])
      expect(takaToMinor(value)).toBeUndefined();
  });
  it('renders cash collection on the existing production cashier route only with the capability', () => {
    const workspace: ProductionWorkspace = {
      role: 'finance',
      path: '/finance',
      assurance: 'aal1',
      expiresAt: '2099-01-01T00:00:00.000Z',
      capabilities: [
        'finance.cash-session.manage',
        'billing.payment.verify',
        'billing.allocation.write',
      ],
    };
    const allowed = renderToStaticMarkup(
      <ProductionOperatorPortal workspace={workspace} pathname="/finance/cashier" />,
    );
    expect(allowed).toContain('নগদ ফি আদায়');
    expect(allowed).toContain('রশিদ পুনর্মুদ্রণ');
    const denied = renderToStaticMarkup(
      <ProductionOperatorPortal
        workspace={{ ...workspace, capabilities: ['finance.cash-session.manage'] }}
        pathname="/finance/cashier"
      />,
    );
    expect(denied).not.toContain('নগদ ফি আদায়');
  });
});
