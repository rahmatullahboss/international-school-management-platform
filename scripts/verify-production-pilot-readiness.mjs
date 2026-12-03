#!/usr/bin/env node
// Read-only admission probe. No credentials, mutations, or production deployment.
const api = 'https://international-school-platform-api-production.rahmatullahzisan.workers.dev';
const web = 'https://international-school-platform-web-production.rahmatullahzisan.workers.dev';
const checks = [
  ['health', api + '/health'],
  ['browserAuth', api + '/auth/v1/readiness'],
  ['projectionWorker', api + '/auth/v1/runtime-projection-worker/readiness'],
  ['mobileAuth', api + '/v1/mobile/readiness'],
  ['webAuthProxy', web + '/auth/v1/readiness'],
];
const results = {};
for (const [name, url] of checks) {
  try {
    const res = await fetch(url, {
      redirect: 'error',
      headers: { 'cache-control': 'no-cache' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      results[name] = { httpStatus: res.status, status: 'FAIL' };
      continue;
    }
    // Only allowlist readiness fields. Never log provider responses or credentials.
    const body = await res.json();
    if (name === 'health') {
      results[name] = {
        httpStatus: res.status,
        status: body.status === 'ok' ? 'ok' : 'unexpected',
        environment: body.environment === 'production' ? 'production' : 'unverified',
      };
    } else {
      const missing =
        Array.isArray(body.missingConfiguration) &&
        body.missingConfiguration.every((x) => typeof x === 'string' && /^[a-z0-9-]{1,64}$/.test(x))
          ? body.missingConfiguration
          : null;
      const state = ['ready', 'provider-test-ready', 'incomplete', 'disabled'].includes(body.state)
        ? body.state
        : 'unexpected';
      results[name] = {
        httpStatus: res.status,
        state,
        missingConfiguration: missing,
        shapeVerified: body.schemaVersion === 1 && missing !== null,
      };
    }
  } catch {
    results[name] = { status: 'UNAVAILABLE' };
  }
}
const healthy = results.health.status === 'ok' && results.health.environment === 'production';
const auth =
  results.browserAuth.shapeVerified &&
  results.browserAuth.state === 'provider-test-ready' &&
  results.browserAuth.missingConfiguration.length === 0;
const projection =
  results.projectionWorker.shapeVerified &&
  results.projectionWorker.state === 'ready' &&
  results.projectionWorker.missingConfiguration.length === 0;
const webProxy =
  results.webAuthProxy.shapeVerified &&
  results.webAuthProxy.state === 'provider-test-ready' &&
  results.webAuthProxy.missingConfiguration.length === 0;
const configurationReady = healthy && auth && projection && webProxy;
console.log(
  JSON.stringify(
    {
      checkedAt: new Date().toISOString(),
      configurationReady,
      results,
      productionAdmission: 'NOT_VERIFIED',
      required: [
        'exact SHA local CI',
        'authenticated browser acceptance',
        'production database migration and recovery evidence',
        'pilot tenant setup',
      ],
    },
    null,
    2,
  ),
);
process.exitCode = configurationReady ? 0 : 1;
