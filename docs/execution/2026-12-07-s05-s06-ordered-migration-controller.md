# S05 → S06 exact-source migration controller

**Date:** 2026-12-07. **State:** migration-controller source candidate, tested against **disposable PostgreSQL 17 and 18 only**; not applied to the real school database.

**Actual isolated execution evidence:**

| Test | Observed result |
| --- | --- |
| PostgreSQL 17, clean BASIC-28 state | **13/13 migrations PASS** |
| PostgreSQL 18, clean BASIC-28 state | **13/13 migrations PASS**, intermediate catalog/security checks |
| PostgreSQL 17, partial committed state | **3 previously applied + 10 resumed PASS**, no duplicate replay |
| Schema migration ledger | **114 → 127** |
| Signed runtime functions | **54 → 55 → 56 → 57 → 58**, exact step-by-step |
| Existing AUTH-14–18 and monthly-finance fixture | PASS in both PostgreSQL versions |
| Read-only admission at each intermediate and final stage | PASS, still `production_authorized=false` |
| Real School Management Production migrations | **Not applied** |

The opt-in executable rehearsal ran from clean commit `40e80e5b7eb3a908a8f33ff3a537242c337b95cf` using Docker `--network none`, not the Supabase production project.

The canonical Basic manifest has eleven outstanding S05 migration steps, but it does not admit the S06-01/S06-02 migration candidates automatically. A generic chronological migration glob would put the timestamped S06-01 file before S05 BASIC-35, violating the SQL admission guard. The controller therefore carries one reviewed **13-step forward-only order**: BASIC-29 through BASIC-37C, then S06-01 and S06-02. **The default `--apply` stops strictly after S05 (11/11).** A later S06 run requires both a separate release-scope argument and a separate S06 write-authorization flag, and is rejected until all eleven S05 migrations have already committed and passed read-only admission. Neither stage performs an API/Web deployment.

## Deterministic source and safety contract

Files:

- `infra/database/school-s05-s06-release-manifest.json` — exact School Production Supabase project reference, migration ID/path/order, SHA-256 of each SQL byte sequence and expected signed runtime function count (54 baseline → 55 BASIC-29 → 56 BASIC-31 → 57 S06-01 → 58 S06-02)
- `scripts/release-school-s05-s06.mjs` — offline plan by default; optional read-only PostgreSQL inspection; explicit atomic forward-only migration action, **never automatic**
- `tests/school-s05-s06-release-controller.test.ts` — source hash, no-connect offline plan, read-only inspection, wrong order/count/ledger and denied mutation tests
- `tests/integration/verify-basic-v1-local-postgres.sh` — optional **network-disabled Docker-only** end-to-end integration path `SCHOOL_REVIEWED_RELEASE_RUNNER_QA=1`

The controller validates all 13 exact SHA-256 source hashes and the existing Basic manifest before a database connection. Every database read uses bounded, read-only SQL. It requires the exact BASIC-28 baseline receipt, a strict contiguous-prefix migration ledger (no skipped/out-of-order receipts), the corresponding runtime signed-function count, and optionally the reviewed exact total baseline ledger (the actual live baseline was **114** at the most recent audit).

**Before and after every migration**, including on a partial resume, it runs all three audited read-only S05/S06 preflight SQL files and requires the appropriate status (blocked while incomplete, schema-eligible only at the correct stage) with `production_authorized=false`. Extra or partial schema/privilege/function drift stops execution before the next write. The controller never creates or assigns Owner accounts or MFA secrets and never deploys Cloudflare Workers.

## Commands

From the **clean, isolated, reviewed checkout**:

```sh
# No DB connection required; safe default.
node scripts/release-school-s05-s06.mjs --plan
# To inspect all 13 planned sources without a database connection:
node scripts/release-school-s05-s06.mjs --plan --release-scope=s05-s06

# Requires an authorized PostgreSQL URL, passed via environment only.
# Offline target-identity check (no connection or SQL): validates privately supplied URI.
node scripts/release-school-s05-s06.mjs --verify-target

# Validates the pinned School target and verify-full TLS before any read-only SQL.
# Prints catalog counts/status and the validated target type; cannot mutate.
node scripts/release-school-s05-s06.mjs --inspect --expected-baseline-ledger=114
```

`--apply` is **not** called by CI, manifest validation or read-only inspection. When independently approved for the **S05-only** rollout on this exact Production target/source, the operator runs it with an existing secure PostgreSQL connection and the reviewed source SHA. Omitting `--release-scope` deliberately selects **`s05`**, which cannot touch S06:

```sh
SCHOOL_RELEASE_DB_WRITE=AUTHORIZED \
node scripts/release-school-s05-s06.mjs --apply \
  --expected-head=REPLACE_WITH_EXACT_REVIEWED_40_CHAR_SHA \
  --expected-baseline-ledger=114
```

**S06 is a separate release.** Only after S05 has actually completed 11/11, its catalog/permissions have passed postflight and the independent S06 approval/UAT prerequisites have been reviewed, authorize a second invocation:

```sh
SCHOOL_RELEASE_DB_WRITE=AUTHORIZED \
SCHOOL_S06_RELEASE_DB_WRITE=AUTHORIZED \
node scripts/release-school-s05-s06.mjs --apply --release-scope=s05-s06 \
  --expected-head=REPLACE_WITH_EXACT_REVIEWED_40_CHAR_SHA \
  --expected-baseline-ledger=114
```

