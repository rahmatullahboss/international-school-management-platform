import { describe, expect, it } from 'vitest';
import {
  evaluateReadiness,
  inspectProductionReadiness,
} from '../scripts/verify-production-pilot-readiness.mjs';

const readyState = { schemaVersion: 1, state: 'ready', missingConfiguration: [] };
const base = {
  'api/health': { status: 'ok', environment: 'production' },
  'api/auth/v1/runtime-projection-worker/readiness': readyState,
  'api/auth/v1/native/readiness': { schemaVersion: 1, ready: true },
  'web/auth/v1/native/readiness': { schemaVersion: 1, ready: true },
  'api/v1/mobile/readiness': {
    schemaVersion: 1,
    state: 'disabled',
    missingConfiguration: ['issuer'],
  },
};

async function inspectWith(data: Record<string, unknown>) {
  return inspectProductionReadiness({
    fetchImpl: (url: string) => {
      const key = (url.includes('platform-web-') ? 'web' : 'api') + new URL(url).pathname;
      const value = data[key];
      return Promise.resolve(
        value === undefined ? new Response('not found', { status: 404 }) : Response.json(value),
      );
    },
    now: () => new Date('2026-12-04T04:00:00.000Z'),
  });
}

describe('production read-only readiness verification', () => {
  it('recognizes the deployed native transport without any external identity provider', async () => {
    const report = await inspectWith(base);
    expect(report.configurationReady).toBe(true);
    expect(report.authTransport).toBe('native');
    expect(report.nativeTransportReady).toBe(true);
    expect(report.results.nativeAuth).toEqual({
      httpStatus: 200,
      ready: true,
      shapeVerified: true,
    });
    expect(report.results.webNativeAuthProxy).toEqual({
      httpStatus: 200,
      ready: true,
      shapeVerified: true,
    });
    expect(report.productionAdmission).toBe('NOT_VERIFIED');
    expect(report.required).toContain(
      'verified recovery or owner-signed backup-risk waiver (not evidence of recoverability)',
    );
    expect(report.required).toContain('owner and security release authorization');
    expect(report.required).toContain(
      'ordered production database migration, integrity and rollback-limitations evidence',
    );
    expect(report.required).not.toContain(
      'verified production backup, independent retrieval and restore',
    );
    expect(report.checkedAt).toBe('2026-12-04T04:00:00.000Z');
  });

  it('rejects external-identity readiness as a replacement for native password/JWT login', async () => {
    const data = {
      ...base,
      'api/auth/v1/readiness': {
        schemaVersion: 1,
        state: 'provider-test-ready',
        missingConfiguration: [],
      },
      'web/auth/v1/readiness': {
        schemaVersion: 1,
        state: 'provider-test-ready',
        missingConfiguration: [],
      },
      'api/auth/v1/native/readiness': { schemaVersion: 1, ready: false },
      'web/auth/v1/native/readiness': { schemaVersion: 1, ready: false },
    };
    const report = await inspectWith(data);
    expect(report.configurationReady).toBe(false);
    expect(report.authTransport).toBe('unready');
    expect(report.results).not.toHaveProperty('browserAuth');
    expect(report.results).not.toHaveProperty('webAuthProxy');
    expect(report.productionAdmission).toBe('NOT_VERIFIED');
  });

  it('requires both API and web proxy readiness; API-only native readiness fails', async () => {
    const data = { ...base, 'web/auth/v1/native/readiness': undefined };
    const report = await inspectWith(data);
    expect(report.configurationReady).toBe(false);
    expect(report.authTransport).toBe('unready');
    expect(report.results.webNativeAuthProxy).toEqual({ httpStatus: 404, status: 'FAIL' });
  });

  it('does not treat malformed native or an unhealthy production environment as ready', async () => {
    const malformed = await inspectWith({
      ...base,
      'api/auth/v1/native/readiness': { schemaVersion: 1, ready: 'true', secret: 'DO_NOT_COPY' },
    });
    expect(malformed.nativeTransportReady).toBe(false);
    expect(malformed.configurationReady).toBe(false);
    expect(JSON.stringify(malformed)).not.toContain('DO_NOT_COPY');

    const unhealthy = await inspectWith({
      ...base,
      'api/health': { status: 'ok', environment: 'staging' },
    });
    expect(unhealthy.configurationReady).toBe(false);
  });

  it('fails closed on incomplete projections, even when native login is ready', async () => {
    const report = await inspectWith({
      ...base,
      'api/auth/v1/runtime-projection-worker/readiness': {
        schemaVersion: 1,
        state: 'incomplete',
        missingConfiguration: ['projection'],
      },
    });
    expect(report.nativeTransportReady).toBe(true);
    expect(report.configurationReady).toBe(false);
  });

  it('never equates even full configuration readiness with production authorization', () => {
    const report = evaluateReadiness({
      health: { status: 'ok', environment: 'production' },
      projectionWorker: {
        state: 'ready',
        missingConfiguration: [],
        shapeVerified: true,
      },
      nativeAuth: { ready: true, shapeVerified: true },
      webNativeAuthProxy: { ready: true, shapeVerified: true },
    });
    expect(report.configurationReady).toBe(true);
    expect(report.productionAdmission).toBe('NOT_VERIFIED');
    expect(report.required).toContain(
      'verified recovery or owner-signed backup-risk waiver (not evidence of recoverability)',
    );
  });
});
