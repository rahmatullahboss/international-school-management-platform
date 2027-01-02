import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rootMocks = vi.hoisted(() => {
  const render = vi.fn();
  return {
    render,
    createRoot: vi.fn(() => ({ render })),
  };
});

vi.mock('react-dom/client', () => ({ createRoot: rootMocks.createRoot }));

import {
  isProductionWebHost,
  mountProductionGate,
  pathBelongsToWorkspace,
  PRODUCTION_WEB_HOST,
  resolveProductionWorkspace,
  startLoginReadinessCheck,
  type ProductionWorkspace,
} from './production-gateway.js';

const workspace: ProductionWorkspace = {
  role: 'admin',
  path: '/admin',
  assurance: 'aal2',
  expiresAt: '2026-08-20T08:00:00Z',
  capabilities: ['sis.people.read'],
};

function stubWindow(hostname: string): void {
  vi.stubGlobal('window', { location: { hostname } });
}

function stubRoot(root: unknown = {}): void {
  vi.stubGlobal('document', {
    getElementById(id: string) {
      return id === 'root' ? root : null;
    },
  });
}

function renderedHtml(): string {
  const element = rootMocks.render.mock.calls.at(-1)?.[0] as ReactElement | undefined;
  if (element === undefined) throw new Error('expected production gate render');
  return renderToStaticMarkup(element);
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  rootMocks.createRoot.mockClear();
  rootMocks.render.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('production host and workspace path boundaries', () => {
  it('recognizes the canonical and legacy production hostnames, not demo or lookalike hosts', () => {
    stubWindow(PRODUCTION_WEB_HOST);
    expect(isProductionWebHost()).toBe(true);

    stubWindow('school.ozzyl.com');
    expect(isProductionWebHost()).toBe(true);

    stubWindow('international-school-platform-web-production.rahmatullahzisan.workers.dev');
    expect(isProductionWebHost()).toBe(true);

    stubWindow('school.ozzyl.com.example.org');
    expect(isProductionWebHost()).toBe(false);

    stubWindow('localhost');
    expect(isProductionWebHost()).toBe(false);

    stubWindow('international-school-platform-web-staging.rahmatullahzisan.workers.dev');
    expect(isProductionWebHost()).toBe(false);
  });

  it('allows only the exact authorized workspace path or its descendants', () => {
    expect(pathBelongsToWorkspace('/admin', '/admin')).toBe(true);
    expect(pathBelongsToWorkspace('/admin/academics', '/admin')).toBe(true);
    expect(pathBelongsToWorkspace('/administrator', '/admin')).toBe(false);
    expect(pathBelongsToWorkspace('/teacher', '/admin')).toBe(false);
  });
});

describe('production workspace resolution', () => {
  it('requests the current database-owned workspace without browser caching', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(jsonResponse({ schemaVersion: 1, workspace })));
    vi.stubGlobal('fetch', fetchMock);

    await expect(resolveProductionWorkspace()).resolves.toEqual({ state: 'current', workspace });
    expect(fetchMock).toHaveBeenCalledWith('/auth/v1/workspace', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
  });

  it('maps an unauthenticated response to the anonymous state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 401 }))),
    );
    await expect(resolveProductionWorkspace()).resolves.toEqual({ state: 'anonymous' });
  });

  it('fails closed for server errors and network failures', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 503 }))),
    );
    await expect(resolveProductionWorkspace()).resolves.toEqual({ state: 'unavailable' });

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('network unavailable'))),
    );
    await expect(resolveProductionWorkspace()).resolves.toEqual({ state: 'unavailable' });
  });

  it.each([
    ['missing object', null],
    ['wrong schema', { schemaVersion: 2, workspace }],
    ['missing workspace', { schemaVersion: 1 }],
    ['unknown role', { schemaVersion: 1, workspace: { ...workspace, role: 'owner' } }],
    ['relative path', { schemaVersion: 1, workspace: { ...workspace, path: 'admin' } }],
    ['invalid assurance', { schemaVersion: 1, workspace: { ...workspace, assurance: 'aal3' } }],
    ['invalid expiry', { schemaVersion: 1, workspace: { ...workspace, expiresAt: 'not-a-date' } }],
    [
      'non-array capabilities',
      { schemaVersion: 1, workspace: { ...workspace, capabilities: 'sis.people.read' } },
    ],
    [
      'non-string capability',
      { schemaVersion: 1, workspace: { ...workspace, capabilities: ['sis.people.read', 7] } },
    ],
  ] as const)('fails closed for %s workspace payloads', async (_label, payload) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse(payload))),
    );
    await expect(resolveProductionWorkspace()).resolves.toEqual({ state: 'unavailable' });
  });

  it('accepts every published production persona role', async () => {
    for (const role of [
      'admin',
      'teacher',
      'guardian',
      'student',
      'admissions',
      'finance',
      'support',
      'staff',
    ] as const) {
      const scopedWorkspace: ProductionWorkspace = { ...workspace, role, path: `/${role}` };
      vi.stubGlobal(
        'fetch',
        vi.fn(() =>
          Promise.resolve(jsonResponse({ schemaVersion: 1, workspace: scopedWorkspace })),
        ),
      );
      await expect(resolveProductionWorkspace()).resolves.toEqual({
        state: 'current',
        workspace: scopedWorkspace,
      });
    }
  });
});

