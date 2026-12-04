# School Production DB — Owner-controlled backup and restore operator runbook

**Owner choice (2026-12-04):** Manual database backup is **not mandatory**. The release validator permits only the `backupRestoreRollback` gate to carry an owner-signed `waived-by-owner` risk-acceptance record. This manual backup procedure remains an optional fallback, not a required task. The Supabase project is on the Free tier and no PITR recovery window has been verified, so an owner waiver **does not** establish recoverability. See [owner decision](2026-12-04-supabase-managed-recovery-owner-decision.md).

**Current release state: NO-GO.** This optional runbook is not a recovery receipt. AUTH-14–18 remain subject to ordered migration integrity, actual owner and security release authorization, UAT, and the other mandatory gates. Only the backup gate may be fulfilled by a documented owner-risk waiver instead of a verified recovery path. The owner may permanently lose live records if deployment fails. Never handle real data or credentials in public chat, CI logs, browser SQL exports or the Production Worker.

## Verified environment, 2026-12-04

- Project: `school-management`, Supabase project ref `fzwvenbipiaqgexkpuhb`, hosted PostgreSQL **17.12**.
- Read-only inventory: database ~**30 MB**; **0 Storage buckets**, **0 Storage objects** at the time checked. Recheck immediately before backup. Storage data is not included in database logical dumps.
- `platform.schema_migration`: **105** entries; AUTH-09–13 present; AUTH-14–18 **0/5 applied**.
- Native Login readiness is independently checked on API/Web; OIDC readiness can remain incomplete without proving Native Login failure. Production owner/staff authenticated acceptance is nevertheless **unverified**.
- Available agent workspace is not an authorized database-backup host: no database backup connection, PG17 tools, protected service/password files, age recipient or independently configured off-site target. The connected Desktop Commander machines were offline when checked.

