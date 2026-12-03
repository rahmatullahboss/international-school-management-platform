import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProductionOperatorPortal } from './production-operator-portal';
import type { ProductionWorkspace } from './production-gateway';
describe('Basic V1 fee demand route', () => {
  it('reuses the invoice route and honors capability grants', () => {
    const workspace: ProductionWorkspace = {
      role: 'finance',
      path: '/finance',
      assurance: 'aal1',
      expiresAt: '2099-01-01T00:00:00.000Z',
      capabilities: ['finance.invoice.read', 'billing.fee.write', 'billing.invoice.write'],
    };
    expect(
      renderToStaticMarkup(
        <ProductionOperatorPortal workspace={workspace} pathname="/finance/invoices" />,
      ),
    ).toContain('ফি সেটআপ ও দাবি তৈরি');
    expect(
      renderToStaticMarkup(
        <ProductionOperatorPortal
          workspace={{ ...workspace, capabilities: ['finance.invoice.read'] }}
          pathname="/finance/invoices"
        />,
      ),
    ).not.toContain('ফি সেটআপ ও দাবি তৈরি');
  });
});
