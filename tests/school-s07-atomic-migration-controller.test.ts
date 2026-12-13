import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

function run(args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, ['scripts/release-school-s07.mjs', ...args], {
    env: { ...process.env, SCHOOL_S07_ATOMIC_MIGRATION_QA: '0', ...extraEnv },
    encoding: 'utf8',
    timeout: 15000,
  });
}

describe('S07 source-pinned atomic migration rehearsal', () => {
  it('plans all six immutable SQL sources without authorizing a production write', () => {
    const result = run(['--plan']);
    expect(result.status).toBe(0);
    const plan: unknown = JSON.parse(result.stdout);
    expect(plan).toMatchObject({
      projectRef: 'fzwvenbipiaqgexkpuhb',
      bundleSha256: '3bc5316a2616ed147e355e5163cd6d49e18e5226888dab7474fdc360e00c6ef8',
      postgresMajors: [17, 18],
      atomic: true,
      productionAuthorized: false,
      applied: false,
      status: 'QA_CANDIDATE_ONLY',
    });
    expect(plan).toHaveProperty('sources.length', 6);
    expect(plan).toHaveProperty('sources.5', [
      'infra/database/verification/s07-signed-review-consumption-candidate.sql',
      '860c05feed7f51600570fd0c3d2baef6474dbd6d3e8296096d3a7dd178ebe641',
    ]);
  });
  it('refuses live apply or inspection modes', () => {
    for (const mode of ['--apply', '--inspect', '--qa --apply']) {
      const result = run([mode]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Only offline plan or disposable QA is supported');
    }
  });
  it('refuses QA without the actual disposable harness opt-in', () => {
    const result = run(['--qa']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Disposable S07 harness required');
  });
  it('refuses a production database URI even with QA enabled', () => {
    const result = run(['--qa'], {
      SCHOOL_S07_ATOMIC_MIGRATION_QA: '1',
      SCHOOL_V1_PG_CONTAINER: 'school-v1-pg18-fake',
      SCHOOL_V1_PG_ROOT: process.cwd(),
      PGDATABASE: 'postgresql://invalid.example/postgres',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Disposable S07 harness required');
  });
});
