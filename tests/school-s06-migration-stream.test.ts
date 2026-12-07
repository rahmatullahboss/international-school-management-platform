import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, root)), 'utf8');
const s06Id = '202612070001_S06-01_school_instructional_calendar';
const s06File = 'infra/database/post-integration-migrations/' + s06Id + '.sql';

describe('S06 instructional-calendar migration stream is distinct from S05 grading', () => {
  it('pins the calendar migration receipt to S06-01, never the reserved S05 BASIC-29 stream', () => {
    const sql = read(s06File);
    expect(sql).toContain(`VALUES('${s06Id}','S06-01',`);
    expect(sql).not.toContain("'BASIC-29'");
    expect(sql).toContain('CREATE FUNCTION platform.basic_school_instructional_calendar');
    expect(sql).toContain('published_calendar_days_immutable');
  });

  it('uses the same candidate filename in the isolated PG18 harness, never auto-applies it', () => {
    const harness = read('tests/integration/verify-basic-v1-local-postgres.sh');
    expect(harness).toContain('SCHOOL_S06_CANDIDATE');
    expect(harness).toContain(s06File);
    // Calendar is admitted only after S05's last schema/credential revision.
    expect(harness.indexOf('202612070002_BASIC-35_component_correction_decision.sql')).toBeLessThan(
      harness.indexOf(s06File),
    );
    const sql = read(s06File);
    expect(sql).toContain('202612070002_BASIC-35_component_correction_decision');
    expect(sql).toContain('current_count <> 56');
    expect(sql).toContain('num<>57');
    const manifest = JSON.parse(read('infra/database/basic-v1-migration-manifest.json')) as {
      migrations: { id: string; stream: string }[];
    };
    expect(manifest.migrations.some((m) => m.id === s06Id)).toBe(false);
    expect(manifest.migrations.some((m) => m.stream === 'S06-01')).toBe(false);
    expect(new Set(manifest.migrations.map((m) => m.id)).size).toBe(manifest.migrations.length);
  });
});