describe('production gate rendering', () => {
  it('renders the reviewed sign-in action for anonymous users', () => {
    stubRoot();
    mountProductionGate('anonymous');

    expect(rootMocks.createRoot).toHaveBeenCalledOnce();
    const html = renderedHtml();
    expect(html).toContain('এগিয়ে যেতে লগইন করুন');
    expect(html).toContain('লগইন সংযোগ যাচাই হচ্ছে');
    expect(html).toContain('বাং / EN');
    expect(html).not.toContain('href="/auth/v1/login');
  });

  it('renders a fail-closed unavailable state without a sign-in or workspace link', () => {
    stubRoot();
    mountProductionGate('unavailable');

    const html = renderedHtml();
    expect(html).toContain('লগইন সেবা এখনো চালু হয়নি');
    expect(html).toContain('লগইন সাময়িকভাবে বন্ধ রয়েছে');
    expect(html).not.toContain('Sign in with school account');
    expect(html).not.toContain('আমার অনুমোদিত ওয়ার্কস্পেস খুলুন');
  });

  it('renders denied access with a route back to the authorized workspace', () => {
    stubRoot();
    mountProductionGate('denied', workspace);

    const html = renderedHtml();
    expect(html).toContain('এই অ্যাকাউন্ট দিয়ে উক্ত ওয়ার্কস্পেস খোলা যাবে না');
    expect(html).toContain('নির্ধারিত ভূমিকা অনুযায়ী নিয়ন্ত্রিত');
    expect(html).toContain('href="/admin"');
    expect(html).toContain('আমার অনুমোদিত ওয়ার্কস্পেস খুলুন');
  });

  it('does not invent an authorized-workspace link when denied context has none', () => {
    stubRoot();
    mountProductionGate('denied');
    expect(renderedHtml()).not.toContain('Open my authorized workspace');
  });

  it('fails clearly when the application root is missing', () => {
    vi.stubGlobal('document', { getElementById: () => null });
    expect(() => mountProductionGate('anonymous')).toThrow('Root element not found');
  });
});

describe('login readiness deadline', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps native signup available after the 10-second deadline once ready', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ schemaVersion: 1, ready: true })),
    );
    const result = vi.fn();
    const cleanup = startLoginReadinessCheck(result);
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toHaveBeenCalledExactlyOnceWith('native');
    await vi.advanceTimersByTimeAsync(15000);
    expect(result).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it('never calls an external SSO login/readiness route when native login is unavailable', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ schemaVersion: 1, ready: false }));
    vi.stubGlobal('fetch', fetchMock);
    const result = vi.fn();
    const cleanup = startLoginReadinessCheck(result);
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toHaveBeenCalledExactlyOnceWith('unavailable');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/auth/v1/native/readiness');
    cleanup();
  });

  it('fails closed only if the request is still pending at the deadline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const result = vi.fn();
    const cleanup = startLoginReadinessCheck(result);
    await vi.advanceTimersByTimeAsync(10000);
    expect(result).toHaveBeenCalledExactlyOnceWith('unavailable');
    cleanup();
  });

  it('ignores a cancelled request when a new readiness check starts', async () => {
    let resolve!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((done) => {
            resolve = done;
          }),
      ),
    );
    const result = vi.fn();
    const cleanup = startLoginReadinessCheck(result);
    cleanup();
    resolve(jsonResponse({ schemaVersion: 1, ready: true }));
    await vi.advanceTimersByTimeAsync(15000);
    expect(result).not.toHaveBeenCalled();
  });
});
