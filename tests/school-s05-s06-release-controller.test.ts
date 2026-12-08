import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));
const entrypoint = path.join(root, 'scripts/release-school-s05-s06.mjs');
const manifest = JSON.parse(
  readFileSync(path.join(root, 'infra/database/school-s05-s06-release-manifest.json'), 'utf8'),
) as {
  family: string;
  migrations: Array<{
    order: number;
    stream: string;
    id: string;
    path: string;
    sha256: string;
    signedRuntimeCountAfter: number;
  }>;
};
let fakeBin: string;
let log: string;
beforeAll(() => {
  fakeBin = mkdtempSync(path.join(os.tmpdir(), 'school-s05-s06-cli-'));
  log = path.join(fakeBin, 'calls.log');
  const executable = path.join(fakeBin, 'psql');
  const s05Receipts = manifest.migrations
    .slice(0, 11)
    .map((m) => `${m.stream}\t${m.id}`)
    .join('\n');
  const mock =
    [
      '#!/usr/bin/env node',
      "const fs=require('node:fs');",
      'const args=process.argv.slice(2);',
      "fs.appendFileSync(process.env.FAKE_PSQL_LOG, JSON.stringify(args)+'\\n');",
      "if(args.includes('--single-transaction')) process.exit(39);",
      "const c=args.indexOf('-c');",
      'if(c>=0){',
      ' const q=args[c+1];',
      " if(q.includes('SELECT stream_id,migration_id')){",
      "   if(process.env.FAKE_PSQL_STATE==='out-of-order')",
      "     console.log('BASIC-31\\t202612060006_BASIC-31_component_marks_commands');",
      "   if(process.env.FAKE_PSQL_STATE==='s05-complete') console.log(" +
        JSON.stringify(s05Receipts) +
        ');',
      '   process.exit(0);',
      ' }',
      " console.log(process.env.FAKE_PSQL_STATE==='s05-complete'?'125\\t1\\t56':(process.env.FAKE_PSQL_STATE==='count-drift'?'114\\t1\\t55':'114\\t1\\t54'));",
      ' process.exit(0);',
      '}',
      "const f=args.indexOf('-f');",
      "const filename=f>=0?args[f+1]:'';",
      "const s05ready=process.env.FAKE_PSQL_STATE==='s05-complete';",
      "if(filename.includes('school-s05-29-35')) console.log('admission|'+(s05ready?'S05_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED':'BLOCKED_S05_NOT_APPLIED')+'|f');",
      "else if(filename.includes('school-s05-29-37c')) console.log('admission|'+(s05ready?'S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED':'BLOCKED_S05_NOT_APPLIED')+'|f');",
      "else if(filename.includes('school-s06-01-02')) console.log('admission|'+(s05ready?'S06_01_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED':'BLOCKED_S05_INCOMPLETE')+'|f');",
      'else process.exit(40);',
    ].join('\n') + '\n';
  writeFileSync(executable, mock, 'utf8');
  chmodSync(executable, 0o700);
  const dockerMock = path.join(fakeBin, 'docker');
  const dockerProgram =
    [
      '#!/usr/bin/env node',
      "const fs=require('node:fs');",
      'const args=process.argv.slice(2);',
      "if(args[0]!=='inspect' || args[1]!=='--format')process.exit(8);",
      'const name=args.at(-1);',
      'const root=process.env.SCHOOL_V1_PG_ROOT;',
      'const sandbox=process.env.TMPDIR;',
      "const variant=process.env.FAKE_DOCKER_VARIANT||'safe';",
      'const result={',
      "  Name:'/'+name, State:{Running:variant!=='stopped'},",
      "  Config:{Image:variant.startsWith('pg17')?'postgres:17':'postgres:18'},",
      "  HostConfig:{NetworkMode:variant==='bridge'?'bridge':'none',",
      "    AutoRemove:variant!=='no-autoremove',Tmpfs:{'/var/lib/postgresql':''},",
      "    Privileged:variant==='privileged',PidMode:'',IpcMode:'',",
      "    PortBindings:variant==='ports'?{'5432/tcp':[{}]}:{},",
      "    Mounts:[{Type:'bind',Source:root,Target:root,ReadOnly:true},",
      "      {Type:'bind',Source:sandbox,Target:sandbox,ReadOnly:false}]},",
      '  Mounts:[',
      "    {Type:'bind',Source:root,Destination:root,RW:false},",
      "    {Type:'bind',Source:sandbox,Destination:sandbox,RW:true},",
      '  ],',
      '};',
      "if(variant==='extra-mount')result.Mounts.push({Type:'bind',Source:'/host/postgres',Destination:'/var/run/postgresql',RW:true});",
      "if(variant.startsWith('pg17'))result.Mounts.push({Type:'volume',Name:variant==='pg17-named'?'persistent-data':'a'.repeat(64),Driver:'local',Destination:'/var/lib/postgresql/data',RW:true});",
      "if(variant==='wrong-name')result.Name='/different-container';",
      'console.log(JSON.stringify(result));',
    ].join('\n') + '\n';
  writeFileSync(dockerMock, dockerProgram, 'utf8');
  chmodSync(dockerMock, 0o700);
});
afterAll(() => rmSync(fakeBin, { recursive: true, force: true }));

