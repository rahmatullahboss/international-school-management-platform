#!/usr/bin/env node
// Read-only readiness probe: checks transport configuration, never certifies a release.
import { fileURLToPath } from 'node:url';

const api = 'https://international-school-platform-api-production.rahmatullahzisan.workers.dev';
const web = 'https://international-school-platform-web-production.rahmatullahzisan.workers.dev';

const checks = [
  ['health', api + '/health'],
  ['browserAuth', api + '/auth/v1/readiness'],
  ['nativeAuth', api + '/auth/v1/native/readiness'],
  ['projectionWorker', api + '/auth/v1/runtime-projection-worker/readiness'],
  ['mobileAuth', api + '/v1/mobile/readiness'],
  ['webAuthProxy', web + '/auth/v1/readiness'],
  ['webNativeAuthProxy', web + '/auth/v1/native/readiness'],
];

const knownStates = new Set(['ready', 'provider-test-ready', 'incomplete', 'disabled']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseResponse(name, status, body) {
  if (!isRecord(body)) return { httpStatus: status, status: 'INVALID_RESPONSE' };
  if (name === 'health') {
    return {
      httpStatus: status,
      status: body.status === 'ok' ? 'ok' : 'unexpected',
      environment: body.environment === 'production' ? 'production' : 'unverified',
    };
  }
  if (name === 'nativeAuth' || name === 'webNativeAuthProxy') {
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
  const healthy = results.health?.status === 'ok' && results.health?.environment === 'production';
  const projection = stateReady(results.projectionWorker, 'ready');
  const oidcTransportReady =
    stateReady(results.browserAuth, 'provider-test-ready') &&
    stateReady(results.webAuthProxy, 'provider-test-ready');
  const nativeTransportReady =
    nativeReady(results.nativeAuth) && nativeReady(results.webNativeAuthProxy);
  const configurationReady = healthy && projection && (nativeTransportReady || oidcTransportReady);
  return {
    configurationReady,
    authTransport: nativeTransportReady ? 'native' : oidcTransportReady ? 'oidc' : 'unready',
    nativeTransportReady,
    oidcTransportReady,
    // An unauthenticated readiness endpoint cannot establish login, AAL2 or authorization.
    productionAdmission: 'NOT_VERIFIED',
    required: [
      'exact SHA local CI',
      'verified recovery or owner-signed backup-risk waiver (not evidence of recoverability)',
      'ordered production database migration, integrity and rollback-limitations evidence',
      'authenticated owner and least-privilege staff browser acceptance',
      'owner and security release authorization',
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
      if (!response.ok) {
        results[name] = { httpStatus: response.status, status: 'FAIL' };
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
