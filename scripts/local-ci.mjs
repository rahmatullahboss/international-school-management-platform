#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  writeFileSync,
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
} from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const step = (id, command, args, options = {}) => ({ id, command, args, ...options });
const npm = (id, script, args = [], options = {}) =>
  step(id, 'npm', ['run', script, ...args], options);
const npx = (id, args, options = {}) => step(id, 'npx', ['--no-install', ...args], options);
const pg = (id, mode, env = {}) =>
  step(id, 'bash', ['tests/integration/verify-basic-v1-local-postgres.sh', mode], {
    env: { ...boundedJsEnv, ...env },
  });
const workers = process.env.LOCAL_CI_WORKERS ?? '1';
if (!/^[1-8]$/.test(workers)) throw new Error('LOCAL_CI_WORKERS must be 1–8');
// Bound native Rust/V8 worker pools on constrained release workstations.
// Include the limits in the plan hash so resumptions cannot silently change them.
const boundedJsEnv = {
  RAYON_NUM_THREADS: '1',
  TOKIO_WORKER_THREADS: '1',
  NODE_OPTIONS: '--v8-pool-size=1',
};

// Chromium native-thread demand scales with visible CPUs. A bounded affinity
// for only the Playwright shard tree prevents host EAGAIN without changing tests.
const browserCpuAffinity = (() => {
  if (process.platform !== 'linux' || !existsSync('/usr/bin/taskset')) return undefined;
  let list;
  try {
    list = readFileSync('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1];
  } catch {
    return undefined;
  }
  if (!list) return undefined;
  const cpus = [];
  for (const part of list.trim().split(',')) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!match) return undefined;
    const from = Number(match[1]);
    const to = Number(match[2] ?? match[1]);
    if (from > to || !Number.isSafeInteger(to)) return undefined;
    for (let cpu = from; cpu <= to && cpus.length < 2; cpu += 1) cpus.push(cpu);
    if (cpus.length === 2) break;
  }
  return cpus.length > 0 ? cpus.join(',') : undefined;
})();

// S05's opt-in HTTP suites were previously absent from the full local release
// plan. Use separate fixtures for reviewed Native publication and signed
// Mobile family reads; never inherit optional SCHOOL_* flags for these gates.
function s05HttpPlan() {
  return [17, 18].flatMap((version) => {
    const common = {
      SCHOOL_V1_PG_IMAGE: 'postgres:' + version,
      SCHOOL_BASIC_V1_HTTP: '1',
      SCHOOL_NATIVE_AUTH: '1',
      GOMAXPROCS: '2',
    };
    return [
      {
        ...pg('pg' + version + '-s05-native-release-http', 'setup', {
          ...common,
          SCHOOL_REVIEWED_RELEASE_RUNNER_QA: '1',
          SCHOOL_S05_OWNER_HTTP_QA: '1',
          SCHOOL_S05_NATIVE_MFA_HTTP_QA: '1',
        }),
        cleanSchoolEnv: true,
      },
      {
        ...pg('pg' + version + '-s05-family-http', 'setup', {
          ...common,
          SCHOOL_S04_CANDIDATE: '1',
          SCHOOL_S05_BINDING_CANDIDATE: '1',
          SCHOOL_S05_COMPONENT_CANDIDATE: '1',
          SCHOOL_S05_WRITER_CANDIDATE: '1',
          SCHOOL_S05_RELEASE_E2E_CANDIDATE: '1',
          SCHOOL_S05_FAMILY_CANDIDATE: '1',
          SCHOOL_S05_FAMILY_HTTP_QA: '1',
        }),
        cleanSchoolEnv: true,
      },
    ];
  });
}