function run(args: string[], scenario = 'healthy', overrides: Record<string, string> = {}) {
  writeFileSync(log, '');
  const result = spawnSync(process.execPath, [entrypoint, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 20_000,
    env: {
      ...process.env,
      PATH: fakeBin + path.delimiter + process.env.PATH,
      SCHOOL_PRODUCTION_DATABASE_URL:
        'postgresql://postgres:do-not-print@db.fzwvenbipiaqgexkpuhb.supabase.co:5432/postgres?sslmode=verify-full',
      SCHOOL_RELEASE_DB_WRITE: 'UNAUTHORIZED',
      FAKE_PSQL_LOG: log,
      FAKE_PSQL_STATE: scenario,
      ...overrides,
    },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    calls: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean),
  };
}

describe('S05-S06 source-pinned production release controller', () => {
  it('pins exact BASIC-29 through 37C and then S06-01 and S06-02 source hashes', () => {
    expect(manifest.family).toBe('S05-BASIC-29-37C-THEN-S06-01-02');
    expect(manifest.migrations.map((m) => m.stream)).toEqual([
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
    expect(manifest.migrations.map((m) => m.signedRuntimeCountAfter)).toEqual([
      55, 55, 56, 56, 56, 56, 56, 56, 56, 56, 56, 57, 58,
    ]);
    for (const [index, m] of manifest.migrations.entries()) {
      expect(m.order).toBe(index + 1);
      expect(path.basename(m.path, '.sql')).toBe(m.id);
      const hash = createHash('sha256')
        .update(readFileSync(path.join(root, m.path)))
        .digest('hex');
      expect(hash).toBe(m.sha256);
    }
  });
  it('makes no database call for the default offline plan', () => {
    const r = run([]);
    expect(r.status).toBe(0);
    expect(r.calls).toEqual([]);
    const plan = JSON.parse(r.stdout) as {
      mode: string;
      releaseAuthorized: boolean;
      releaseScope: string;
      migrations: unknown[];
    };
    expect(plan.mode).toBe('offline-read-only-plan');
    expect(plan.releaseScope).toBe('s05');
    expect(plan.migrations).toHaveLength(11);
    expect(plan.releaseAuthorized).toBe(false);
  });
  it('requires explicit separate S06 scope and rejects invalid or duplicate scope flags offline', () => {
    const expanded = run(['--plan', '--release-scope=s05-s06']);
    expect(expanded.status).toBe(0);
    expect(expanded.calls).toEqual([]);
    const planned = JSON.parse(expanded.stdout) as {
      releaseScope: string;
      migrations: Array<{ stream: string }>;
    };
    expect(planned.releaseScope).toBe('s05-s06');
    expect(planned.migrations).toHaveLength(13);
    expect(planned.migrations.at(-1)?.stream).toBe('S06-02');
    for (const args of [
      ['--plan', '--release-scope=all'],
      ['--plan', '--release-scope=s05', '--release-scope=s05-s06'],
    ]) {
      const denied = run(args);
      expect(denied.status).not.toBe(0);
      expect(denied.calls).toEqual([]);
    }
  });
  it('refuses S06 activation without a second independent write authorization before SQL', () => {
    const result = run(['--apply', '--release-scope=s05-s06'], 'healthy', {
      SCHOOL_RELEASE_DB_WRITE: 'AUTHORIZED',
      SCHOOL_PRODUCTION_DATABASE_URL:
        'postgresql://postgres:do-not-print@db.fzwvenbipiaqgexkpuhb.supabase.co:5432/postgres?sslmode=verify-full',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Separate S06 production write authorization is absent');
    expect(result.calls).toEqual([]);
    expect(result.stdout + result.stderr).not.toContain('do-not-print');
  });
  it('refuses S06 on an incomplete S05 ledger and only starts at S06-01 after S05 admission', () => {
    const head = spawnSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
    }).stdout.trim();
    const args = [
      '--apply',
      '--release-scope=s05-s06',
      '--expected-head=' + head,
      '--expected-baseline-ledger=114',
    ];
    const environment = {
      SCHOOL_RELEASE_DB_WRITE: 'AUTHORIZED',
      SCHOOL_S06_RELEASE_DB_WRITE: 'AUTHORIZED',
      SCHOOL_PRODUCTION_DATABASE_URL:
        'postgresql://postgres:do-not-print@db.fzwvenbipiaqgexkpuhb.supabase.co:5432/postgres?sslmode=verify-full',
    };
    const incomplete = run(args, 'healthy', environment);
    expect(incomplete.status).not.toBe(0);
    expect(incomplete.stderr).toContain('S06 release requires separately completed');
    expect(incomplete.calls.every((call) => !call.includes('--single-transaction'))).toBe(true);

    // The psql mock intentionally fails at the first attempted migration, so
    // the sole write attempt must be S06-01, never an S05 retry or S06-02.
    const ready = run(args, 's05-complete', environment);
    expect(ready.status).not.toBe(0);
    expect(ready.stderr).toContain('Atomic migration S06-01 failed');
    const writes = ready.calls
      .map((line) => JSON.parse(line) as string[])
      .filter((call) => call.includes('--single-transaction'));
    expect(writes).toHaveLength(1);
    expect(writes[0]?.some((arg) => arg.includes('S06-01_school_instructional_calendar.sql'))).toBe(
      true,
    );
    expect(ready.stdout + ready.stderr).not.toContain('do-not-print');
  });

  it('reads the zero-stage catalog without SQL mutations or connection secret output', () => {
    const r = run(['--inspect', '--expected-baseline-ledger=114']);
    expect(r.status).toBe(0);
    expect(r.calls).toHaveLength(5);
    const state = JSON.parse(r.stdout) as {
      state: { completed: number; ledger: number; signedRuntimeCount: number; next: string };
      targetType: string;
      applied: boolean;
      releaseAuthorized: boolean;
    };
    expect(state.state).toMatchObject({
      completed: 0,
      ledger: 114,
      signedRuntimeCount: 54,
      next: 'BASIC-29',
    });
    expect(state.applied).toBe(false);
    expect(state.targetType).toBe('school-production-project');
    expect(state.releaseAuthorized).toBe(false);
    expect(r.calls.every((call) => !call.includes('--single-transaction'))).toBe(true);
    expect(r.stdout + r.stderr).not.toContain('do-not-print');
  });
  it('rejects wrong project, TLS, and libpq redirects during inspection before any SQL', () => {
    const badUrls = [
      'postgresql://postgres:do-not-print@localhost:5432/postgres?sslmode=verify-full',
      'postgresql://postgres:do-not-print@db.anotherproject123.supabase.co:5432/postgres?sslmode=verify-full',
      'postgresql://postgres:do-not-print@db.fzwvenbipiaqgexkpuhb.supabase.co:5432/postgres?sslmode=require',
      'postgresql://postgres:do-not-print@db.fzwvenbipiaqgexkpuhb.supabase.co:5432/postgres?sslmode=verify-full&host=other.invalid',
    ];
    for (const url of badUrls) {
      const denied = run(['--inspect', '--expected-baseline-ledger=114'], 'healthy', {
        SCHOOL_PRODUCTION_DATABASE_URL: url,
      });
      expect(denied.status).not.toBe(0);
      expect(denied.calls).toEqual([]);
      expect(denied.stdout + denied.stderr).not.toContain('do-not-print');
    }
    const redirected = run(['--inspect'], 'healthy', {
      PGHOST: 'other.invalid',
    });
    expect(redirected.status).not.toBe(0);
    expect(redirected.stderr).toContain('conflicting libpq settings');
    expect(redirected.calls).toEqual([]);
  });

  it('blocks out-of-order receipts, unexpected signed-function counts and ledger drift', () => {
    const a = run(['--inspect'], 'out-of-order');
    expect(a.status).not.toBe(0);
    expect(a.stderr).toContain('Out-of-order');
    const b = run(['--inspect'], 'count-drift');
    expect(b.status).not.toBe(0);
    expect(b.stderr).toContain('Signed-runtime function drift');
    const d = run(['--inspect', '--expected-baseline-ledger=113']);
    expect(d.status).not.toBe(0);
    expect(d.stderr).toContain('Ledger differs');
    for (const r of [a, b, d]) {
      expect(r.calls.every((call) => !call.includes('--single-transaction'))).toBe(true);
    }
  });
  it('rechecks all three read-only ACL/receipt preflights before every resumed or next migration', () => {
    const controller = readFileSync(entrypoint, 'utf8');
    expect(controller).toContain('completed < 7');
    expect(controller).toContain('completed < 11');
    expect(controller).toContain('completed < 12');
    expect(controller).toContain('checkPreflight(preflightFiles.s05, basicStatus)');
    expect(controller).toContain('checkPreflight(preflightFiles.s05Full, fullS05Status)');
    expect(controller).toContain('checkPreflight(preflightFiles.s06, s06Status)');
    const harness = readFileSync(
      path.join(root, 'tests/integration/verify-basic-v1-local-postgres.sh'),
      'utf8',
    );
    expect(harness).toContain('SCHOOL_REVIEWED_RELEASE_RUNNER_QA');
    expect(harness).toContain('SCHOOL_REVIEWED_RELEASE_RESUME_QA');
    expect(harness).toContain('SCHOOL_REVIEWED_RELEASE_S06_QA');
    expect(harness).toContain('SCHOOL_S06_RELEASE_DB_WRITE=AUTHORIZED');
    expect(harness).toContain('--release-scope=s05-s06');
    expect(harness).toContain('SCHOOL_PRODUCTION_DATABASE_URL=postgres');
    expect(harness).toContain('no external database URL');
  });
  it('validates the exact School direct or session-pooler project URI offline', () => {
    const project = 'fzwvenbipiaqgexkpuhb';
    const direct = run(['--verify-target'], 'healthy', {
      SCHOOL_PRODUCTION_DATABASE_URL:
        'postgresql://postgres:do-not-print@db.' +
        project +
        '.supabase.co:5432/postgres?sslmode=verify-full',
    });
    expect(direct.status).toBe(0);
    expect(direct.calls).toEqual([]);
    const parsed = JSON.parse(direct.stdout) as {
      projectRef: string;
      tls: string;
      releaseAuthorized: boolean;
      liveConnectionVerified: boolean;
    };
    expect(parsed).toMatchObject({
      projectRef: project,
      tls: 'verify-full',
      releaseAuthorized: false,
      liveConnectionVerified: false,
    });
    const pool = run(['--verify-target'], 'healthy', {
      SCHOOL_PRODUCTION_DATABASE_URL:
        'postgresql://postgres.' +
        project +
        ':do-not-print@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=verify-full',
    });
    expect(pool.status).toBe(0);
    expect(pool.calls).toEqual([]);
    expect(pool.stdout + pool.stderr).not.toContain('do-not-print');
  });

  it('blocks wrong project, username, TLS mode, port, database or libpq overrides', () => {
    const ref = 'fzwvenbipiaqgexkpuhb';
    const cases = [
      'postgresql://postgres:do-not-print@localhost:5432/postgres?sslmode=verify-full',
      'postgresql://postgres:do-not-print@db.anotherproject123.supabase.co:5432/postgres?sslmode=verify-full',
      'postgresql://postgres.other:do-not-print@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=verify-full',
      'postgresql://postgres:do-not-print@db.' + ref + '.supabase.co:5432/postgres?sslmode=require',
      'postgresql://postgres:do-not-print@db.' +
        ref +
        '.supabase.co:6543/postgres?sslmode=verify-full',
      'postgresql://postgres:do-not-print@db.' +
        ref +
        '.supabase.co:5432/other?sslmode=verify-full',
      'postgresql://postgres:do-not-print@db.' +
        ref +
        '.supabase.co:5432/postgres?sslmode=verify-full&host=evil.invalid',
      'postgresql://postgres:do-not-print@db.' +
        ref +
        '.supabase.co:5432/postgres?sslmode=verify-full&sslmode=disable',
      'postgresql://postgres:do-not-print@db.' +
        ref +
        '.supabase.co:5432/postgres?sslmode=verify-full&dbname=wrong',
      'postgresql://postgres:do-not-print@db.' +
        ref +
        '.supabase.co:5432/postgres?sslmode=verify-full#fragment',
    ];
    for (const uri of cases) {
      const result = run(['--verify-target'], 'healthy', { SCHOOL_PRODUCTION_DATABASE_URL: uri });
      expect(result.status).not.toBe(0);
      expect(result.calls).toHaveLength(0);
      expect(result.stdout + result.stderr).not.toContain('do-not-print');
    }
    const ambient = run(['--verify-target'], 'healthy', {
      SCHOOL_PRODUCTION_DATABASE_URL:
        'postgresql://postgres:do-not-print@db.' +
        ref +
        '.supabase.co:5432/postgres?sslmode=verify-full',
      PGHOST: 'example.invalid',
    });
    expect(ambient.status).not.toBe(0);
    expect(ambient.stderr).toContain('conflicting libpq settings');
    expect(ambient.calls).toHaveLength(0);
  });

  it('refuses a wrong-project authorized apply before any database call', () => {
    const result = run(['--apply'], 'healthy', {
      SCHOOL_RELEASE_DB_WRITE: 'AUTHORIZED',
      SCHOOL_PRODUCTION_DATABASE_URL:
        'postgresql://postgres:do-not-print@localhost:5432/postgres?sslmode=verify-full',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('pinned School project');
    expect(result.calls).toHaveLength(0);
  });

  it('accepts only an actually constrained Docker fixture for offline target verification', () => {
    const target = {
      SCHOOL_PRODUCTION_DATABASE_URL: 'postgres',
      SCHOOL_REVIEWED_RELEASE_RUNNER_QA: '1',
      SCHOOL_V1_PG_CONTAINER: 'school-v1-pg18-testfixture123',
      SCHOOL_V1_PG_ROOT: path.resolve(root),
      TMPDIR: fakeBin,
    };
    const accepted = run(['--verify-target'], 'healthy', target);
    expect(accepted.status).toBe(0);
    const parsed = JSON.parse(accepted.stdout) as {
      targetType: string;
      tls: string;
      releaseAuthorized: boolean;
    };
    expect(parsed).toMatchObject({
      targetType: 'isolated-fixture',
      tls: 'local-isolation',
      releaseAuthorized: false,
    });
    expect(accepted.calls).toEqual([]);
    // Official PostgreSQL 17 allocates a unique anonymous /data volume and
    // Docker --rm deletes it. That is not a named/persistent host volume.
    const pg17 = run(['--verify-target'], 'healthy', {
      ...target,
      FAKE_DOCKER_VARIANT: 'pg17-anonymous',
    });
    expect(pg17.status).toBe(0);
    expect(pg17.calls).toEqual([]);
    for (const variant of [
      'pg17-named',
      'no-autoremove',
      'bridge',
      'ports',
      'privileged',
      'extra-mount',
      'wrong-name',
      'stopped',
    ]) {
      const blocked = run(['--verify-target'], 'healthy', {
        ...target,
        FAKE_DOCKER_VARIANT: variant,
      });
      expect(blocked.status).not.toBe(0);
      expect(blocked.calls).toEqual([]);
      expect(blocked.stderr).toContain('network-isolated');
    }
  });

  it('does not trust a QA flag or fake container name without matching identity', () => {
    const target = {
      SCHOOL_PRODUCTION_DATABASE_URL: 'postgres',
      SCHOOL_REVIEWED_RELEASE_RUNNER_QA: '1',
      SCHOOL_V1_PG_CONTAINER: 'school-v1-pg18-testfixture123',
      SCHOOL_V1_PG_ROOT: path.resolve(root),
      TMPDIR: fakeBin,
    };
    for (const change of [
      { SCHOOL_V1_PG_CONTAINER: 'other-container' },
      { SCHOOL_V1_PG_ROOT: '/tmp/wrong-source' },
      { TMPDIR: '/invalid/external' },
    ]) {
      const r = run(['--verify-target'], 'healthy', { ...target, ...change });
      expect(r.status).not.toBe(0);
      expect(r.calls).toHaveLength(0);
      expect(r.stderr).toContain('identity could not be verified');
    }
  });

  it('refuses unreviewed apply without launching any PostgreSQL command', () => {
    const a = run(['--apply']);
    expect(a.status).not.toBe(0);
    expect(a.stderr).toContain('write authorization is absent');
    expect(a.calls).toHaveLength(0);
    const b = run([
      '--apply',
      '--expected-head=' + '0'.repeat(40),
      '--expected-baseline-ledger=114',
    ]);
    expect(b.status).not.toBe(0);
    expect(b.stderr).toContain('write authorization is absent');
    expect(b.calls).toHaveLength(0);
  });
});
