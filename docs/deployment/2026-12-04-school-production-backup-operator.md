# School production database — encrypted R2 streaming backup supplement

This supplements the [canonical School backup admission runbook](school-production-backup-operator-runbook.md). It provides one tested encrypted transport implementation, not a separate migration approval path. Choose either this AES-256-GCM/R2 method or the canonical age/rclone operator procedure for an archive generation; never mix formats or infer release admission from transport checks alone.

**Status:** Backup transport and operator tooling prepared. No real production database backup or restoration has been completed. This is **not** a production deployment or migration admission.

## Verified resources (2026-12-04)

- School database: Supabase project `fzwvenbipiaqgexkpuhb`, PostgreSQL 17.12. Live ledger has AUTH-09–13, but **AUTH-14–18 are pending**.
- Dedicated Cloudflare R2 private bucket: `school-management-private-backups`, APAC, Standard storage; no custom domain, public r2.dev access disabled. It initially contained zero objects.
- `node scripts/school-production-backup.mjs check-r2` successfully uploaded an **AES-256-GCM-encrypted synthetic payload**, independently retrieved and authenticated the ciphertext, then deleted it. Bucket returned to zero objects. This does **not** back up production data.
- The source is not empty: it contains an existing school, campus and account. All production writes remain prohibited until the release gates are admitted.

## Security design

`scripts/school-production-backup.mjs` uses a pinned PostgreSQL 17 Docker client, TLS verify-full, a fixed school database hostname, and a libpq service file. The database authentication material is not placed in Docker command arguments, source files, Git or chat. The operator supplies private `0600` host files mounted read-only into the disposable client container. The script streams `pg_dump -Fc` and `pg_dumpall --roles-only --no-role-passwords` directly into AES-256-GCM files using a distinct random nonce for each archive; **plaintext dumps are never written to disk by the script**.

The runner first produces and authenticates **both** encrypted source archives, including the role/global inventory, before uploading either one. A failed or incomplete role export therefore cannot publish a database-only generation. Archives are uploaded to the private R2 bucket using the current authenticated Wrangler profile. The script then downloads every archived object into a private temporary directory, compares SHA-256 and authenticates the encrypted payload with the owner-controlled key. Temporary encrypted files and the in-memory key buffer are cleared after successful export or failure. A transfer failure may leave an incomplete unadmitted remote generation; operators must audit and reconcile its exact object keys before reusing or pruning anything, never treat it as a backup receipt. Source key/CA/passfiles must be regular files with restricted permissions and owned by the operator. No upload, remote restore, or database migration is attempted when configuration validation fails.

**What this does not do:** An authenticated encrypted download is not a usable independent PostgreSQL restore. A separate PG17 database restore, schema/data count parity, provider-managed extension compatibility, roles/ACL/RLS checks and rollback rehearsal are still mandatory. An export receipt intentionally always says `independentDatabaseRestore: NOT_VERIFIED` and `productionAdmission: NOT_VERIFIED`. Do not flip those fields based on file checksums alone.

## Owner-controlled host prerequisites

A trusted operator machine (not the shared, dirty developer worktree) must have Node 22+, Docker (with `postgres:17` image), access to the database with an approved read-only backup-capable identity, and authenticated `wrangler` access to the Cloudflare account. The credential must have sufficient privileges to dump the complete application database and role metadata; an incomplete export must fail, not be treated as a backup.

Prepare a private directory on the owner-controlled host. Provision these **outside Git and chat**:

| Variable | Meaning |
|---|---|
| `SCHOOL_BACKUP_SERVICE_FILE` | Absolute `0600` libpq service configuration, named `school_management_production` |
| `SCHOOL_BACKUP_PGPASS_FILE` | Absolute `0600` libpq passfile containing the approved connection credential |
| `SCHOOL_BACKUP_CA_FILE` | Absolute `0600` trusted Supabase root CA certificate, verified via the official provider |
| `SCHOOL_BACKUP_KEY_FILE` | Absolute `0600` **32-byte raw random** AES-256 key, independently retained by owner/security custodians |
| `SCHOOL_BACKUP_BUCKET` | `school-management-private-backups` |

The service file must contain this structure, with the **actual username and secret only in the private operator configuration**:

```ini
[school_management_production]
host=db.fzwvenbipiaqgexkpuhb.supabase.co
port=5432
dbname=postgres
user=APPROVED_BACKUP_USER
passfile=/run/secrets/pg.pass
sslmode=verify-full
sslrootcert=/run/secrets/school-ca.crt
```

Generate the encryption key using a strong cryptographic random generator (e.g. `openssl rand 32` redirected **only** into a restricted `0600` key file). Never display or paste its contents. Separately protect the key and its recovery instructions; loss of that key makes the backups unusable. The AES key is **not** uploaded to R2.

## Operator commands

From the clean exact-release repository checkout, with the five environment variables set to private paths and the R2 bucket:

```bash
node scripts/school-production-backup.mjs preflight
node scripts/school-production-backup.mjs export
```

`preflight` checks that the configured host and TLS/filename permissions match the expected values **without contacting the database**. Its receipt explicitly reports `configuredSourceIdentityMatchesExpected=true` and `liveSourceConnectionVerified=false`; no owner should mistake this for verified access to the live database. Both `preflight` and `export` require the **exact** approved private R2 bucket name, `school-management-private-backups`, rather than an arbitrary bucket whose name contains `school`. `export` is read-only with respect to PostgreSQL, but writes two **encrypted** remote R2 objects into a unique `pg17/<generation>/` prefix. It outputs object identifiers, encrypted SHA-256 checksums, verified R2 retrieval, and a **NO-GO** status. Save this non-secret receipt in the owner-only release evidence store alongside the exact Git SHA. Check every command exit code; do not proceed on partial success.

For a test of R2 permission and end-to-end encryption **without** database credentials, run:

```bash
node scripts/school-production-backup.mjs check-r2
```

This uses only synthetic bytes, deletes the remote test object, and never creates a real backup receipt.

## Independent recovery and deployment gates

1. Independently retrieve the encrypted archives from R2 using the recorded object keys and authenticated account. Verify both ciphertext hashes. Recover the AES key from separate owner custody.
2. Restore to a **fresh, network-isolated PostgreSQL 17** environment using reviewed decryption and PostgreSQL restore procedures, including provider-managed roles/extensions. Do not restore to the source database and do not log plaintext.
3. Compare before/after role, ACL, RLS, migration-ledger, tenant/account membership and data fingerprints; perform rollback rehearsal. Preserve immutable signed operator receipts. If anything differs, **NO-GO**.
4. Only after independent data-recovery evidence and separate owner/security release admission, apply missing AUTH-14 through AUTH-18 in canonical order, verify all five migration receipts, and run the signed login/negative-permission acceptance. Then promote the exact reviewed Main API/Web Worker versions.
5. Never use synthetic local PostgreSQL passes or an encrypted archive retrieval alone to assert production ready. Never relax the production activation evidence schema to bypass a missing gate.

Reference: [Supabase Database Backups](https://supabase.com/docs/guides/platform/backups), which recommends manual exports/off-site backups for Free plan projects.