function webPlan(quick) {
  const common = [
    npm('format', 'format:check'),
    npm('lint', 'lint'),
    npm('architecture', 'check:boundaries'),
    npm('secret-boundary', 'validate:runtime-secret-boundary'),
    npm('incident-retention', 'validate:incident-response-evidence-retention'),
    npm('projection-policy', 'validate:projection-operations-policy'),
    npm('activation-contract', 'validate:production-activation-evidence'),
    npm('typecheck', 'typecheck'),
    npx('unit-coverage', ['vitest', 'run', '--coverage', '--maxWorkers=' + workers], {
      env: boundedJsEnv,
    }),
    npm('build', 'build', [], { env: boundedJsEnv }),
    npm('experience-build-integrity', 'check:experience-build', [], { requires: ['build'] }),
    npm('execution-artifacts', 'validate:artifacts'),
  ];
  if (quick) return common;
  return [
    ...common,
    pg('pg18-basic-signed-http-restore', 'setup', {
      SCHOOL_BASIC_V1_HTTP: '1',
      SCHOOL_BASIC_V1_RECOVERY: '1',
      SCHOOL_NATIVE_AUTH: '1',
      // The ephemeral PostgreSQL signed-HTTP harness invokes Go tooling.
      // Bound Go scheduler threads to prevent host-wide pthread exhaustion.
      GOMAXPROCS: '2',
    }),
    ...s05HttpPlan(),
    pg('pg18-personas', 'persona'),
    pg('pg18-admissions', 'admissions'),
    pg('pg18-mobile', 'mobile'),
    pg('pg18-legacy-recovery', 'all'),
    pg('pg18-security-policy', 'security'),
    npx(
      'worker-api-dry-run',
      ['wrangler', 'deploy', '--dry-run', '--env', 'production', '--outdir', 'dist/local-ci'],
      { cwd: 'apps/platform-api', requires: ['build'] },
    ),
    npx(
      'worker-web-dry-run',
      [
        'wrangler',
        'deploy',
        '--dry-run',
        '--env',
        'production',
        '--outdir',
        '../../.tmp/local-ci-worker',
      ],
      { cwd: 'apps/platform-web', requires: ['build'] },
    ),
    // Keep the large platform suite bounded: three independently receipted
    // shards avoid a single long Playwright command exceeding the operator
    // timeout. Rayon/V8 and CPU affinity bound native thread pressure.
    ...[1, 2, 3].map((shard) =>
      step(
        'browser-platform-shard-' + shard,
        browserCpuAffinity === undefined ? process.execPath : '/usr/bin/taskset',
        [
          ...(browserCpuAffinity === undefined ? [] : ['-c', browserCpuAffinity, process.execPath]),
          'node_modules/@playwright/test/cli.js',
          'test',
          '-c',
          'playwright.config.mjs',
          '--workers=1',
          '--retries=0',
          '--shard=' + shard + '/3',
        ],
        {
          requires: ['build'],
          env: { ...boundedJsEnv, UV_THREADPOOL_SIZE: '1' },
        },
      ),
    ),
    ...['sis', 'finance'].map((suite) =>
      npm('browser-' + suite, 'test:browser:' + suite, ['--', '--workers=1', '--retries=0'], {
        requires: ['build'],
      }),
    ),
    step(
      'browser-integrations',
      'npm',
      [
        'run',
        'test:browser',
        '--workspace=@school/integrations',
        '--',
        '--workers=1',
        '--retries=0',
      ],
      { requires: ['build'] },
    ),
    ...['student-support', 'experience'].map((suite) =>
      npm('browser-' + suite, 'test:browser:' + suite, ['--', '--workers=1', '--retries=0'], {
        requires: ['build'],
      }),
    ),
    ...(existsSync(resolve(root, 'tests/basic-v1/vitest.management.config.ts')) ||
    existsSync(resolve(root, 'apps/platform-web/src/management-shell.tsx'))
      ? [
          npx(
            'management-browser',
            ['vitest', 'run', '--config', 'tests/basic-v1/vitest.management.config.ts'],
            { requires: ['build'] },
          ),
        ]
      : []),
    npx('print-browser', ['vitest', 'run', '--config', 'tests/basic-v1/vitest.print.config.ts']),
    step('dependency-audit', 'npm', ['audit', '--audit-level=high']),
    npm('licenses', 'licenses:check'),
    npm('provenance', 'provenance:generate'),
    step(
      'provenance-diff',
      'git',
      ['diff', '--exit-code', '--', 'artifacts', 'THIRD_PARTY_NOTICES.md'],
      { requires: ['provenance'] },
    ),
  ];
}

