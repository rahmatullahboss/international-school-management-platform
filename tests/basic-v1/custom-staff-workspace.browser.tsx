import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { expect, it } from 'vitest';

// Built-SPA acceptance against synthetic IAM workspace answers; no production accounts or data.
it('opens a least-privilege staff workspace and denies cross-scope pages in mobile and desktop browsers', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    const host = 'school.ozzyl.com';
    const failures: string[] = [];
    const calls: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== host) return route.abort();
      calls.push(url.pathname);
      const json = (body: unknown) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(body),
        });
      if (url.pathname === '/auth/v1/workspace')
        return json({
          schemaVersion: 1,
          workspace: {
            role: 'staff',
            path: '/staff',
            assurance: 'aal1',
            expiresAt: '2099-01-01T00:00:00Z',
            capabilities: ['attendance.take'],
          },
        });
      if (url.pathname === '/auth/v1/school/branding')
        return json({ ok: true, school: 'Synthetic School', campus: 'QA', logoJpeg: null });
      if (url.pathname === '/auth/v1/attendance/daily')
        return json({
          ok: true,
          date: '2026-12-04',
          canTake: true,
          canApprove: false,
          sections: [],
        });
      if (url.pathname === '/auth/v1/school/management-read')
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, reason: 'permission-denied' }),
        });
      if (/^\/assets\/[A-Za-z0-9._-]+$/u.test(url.pathname))
        return route.fulfill({
          status: 200,
          contentType: url.pathname.endsWith('.js') ? 'text/javascript' : 'text/css',
          body: readFileSync('apps/platform-web/dist' + url.pathname),
        });
      if (
        url.pathname === '/staff' ||
        url.pathname.startsWith('/staff/') ||
        url.pathname === '/admin'
      )
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: readFileSync('apps/platform-web/dist/index.html', 'utf8'),
        });
      return route.fulfill({ status: 404, body: 'not found' });
    });

    await page.goto('https://' + host + '/staff');
    await page.getByRole('heading', { name: 'স্কুল কার্যক্রম' }).waitFor();
    expect(await page.locator('a[href="/staff/attendance"]').count()).toBeGreaterThan(0);
    expect(await page.locator('a[href="/staff/fees"]').count()).toBe(0);
    expect(await page.locator('a[href="/admin/settings"]').count()).toBe(0);
    expect(await page.locator('a[href="/admin/staff"]').count()).toBe(0);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    );
    expect(mobileOverflow).toBe(false);

    await page.goto('https://' + host + '/staff/fees');
    await page.getByRole('alert').getByText('এই কাজের অনুমতি নেই।').waitFor();
    expect(await page.getByRole('button', { name: 'ফি অনুমোদন' }).count()).toBe(0);
    expect(calls).not.toContain('/auth/v1/finance/fees');

    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('https://' + host + '/staff');
    await page.getByRole('heading', { name: 'স্কুল কার্যক্রম' }).waitFor();
    expect(await page.locator('a[href="/staff/attendance"]').count()).toBeGreaterThan(0);
    expect(await page.locator('a[href="/admin/settings"]').count()).toBe(0);

    await page.goto('https://' + host + '/admin');
    await page.getByText('This account cannot open that workspace').waitFor();
    expect(await page.locator('a[href="/staff"]').count()).toBeGreaterThan(0);
    expect(await page.locator('a[href="/admin/staff"]').count()).toBe(0);
    expect(failures).toEqual([]);
  } finally {
    await browser.close();
  }
}, 30000);
