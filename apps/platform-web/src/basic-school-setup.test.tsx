import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { BasicSchoolSetup } from './basic-school-setup';
describe('School setup UI', () => {
  it('renders a fail-closed settings workspace before server authorization', () => {
    const html = renderToStaticMarkup(<BasicSchoolSetup />);
    expect(html).toContain('স্কুল সেটিংস');
    expect(html).not.toContain('নতুন শিক্ষাবর্ষ');
    expect(html).not.toContain('কাজের অনুমতি');
  });
});
