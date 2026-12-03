import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { expect, it } from 'vitest';

it('renders the built public site and keeps login fail-closed and role-scoped', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const host = 'international-school-platform-web-production.rahmatullahzisan.workers.dev';
    const origin = 'https://' + host;
    const dist = 'apps/platform-web/dist';
    let readiness = false;
    let workspaceReads = 0;
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== host) return route.abort();
      if (url.pathname === '/auth/v1/workspace') {
        workspaceReads++;
        return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      }
      if (url.pathname === '/auth/v1/readiness')
        return route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({
            schemaVersion: 1,
            state: readiness ? 'provider-test-ready' : 'incomplete',
            loginEnabled: readiness,
            missingConfiguration: readiness ? [] : ['provider-metadata'],
          }),
        });
      if (/^\/assets\/[A-Za-z0-9._-]+$/.test(url.pathname))
        return route.fulfill({
          contentType: url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
          body: readFileSync(dist + url.pathname),
        });
      if (['/', '/login', '/app', '/admin'].includes(url.pathname))
        return route.fulfill({
          contentType: 'text/html',
          body: readFileSync(dist + '/index.html'),
        });
      return route.fulfill({ status: 404, body: '' });
    });
    for (const width of [320, 360, 390, 768, 1366, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(origin + '/?utm_source=fixture');
      await page.getByRole('heading', { name: 'এক প্ল্যাটফর্মে পুরো স্কুল পরিচালনা।' }).waitFor();
      expect(await page.locator('.sm-nav-demo').isVisible()).toBe(true);
      const metrics = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth,
      }));
      expect(metrics.width, 'landing ' + width).toBeLessThanOrEqual(metrics.viewport + 1);
      await page.getByRole('button', { name: 'EN', exact: true }).click();
      await page.getByRole('heading', { name: 'Run your entire school, beautifully.' }).waitFor();
      expect(await page.locator('.sm-site').getAttribute('lang')).toBe('en');
    }
    expect(workspaceReads).toBe(0);
    await page.getByRole('link', { name: 'School login', exact: false }).first().click();
    await page.getByText('School sign-in is not available yet.').waitFor();
    expect(await page.locator('a[href^="/auth/v1/login"]').count()).toBe(0);
    readiness = true;
    await page.getByRole('button', { name: 'Check again' }).click();
    await page.getByRole('link', { name: 'Sign in with school account' }).waitFor();
    expect(
      await page.getByRole('link', { name: 'Sign in with school account' }).getAttribute('href'),
    ).toBe('/auth/v1/login?returnTo=%2Fapp');
    await page.goto(origin + '/admin');
    await page.getByRole('heading', { name: 'Sign in to continue' }).waitFor();
    expect(await page.locator('.sm-site').count()).toBe(0);
    expect(workspaceReads).toBeGreaterThan(1);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 30000);
