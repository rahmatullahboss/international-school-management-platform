import { describe, expect, it } from 'vitest';
import {
  evaluateReadiness,
  inspectProductionReadiness,
  PRODUCTION_WEB_ORIGIN,
} from '../scripts/verify-production-pilot-readiness.mjs';

const readyState = { schemaVersion: 1, state: 'ready', missingConfiguration: [] };
const base = {
  '/': '<!doctype html><html><body>School Management</body></html>',
  '/auth/v1/runtime-projection-worker/readiness': readyState,
  '/auth/v1/native/readiness': { schemaVersion: 1, ready: true },
  '/auth/v1/workspace': { __httpStatus: 401 },
  '/auth/v1/operator/route-read': { __httpStatus: 401 },
};

async function inspectWith(data: Record<string, unknown>, requested: string[] = []) {
  return inspectProductionReadiness({
    fetchImpl: (url: string) => {
      requested.push(url);
      const key = new URL(url).pathname;
      const value = data[key];
      return Promise.resolve(
        value === undefined
          ? new Response('not found', { status: 404 })
          : typeof value === 'string'
            ? new Response(value, { headers: { 'content-type': 'text/html; charset=utf-8' } })
            : typeof value === 'object' &&
                value !== null &&
                '__httpStatus' in value &&
                typeof value.__httpStatus === 'number'
              ? new Response(null, { status: value.__httpStatus })
              : Response.json(value),
      );
    },
    now: () => new Date('2026-12-04T04:00:00.000Z'),
  });
}

describe('production read-only readiness over private API service binding', () => {
  it('checks only the custom-domain Web proxy and never exposes an API workers.dev dependency', async () => {
    const urls: string[] = [];
    const report = await inspectWith(base, urls);
    expect(urls).toEqual([
      PRODUCTION_WEB_ORIGIN + '/',
      PRODUCTION_WEB_ORIGIN + '/auth/v1/native/readiness',
      PRODUCTION_WEB_ORIGIN + '/auth/v1/runtime-projection-worker/readiness',
      PRODUCTION_WEB_ORIGIN + '/auth/v1/workspace',
      PRODUCTION_WEB_ORIGIN + '/auth/v1/operator/route-read?route=%2Ffinance%2Finvoices',
    ]);
    expect(urls.every((url) => new URL(url).hostname === 'school.ozzyl.com')).toBe(true);
    expect(report.results).not.toHaveProperty('mobileAuth');
    expect(report.results).not.toHaveProperty('webNativeAuthProxy');
  });

  it('recognizes native transport without opening the private API URL or OIDC login', async () => {
    const report = await inspectWith(base);
    expect(report.configurationReady).toBe(true);
    expect(report.authTransport).toBe('native');
    expect(report.nativeTransportReady).toBe(true);
    expect(report.results.webLanding).toEqual({ httpStatus: 200, status: 'ok' });
    expect(report.results.nativeAuth).toEqual({
      httpStatus: 200,
      ready: true,
      shapeVerified: true,
    });
    expect(report.productionAdmission).toBe('NOT_VERIFIED');
    expect(report.anonymousAccessDenied).toBe(true);
    expect(report.results.anonymousWorkspace).toEqual({ httpStatus: 401, denied: true });
    expect(report.results.anonymousFinanceRegister).toEqual({ httpStatus: 401, denied: true });
    expect(report.required).toContain(
      'verified recovery or owner-signed backup-risk waiver (not evidence of recoverability)',
    );
    expect(report.required).toContain(
      'verified owner-only pilot audience restriction and tenant isolation',
    );
    expect(report.checkedAt).toBe('2026-12-04T04:00:00.000Z');
  });

  it('does not trust legacy external OIDC readiness instead of native passwords', async () => {
    const report = await inspectWith({
      ...base,
      '/auth/v1/readiness': {
        schemaVersion: 1,
        state: 'provider-test-ready',
        missingConfiguration: [],
      },
      '/auth/v1/native/readiness': { schemaVersion: 1, ready: false },
    });
    expect(report.configurationReady).toBe(false);
    expect(report.authTransport).toBe('unready');
    expect(report.results).not.toHaveProperty('browserAuth');
  });

  it('fails closed when the custom-domain API proxy is not yet active', async () => {
    const report = await inspectWith({ ...base, '/auth/v1/native/readiness': undefined });
    expect(report.configurationReady).toBe(false);
    expect(report.results.nativeAuth).toEqual({ httpStatus: 404, status: 'FAIL' });
  });

  it('fails closed if the only public landing is not HTML', async () => {
    const report = await inspectWith({ ...base, '/': { html: 'not a school landing' } });
    expect(report.results.webLanding).toEqual({ httpStatus: 200, status: 'INVALID_RESPONSE' });
    expect(report.configurationReady).toBe(false);
  });

  it('does not echo malformed readiness response bodies or potential secrets', async () => {
    const report = await inspectWith({
      ...base,
      '/auth/v1/native/readiness': { schemaVersion: 1, ready: 'true', secret: 'DO_NOT_COPY' },
    });
    expect(report.nativeTransportReady).toBe(false);
    expect(report.configurationReady).toBe(false);
    expect(JSON.stringify(report)).not.toContain('DO_NOT_COPY');
  });

  it('requires a ready projection Worker, even when login is ready', async () => {
    const report = await inspectWith({
      ...base,
      '/auth/v1/runtime-projection-worker/readiness': {
        schemaVersion: 1,
        state: 'incomplete',
        missingConfiguration: ['projection'],
      },
    });
    expect(report.nativeTransportReady).toBe(true);
    expect(report.configurationReady).toBe(false);
  });

  it('never treats an exposed workspace as protected, even if readiness endpoints pass', async () => {
    const report = await inspectWith({ ...base, '/auth/v1/workspace': { __httpStatus: 200 } });
    expect(report.configurationReady).toBe(true);
    expect(report.anonymousAccessDenied).toBe(false);
    expect(report.results.anonymousWorkspace).toEqual({ httpStatus: 200, denied: false });
    expect(report.productionAdmission).toBe('NOT_VERIFIED');
  });

  it('never treats an exposed finance register as protected', async () => {
    const report = await inspectWith({
      ...base,
      '/auth/v1/operator/route-read': { __httpStatus: 200 },
    });
    expect(report.anonymousAccessDenied).toBe(false);
    expect(report.results.anonymousFinanceRegister).toEqual({ httpStatus: 200, denied: false });
  });

  it('never equates even full configuration readiness with owner pilot or general release approval', () => {
    const report = evaluateReadiness({
      webLanding: { httpStatus: 200, status: 'ok' },
      projectionWorker: { state: 'ready', missingConfiguration: [], shapeVerified: true },
      nativeAuth: { ready: true, shapeVerified: true },
    });
    expect(report.configurationReady).toBe(true);
    expect(report.anonymousAccessDenied).toBe(false);
    expect(report.productionAdmission).toBe('NOT_VERIFIED');
    expect(report.required).toContain(
      'authenticated owner and least-privilege staff browser acceptance',
    );
  });
});
