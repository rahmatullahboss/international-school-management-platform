import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProductionBasicPortal, isBasicProductionPath } from './production-basic-portal';
import type { ProductionWorkspace } from './production-gateway';
describe('Daily attendance production route', () => {
  it('routes the signed teacher to the basic daily register without pilot rows', () => {
    const teacher: ProductionWorkspace = {
      role: 'teacher',
      path: '/teacher',
      assurance: 'aal1',
      expiresAt: '2099-01-01T00:00:00Z',
      capabilities: ['attendance.take'],
    };
    expect(isBasicProductionPath(teacher, '/teacher/attendance')).toBe(true);
    const html = renderToStaticMarkup(
      <ProductionBasicPortal path="/teacher/attendance" workspace={teacher} />,
    );
    expect(html).toContain('দৈনিক হাজিরা');
    expect(html).not.toContain('Samira Noor');
    expect(isBasicProductionPath(teacher, '/teacher/classes')).toBe(false);
    expect(isBasicProductionPath(teacher, '/admin/academics')).toBe(false);
  });
});
