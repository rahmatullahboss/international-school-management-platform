# School S05 BASIC-29–37C — read-only production admission

**Date:** 2026-12-07 (Asia/Dhaka). **Status:** `BLOCKED_S05_NOT_APPLIED`. This review does not authorize or apply a live migration.

## Canonical sources

- `infra/database/verification/school-s05-29-35-production-preflight.sql`: previously validated base S05 expected catalog/permission checks, signed runtime grants and 54→56 signed entrypoint counts.
- `infra/database/verification/school-s05-29-37c-production-preflight.sql`: complementary **entire eleven-stream chain**, exact receipt IDs, ordered/no-unexpected receipt, original vs revised unique index, two immutable link/decision provenance records, four append-only and source-capture triggers, private volatile effective-source function, signed actor function and verified family dashboard grants.
- `infra/database/basic-v1-migration-manifest.json`: exact migration ordering used as the source of truth for this extension. The preflight always emits `production_authorized=false` even if the schema is complete.

The extended SQL begins `BEGIN TRANSACTION READ ONLY`, sets an 8-second statement timeout and reads only `platform.schema_migration` and PostgreSQL system catalogs. It does **not** enumerate student, guardian, staff, result or financial rows. The existing base-chain preflight is still required: new checks complement rather than replace its FORCE RLS/privilege review.

## Live connection readback

On the connected school-management PostgreSQL project, the catalog-only SELECT from the new verifier returned:

| Item | Read-only result |
| --- | --- |
| PostgreSQL server | 17.12 |
| Total pre-existing migration receipts | 114 (from separate read-only receipt query) |
| S05 BASIC-29, 30, 31, 32, 33, 34, 35, 36, 37A, 37B, 37C | **0 of 11 applied** |
| Source provenance columns and protected revision triggers | 0 (correct for unapplied chain) |
| New one-approved-per-source index | Not installed |
| Verified family dashboard’s existing restricted grant | Present |
| Admission | **BLOCKED_S05_NOT_APPLIED** |
| Production authorized | **false** |

The live check used only read-only SELECT statements. **No live schema, role, trigger, data or application deployment was modified.** Existing work and other school modules remain authoritative.

## Isolated negative and positive acceptance

- The new static source contract tests: **4/4 PASS**; TypeScript, shell syntax and targeted ESLint: PASS.
- Network-isolated PostgreSQL **17** full S05 BASIC-29→37C signed acceptance (including first and second immutable revisions), and new live-shaped read-only preflight at **BASIC-28** and **BASIC-37C**: PASS.
- In the disposable database only: disable source-capture trigger → `BLOCKED_S05_REVISION_SECURITY_DRIFT`; re-enable → `S05_REPEAT_SCHEMA_COMPLETE_RELEASE_NOT_AUTHORIZED`; grant PUBLIC EXECUTE on the private effective-source function → **blocked**; revoke → eligible schema again. PASS.
- PostgreSQL **18** repeats the same positive/negative preflight and signed revision tests: PASS.
- PostgreSQL 17 complete recovery with independent double cold restore, table fingerprint, role, ACL and FORCE RLS parity: **PASS**. PostgreSQL 18 double restore for the same BASIC-37C source chain passed in earlier source QA (PR #322). The narrower PG18 preflight run did not repeat restore.
- An initial, redundant PG17 run enabled both old and new preflight flags; it reached all positive/negative preflight checks but timed out during restore, so it is **not** counted as a completed recovery. A focused rerun separately completed the full recovery PASS above.

## Exact release boundary

Source merge does **not** grant live deployment. Before changing Production, compare its current migration receipts and exact SHA/digest with the pinned Main release, confirm owner’s explicit S05 rollout authorization and chosen backup/risk route, stage the **ordered forward-only** BASIC-29→37C chain with atomic migration tooling, verify the existing 29–35 baseline and new 29–37C preflight after schema changes, preserve all tenant boundaries and roles, then deploy the API/Web under the authorized Cloudflare audience and test real authenticated Owner AAL2, assigned Teacher, independent Approver, enrolled Student and verified/revoked Guardian. S06 remains separate.

There is no requirement for external certification or a duplicate approval system; these are source integrity, actual production deployment and account-based UAT checks. Until they are documented as complete, report **production not released**, not missing software work.
