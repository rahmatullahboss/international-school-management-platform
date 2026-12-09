#!/usr/bin/env node
/**
 * S07 historical fee inspection: offline plan or read-only, target-pinned SQL.
 * Never applies SQL, never emits DB credentials or student-level data.
 * Reuses the S05/S06 authoritative School project/TLS validator.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const auditFile = path.join(root, 'infra/database/verification/s07-history-readonly-admission.sql');
const expectedAuditSha256 = 'ba5ca009161cc8339adb4bf0f917719c26e2df968a979468dbeb8d98e388b130';
const argv = process.argv.slice(2);
const mode = argv[0] ?? '--plan';
if (argv.length > 1 || !['--plan', '--inspect'].includes(mode)) {
  console.error('S07 read-only inspection blocked: only --plan and --inspect are supported.');
  process.exit(2);
}

function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}
function fail(message) {
  console.error('S07 read-only inspection blocked: ' + message);
  process.exitCode = 1;
}

try {
  const sql = readFileSync(auditFile);
  if (sha256(sql) !== expectedAuditSha256)
    throw Error('Read-only SQL source pin mismatch; stop before inspecting');
  const script = sql.toString('utf8');
  if (
    !script.includes('BEGIN TRANSACTION READ ONLY;') ||
    !script.includes('school-s07-history-readonly-admission-v1') ||
    !script.includes('false AS production_authorized') ||
    !script.includes('COMMIT;')
  ) {
    throw Error('Read-only SQL safety contract drift');
  }

  if (mode === '--plan') {
    console.log(
      JSON.stringify({
        mode: 'offline-read-only-plan',
        auditSha256: expectedAuditSha256,
        checks: [
          'pinned School PostgreSQL target and TLS identity',
          'BASIC-15 and S07 migration catalog receipts',
          'ambiguous account/assignment scope',
          'unclassified and voided fee history',
          'duplicate service periods and nonmonthly schedules',
        ],
        liveConnectionVerified: false,
        releaseAuthorized: false,
        applied: false,
      }),
    );
  } else {
    // Reuse the School Production project URI verifier, including exact
    // project identity, TLS verify-full, URI query allowlist and ambient
    // libpq override rejection. Its --verify-target has no SQL connection.
    const checked = spawnSync(
      process.execPath,
      [path.join(root, 'scripts/release-school-s05-s06.mjs'), '--verify-target'],
      { cwd: root, encoding: 'utf8', timeout: 12000, maxBuffer: 128 * 1024 },
    );
    if (checked.status !== 0) throw Error('Pinned School target or TLS verification failed');

    const database = process.env.SCHOOL_PRODUCTION_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!database) throw Error('No verified School database URL');
    const env = { ...process.env, PGDATABASE: database, PGCONNECT_TIMEOUT: '10' };
    delete env.SCHOOL_PRODUCTION_DATABASE_URL;
    delete env.DATABASE_URL;
    // Feed the checked in-memory bytes to psql. There is no SQL file
    // TOCTOU between source verification and execution.
    const checkedSql = spawnSync(
      'psql',
      ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-F', '|', '-f', '-'],
      {
        cwd: root,
        env,
        input: script,
        encoding: 'utf8',
        timeout: 30000,
        maxBuffer: 64 * 1024,
      },
    );
    if (checkedSql.status !== 0)
      throw Error('Read-only database inspection failed (query/output withheld)');
    const lines = checkedSql.stdout
      .trim()
      .split('\n')
      .filter((line) => line.startsWith('school-s07-history-readonly-admission-v1|'));
    if (lines.length !== 1) throw Error('Unexpected S07 read-only result cardinality');
    const parts = lines[0].split('|');
    if (parts.length !== 22) throw Error('Unexpected S07 read-only result schema');
    const [
      assessment,
      status,
      authorized,
      supportedPg,
      canonicalBasic15,
      signedWriter,
      runtimeSigned,
      legacyColumns,
      advancedColumns,
      frequencyCheck,
      s07Receipts,
      foreignHelpers,
      foreignTriggers,
      entities,
      invoices,
      linesCount,
      nonmonthlySchedules,
      ambiguousAccounts,
      ambiguousAssignments,
      unknownPeriods,
      voidedLines,
      duplicatePeriods,
    ] = parts;
    if (
      assessment !== 'school-s07-history-readonly-admission-v1' ||
      authorized !== 'f' ||
      ![
        'BLOCKED_SOURCE_OR_SCHEMA_DRIFT',
        'HISTORY_REVIEW_REQUIRED',
        'BASELINE_REVIEWABLE_NOT_AUTHORIZED',
      ].includes(status) ||
      ![supportedPg, canonicalBasic15, signedWriter, runtimeSigned, frequencyCheck].every(
        (v) => v === 't' || v === 'f',
      ) ||
      ![
        legacyColumns,
        advancedColumns,
        s07Receipts,
        foreignHelpers,
        foreignTriggers,
        entities,
        invoices,
        linesCount,
        nonmonthlySchedules,
        ambiguousAccounts,
        ambiguousAssignments,
        unknownPeriods,
        voidedLines,
        duplicatePeriods,
      ].every((v) => /^\d{1,18}$/.test(v))
    )
      throw Error('Unsafe or malformed S07 read-only result');

    console.log(
      JSON.stringify({
        mode: 'live-read-only-inspection',
        pinnedSource: expectedAuditSha256,
        result: status,
        catalog: {
          supportedPg: supportedPg === 't',
          canonicalBasic15: canonicalBasic15 === 't',
          signedWriter: signedWriter === 't',
          runtimeSigned: runtimeSigned === 't',
          legacyColumns: Number(legacyColumns),
          advancedColumns: Number(advancedColumns),
          frequencyCheck: frequencyCheck === 't',
          s07Receipts: Number(s07Receipts),
          foreignHelpers: Number(foreignHelpers),
          foreignTriggers: Number(foreignTriggers),
        },
        financeHistory: {
          entitiesScanned: Number(entities),
          invoicesScanned: Number(invoices),
          linesScanned: Number(linesCount),
          activeNonmonthlySchedules: Number(nonmonthlySchedules),
          ambiguousStudentAccounts: Number(ambiguousAccounts),
          ambiguousFeeAssignments: Number(ambiguousAssignments),
          unknownPeriodLines: Number(unknownPeriods),
          voidedFeeLines: Number(voidedLines),
          duplicateFeePeriodGroups: Number(duplicatePeriods),
        },
        releaseAuthorized: false,
        applied: false,
      }),
    );
    if (status !== 'BASELINE_REVIEWABLE_NOT_AUTHORIZED') process.exitCode = 2;
  }
} catch (error) {
  fail(error instanceof Error ? error.message : 'unknown error');
}