The second invocation refuses to run if S05 has fewer than 11 receipts; it can only advance S06-01 and S06-02 from the independently verified S05-complete state. The extra environment flag is an *operator intent gate*, not evidence of Owner identity or authorization; real Owner AAL2 and live UAT are still required.

Before any `--apply` write, the controller checks the connection URI against the **pinned School Supabase project ref**. It accepts only the exact project direct host with user `postgres`, or the Supabase session pooler host with user `postgres.<project-ref>`, database `postgres`, port `5432`, and `sslmode=verify-full`. Unknown or duplicate URI query parameters (including `host`, `dbname`, `port`, `user` or duplicate `sslmode`), an unexpected URI fragment, or conflicting libpq environment overrides block release before a database query. Only `sslmode` and an optional `sslrootcert` parameter are accepted. Official Supabase direct connection and session pooler formats are documented at https://supabase.com/docs/guides/database/connecting-to-postgres and the verified TLS PSQL example at https://supabase.com/docs/guides/database/psql. The offline `--verify-target` mode checks this contract without contacting PostgreSQL and is **not evidence that the credentials or live server are valid**.

The controller reads `SCHOOL_PRODUCTION_DATABASE_URL` or `DATABASE_URL` from the private process environment; it does **not print the URL/password or put it in the psql process argument list**. **Both `--inspect` and `--apply` now refuse wrong projects, missing verified TLS, URI/ambient overrides, or an unverified synthetic Docker fixture before issuing SQL.** Read-only inspection is never evidence of Owner AAL2 or permission to deploy. Do not put credentials in chat, Git, a shared document, issue, command example or captured log. The database login must have the authorized rights to perform migration DDL.

Each migration uses a separate `psql --single-transaction` transaction with an advisory transaction lock, immediate receipt/count validation and milestone preflight. A failure stops further migrations. Earlier committed stages **are not automatically rolled back**; this is a forward-only release. Safe rerun after repairing the blocker resumes at the exact next receipt, only if the entire already-applied chain and required database/count state pass.

**No automatic activation:** even with all 13 schema migrations applied, the controller reports `applicationReleaseAuthorized=false`, `ownerAal2UatVerified=false` and `apiWebDeployed=false`. Real Owner MFA/AAL2, permission-denial and signed workflow UAT plus reviewed API-before-Web deployment remain separate requirements.

## Isolated real PostgreSQL 17/18 integration

This **cannot reach Production**: Docker uses `--network none`, no published port, no persistent volume; the test harness rejects any supplied external `DATABASE_URL` or `SCHOOL_PRODUCTION_DATABASE_URL`. It builds a synthetic BASIC-28 baseline and invokes the same 13-step controller:

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_REVIEWED_RELEASE_RUNNER_QA=1 \
SCHOOL_V1_PG_IMAGE=postgres:17 \
bash tests/integration/verify-basic-v1-local-postgres.sh setup

SCHOOL_NATIVE_AUTH=1 SCHOOL_REVIEWED_RELEASE_RUNNER_QA=1 \
SCHOOL_V1_PG_IMAGE=postgres:18 \
bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

These default runs deliberately apply **only S05 (0→11)**. Add `SCHOOL_REVIEWED_RELEASE_S06_QA=1` to a disposable run to exercise the **second, separately authorized S06 (11→13)** phase as well. To rehearse a partial/resumed release instead of the clean S05 application, add `SCHOOL_REVIEWED_RELEASE_RESUME_QA=1`. The isolated harness first commits BASIC-29, BASIC-30 and BASIC-31, verifies the runner recognizes the precise 3-step prefix and then applies only the remaining 10 steps.

The Docker-only runner is allowed to use an explicit local fixture connection `postgres` **only after it inspects the actual Docker container**. The QA flag, plausible container name or environment settings alone are insufficient. Docker metadata must prove that the named fixture is running, uses an official PostgreSQL 17/18 image, has `--network none`, automatic container removal, the expected temporary filesystem, no published ports, no privileged/host PID/IPC mode, and **only the known read-only repository and private sandbox bind mounts** (plus the dedicated test HTTP socket only when explicitly configured). The official PostgreSQL 17 image creates one anonymous `/var/lib/postgresql/data` volume; that specific auto-removed local volume is permitted, but named/persistent volumes are not. Additional host sockets, bind/volume mounts, a bridge network or a stopped container are rejected before SQL connection. `--verify-target` distinguishes a permitted isolated fixture (`targetType=isolated-fixture`, `tls=local-isolation`) from an actual pinned School Production URI; neither result authorizes a write or proves live authentication. The exception never accepts a remote URI. The original independent S05/S06 synthetic signed HTTP, tenant/RLS, correction CAS and double cold-restore suites remain authoritative for functional acceptance. This new test proves that the **release controller** executes the same pinned sources in proper order, honors exact receipts/counts and passes final catalog preflight; it does not claim real Owner production acceptance.

## Current live Production boundary

Last connected read-only School PG17.12 query: **S05 BASIC-29–37C 0/11, S06-01/02 0/2, signed runtime count 54 and MFA-enabled Owner/Admin 0**. A previous owner waiver of additional backups covered a separate AUTH-14–18 rollout and must not be overstated as a verified S05/S06 recovery point. The actual project Free tier does not establish PITR availability. **No S05/S06 Production write is performed by this engineering checkpoint.**