Supabase documentation: [Database backups](https://supabase.com/docs/guides/platform/backups), [CLI dump behavior](https://supabase.com/docs/reference/cli/global-flags). Free-tier projects have no included automatic daily backups. Supabase CLI v3 `db dump` **defaults to schema-only** and excludes Supabase-managed schemas; a default CLI dump **is not a complete production backup**. Use direct compatible PostgreSQL tools with fully reviewed schema, data, roles and privileges, or an independently validated vendor backup. Do not claim success if managed objects cannot be recovered.

## Tested private-R2 streaming export option

A second, **supplemental transport implementation** is available at [AES-256-GCM streaming backup operator instructions](2026-12-04-school-production-backup-operator.md) and `scripts/school-production-backup.mjs`. This is not a competing migration policy: both paths follow the same mandatory independent restore and DBA/owner/security admission below. Select **one** reviewed backup encryption and transport method for a generation; never mix `age` archives with AES-256-GCM archives or treat a transport checksum as restoration parity.

The streaming runner uses a restricted `0600` libpq service and passfile, a separately held raw AES-256 key, pinned PostgreSQL 17 via Docker and Cloudflare's dedicated private bucket `school-management-private-backups` (APAC, no public domain or r2.dev access). A live **synthetic-only** encrypted R2 upload/retrieval/deletion test passed. It does not write plaintext database dumps to disk; it also **does not** currently perform an independent database restore or grant production authorization. The script's receipts explicitly retain `independentDatabaseRestore=NOT_VERIFIED` and `productionAdmission=NOT_VERIFIED`.

The original `age`/`rclone` manual operator path below remains valid when independently reviewed and tested on the chosen owner-controlled host. Its `verify-school-backup-operator-host.mjs` preflight checks only that path's prerequisites; it is not evidence that the separate streaming runner has operated against production.

## 1. On the owner-controlled host

Obtain reviewed short-lived **read-only backup access** through the private owner/DBA password manager. Do not paste credentials into chat, Git, an issue, CI or a command argument. Install PostgreSQL **17** client tools (`pg_dump`, `pg_restore`, `pg_dumpall`), `age` and `rclone`; configure an independently controlled encrypted off-site destination.

Use protected owner files `PGSERVICEFILE` and `PGPASSFILE` with mode `0600`, accessible only by the current OS user. The source service must connect to the specific approved production PostgreSQL 17 database with verified TLS. The restore service must connect to a **different, isolated compatible PostgreSQL 17** environment. Do not use the production service for restore.

Export only nonsensitive identifiers (example names are placeholders):

```bash
umask 077
export PGSERVICEFILE="$HOME/.pg_service.conf"
export PGPASSFILE="$HOME/.pgpass"
export SCHOOL_BACKUP_SOURCE_SERVICE="schoolprod"
export SCHOOL_BACKUP_RESTORE_SERVICE="isolatedrestore"
export SCHOOL_BACKUP_AGE_RECIPIENT="<owner-approved age PUBLIC recipient>"
export SCHOOL_BACKUP_RCLONE_TARGET="offsite:school-prod/encrypted"
node scripts/verify-school-backup-operator-host.mjs
```

The operator preflight **only checks prerequisite presence**. Even when it prints `PREREQUISITES_PRESENT_ONLY`, it never certifies backup, restore, migration or production authorization. Never commit the service files, password files, plaintext dumps, keys or backup receipts containing personal data.

## 2. Capture a complete consistent source snapshot

Before maintenance: document schema/catalog inventory, tenant/account counts, migration ledger and RLS/ACL inventory, confirm source permissions, and obtain owner/DBA approval for the planned writer-freeze/snapshot window. The following are **operator-reviewed examples**, not commands executed by ChatGPT.

```bash
umask 077
OUT="$HOME/secure-school-backup-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -m 700 "$OUT"
PGSERVICE="$SCHOOL_BACKUP_SOURCE_SERVICE" pg_dump --format=custom --serializable-deferrable --file="$OUT/database.pgdump"
PGSERVICE="$SCHOOL_BACKUP_SOURCE_SERVICE" pg_dumpall --globals-only --file="$OUT/roles.sql"
pg_restore --list "$OUT/database.pgdump"
```

**Fail closed on any dump, permission or catalog error.** In hosted Supabase, cluster-level role enumeration may be restricted. If globals cannot be captured and reconciled separately, do not assume `pg_dump` alone preserves roles, grants, database-level configuration or privileged Supabase service state. Consult the owner/DBA for the reviewed substitute and its matching evidence. Inventory any edge bindings, secrets and scheduled jobs separately (do not export secret values into receipts). Recheck Supabase Storage objects and capture media separately if nonzero.

Use an encrypted volume for the temporary plaintext files. Encrypt with an owner-held `age` recipient, then upload **only encrypted artifacts**:

```bash
age -r "$SCHOOL_BACKUP_AGE_RECIPIENT" -o "$OUT/database.pgdump.age" "$OUT/database.pgdump"
age -r "$SCHOOL_BACKUP_AGE_RECIPIENT" -o "$OUT/roles.sql.age" "$OUT/roles.sql"
sha256sum "$OUT/database.pgdump.age" "$OUT/roles.sql.age"
rclone copy "$OUT/database.pgdump.age" "$SCHOOL_BACKUP_RCLONE_TARGET"
rclone copy "$OUT/roles.sql.age" "$SCHOOL_BACKUP_RCLONE_TARGET"
```

Use independently controlled off-site key custody and ACLs; encrypted upload alone is not sufficient. Record only opaque generation, SHA-256, UTC timestamps, location identifiers and verifier signatures in the release evidence repository. Never upload plaintext.

## 3. Independent retrieval, restore and parity

A different authorized operator retrieves the encrypted artifacts to a **new private location** using independently provisioned access, checks ciphertext digests, decrypts with the owner-held identity and restores only to the separate PostgreSQL 17 test service. Use `pg_restore --list` first; review cluster roles and Supabase-specific extensions/permissions before applying any global role SQL. **Never run `roles.sql` blindly on a managed database.** A full clean restore that cannot create required extensions or roles is a failed recovery rehearsal, not a partial PASS.

Compare the source snapshot with restored values: application schema/table inventory, 105 migration IDs and digests, target record counts/fingerprints, tenant/account isolation, grants, RLS/policies, security-definer function ownership, sessions/auth, extensions and selected authorized data readback. Record discrepancies explicitly. Prove the rollback plan and the ability to discard the isolated restore without modifying production.

After checks PASS, the DBA/owner/security reviewers provide distinct immutable, verified recovery and migration-admission evidence. **Only then** apply AUTH-14, 15, 16, 17 and 18 exactly once in canonical manifest order with controlled writer admission; reconcile `platform.schema_migration`, AAL2, session revocation and permission isolation. No test accounts, demo transactions or synthetic pupil records on production.

## 4. Actual release

Re-run the read-only `node scripts/verify-production-pilot-readiness.mjs`; it reports configuration readiness, **not** production admission. Satisfy `config/production/activation-evidence.template.json` with real owner/security-authorized artifacts, preserving `productionAuthorized=false` in the committed template. Complete actual authenticated owner and least-privilege staff browser tests, verify recovery, then deploy the exact reviewed Main API/Web Worker versions and record version IDs plus rollback. An incomplete or unsupported external OIDC configuration must be evaluated against the current approved Native Login activation policy—not silently treated as an independently proven login.

**Status: no real backup, off-site copy or independent restore has been completed by this runbook.** Track admission in [issue #227](https://github.com/rahmatullahboss/international-school-management-platform/issues/227).
