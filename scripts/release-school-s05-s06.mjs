#!/usr/bin/env node
/**
 * Source-pinned forward-only S05 -> S06 release controller.
 * Default: offline plan. Inspect is strictly read-only. Apply requires an
 * explicit release operator command; successful schema checks alone do not
 * grant permissions or authorize an API/Web deployment.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifestPath = path.join(root, 'infra/database/school-s05-s06-release-manifest.json');
const canonicalPath = path.join(root, 'infra/database/basic-v1-migration-manifest.json');
const expectedStreams = Object.freeze([
  'BASIC-29',
  'BASIC-30',
  'BASIC-31',
  'BASIC-32',
  'BASIC-33',
  'BASIC-34',
  'BASIC-35',
  'BASIC-36',
  'BASIC-37A',
  'BASIC-37B',
  'BASIC-37C',
  'S06-01',
  'S06-02',
]);
const preflightFiles = Object.freeze({
  s05: 'infra/database/verification/school-s05-29-35-production-preflight.sql',
  s05Full: 'infra/database/verification/school-s05-29-37c-production-preflight.sql',
  s06: 'infra/database/verification/school-s06-01-02-production-preflight.sql',
});
const modes = ['--plan', '--inspect', '--verify-target', '--apply'];
const argv = process.argv.slice(2);
const selected = argv.filter((arg) => modes.includes(arg));
if (selected.length > 1) throw Error('Select only one mode.');
const mode = selected[0] ?? '--plan';
const expectedHead = argv.find((arg) => arg.startsWith('--expected-head='))?.slice(16);
const expectedBaseline = argv
  .find((arg) => arg.startsWith('--expected-baseline-ledger='))
  ?.slice(27);
const scopeFlags = argv.filter((arg) => arg.startsWith('--release-scope='));
if (scopeFlags.length > 1) throw Error('Select exactly one release scope.');
const releaseScope = scopeFlags[0]?.slice('--release-scope='.length) ?? 's05';
if (!['s05', 's05-s06'].includes(releaseScope)) {
  throw Error('Release scope must be s05 or s05-s06.');
}
const scopeLimit = releaseScope === 's05' ? 11 : 13;
for (const arg of argv) {
  if (
    !modes.includes(arg) &&
    !arg.startsWith('--expected-head=') &&
    !arg.startsWith('--expected-baseline-ledger=') &&
    !arg.startsWith('--release-scope=')
  ) {
    throw Error('Unknown command argument: ' + arg);
  }
}
function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}
function verifySources() {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const canonical = JSON.parse(readFileSync(canonicalPath, 'utf8'));
  if (
    manifest.schemaVersion !== 1 ||
    manifest.family !== 'S05-BASIC-29-37C-THEN-S06-01-02' ||
    manifest.baseAppliedId !== '202612060003_BASIC-28_school_grading_policies' ||
    manifest.baseSignedRuntimeFunctions !== 54 ||
    manifest.productionProjectRef !== 'fzwvenbipiaqgexkpuhb' ||
    !Array.isArray(manifest.migrations) ||
    manifest.migrations.length !== expectedStreams.length
  )
    throw Error('Invalid reviewed release manifest.');
  for (let index = 0; index < expectedStreams.length; index++) {
    const step = manifest.migrations[index];
    const stream = expectedStreams[index];
    const expectedCount = 54 + 1 + Number(index >= 2) + Number(index >= 11) + Number(index >= 12);
    if (
      step.order !== index + 1 ||
      step.stream !== stream ||
      !/^[A-Za-z0-9_-]{5,100}$/.test(step.id) ||
      !/^infra\/database\/post-integration-migrations\/[A-Za-z0-9_-]+\.sql$/.test(step.path) ||
      step.id !== path.basename(step.path, '.sql') ||
      !/^[a-f0-9]{64}$/.test(step.sha256) ||
      step.signedRuntimeCountAfter !== expectedCount
    )
      throw Error('Unexpected migration identity/order or signed function count: ' + stream);
    if (index < 11) {
      const match = canonical.migrations.find((m) => m.stream === stream);
      if (match?.id !== step.id || match?.path !== step.path) {
        throw Error('Canonical Basic manifest mismatch: ' + stream);
      }
    }
    if (digest(readFileSync(path.join(root, step.path))) !== step.sha256) {
      throw Error('Migration source SHA256 drift: ' + stream);
    }
  }
  return manifest;
}
function assertProductionWriteTarget(manifest) {
  const database = process.env.SCHOOL_PRODUCTION_DATABASE_URL ?? process.env.DATABASE_URL;
  // The synthetic exception is valid only for the actual transient Docker
  // fixture. A flag + plausible container name is NOT proof of isolation.
  if (process.env.SCHOOL_REVIEWED_RELEASE_RUNNER_QA === '1' && database === 'postgres') {
    const fixture = process.env.SCHOOL_V1_PG_CONTAINER ?? '';
    const sandbox = process.env.TMPDIR ?? '';
    const namedFixture = /^school-v1-pg18-[a-z0-9]+$/.test(fixture);
    const correctRoot =
      Boolean(process.env.SCHOOL_V1_PG_ROOT) &&
      path.resolve(process.env.SCHOOL_V1_PG_ROOT) === path.resolve(root);
    const sandboxPath = path.isAbsolute(sandbox) && sandbox.startsWith('/tmp/');
    if (!namedFixture || !correctRoot || !sandboxPath) {
      throw Error('Isolated PostgreSQL fixture identity could not be verified.');
    }
    // No connection is made here; inspect the actual Docker runtime metadata.
    const inspection = spawnSync('docker', ['inspect', '--format', '{{json .}}', fixture], {
      cwd: root,
      encoding: 'utf8',
      timeout: 7000,
      maxBuffer: 256 * 1024,
    });
    if (inspection.status !== 0) {
      throw Error('Isolated PostgreSQL Docker fixture could not be inspected.');
    }
    let container;
    try {
      container = JSON.parse(inspection.stdout.trim());
    } catch {
      throw Error('Isolated PostgreSQL Docker inspection was invalid.');
    }
    const expectedMounts = [
      { source: path.resolve(root), destination: path.resolve(root), readOnly: true },
      { source: sandbox, destination: sandbox, readOnly: false },
    ];
    if (process.env.SCHOOL_V1_PG_HTTP_SOCKET) {
      expectedMounts.push({
        source: path.join(sandbox, 'http-socket'),
        destination: '/var/run/postgresql',
        readOnly: false,
      });
    }
    const configuredMounts = container.HostConfig?.Mounts;
    const explicitMountsMatched =
      Array.isArray(configuredMounts) &&
      configuredMounts.length === expectedMounts.length &&
      expectedMounts.every((expected) =>
        configuredMounts.some(
          (mount) =>
            mount.Type === 'bind' &&
            mount.Source === expected.source &&
            mount.Target === expected.destination &&
            Boolean(mount.ReadOnly) === expected.readOnly,
        ),
      );
    // The official postgres:17 image declares /var/lib/postgresql/data as a
    // VOLUME, creating a unique anonymous, auto-removed Docker volume even
    // with --tmpfs /var/lib/postgresql. Never admit a named or host bind volume.
    const observedMounts = container.Mounts;
    const approvedBinds =
      Array.isArray(observedMounts) &&
      expectedMounts.every((expected) =>
        observedMounts.some(
          (mount) =>
            mount.Type === 'bind' &&
            mount.Source === expected.source &&
            mount.Destination === expected.destination &&
            mount.RW === !expected.readOnly,
        ),
      );
    const anonymousPg17Volume =
      Array.isArray(observedMounts) &&
      observedMounts.filter((mount) => mount.Type !== 'bind').length === 1 &&
      observedMounts.some(
        (mount) =>
          mount.Type === 'volume' &&
          /^postgres:17(-alpine)?$/.test(container.Config?.Image ?? '') &&
          mount.Destination === '/var/lib/postgresql/data' &&
          mount.Driver === 'local' &&
          /^[a-f0-9]{64}$/.test(mount.Name ?? '') &&
          mount.RW === true,
      );
    const allMountsMatched =
      explicitMountsMatched &&
      approvedBinds &&
      Array.isArray(observedMounts) &&
      observedMounts.length === expectedMounts.length + (anonymousPg17Volume ? 1 : 0);
    const runtimeSafe =
      container.Name === '/' + fixture &&
      container.State?.Running === true &&
      /^postgres:(17|18)(-alpine)?$/.test(container.Config?.Image ?? '') &&
      container.HostConfig?.NetworkMode === 'none' &&
      container.HostConfig?.AutoRemove === true &&
      container.HostConfig?.Privileged === false &&
      container.HostConfig?.PidMode !== 'host' &&
      container.HostConfig?.IpcMode !== 'host' &&
      Object.hasOwn(container.HostConfig?.Tmpfs ?? {}, '/var/lib/postgresql') &&
      (container.HostConfig?.Binds ?? []).length === 0 &&
      (container.HostConfig?.VolumesFrom ?? []).length === 0 &&
      Object.keys(container.HostConfig?.PortBindings ?? {}).length === 0;
    if (!runtimeSafe || !allMountsMatched) {
      throw Error('PostgreSQL fixture is not a network-isolated, constrained Docker container.');
    }
    return 'isolated-fixture';
  }
  // The reviewed URI must be the only destination. libpq ambient overrides
  // must not silently redirect SQL to a different server or login.
  for (const key of [
    'PGHOST',
    'PGHOSTADDR',
    'PGPORT',
    'PGUSER',
    'PGDATABASE',
    'PGSERVICE',
    'PGSERVICEFILE',
    'PGOPTIONS',
    'PGSSLMODE',
  ]) {
    if (process.env[key]) throw Error('Production target has conflicting libpq settings.');
  }
  let url;
  try {
    url = new URL(database);
  } catch {
    throw Error('Production target requires an explicit PostgreSQL connection URI.');
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw Error('Production target must use a PostgreSQL URI.');
  }
  const projectRef = manifest.productionProjectRef;
  const directHost = 'db.' + projectRef + '.supabase.co';
  const direct = url.hostname === directHost && url.username === 'postgres';
  const sessionPooler =
    /^[a-z0-9-]+[.]pooler[.]supabase[.]com$/.test(url.hostname) &&
    url.username === 'postgres.' + projectRef;
  if (!direct && !sessionPooler) {
    throw Error('Production connection does not match the pinned School project.');
  }
  // A valid URI authority is not enough: libpq also accepts host, port,
  // dbname, user and sslmode override parameters. Allow only the TLS mode and
  // optional verification CA path, once each. Reject fragments.
  const allowedParameters = new Set(['sslmode', 'sslrootcert']);
  const seenParameters = new Set();
  for (const [parameter] of url.searchParams) {
    if (!allowedParameters.has(parameter) || seenParameters.has(parameter)) {
      throw Error('Production connection URI has unsafe or duplicate parameters.');
    }
    seenParameters.add(parameter);
  }
  if (url.hash) throw Error('Production connection URI must not contain a fragment.');
  if (
    url.port !== '5432' ||
    url.pathname !== '/postgres' ||
    url.searchParams.get('sslmode') !== 'verify-full'
  ) {
    throw Error('Production connection must use port 5432, database postgres and verified TLS.');
  }
  if (!url.password && !process.env.PGPASSWORD) {
    throw Error('Production database credentials are missing.');
  }
  return 'school-production-project';
}
function psql(query, file = false) {
  const db = process.env.SCHOOL_PRODUCTION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!db) throw Error('Database connection is not configured; use the offline plan.');
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-F', file ? '|' : '\t'];
  if (file) args.push('-f', path.join(root, query));
  else args.push('-c', query);
  // libpq recognizes connection URI in PGDATABASE without disclosing it in argv.
  const env = { ...process.env, PGDATABASE: db, PGCONNECT_TIMEOUT: '10' };
  delete env.SCHOOL_PRODUCTION_DATABASE_URL;
  delete env.DATABASE_URL;
  const result = spawnSync('psql', args, {
    cwd: root,
    env,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0)
    throw Error('PostgreSQL read-only query failed (credentials/output suppressed).');
  return result.stdout.trim();
}
const quotedStreams = expectedStreams.map((stream) => "'" + stream + "'").join(',');
function snapshot(manifest) {
  const sql = [
    "BEGIN TRANSACTION READ ONLY; SET LOCAL statement_timeout='8s';",
    'SELECT (SELECT count(*) FROM platform.schema_migration),',
    '(SELECT count(*) FROM platform.schema_migration WHERE migration_id=',
    "'202612060003_BASIC-28_school_grading_policies' AND stream_id='BASIC-28'),",
    '(SELECT count(*) FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace',
    "WHERE f.prosecdef AND n.nspname NOT IN ('pg_catalog','information_schema','pg_toast','public')",
    "AND has_function_privilege('app_production_runtime',f.oid,'EXECUTE')); COMMIT;",
  ].join(' ');
  const lines = psql(sql)
    .split('\n')
    .filter((line) => /^\d+\t\d+\t\d+$/.test(line));
  if (lines.length !== 1) throw Error('Unexpected live catalog shape.');
  const [ledger, base, actualFunctions] = lines[0].split('\t').map(Number);
  if (base !== 1) throw Error('Missing canonical BASIC-28 baseline.');
  const receipts = psql(
    "BEGIN TRANSACTION READ ONLY; SET LOCAL statement_timeout='8s';" +
      ' SELECT stream_id,migration_id FROM platform.schema_migration WHERE stream_id IN(' +
      quotedStreams +
      ') ORDER BY migration_id; COMMIT;',
  );
  const found = new Map();
  for (const line of receipts.split('\n').filter(Boolean)) {
    const [stream, id] = line.split('\t');
    if (!expectedStreams.includes(stream) || !id || found.has(stream)) {
      throw Error('Unexpected or duplicated S05/S06 receipt.');
    }
    found.set(stream, id);
  }
  const applied = manifest.migrations.filter((m) => found.has(m.stream));
  for (let i = 0; i < applied.length; i++) {
    if (
      applied[i].stream !== expectedStreams[i] ||
      found.get(applied[i].stream) !== applied[i].id
    ) {
      throw Error('Out-of-order or incorrect migration receipt.');
    }
  }
  if (found.size !== applied.length) throw Error('Migration ledger is non-prefix.');
  const completed = applied.length;
  const expectedFunctions =
    completed === 0 ? 54 : manifest.migrations[completed - 1].signedRuntimeCountAfter;
  if (actualFunctions !== expectedFunctions)
    throw Error(
      'Signed-runtime function drift: expected ' + expectedFunctions + ' got ' + actualFunctions,
    );
  if (expectedBaseline !== undefined) {
    if (!/^\d{1,8}$/.test(expectedBaseline) || ledger !== Number(expectedBaseline) + completed) {
      throw Error('Ledger differs from reviewed baseline; stop before any write.');
    }
  }
  return {
    completed,
    ledger,
    signedRuntimeCount: actualFunctions,
    next: manifest.migrations[completed]?.stream ?? null,
  };
}
function checkPreflight(file, expected) {
  const last = psql(file, true)
    .split('\n')
    .filter((line) => line.includes('|'))
    .at(-1);
  if (!last) throw Error('Missing preflight result: ' + file);
  const columns = last.split('|');
  const [status, authorized] = columns.slice(-2);
  if (status !== expected || authorized !== 'f') {
    throw Error('Preflight rejected ' + file + ': ' + status);
  }
}
function checkMilestone(completed) {
  // Validate the exact catalog/privilege state even when resuming a partially
  // committed release; never write through an unverified intermediate state.
  const basicStatus =
    completed === 0
      ? 'BLOCKED_S05_NOT_APPLIED'
      : completed < 7
        ? 'BLOCKED_S05_PARTIAL_CHAIN'
        : completed < 12
          ? 'S05_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED'
          : 'S05_WITH_S06_SCHEMA_APPLIED_NOT_AUTHORIZED';
  const fullS05Status =
    completed === 0
      ? 'BLOCKED_S05_NOT_APPLIED'
      : completed < 11
        ? 'BLOCKED_S05_REVISION_CHAIN_PARTIAL'
        : 'S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED';
  const s06Status =
    completed < 7
      ? 'BLOCKED_S05_INCOMPLETE'
      : completed < 12
        ? 'S06_01_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED'
        : completed === 12
          ? 'S06_02_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED'
          : 'S06_02_APPLIED_NEEDS_LIVE_POSTFLIGHT';
  checkPreflight(preflightFiles.s05, basicStatus);
  checkPreflight(preflightFiles.s05Full, fullS05Status);
  checkPreflight(preflightFiles.s06, s06Status);
}
function applyAtomic(step) {
  const db = process.env.SCHOOL_PRODUCTION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!db) throw Error('Missing connection.');
  const env = { ...process.env, PGDATABASE: db, PGCONNECT_TIMEOUT: '10' };
  delete env.SCHOOL_PRODUCTION_DATABASE_URL;
  delete env.DATABASE_URL;
  const run = spawnSync(
    'psql',
    [
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '--single-transaction',
      '-c',
      'SELECT pg_advisory_xact_lock(72314412)',
      '-f',
      path.join(root, step.path),
    ],
    { cwd: root, env, encoding: 'utf8', maxBuffer: 1024 * 1024 },
  );
  if (run.status !== 0)
    throw Error(
      'Atomic migration ' +
        step.stream +
        ' failed; reconcile the last committed stage. SQL output suppressed.',
    );
}
function run() {
  const manifest = verifySources();
  const head = git('rev-parse', 'HEAD');
  if (mode === '--plan') {
    console.log(
      JSON.stringify(
        {
          mode: 'offline-read-only-plan',
          head,
          releaseScope,
          releaseAuthorized: false,
          migrations: manifest.migrations.slice(0, scopeLimit).map((step) => ({
            order: step.order,
            stream: step.stream,
            sha256: step.sha256,
            signedRuntimeCountAfter: step.signedRuntimeCountAfter,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }
  if (mode === '--verify-target') {
    const targetType = assertProductionWriteTarget(manifest);
    console.log(
      JSON.stringify(
        {
          mode: 'offline-target-identity-validated',
          projectRef: manifest.productionProjectRef,
          database: 'postgres',
          tls: targetType === 'isolated-fixture' ? 'local-isolation' : 'verify-full',
          targetType,
          liveConnectionVerified: false,
          releaseAuthorized: false,
        },
        null,
        2,
      ),
    );
    return;
  }
  // Inspection is release evidence: validate the same exact School target and
  // TLS identity as writes before issuing even the first read-only query.
  // A synthetic QA run must still prove its real isolated Docker fixture.
  const inspectedTarget = mode === '--inspect' ? assertProductionWriteTarget(manifest) : null;
  if (mode === '--apply') {
    if (process.env.SCHOOL_RELEASE_DB_WRITE !== 'AUTHORIZED') {
      throw Error('Explicit operator production write authorization is absent.');
    }
    if (releaseScope === 's05-s06' && process.env.SCHOOL_S06_RELEASE_DB_WRITE !== 'AUTHORIZED') {
      throw Error('Separate S06 production write authorization is absent.');
    }
    assertProductionWriteTarget(manifest);
    if (!/^[a-f0-9]{40}$/.test(expectedHead ?? '') || head !== expectedHead) {
      throw Error('Expected reviewed source commit must match HEAD.');
    }
    if (git('status', '--porcelain')) throw Error('Dirty source checkout; refusing write.');
    if (expectedBaseline === undefined) throw Error('Missing reviewed baseline ledger count.');
  }
  let state = snapshot(manifest);
  checkMilestone(state.completed);
  if (mode === '--apply') {
    if (state.completed > scopeLimit) {
      throw Error('Database has already advanced beyond the selected release scope.');
    }
    if (releaseScope === 's05-s06' && state.completed < 11) {
      throw Error('S06 release requires separately completed and admitted S05 migrations.');
    }
  }
  if (mode === '--inspect') {
    console.log(
      JSON.stringify(
        {
          mode: 'live-read-only-inspection',
          head,
          releaseScope,
          targetType: inspectedTarget,
          state,
          releaseAuthorized: false,
          applied: false,
        },
        null,
        2,
      ),
    );
    return;
  }
  for (let i = state.completed; i < scopeLimit; i++) {
    const step = manifest.migrations[i];
    console.log('Applying verified ' + step.stream + ' in one transaction.');
    applyAtomic(step);
    state = snapshot(manifest);
    if (state.completed !== i + 1) throw Error('No atomic receipt advance after ' + step.stream);
    checkMilestone(state.completed);
    console.log('Verified ' + step.stream + ' runtime signed count ' + state.signedRuntimeCount);
  }
  console.log(
    JSON.stringify(
      {
        mode: 'database-schema-applied',
        head,
        releaseScope,
        state,
        apiWebDeployed: false,
        ownerAal2UatVerified: false,
        applicationReleaseAuthorized: false,
      },
      null,
      2,
    ),
  );
}
try {
  run();
} catch (error) {
  console.error(
    'S05/S06 release stopped: ' + (error instanceof Error ? error.message : 'unknown error'),
  );
  process.exitCode = 1;
}