function mobilePlan() {
  const dartPackages = [
    'family_domain',
    'staff_domain',
    'sync_engine',
    'mobile_core',
    'api_client',
  ];
  const flutterPackages = [
    'app_bootstrap',
    'authentication',
    'design_system',
    'sync_storage',
    'teacher_sync',
    'native_notifications',
    'secure_documents',
  ];
  const plan = [
    step('flutter-version', 'flutter', ['--version']),
    step('mobile-dependencies', 'flutter', ['pub', 'get'], { cwd: 'mobile' }),
    step('mobile-format', 'dart', ['format', '--output=none', '--set-exit-if-changed', '.'], {
      cwd: 'mobile',
    }),
    step('mobile-native-config', 'python3', ['mobile/tool/verify_native_projects.py']),
  ];
  for (const app of ['family_app', 'staff_app']) {
    plan.push(
      step(app + '-analyze', 'flutter', ['analyze'], {
        cwd: 'mobile/apps/' + app,
        requires: ['mobile-dependencies'],
      }),
    );
    plan.push(
      step(app + '-test', 'flutter', ['test'], {
        cwd: 'mobile/apps/' + app,
        requires: ['mobile-dependencies'],
      }),
    );
    plan.push(
      step(app + '-apk', 'flutter', ['build', 'apk', '--debug'], {
        cwd: 'mobile/apps/' + app,
        requires: ['mobile-dependencies', app + '-test'],
      }),
    );
  }
  for (const [command, packages] of [
    ['dart', dartPackages],
    ['flutter', flutterPackages],
  ]) {
    for (const name of packages) {
      for (const action of ['analyze', 'test'])
        plan.push(
          step(name + '-' + action, command, [action], {
            cwd: 'mobile/packages/' + name,
            requires: ['mobile-dependencies'],
          }),
        );
    }
  }
  return plan;
}

