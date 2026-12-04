#!/usr/bin/env node
// Read-only operator-host preflight. This script neither connects to nor modifies a database.
// No credentials, service-file contents, or backup data are ever printed.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SERVICE_NAME = /^[A-Za-z][A-Za-z0-9_-]{2,79}$/;
const ROLE = 'NOT_VERIFIED';

function safeService(value) {
  return typeof value === 'string' && SERVICE_NAME.test(value);
}

function safeFile(path, inspectFile) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) return false;
  try {
    const stat = inspectFile(path);
    return (
      stat.isFile() &&
      (stat.mode & 0o077) === 0 &&
      (typeof process.getuid !== 'function' || stat.uid === process.getuid())
    );
  } catch {
    return false;
  }
}

function pg17Version(value) {
  if (typeof value !== 'string') return false;
  const match = value.match(/\bPostgreSQL\)\s+(\d+)\.\d+/);
  return match !== null && Number(match[1]) === 17;
}

function runVersion(program) {
  try {
    const result = spawnSync(program, ['--version'], {
      encoding: 'utf8',
      timeout: 4000,
      maxBuffer: 16 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.status !== 0) return null;
    return result.stdout || result.stderr || '';
  } catch {
    return null;
  }
}

export function inspectBackupHost({
  env = process.env,
  inspectFile = statSync,
  versions = {
    pg_dump: runVersion('pg_dump'),
    pg_restore: runVersion('pg_restore'),
    age: runVersion('age'),
    rclone: runVersion('rclone'),
  },
} = {}) {
  const source = env.SCHOOL_BACKUP_SOURCE_SERVICE;
  const restore = env.SCHOOL_BACKUP_RESTORE_SERVICE;
  const checks = {
    distinctServices: safeService(source) && safeService(restore) && source !== restore,
    privatePgServiceFile: safeFile(env.PGSERVICEFILE, inspectFile),
    privatePgPasswordFile: safeFile(env.PGPASSFILE, inspectFile),
    postgres17DumpTool: pg17Version(versions.pg_dump),
    postgres17RestoreTool: pg17Version(versions.pg_restore),
    encryptionTool: typeof versions.age === 'string' && versions.age.length > 0,
    encryptionRecipient:
      typeof env.SCHOOL_BACKUP_AGE_RECIPIENT === 'string' &&
      /^age1[023456789acdefghjklmnpqrstuvwxyz]{50,80}$/.test(env.SCHOOL_BACKUP_AGE_RECIPIENT),
    offsiteTool: typeof versions.rclone === 'string' && versions.rclone.length > 0,
    offsiteTargetConfigured:
      typeof env.SCHOOL_BACKUP_RCLONE_TARGET === 'string' &&
      /^[A-Za-z0-9_-]{2,64}:[A-Za-z0-9._/-]{3,200}$/.test(env.SCHOOL_BACKUP_RCLONE_TARGET) &&
      !env.SCHOOL_BACKUP_RCLONE_TARGET.includes('..'),
  };
  const missing = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
  return {
    status: missing.length === 0 ? 'PREREQUISITES_PRESENT_ONLY' : 'BLOCKED',
    checks,
    missing,
    databaseBackupVerified: false,
    offsiteRetrievalVerified: false,
    independentRestoreVerified: false,
    productionAdmission: ROLE,
    message:
      'A configured host is not proof of an actual encrypted backup, independent restore or owner/DBA authorization.',
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = inspectBackupHost();
  console.log(JSON.stringify(result, null, 2));
  // Remain fail-closed until a separate independently reviewed backup receipt is admitted.
  process.exitCode = result.status === 'BLOCKED' ? 2 : 0;
}
