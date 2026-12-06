import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ProductionWorkspace } from './production-gateway';
import { ProductionOperatorPortal } from './production-operator-portal';

const cases = [
  ['finance', '/finance/reconciliation', 'Reconciliation', 'Reconcile bank statement line'],
  ['support', '/support/access', 'Privileged access', 'Request privileged support access'],
] as const satisfies readonly (readonly [ProductionWorkspace['role'], string, string, string])[];

describe('ProductionOperatorPortal', () => {
  it('uses the dedicated server-owned lifecycle panel for admissions applications', () => {
    const workspace: ProductionWorkspace = {
      role: 'admissions',
      path: '/admissions/applications',
      assurance: 'aal1',
      expiresAt: '2099-01-01T00:00:00.000Z',
      capabilities: [
        'admissions.application.review',
        'admissions.application.offer.issue',
        'admissions.application.offer.accept',
        'admissions.application.applicant.convert',
      ],
    };
    const markup = renderToStaticMarkup(
      <ProductionOperatorPortal workspace={workspace} pathname="/admissions/applications" />,
    );

    expect(markup).toContain('<h1>Applications</h1>');
    expect(markup).toContain('Server-owned admissions lifecycle');
    expect(markup).toContain('Applications requiring action');
    expect(markup).toContain('browser cannot submit arbitrary placement IDs');
    expect(markup).toContain('Loading admissions lifecycle');
    expect(markup).not.toContain('Record application review</button>');
  });

  it.each(cases)('keeps %s production work task-led', (role, path, heading, command) => {
    const workspace: ProductionWorkspace = {
      role,
      path,
      assurance: 'aal2',
      expiresAt: '2099-01-01T00:00:00.000Z',
      capabilities:
        role === 'finance' ? ['finance.reconciliation.write'] : ['support.break-glass.request'],
    };
    const markup = renderToStaticMarkup(
      <ProductionOperatorPortal workspace={workspace} pathname={path} />,
    );

    expect(markup).toContain(role === 'finance' ? 'management-shell' : 'operator-entry');
    expect(markup).not.toContain('Ozzyl International Demo School');
    expect(markup).toContain(`<h1>${heading}</h1>`);
    expect(markup).toContain(command);
    expect(markup).toContain('Authority and data source');
    expect(markup).toContain('Server-owned workflow connected');
    expect(markup).toContain('data-secondary-context="true"');
    expect(markup).toContain('Access &amp; security');
    expect(markup).not.toContain('Capabilities for this signed-in account');
    expect(markup).not.toContain('authenticated production QA');
    expect(markup).not.toContain('Database-authorized production surface');
  });

  it.each([
    ['admissions', '/admissions/interviews', ['admissions.interview.manage'], 'Interview schedule'],
    ['finance', '/finance/invoices', ['finance.invoice.read'], 'Invoice register'],
    ['finance', '/finance/cashier', ['finance.cash-session.manage'], 'Cashier session register'],
  ] as const)(
    'renders authoritative production read route %s %s without pilot rows',
    (role, path, capabilities, registerTitle) => {
      const workspace: ProductionWorkspace = {
        role,
        path,
        assurance: 'aal1',
        expiresAt: '2099-01-01T00:00:00.000Z',
        capabilities,
      };
      const markup = renderToStaticMarkup(
        <ProductionOperatorPortal workspace={workspace} pathname={path} />,
      );

      expect(markup).toContain(registerTitle);
      expect(markup).toContain('Loading authoritative records');
      expect(markup).toContain('Search loaded records');
      expect(markup).toContain('Refresh records');
      expect(markup).toContain('No verified records loaded');
      expect(markup).toContain('Server-owned workflow connected');
      expect(markup).toContain('never falls back to pilot rows');
      expect(markup).not.toContain('Rahman family · Aya Rahman');
      expect(markup).not.toContain('INV-2026-0842');
      expect(markup).not.toContain('RCPT-2026-0631');
    },
  );

  it.each([
    ['admissions', '/admissions/enquiries', ['admissions.enquiry.read'], 'Enquiry register'],
    ['support', '/support/tenants', ['platform.tenant.select'], 'Tenant scope register'],
    [
      'support',
      '/support/health',
      ['platform.deployment-health.read', 'support.diagnostics.read'],
      'Deployment health register',
    ],
  ] as const)(
    'keeps pending production read route %s %s fail closed without pilot rows',
    (role, path, capabilities, registerTitle) => {
      const workspace: ProductionWorkspace = {
        role,
        path,
        assurance: 'aal1',
        expiresAt: '2099-01-01T00:00:00.000Z',
        capabilities,
      };
      const markup = renderToStaticMarkup(
        <ProductionOperatorPortal workspace={workspace} pathname={path} />,
      );

      expect(markup).toContain(registerTitle);
      expect(markup).toContain('Authority and data source');
      expect(markup).toContain('Authoritative read service pending');
      expect(markup).not.toContain('Search loaded records');
      expect(markup).toContain('browser never substitutes pilot rows');
      expect(markup).not.toContain('Rahman family · Aya Rahman');
      expect(markup).not.toContain('Ozzyl International Demo School</td>');
      expect(markup).not.toContain('84 ms');
    },
  );

  it('fails closed when the signed-in production role lacks a route grant', () => {
    const workspace: ProductionWorkspace = {
      role: 'support',
      path: '/support/health',
      assurance: 'aal1',
      expiresAt: '2099-01-01T00:00:00.000Z',
      capabilities: ['platform.tenant.select'],
    };
    const markup = renderToStaticMarkup(
      <ProductionOperatorPortal workspace={workspace} pathname="/support/health" />,
    );

    expect(markup).toContain('Action not granted');
    expect(markup).toContain('Missing platform.deployment-health.read, support.diagnostics.read');
    expect(markup).not.toContain('84 ms');
  });
});
