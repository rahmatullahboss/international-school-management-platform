import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, it } from 'node:test';
import process from 'node:process';

const root = fileURLToPath(new URL('../../', import.meta.url));
const executable = path.join(root, 'scripts/inspect-school-s07.mjs');
const clean = { ...process.env };
for (const k of Object.keys(clean)) {
  if (
    k.startsWith('PG') ||
    k === 'DATABASE_URL' ||
    k === 'SCHOOL_PRODUCTION_DATABASE_URL' ||
    k === 'SCHOOL_REVIEWED_RELEASE_RUNNER_QA' ||
    k === 'SCHOOL_V1_PG_CONTAINER'
  ) {
    delete clean[k];
  }
}
/** @param {string[]} args @param {NodeJS.ProcessEnv} [env] */
function run(args, env = clean) {
  return spawnSync(process.execPath, [executable, ...args], {
    cwd: root,
    env,
    encoding: 'utf8',
    timeout: 12000,
    maxBuffer: 8192,
  });
}

void describe('S07 read-only Production inspection admission (no live connection)', () => {
  void it('defaults to an offline and non-authorizing plan', () => {
    const result = run([]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"mode":"offline-read-only-plan"/);
    assert.match(
      result.stdout,
      /"auditSha256":"ba5ca009161cc8339adb4bf0f917719c26e2df968a979468dbeb8d98e388b130"/,
    );
    assert.match(result.stdout, /"releaseAuthorized":false/);
    assert.match(result.stdout, /"applied":false/);
    assert.match(result.stdout, /"liveConnectionVerified":false/);
  });

  void it('rejects missing target and emits neither secrets nor SQL results', () => {
    const result = run(['--inspect']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Pinned School target or TLS verification failed/);
    assert.doesNotMatch(
      result.stdout + result.stderr,
      /password=|invoice_number|student_profile_id/,
    );
  });

  void it('rejects forged School host, unverified TLS and redirect parameters before connecting', () => {
    const credentials = [
      'postgresql://postgres:canary-secret@example.com:5432/postgres?sslmode=verify-full',
      'postgresql://postgres:canary-secret@db.fzwvenbipiaqgexkpuhb.supabase.co:5432/postgres?sslmode=disable',
      'postgresql://postgres:canary-secret@db.fzwvenbipiaqgexkpuhb.supabase.co:5432/postgres?sslmode=verify-full&host=evil.example',
    ];
    for (const uri of credentials) {
      const result = run(['--inspect'], { ...clean, SCHOOL_PRODUCTION_DATABASE_URL: uri });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Pinned School target or TLS verification failed/);
      assert.doesNotMatch(result.stdout + result.stderr, /canary-secret|evil.example/);
    }
  });

  void it('has no apply or migration flag, even with a requested write mode', () => {
    for (const flag of ['--apply', '--deploy', '--inspect --apply']) {
      const result = run(flag.split(' '));
      assert.equal(result.status, 2);
      assert.match(result.stderr, /only --plan and --inspect are supported/);
    }
  });
});
