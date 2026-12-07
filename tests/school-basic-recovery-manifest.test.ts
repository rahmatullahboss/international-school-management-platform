import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('infra/database/basic-v1-migration-manifest.json', root)),
    'utf8',
  ),
) as {
  migrations: Array<{ order: number; id: string; stream: string; path: string }>;
};
const recovery = readFileSync(
  fileURLToPath(new URL('tests/integration/verify-basic-v1-populated-recovery.sh', root)),
  'utf8',
);

describe('BASIC populated PostgreSQL recovery receipt count follows canonical manifest', () => {
  it('uses unique, ordered canonical BASIC receipts, including the student pagination migration', () => {
    const rows = manifest.migrations.filter((m) => m.stream.startsWith('BASIC-'));
    expect(rows.length).toBeGreaterThanOrEqual(25);
    expect(new Set(rows.map((m) => m.stream)).size).toBe(rows.length);
    expect(new Set(rows.map((m) => m.id)).size).toBe(rows.length);
    // The global manifest also contains AUTH streams; BASIC order values need
    // to be strictly increasing, not necessarily contiguous.
    expect(rows.every((m, i) => i === 0 || m.order > rows[i - 1].order)).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-25')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-27')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-28')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-29')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-30')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-31')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-32')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-33')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-34')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-35')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-36')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-37A')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-37B')).toBe(true);
    expect(rows.some((m) => m.stream === 'BASIC-37C')).toBe(true);
  });

  it('matches both legacy and native-receipt counts in the canonical manifest', () => {
    const rows = manifest.migrations.filter((m) => m.stream.startsWith('BASIC-'));
    const legacyCount = rows.filter(
      (m) =>
        ![
          'BASIC-25',
          'BASIC-27',
          'BASIC-28',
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
        ].includes(m.stream),
    ).length;
    expect(recovery).toContain(`expected_basic_receipts=${legacyCount}`);
    expect(recovery).toContain(`expected_basic_receipts=${rows.length}`);
    expect(recovery).toContain('SCHOOL_NATIVE_AUTH');
    expect(recovery).toContain('BASIC-25 pagination receipt missing');
    expect(recovery).toContain('BASIC-27 grade-subject receipt missing');
    expect(recovery).toContain('BASIC-28 grading policy receipt missing');
    expect(recovery).toContain('BASIC-29 exam policy binding receipt missing');
    expect(recovery).toContain('BASIC-30 component preview receipt missing');
    expect(recovery).toContain('BASIC-31 component writer receipt missing');
    expect(recovery).toContain('BASIC-32 frozen GPA receipt missing');
    expect(recovery).toContain('BASIC-33 atomic publication receipt missing');
    expect(recovery).toContain('BASIC-34 correction request receipt missing');
    expect(recovery).toContain('BASIC-35 correction decision receipt missing');
    expect(recovery).toContain('BASIC-36 family published reports receipt missing');
    expect(recovery).toContain('BASIC-37A effective correction source receipt missing');
    expect(recovery).toContain('BASIC-37B correction source provenance receipt missing');
    expect(recovery).toContain('BASIC-37C atomic repeat correction receipt missing');
    expect(recovery).toContain('SCHOOL_S05_FAMILY_CANDIDATE');
    expect(recovery).toContain("current_setting('school.expected_basic_receipts')::int");
  });

  it('checks both independent cold restores without relaxing actual data, RLS or ACL integrity', () => {
    expect(recovery.match(/\brestore_once\b/g)?.length).toBeGreaterThanOrEqual(3);
    expect(recovery).toContain('Recovery fingerprint differs');
    expect(recovery).toContain('Private ACL recovery');
    expect(recovery).toContain('RLS recovery');
    expect(recovery).toContain('Populated print/photo recovery');
  });

  it('requires the isolated PG18 harness and does not target Production', () => {
    expect(recovery).toContain('SCHOOL_V1_PG_CONTAINER:?run through isolated Basic V1 harness');
    expect(recovery).toContain('--network none');
    expect(recovery).toContain('POSTGRES_HOST_AUTH_METHOD=trust');
  });
});
