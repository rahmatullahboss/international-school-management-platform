#!/usr/bin/env node
// Read-only readiness probe through the production custom domain only.
// The private API Worker must not require a public workers.dev route.
import { fileURLToPath } from 'node:url';

export const PRODUCTION_WEB_ORIGIN = 'https://school.ozzyl.com';
const checks = [
  ['webLanding', PRODUCTION_WEB_ORIGIN + '/'],
  ['nativeAuth', PRODUCTION_WEB_ORIGIN + '/auth/v1/native/readiness'],
  ['projectionWorker', PRODUCTION_WEB_ORIGIN + '/auth/v1/runtime-projection-worker/readiness'],
  ['anonymousWorkspace', PRODUCTION_WEB_ORIGIN + '/auth/v1/workspace'],
  [
    'anonymousFinanceRegister',
    PRODUCTION_WEB_ORIGIN + '/auth/v1/operator/route-read?route=%2Ffinance%2Finvoices',
  ],
];
const knownStates = new Set(['ready', 'incomplete', 'disabled']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseResponse(name, status, body) {
  if (!isRecord(body)) return { httpStatus: status, status: 'INVALID_RESPONSE' };
  if (name === 'nativeAuth') {
    return {
      httpStatus: status,
      ready: body.schemaVersion === 1 && body.ready === true,
      shapeVerified: body.schemaVersion === 1 && typeof body.ready === 'boolean',
    };
  }
  // Readiness keys are identifiers, not configuration values. Never echo raw responses.
  const missing =
    Array.isArray(body.missingConfiguration) &&
    body.missingConfiguration.every(
      (value) => typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value),
    )
      ? body.missingConfiguration
      : null;
  return {
    httpStatus: status,
    state: knownStates.has(body.state) ? body.state : 'unexpected',
    missingConfiguration: missing,
    shapeVerified: body.schemaVersion === 1 && missing !== null,
  };
}

function stateReady(value, expected) {
  return (
    value?.shapeVerified === true &&
    value?.state === expected &&
    Array.isArray(value?.missingConfiguration) &&
    value.missingConfiguration.length === 0
  );
}

function nativeReady(value) {
  return value?.shapeVerified === true && value?.ready === true;
}

export function evaluateReadiness(results) {
  const healthy = results.webLanding?.httpStatus === 200 && results.webLanding?.status === 'ok';
  const projection = stateReady(results.projectionWorker, 'ready');
  const nativeTransportReady = nativeReady(results.nativeAuth);
  const configurationReady = healthy && projection && nativeTransportReady;
  // This negative probe is not an Access-policy readback or a signed owner session.
  const anonymousAccessDenied =
    results.anonymousWorkspace?.denied === true &&
    results.anonymousFinanceRegister?.denied === true;
  return {
    configurationReady,
    anonymousAccessDenied,
    authTransport: nativeTransportReady ? 'native' : 'unready',
    nativeTransportReady,
    // Transport and anonymous readiness cannot establish account login, MFA, or authorization.
    productionAdmission: 'NOT_VERIFIED',
    required: [
      'exact SHA local CI',
      'verified recovery or owner-signed backup-risk waiver (not evidence of recoverability)',
      'ordered production database migration, integrity and rollback-limitations evidence',
      'authenticated owner and least-privilege staff browser acceptance',
      'owner and security release authorization',
      'verified owner-only pilot audience restriction and tenant isolation',
      'pilot tenant setup',
    ],
  };
}

export async function inspectProductionReadiness({
  fetchImpl = fetch,
  now = () => new Date(),
} = {}) {
  const results = {};
  for (const [name, url] of checks) {
    try {
      const response = await fetchImpl(url, {
        redirect: 'error',
        headers: { 'cache-control': 'no-cache' },
        signal: AbortSignal.timeout(15000),
      });
      // Never parse/echo a protected response body. Anonymous access must deny
      // both the shell workspace and the finance read route, not merely the UI.
      if (name === 'anonymousWorkspace' || name === 'anonymousFinanceRegister') {
        results[name] = {
          httpStatus: response.status,
          denied: response.status === 401 || response.status === 403,
        };
        continue;
      }
      if (!response.ok) {
        results[name] = { httpStatus: response.status, status: 'FAIL' };
        continue;
      }
      if (name === 'webLanding') {
        const contentType = response.headers.get('content-type') ?? '';
        results[name] = {
          httpStatus: response.status,
          status: contentType.toLowerCase().startsWith('text/html') ? 'ok' : 'INVALID_RESPONSE',
        };
        continue;
      }
      const body = await response.json();
      results[name] = parseResponse(name, response.status, body);
    } catch {
      results[name] = { status: 'UNAVAILABLE' };
    }
  }
  return {
    checkedAt: now().toISOString(),
    ...evaluateReadiness(results),
    results,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const report = await inspectProductionReadiness();
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.configurationReady ? 0 : 1;
}