function planFor(profile, install) {
  const steps = profile === 'mobile' ? mobilePlan() : webPlan(profile === 'quick');
  if (profile === 'all') steps.push(...mobilePlan());
  if (install && profile !== 'mobile') steps.unshift(step('frozen-install', 'npm', ['ci']));
  return steps;
}
function decision({ profile, dirtyBefore, dirtyAfter, results }) {
  const failed = results.some((r) => r.status !== 'PASS');
  if (failed) return 'FAIL';
  if (dirtyBefore || dirtyAfter || profile === 'quick') return 'DIAGNOSTIC_ONLY';
  return 'LOCAL_PASS';
}
if (process.argv.includes('--self-test')) {
  const all = planFor('all', true);
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  assert.ok(
    all.some(
      (s) =>
        s.id === 'pg18-basic-signed-http-restore' &&
        s.env.SCHOOL_BASIC_V1_HTTP === '1' &&
        s.env.SCHOOL_NATIVE_AUTH === '1' &&
        s.env.GOMAXPROCS === '2' &&
        s.env.RAYON_NUM_THREADS === '1' &&
        s.env.TOKIO_WORKER_THREADS === '1' &&
        s.env.NODE_OPTIONS === '--v8-pool-size=1',
    ),
  );
  const s05 = s05HttpPlan();
  assert.equal(s05.length, 4);
  for (const version of [17, 18]) {
    const native = all.find((s) => s.id === 'pg' + version + '-s05-native-release-http');
    const family = all.find((s) => s.id === 'pg' + version + '-s05-family-http');
    for (const gate of [native, family]) {
      assert.ok(gate);
      assert.equal(gate.cleanSchoolEnv, true);
      assert.equal(gate.env.SCHOOL_V1_PG_IMAGE, 'postgres:' + version);
      assert.equal(gate.env.SCHOOL_BASIC_V1_HTTP, '1');
      assert.equal(gate.env.SCHOOL_NATIVE_AUTH, '1');
      assert.ok(webPlan(false).some((s) => s.id === gate.id));
      assert.ok(!webPlan(true).some((s) => s.id === gate.id));
    }
    assert.equal(native.env.SCHOOL_REVIEWED_RELEASE_RUNNER_QA, '1');
    assert.equal(native.env.SCHOOL_S05_OWNER_HTTP_QA, '1');
    assert.equal(native.env.SCHOOL_S05_NATIVE_MFA_HTTP_QA, '1');
    assert.equal(family.env.SCHOOL_S05_FAMILY_HTTP_QA, '1');
    assert.equal(family.env.SCHOOL_S05_RELEASE_E2E_CANDIDATE, '1');
    assert.equal(family.env.SCHOOL_S05_FAMILY_CANDIDATE, '1');
    assert.equal(family.env.SCHOOL_REVIEWED_RELEASE_RUNNER_QA, undefined);
  }
  const coverageGate = all.find((s) => s.id === 'unit-coverage');
  assert.ok(coverageGate?.args.includes('--coverage'));
  assert.deepEqual(coverageGate.env, boundedJsEnv);
  assert.deepEqual(all.find((s) => s.id === 'build')?.env, boundedJsEnv);
  for (const shard of [1, 2, 3]) {
    const browserGate = all.find((s) => s.id === 'browser-platform-shard-' + shard);
    assert.ok(browserGate, 'each bounded platform browser shard must exist');
    assert.ok(browserGate.args.includes('--shard=' + shard + '/3'));
    assert.equal(browserGate.env.RAYON_NUM_THREADS, '1');
    assert.equal(browserGate.env.NODE_OPTIONS, '--v8-pool-size=1');
  }
  assert.ok(
    all.filter((s) => s.args.includes('deploy')).every((s) => s.args.includes('--dry-run')),
  );
  const results = [{ status: 'PASS' }];
  assert.equal(
    decision({ profile: 'web', dirtyBefore: false, dirtyAfter: false, results }),
    'LOCAL_PASS',
  );
  assert.equal(
    decision({ profile: 'web', dirtyBefore: true, dirtyAfter: false, results }),
    'DIAGNOSTIC_ONLY',
  );
  assert.equal(
    decision({ profile: 'quick', dirtyBefore: false, dirtyAfter: false, results }),
    'DIAGNOSTIC_ONLY',
  );
  assert.equal(
    decision({
      profile: 'all',
      dirtyBefore: false,
      dirtyAfter: false,
      results: [{ status: 'FAIL' }],
    }),
    'FAIL',
  );
  assert.equal(
    decision({
      profile: 'all',
      dirtyBefore: false,
      dirtyAfter: false,
      results: [{ status: 'BLOCKED' }],
    }),
    'FAIL',
  );
  console.log('Local CI plan and fail-closed receipt self-test PASS');
  process.exit(0);
}
const profile = process.argv.find((a) => a.startsWith('--profile='))?.slice(10) ?? 'web';
if (!['quick', 'web', 'mobile', 'all'].includes(profile))
  throw new Error('Use --profile=quick|web|mobile|all');
const allowDirty = process.argv.includes('--allow-dirty');
const resumeId = process.argv.find((a) => a.startsWith('--resume='))?.slice(9);
const maxArg = process.argv.find((a) => a.startsWith('--max-gates='))?.slice(12);
const maxGates = maxArg === undefined ? Infinity : Number(maxArg);
if (
  maxArg !== undefined &&
  (!/^\d+$/.test(maxArg) || !Number.isSafeInteger(maxGates) || maxGates < 1)
)
  throw Error('Invalid --max-gates');
if (
  (resumeId || maxArg) &&
  (allowDirty ||
    profile === 'quick' ||
    process.argv.includes('--reuse-deps') ||
    process.argv.some((a) => a.startsWith('--gate=')))
)
  throw Error('Resumable local CI requires a clean full-profile run with frozen dependencies.');
