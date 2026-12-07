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
      '   process.exit(0);',
      ' }',
      " console.log(process.env.FAKE_PSQL_STATE==='count-drift'?'114\\t1\\t55':'114\\t1\\t54');",
      ' process.exit(0);',
      '}',
      "const f=args.indexOf('-f');",
      "const filename=f>=0?args[f+1]:'';",
      "if(filename.includes('school-s05-29-35')) console.log('admission|BLOCKED_S05_NOT_APPLIED|f');",
      "else if(filename.includes('school-s05-29-37c')) console.log('admission|BLOCKED_S05_NOT_APPLIED|f');",
      "else if(filename.includes('school-s06-01-02')) console.log('admission|BLOCKED_S05_INCOMPLETE|f');",
      'else process.exit(40);',
    ].join('\n') + '\n';
  writeFileSync(executable, mock, 'utf8');
  chmodSync(executable, 0o700);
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
      SCHOOL_PRODUCTION_DATABASE_URL: 'postgresql://user:do-not-print@localhost/mock',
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
      migrations: unknown[];
    };
    expect(plan.mode).toBe('offline-read-only-plan');
    expect(plan.migrations).toHaveLength(13);
    expect(plan.releaseAuthorized).toBe(false);
  });
  it('reads the zero-stage catalog without SQL mutations or connection secret output', () => {
    const r = run(['--inspect', '--expected-baseline-ledger=114']);
    expect(r.status).toBe(0);
    expect(r.calls).toHaveLength(5);
    const state = JSON.parse(r.stdout) as {
      state: { completed: number; ledger: number; signedRuntimeCount: number; next: string };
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
    expect(state.releaseAuthorized).toBe(false);
    expect(r.calls.every((call) => !call.includes('--single-transaction'))).toBe(true);
    expect(r.stdout + r.stderr).not.toContain('do-not-print');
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
