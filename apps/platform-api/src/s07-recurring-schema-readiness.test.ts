import { describe, expect, it, vi } from 'vitest';
import {
  inspectS07RecurringSchemaReadiness,
  S07_RECURRING_READINESS_KEYS,
  S07_RECURRING_SCHEMA_READINESS_SQL,
} from './s07-recurring-schema-readiness.js';

const allReady = Object.fromEntries(S07_RECURRING_READINESS_KEYS.map((key) => [key, true]));

function mockDatabase(rows: readonly Record<string, unknown>[]) {
  return {
    query: vi.fn((sql: string) => {
      expect(sql).toContain('SELECT');
      return Promise.resolve([...rows]);
    }),
  };
}

describe('S07 recurring fee database schema readiness: read-only prerequisite, not activation', () => {
  it('uses one read-only SELECT and verifies the full unspoofable catalog shape', async () => {
    const db = mockDatabase([allReady]);
    await expect(inspectS07RecurringSchemaReadiness(db)).resolves.toBe(true);
    expect(db.query).toHaveBeenCalledOnce();
    expect(db.query).toHaveBeenCalledWith(S07_RECURRING_SCHEMA_READINESS_SQL);
    expect(S07_RECURRING_SCHEMA_READINESS_SQL.trimStart()).toMatch(/^SELECT\b/u);
    expect(S07_RECURRING_SCHEMA_READINESS_SQL).not.toMatch(
      /\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE|GRANT|REVOKE)\s/u,
    );
    expect(S07_RECURRING_SCHEMA_READINESS_SQL).toContain('202612080001_S07-01_recurring_fee');
    expect(S07_RECURRING_SCHEMA_READINESS_SQL).toContain('basic_fee_demands');
    expect(S07_RECURRING_SCHEMA_READINESS_SQL).toContain('s07_history_guard');
  });

  it('fails closed when any one catalog assurance is false, absent or null', async () => {
    for (const key of S07_RECURRING_READINESS_KEYS) {
      for (const wrong of [false, null, 't', 1, undefined]) {
        const db = mockDatabase([{ ...allReady, [key]: wrong }]);
        await expect(inspectS07RecurringSchemaReadiness(db)).resolves.toBe(false);
      }
      const without = { ...allReady };
      delete without[key];
      await expect(inspectS07RecurringSchemaReadiness(mockDatabase([without]))).resolves.toBe(
        false,
      );
    }
  });

  it('fails closed on extra, missing, multiple or forged database rows', async () => {
    for (const rows of [
      [],
      [allReady, allReady],
      [{ ...allReady, activationApproved: true }],
      [{ ...allReady, supported_pg: 'true' }],
      [{ ...(allReady as Record<string, unknown>), canonical_writer: {} }],
    ]) {
      await expect(inspectS07RecurringSchemaReadiness(mockDatabase(rows))).resolves.toBe(false);
    }
  });

  it('fails closed on database query failure, permission denial and connection loss', async () => {
    const query = vi.fn(() => Promise.reject(new Error('permission denied or connection closed')));
    await expect(inspectS07RecurringSchemaReadiness({ query })).resolves.toBe(false);
  });
});
