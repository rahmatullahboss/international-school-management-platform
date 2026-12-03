import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProductionOperatorPortal } from './production-operator-portal';
import type { ProductionWorkspace } from './production-gateway';

describe('production office student route', () => {
  const workspace: ProductionWorkspace = {
    role: 'admissions',
    path: '/admissions',
    assurance: 'aal1',
    expiresAt: '2099-01-01T00:00:00.000Z',
    capabilities: ['sis.office.register'],
  };
  it('exposes the Bangla registration and search form on the actual operator route', () => {
    const html = renderToStaticMarkup(
      <ProductionOperatorPortal workspace={workspace} pathname="/admissions/students" />,
    );
    expect(html).toContain('শিক্ষার্থী নিবন্ধন');
    expect(html).toContain('শিক্ষার্থী তালিকা');
    expect(html).toContain('name="studentNumber"');
    expect(html).toContain('name="sectionId"');
    expect(html).toContain('name="roll"');
    expect(html).toContain('name="phone"');
  });
  it('does not render the registration form without the current database capability', () => {
    const html = renderToStaticMarkup(
      <ProductionOperatorPortal
        workspace={{ ...workspace, capabilities: [] }}
        pathname="/admissions/students"
      />,
    );
    expect(html).toContain('শিক্ষার্থী নিবন্ধনের অনুমতি নেই।');
    expect(html).not.toContain('name="studentNumber"');
  });
});
