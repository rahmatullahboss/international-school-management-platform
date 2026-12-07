import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, root)), 'utf8');
const candidate =
  'infra/database/post-integration-migrations/202612070002_S06-02_calendar_amendments.sql';

describe('S06-02 append-only published-calendar revision migration admission', () => {
  it('is a separate, unadmitted forward-only stream after S06-01 and exact 57-function baseline', () => {
    const sql = read(candidate);
    const manifest = JSON.parse(read('infra/database/basic-v1-migration-manifest.json')) as {
      migrations: { id: string; stream: string; path: string }[];
    };
    expect(manifest.migrations.some((m) => m.stream === 'S06-02' || m.path === candidate)).toBe(
      false,
    );
    expect(sql).toContain("migration_id='202612070001_S06-01_school_instructional_calendar'");
    expect(sql).toContain('IF n<>57 THEN');
    expect(sql).toContain('IF num<>58 THEN');
    expect(sql).toContain("'202612070002_S06-02_calendar_amendments','S06-02'");
  });
  it('preserves original published calendar/day rows and isolates revision history', () => {
    const sql = read(candidate);
    expect(sql).toContain('CREATE TABLE academics.instructional_calendar_revision (');
    expect(sql).toContain('CREATE TABLE academics.instructional_calendar_revision_day (');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('BEFORE UPDATE OR DELETE');
    expect(sql).toContain('CREATE FUNCTION platform.basic_school_calendar_amendment(');
    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION platform.basic_school_instructional_calendar(',
    );
    expect(sql).toContain('academics.calendar.amend');
    const amendmentWriter = sql.split(
      'CREATE OR REPLACE FUNCTION platform.basic_school_instructional_calendar(',
    )[0];
    expect(amendmentWriter).not.toMatch(
      /UPDATE\s+academics\.(?:calendar_day|instructional_calendar)\s+SET/iu,
    );
    expect(amendmentWriter).not.toMatch(
      /DELETE\s+FROM\s+academics\.(?:calendar_day|instructional_calendar)\b/iu,
    );
  });
  it('makes S06-02 runnable only with the explicit isolated fixture flags', () => {
    const harness = read('tests/integration/verify-basic-v1-local-postgres.sh');
    expect(harness).toContain('SCHOOL_S06_AMENDMENT_CANDIDATE');
    expect(harness).toContain(candidate);
    expect(harness).toContain('verify-s06-calendar-amendments.sql');
    expect(harness).toContain('S06-02 requires verified S06-01 signed calendar publication');
  });
});