const requestedGates = process.argv.filter((a) => a.startsWith('--gate=')).map((a) => a.slice(7));
if (requestedGates.length && !allowDirty)
  throw new Error('--gate requires --allow-dirty; selected checks are diagnostic only.');
const install =
  !allowDirty &&
  profile !== 'quick' &&
  profile !== 'mobile' &&
  !process.argv.includes('--reuse-deps');
const fullPlan = planFor(profile, install);
if (requestedGates.some((id) => !fullPlan.some((s) => s.id === id)))
  throw new Error('Unknown gate ID; use --plan.');
const included = new Set(requestedGates);
for (let i = fullPlan.length - 1; i >= 0; i--) {
  if (included.has(fullPlan[i].id))
    for (const prerequisite of fullPlan[i].requires ?? []) included.add(prerequisite);
}
const steps = requestedGates.length ? fullPlan.filter((s) => included.has(s.id)) : fullPlan;
if (process.argv.includes('--plan')) {
  console.log(JSON.stringify({ profile, install, steps }, null, 2));
  process.exit(0);
}
function git(args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('Git state could not be verified');
  return r.stdout.trim();
}
const head = git(['rev-parse', 'HEAD']);
const dirtyBefore = git(['status', '--porcelain=v1', '--untracked-files=all']) !== '';
if (dirtyBefore && !allowDirty)
  throw new Error('Use a clean exact-commit checkout; --allow-dirty is diagnostic only.');
const logRoot = resolve(root, '.tmp', 'local-ci');
mkdirSync(logRoot, { recursive: true, mode: 0o700 });
const lockSha256 = createHash('sha256')
  .update(readFileSync(resolve(root, 'package-lock.json')))
  .digest('hex');
