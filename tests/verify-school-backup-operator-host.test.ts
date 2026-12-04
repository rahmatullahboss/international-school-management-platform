import { describe, expect, it } from 'vitest';
import { inspectBackupHost } from '../scripts/verify-school-backup-operator-host.mjs';

const baseEnv = {
  SCHOOL_BACKUP_SOURCE_SERVICE: 'schoolprod',
  SCHOOL_BACKUP_RESTORE_SERVICE: 'isolatedrestore',
  SCHOOL_BACKUP_AGE_RECIPIENT: 'age1' + 'q'.repeat(58),
  SCHOOL_BACKUP_RCLONE_TARGET: 'offsite:school-prod/encrypted',
  PGSERVICEFILE: '/private/service.conf',
  PGPASSFILE: '/private/pgpass',
};
const versions = {
  pg_dump: 'pg_dump (PostgreSQL) 17.12',
  pg_restore: 'pg_restore (PostgreSQL) 17.12',
  age: 'age v1.2.1',
  rclone: 'rclone v1.68.1',
};
const inspectFile = () => ({
  isFile: () => true,
  mode: 0o100600,
  uid: typeof process.getuid === 'function' ? process.getuid() : 0,
});

describe('school production backup operator preflight', () => {
  it('fails closed with no configured operator host', () => {
    const result = inspectBackupHost({ env: {}, versions: {}, inspectFile });
    expect(result.status).toBe('BLOCKED');
    expect(result.missing).toContain('distinctServices');
    expect(result.missing).toContain('postgres17DumpTool');
    expect(result.independentRestoreVerified).toBe(false);
  });

  it('never treats a fully configured host as backup/restore acceptance', () => {
    const result = inspectBackupHost({ env: baseEnv, versions, inspectFile });
    expect(result.status).toBe('PREREQUISITES_PRESENT_ONLY');
    expect(result.missing).toEqual([]);
    expect(result.databaseBackupVerified).toBe(false);
    expect(result.offsiteRetrievalVerified).toBe(false);
    expect(result.independentRestoreVerified).toBe(false);
    expect(result.productionAdmission).toBe('NOT_VERIFIED');
  });

  it('rejects the same source/restore service and unsupported PostgreSQL client', () => {
    const result = inspectBackupHost({
      env: { ...baseEnv, SCHOOL_BACKUP_RESTORE_SERVICE: 'schoolprod' },
      versions: { ...versions, pg_dump: 'pg_dump (PostgreSQL) 18.2' },
      inspectFile,
    });
    expect(result.status).toBe('BLOCKED');
    expect(result.missing).toContain('distinctServices');
    expect(result.missing).toContain('postgres17DumpTool');
  });

  it('refuses unprotected host files and incomplete offsite configuration', () => {
    const result = inspectBackupHost({
      env: { ...baseEnv, SCHOOL_BACKUP_RCLONE_TARGET: 'offsite:../escape' },
      versions,
      inspectFile: () => ({ isFile: () => true, mode: 0o100644, uid: process.getuid?.() ?? 0 }),
    });
    expect(result.missing).toContain('privatePgServiceFile');
    expect(result.missing).toContain('privatePgPasswordFile');
    expect(result.missing).toContain('offsiteTargetConfigured');
  });

  it('does not echo configuration identifiers or opaque placeholder strings', () => {
    const marker = '[REDACTED_SECRET]';
    const result = inspectBackupHost({
      env: { ...baseEnv, OPTIONAL_PRIVATE_VALUE: marker },
      versions,
      inspectFile,
    });
    const printed = JSON.stringify(result);
    expect(printed).not.toContain(marker);
    expect(printed).not.toContain('schoolprod');
    expect(printed).not.toContain('isolatedrestore');
    expect(printed).not.toContain('/private/pgpass');
  });
});
