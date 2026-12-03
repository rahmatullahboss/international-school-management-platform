import { describe, expect, it, vi } from 'vitest';

import {
  handleProductionOperatorRouteReadRequest,
  type ProductionOperatorRouteReadBindings,
} from './production-operator-route-read-api.js';

const sessionId = '96000000-0000-4000-8000-000000000001';
const environment: ProductionOperatorRouteReadBindings = {
  APP_ENV: 'production',
  DATABASE_URL: 'postgresql://runtime.example.invalid/neondb',
  AUTH_SESSION_SECRET: ['test', 'session', 'secret', 'placeholder', 'value'].join('-'),
  AUTH_SESSION_REGISTRY_SOURCE: 'database',
  AUTH_PERMISSION_SOURCE: 'database',
};

const activeSession = {
  ok: true as const,
  context: {
    sessionId,
    principalId: '96000000-0000-4000-8000-000000000002',
    membershipId: '96000000-0000-4000-8000-000000000003',
    tenantId: '96000000-0000-4000-8000-000000000004',
    campusId: '96000000-0000-4000-8000-000000000005',
    roleIds: ['96000000-0000-4000-8000-000000000006'],
    assurance: 'aal1' as const,
    expiresAt: '2026-10-07T00:00:00.000Z',
  },
};

const interviewRead = {
  schemaVersion: 1 as const,
  role: 'admissions' as const,
  route: '/admissions/interviews' as const,
  items: [],
};

const invoiceRead = {
  schemaVersion: 1 as const,
  role: 'finance' as const,
  route: '/finance/invoices' as const,
  items: [],
};

function request(route = '/admissions/interviews', method = 'GET'): Request {
  return new Request(
    `https://web.example.com/auth/v1/operator/route-read?route=${encodeURIComponent(route)}`,
    { method },
  );
}

function dependencies(options?: {
  role?: 'admin' | 'admissions' | 'finance' | 'support';
  result?: typeof interviewRead | typeof invoiceRead | undefined;
  session?: typeof activeSession | { ok: false; status: 401; code: string; message: string };
}) {
  const role = options?.role ?? 'admissions';
  return {
    resolveSession: vi.fn().mockResolvedValue(options?.session ?? activeSession),
    resolveWorkspaceRole: vi.fn().mockResolvedValue(role),
    resolveRouteRead: vi
      .fn()
      .mockResolvedValue(options?.result ?? (role === 'finance' ? invoiceRead : interviewRead)),
  };
}

describe('production operator route read API', () => {
  it('is production-only and ignores unrelated paths', async () => {
    const deps = dependencies();
    await expect(
      handleProductionOperatorRouteReadRequest(
        request(),
        { ...environment, APP_ENV: 'staging' },
        deps,
      ),
    ).resolves.toBeUndefined();
    await expect(
      handleProductionOperatorRouteReadRequest(
        new Request('https://web.example.com/health'),
        environment,
        deps,
      ),
    ).resolves.toBeUndefined();
    expect(deps.resolveSession).not.toHaveBeenCalled();
  });

  it('requires GET and exactly one allowlisted route', async () => {
    const deps = dependencies();
    const methodResponse = await handleProductionOperatorRouteReadRequest(
      request('/admissions/interviews', 'POST'),
      environment,
      deps,
    );
    expect(methodResponse?.status).toBe(405);
    expect(methodResponse?.headers.get('cache-control')).toBe('no-store');

    const invalidResponse = await handleProductionOperatorRouteReadRequest(
      request('/admissions/enquiries'),
      environment,
      deps,
    );
    expect(invalidResponse?.status).toBe(400);

    const duplicateResponse = await handleProductionOperatorRouteReadRequest(
      new Request(
        'https://web.example.com/auth/v1/operator/route-read?route=%2Ffinance%2Finvoices&route=%2Ffinance%2Fcashier',
      ),
      environment,
      deps,
    );
    expect(duplicateResponse?.status).toBe(400);
    expect(deps.resolveSession).not.toHaveBeenCalled();
  });

  it('fails closed when durable production configuration is incomplete', async () => {
    const deps = dependencies();
    const unconfigured = { ...environment };
    delete unconfigured.DATABASE_URL;
    const response = await handleProductionOperatorRouteReadRequest(request(), unconfigured, deps);
    expect(response?.status).toBe(503);
    expect(deps.resolveSession).not.toHaveBeenCalled();
  });

  it('returns the server-owned admissions route read', async () => {
    const deps = dependencies();
    const response = await handleProductionOperatorRouteReadRequest(request(), environment, deps);
    expect(response?.status).toBe(200);
    expect(response?.headers.get('cache-control')).toBe('no-store');
    await expect(response?.json()).resolves.toEqual(interviewRead);
    expect(deps.resolveRouteRead).toHaveBeenCalledWith(
      environment.DATABASE_URL,
      sessionId,
      '/admissions/interviews',
    );
  });

  it('requires the current workspace role to match the requested route', async () => {
    const deps = dependencies({ role: 'finance' });
    const response = await handleProductionOperatorRouteReadRequest(request(), environment, deps);
    expect(response?.status).toBe(403);
    expect(deps.resolveRouteRead).not.toHaveBeenCalled();
  });

  it('preserves session denial without touching database route reads', async () => {
    const deps = dependencies({
      session: {
        ok: false,
        status: 401,
        code: 'browser_session_revoked',
        message: 'The browser session is no longer active.',
      },
    });
    const response = await handleProductionOperatorRouteReadRequest(request(), environment, deps);
    expect(response?.status).toBe(401);
    expect(deps.resolveWorkspaceRole).not.toHaveBeenCalled();
    expect(deps.resolveRouteRead).not.toHaveBeenCalled();
  });

  it('denies missing database responses and sanitizes storage failures', async () => {
    const missing = {
      ...dependencies(),
      resolveRouteRead: vi.fn().mockResolvedValue(undefined),
    };
    const denied = await handleProductionOperatorRouteReadRequest(request(), environment, missing);
    expect(denied?.status).toBe(403);

    const failed = {
      ...dependencies(),
      resolveRouteRead: vi.fn().mockRejectedValue(new Error('database-internal-detail')),
    };
    const unavailable = await handleProductionOperatorRouteReadRequest(
      request(),
      environment,
      failed,
    );
    expect(unavailable?.status).toBe(503);
    expect(JSON.stringify(await unavailable?.json())).not.toContain('database-internal-detail');
  });
});