const planSha256 = createHash('sha256').update(JSON.stringify(steps)).digest('hex');
const hashFile = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
let directory, startedAt, results;
if (resumeId) {
  if (!new RegExp('^' + head.slice(0, 12) + '-[A-Za-z0-9]+$').test(resumeId))
    throw Error('Invalid resume ID');
  directory = resolve(logRoot, resumeId);
  if (realpathSync(directory) !== directory) throw Error('Invalid resume directory');
  const receipt = JSON.parse(readFileSync(resolve(directory, 'receipt.json'), 'utf8'));
  if (
    receipt.schemaVersion !== 2 ||
    receipt.status !== 'PAUSED' ||
    receipt.head !== head ||
    receipt.profile !== profile ||
    receipt.lockSha256 !== lockSha256 ||
    receipt.planSha256 !== planSha256 ||
    receipt.dirtyBefore !== false ||
    receipt.dirtyAfter !== false ||
    receipt.sameHead !== true ||
    receipt.frozenInstall !== (profile === 'mobile' ? null : install) ||
    JSON.stringify(receipt.plannedGates) !== JSON.stringify(steps.map((s) => s.id)) ||
    !Array.isArray(receipt.results) ||
    receipt.results.length >= steps.length ||
    !receipt.results.every(
      (result, i) =>
        result.id === steps[i].id &&
        result.status === 'PASS' &&
        result.exitCode === 0 &&
        result.log === result.id + '.log' &&
        result.logSha256 === hashFile(resolve(directory, result.log)),
    )
  )
    throw Error('Resume receipt failed exact-SHA, plan, or evidence verification');
  startedAt = receipt.startedAt;
  results = receipt.results;
} else {
  directory = mkdtempSync(resolve(logRoot, head.slice(0, 12) + '-'));
  startedAt = new Date().toISOString();
  results = [];
}
function checkpoint(status, dirtyAfter = null, sameHead = null) {
  const receipt = {
    schemaVersion: 2,
    head,
    profile,
    status,
    dirtyBefore,
    dirtyAfter,
    sameHead,
    frozenInstall: profile === 'mobile' ? null : install,
    lockSha256,
    planSha256,
    startedAt,
    updatedAt: new Date().toISOString(),
    plannedGates: steps.map((s) => s.id),
    results,
    productionAdmission: 'NOT_VERIFIED',
    externalLiveNeon: 'NOT_RUN_LOCAL_ONLY',
  };
  const temporary = resolve(directory, 'receipt.tmp');
  writeFileSync(temporary, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
  renameSync(temporary, resolve(directory, 'receipt.json'));
}
checkpoint('RUNNING');
const safeEnv = { ...process.env, CI: 'true' };
// All database verification goes through the disposable isolated PG18 harness.
for (const key of Object.keys(safeEnv)) {
  if (
    /^(DATABASE_URL|DIRECT_DATABASE_URL|NEON_API_KEY|PGHOST|PGHOSTADDR|PGPORT|PGUSER|PGPASSWORD|PGDATABASE|PGSERVICE|PGSERVICEFILE|PGOPTIONS|CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|GITHUB_TOKEN|GH_TOKEN)$/.test(
      key,
    )
  )
    delete safeEnv[key];
}
const initialCompleted = results.length;
for (const s of steps.slice(initialCompleted)) {
  if (results.length - initialCompleted >= maxGates) break;
  if (s.requires?.some((id) => results.find((r) => r.id === id)?.status !== 'PASS')) {
    results.push({ id: s.id, status: 'BLOCKED', reason: 'prerequisite failed' });
    checkpoint('RUNNING');
    continue;
  }
  if (
    s.id !== 'frozen-install' &&
    results.find((r) => r.id === 'frozen-install')?.status === 'FAIL'
  ) {
    results.push({ id: s.id, status: 'BLOCKED', reason: 'frozen install failed' });
    checkpoint('RUNNING');
    continue;
  }
  const log = resolve(directory, s.id + '.log');
  const fd = openSync(log, 'w', 0o600);
  const begin = Date.now();
  let result;
  try {
    result = spawnSync(s.command, s.args, {
      cwd: resolve(root, s.cwd ?? '.'),
      env: {
        ...(s.cleanSchoolEnv
          ? Object.fromEntries(
              Object.entries(safeEnv).filter(([key]) => !key.startsWith('SCHOOL_')),
            )
          : safeEnv),
        ...s.env,
      },
      stdio: ['ignore', fd, fd],
    });
  } finally {
    closeSync(fd);
  }
  const status = result.status === 0 ? 'PASS' : 'FAIL';
  results.push({
    id: s.id,
    status,
    exitCode: result.status,
    signal: result.signal,
    durationMs: Date.now() - begin,
    log: s.id + '.log',
    logSha256: hashFile(log),
  });
  checkpoint('RUNNING');
  console.log(status + ' ' + s.id + ' (' + results.at(-1).durationMs + ' ms)');
}
const sameHead = git(['rev-parse', 'HEAD']) === head;
const dirtyAfter = !sameHead || git(['status', '--porcelain=v1', '--untracked-files=all']) !== '';
const complete = results.length === steps.length;
const baseStatus = decision({
  profile,
  dirtyBefore: dirtyBefore || allowDirty || (!install && profile !== 'mobile'),
  dirtyAfter,
  results,
});
const status = !complete && baseStatus === 'LOCAL_PASS' ? 'PAUSED' : baseStatus;
checkpoint(status, dirtyAfter, sameHead);
console.log(
  JSON.stringify({
    status,
    head,
    receipt: resolve(directory, 'receipt.json'),
    pass: results.filter((r) => r.status === 'PASS').length,
    total: steps.length,
    completed: results.length,
    ...(status === 'PAUSED' ? { resumeId: directory.split('/').at(-1) } : {}),
  }),
);
process.exitCode =
  status === 'FAIL'
    ? 1
    : status === 'PAUSED'
      ? 3
      : status === 'DIAGNOSTIC_ONLY' && profile !== 'quick'
        ? 2
        : 0;
