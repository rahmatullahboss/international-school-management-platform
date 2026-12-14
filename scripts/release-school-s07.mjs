#!/usr/bin/env node
// Source-pinned atomic S07 migration rehearsal. Never admits a live write.
// Existing S07 candidates are QA-only pending independent production review.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import process from 'node:process';

const root = fileURLToPath(new URL('../', import.meta.url));
const projectRef = 'fzwvenbipiaqgexkpuhb';
const clone = 's07_atomic_migration_qa';
const sources = [
  [
    'infra/database/post-integration-migrations/202612080001_S07-01_recurring_fee.sql',
    '310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157',
  ],
  [
    'infra/database/verification/s07-tenant-release-admission-candidate.sql',
    '5579c64db59558580259e2e2f6c21908cddd5132493e2cff96201b73dd9466ab',
  ],
  [
    'infra/database/verification/s07-atomic-writer-gate-candidate.sql',
    '52ab59b76bb62e5b573bca20b171f14f4b16ee427c3b86f91f20bcec57a5cf37',
  ],
  [
    'infra/database/verification/s07-http-release-status-candidate.sql',
    '17fd43d92c648ba2877aaff8f932f6198d6d5c61f36bf6d3ee3f7ab32758042b',
  ],
  [
    'infra/database/verification/s07-authoritative-termly-candidate.sql',
    '098408d1f37d84699be50d126fa9309bc582c54bca28ef3e708bd29347ba9ac4',
  ],
  [
    'infra/database/verification/s07-signed-review-consumption-candidate.sql',
    '860c05feed7f51600570fd0c3d2baef6474dbd6d3e8296096d3a7dd178ebe641',
  ],
];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
function check(condition, reason) {
  if (!condition) throw Error(reason);
}
export function pinnedBundle() {
  const sql = sources.map(([file, expected]) => {
    const bytes = readFileSync(path.join(root, file));
    check(sha(bytes) === expected, 'S07 source pin mismatch: ' + file);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  });
  return { sql: sql.join('\n\n'), bundleSha256: sha(JSON.stringify(sources)) };
}
export const baseline = `
DO $baseline$
BEGIN
 IF current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 189999
 OR EXISTS(SELECT 1 FROM platform.schema_migration WHERE stream_id LIKE 'S07-%')
 OR to_regclass('platform.s07_verified_review') IS NOT NULL
 OR to_regclass('platform.s07_tenant_release_event') IS NOT NULL
 OR NOT EXISTS(SELECT 1 FROM platform.schema_migration
 WHERE migration_id='202612020015_BASIC-15_student_lifecycle' AND stream_id='BASIC-15')
 THEN RAISE EXCEPTION 'S07_ATOMIC_BASELINE_REJECTED'; END IF;
END;
$baseline$;
`;
export const postflight = `
DO $postflight$
BEGIN
 IF (SELECT count(*) FROM platform.schema_migration WHERE
 (migration_id,stream_id) IN (
 ('202612080001_S07-01_recurring_fee','S07-01'),
 ('202612100001_S07-02_tenant_release_admission','S07-02'),
 ('202612100002_S07-03_atomic_release_guard','S07-03'),
 ('202612100003_S07-04_signed_http_release_status','S07-04'),
 ('202612110001_S07-05_authoritative_academic_term','S07-05')
 ))<>5
 OR EXISTS(SELECT 1 FROM platform.s07_tenant_release_event)
 OR EXISTS(SELECT 1 FROM platform.s07_verified_review)
 OR EXISTS(SELECT 1 FROM iam.role_permission WHERE permission_key IN
 ('school.s07.release.operate','school.s07.release.review'))
 OR EXISTS(SELECT 1 FROM platform.tenant WHERE platform.s07_tenant_release_admitted(tenant_id))
 OR NOT has_function_privilege('app_production_runtime','platform.basic_fee_demands(uuid,text,jsonb,text)','EXECUTE')
 OR has_function_privilege('app_production_runtime','platform.s07_consume_verified_review(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,timestamptz,timestamptz)','EXECUTE')
 OR has_function_privilege('app_runtime','platform.s07_consume_verified_review(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,text,text,timestamptz,timestamptz)','EXECUTE')
 OR has_table_privilege('app_production_runtime','platform.s07_verified_review','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('app_runtime','platform.s07_verified_review','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'S07_ATOMIC_POSTFLIGHT_REJECTED'; END IF;
END;
$postflight$;
`;
const financeFingerprint = `
SELECT encode(public.digest(COALESCE(string_agg(v,'|' ORDER BY v),''),'sha256'),'hex')
FROM (
 SELECT 'invoice:'||to_jsonb(t)::text AS v FROM billing.invoice t
 UNION ALL SELECT 'line:'||(to_jsonb(t)-'basic_service_starts_on'-'basic_service_ends_on')::text FROM billing.invoice_line t
 UNION ALL SELECT 'journal:'||to_jsonb(t)::text FROM ledger.journal_entry t
 UNION ALL SELECT 'journal-line:'||to_jsonb(t)::text FROM ledger.journal_line t
 UNION ALL SELECT 'payment:'||to_jsonb(t)::text FROM billing.payment_record t
 UNION ALL SELECT 'allocation:'||to_jsonb(t)::text FROM billing.payment_allocation t
) x;
`;
function main(args) {
  const bundle = pinnedBundle();
  if (args.length === 0 || (args.length === 1 && args[0] === '--plan')) {
    console.log(
      JSON.stringify({
        projectRef,
        sources,
        bundleSha256: bundle.bundleSha256,
        postgresMajors: [17, 18],
        atomic: true,
        productionAuthorized: false,
        applied: false,
        status: 'QA_CANDIDATE_ONLY',
      }),
    );
    return;
  }
  check(args.length === 1 && args[0] === '--qa', 'Only offline plan or disposable QA is supported');
  const name = process.env.SCHOOL_V1_PG_CONTAINER ?? '';
  check(
    process.env.SCHOOL_S07_ATOMIC_MIGRATION_QA === '1' &&
      /^school-v1-pg18-[a-z0-9]+$/.test(name) &&
      process.env.PGDATABASE === 'postgres' &&
      process.env.SCHOOL_V1_PG_ROOT === root.replace(/\/$/, ''),
    'Disposable S07 harness required',
  );
  // No caller-provided database URL, host, psql binary or arbitrary command.
  // Inspect actual Docker metadata and use docker exec directly.
  const inspect = spawnSync('docker', ['inspect', '--format', '{{json .}}', name], {
    encoding: 'utf8',
    timeout: 7000,
    maxBuffer: 262144,
  });
  check(inspect.status === 0, 'Disposable container inspection failed');
  const meta = JSON.parse(inspect.stdout);
  check(
    meta.Name === '/' + name &&
      meta.State?.Running === true &&
      /^postgres:(17|18)$/.test(meta.Config?.Image ?? '') &&
      meta.HostConfig?.NetworkMode === 'none' &&
      meta.HostConfig?.AutoRemove === true &&
      meta.HostConfig?.Privileged === false &&
      meta.HostConfig?.PidMode !== 'host' &&
      meta.HostConfig?.IpcMode !== 'host' &&
      Object.hasOwn(meta.HostConfig?.Tmpfs ?? {}, '/var/lib/postgresql') &&
      Object.keys(meta.HostConfig?.PortBindings ?? {}).length === 0 &&
      (meta.HostConfig?.VolumesFrom ?? []).length === 0,
    'Unsafe disposable PostgreSQL target',
  );
  function run(database, sql) {
    return spawnSync(
      'docker',
      [
        'exec',
        '-i',
        name,
        'psql',
        '-X',
        '-qAt',
        '-U',
        'postgres',
        '-d',
        database,
        '-v',
        'ON_ERROR_STOP=1',
        '-f',
        '-',
      ],
      { input: sql, encoding: 'utf8', timeout: 45000, maxBuffer: 1048576 },
    );
  }
  function ok(database, sql) {
    const result = run(database, sql);
    check(result.status === 0, 'Isolated migration SQL failed: ' + result.stderr?.slice(-500));
    return result.stdout.trim();
  }
  const fp = readFileSync(
    path.join(root, 'tests/integration/basic-v1-recovery-fingerprint.sql'),
    'utf8',
  );
  const fingerprint = (database) => sha(ok(database, fp));
  const sourceBefore = fingerprint('postgres');
  let created = false;
  try {
    ok('postgres', 'CREATE DATABASE ' + clone + ' TEMPLATE postgres;');
    created = true;
    const before = fingerprint(clone);
    const financeBefore = ok(clone, financeFingerprint);
    const tx =
      "BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';\n" +
      baseline +
      '\n' +
      bundle.sql +
      '\n' +
      postflight +
      '\n';
    const fail = run(
      clone,
      tx + "DO $$ BEGIN RAISE EXCEPTION 'S07_ATOMIC_INJECTED_FAILURE'; END $$; COMMIT;",
    );
    check(
      fail.status !== 0 && fail.stderr.includes('S07_ATOMIC_INJECTED_FAILURE'),
      'Expected late failure not observed',
    );
    check(fingerprint(clone) === before, 'Late failure left database drift');
    ok(clone, tx + 'COMMIT;');
    check(ok(clone, financeFingerprint) === financeBefore, 'Legacy financial evidence changed');
    ok(clone, 'BEGIN READ ONLY;' + postflight + 'COMMIT;');
    const after = fingerprint(clone);
    const duplicate = run(clone, tx + 'COMMIT;');
    check(
      duplicate.status !== 0 && duplicate.stderr.includes('S07_ATOMIC_BASELINE_REJECTED'),
      'Repeated migration was not rejected',
    );
    check(fingerprint(clone) === after, 'Duplicate migration changed committed schema');
    check(fingerprint('postgres') === sourceBefore, 'Source database changed');
    console.log(
      JSON.stringify({
        status: 'S07_ATOMIC_MIGRATION_REHEARSAL_PASS',
        bundleSha256: bundle.bundleSha256,
        lateRollback: true,
        atomicCommit: true,
        duplicateRejected: true,
        legacyFinancePreserved: true,
        sourceUnchanged: true,
        releaseEvents: 0,
        productionAuthorized: false,
        applied: false,
      }),
    );
  } finally {
    if (created) ok('postgres', 'DROP DATABASE ' + clone + ';');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(
      'S07 migration rehearsal blocked: ' +
        (error instanceof Error ? error.message : 'Unknown error'),
    );
    process.exitCode = 1;
  }
}
