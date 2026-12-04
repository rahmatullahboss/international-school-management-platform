# School AUTH-14–18 — read-only post-migration security acceptance

**2026-12-04 — engineering gate only; Production release NOT AUTHORIZED.**

## Files and purpose

- Pre-migration 20-check read-only baseline: `infra/database/verification/school-auth14-18-production-preflight.sql`.
- New after-migration 17-check read-only catalog verifier: `infra/database/verification/school-auth14-18-production-postflight.sql`.
- Isolated PostgreSQL 18 setup runner `tests/integration/verify-basic-v1-local-postgres.sh` now automatically requires the new postflight to return `POSTFLIGHT_PASS_RELEASE_NOT_AUTHORIZED` whenever `SCHOOL_NATIVE_AUTH=1`.

The postflight checks that all five **exact** canonical `migration_id` + `stream_id` pairs from AUTH-14 through AUTH-18 are recorded with no duplicates or drift, and that newly enabled command-type values are present. It also confirms privileged staff/setup/custom-role functions have explicit fixed `search_path`, the expected custom-role function exists, and protected functions have no direct execution access for applicable public Supabase roles. Isolated PG18 lacks the Supabase `anon` and `authenticated` roles; absent roles are handled safely without treating missing protected functions as valid. The real Supabase database has these roles, so their grants are actually checked there.

**Output status logic:**

- `NOT_APPLIED_READ_ONLY` — no AUTH-14–18 receipts. Catalog failures at this stage are expected; **not** evidence of a broken migration.
- `BLOCKED_INCOMPLETE_OR_DRIFT` — missing, extra, inconsistent or partially applied expected receipts. Do not deploy.
- `BLOCKED_POSTFLIGHT` — exactly five receipts but some catalog/permission checks fail. Do not deploy.
- `POSTFLIGHT_PASS_RELEASE_NOT_AUTHORIZED` — all 17 checks pass, including five exact receipts. Still requires signed real Owner/Staff session acceptance, independent security/owner release approvals, and the other production gates.
- `production_authorized=false` in **every** outcome.

## Verified execution

**Live Production PostgreSQL 17.12, read only:** On 2026-12-04, the new query returned 105 total ledger entries, AUTH-14–18 **0/5 applied**, **0 drift**, 17 checks, 7 baseline passes, `NOT_APPLIED_READ_ONLY`, `production_authorized=false`. Ten unapplied-dependent checks failed as expected. The existing preflight separately remains 20/20 PASS. No data was changed.

**Fresh isolated PostgreSQL 18, synthetic data only:** `SCHOOL_NATIVE_AUTH=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup` applied the AUTH-09–18 migration chain to an ephemeral local container, completed staff activation, role creation/reassignment, custom workspace and individual permission tests, then ran the new postflight. Result: **`AUTH-14..18 isolated postflight PASS (not production admission)`**. The final production-runtime credential gate also passed. The initial run caught a missing-Supabase-role compatibility error in the test container; the query was corrected and rerun successfully. No real customer data was used.

## Actual production admission sequence

1. Keep the owner's explicit **no-manual-backup** choice. Backup may be a separately evidenced `waived-by-owner` gate; do not falsely report that Free-tier Supabase PITR exists. This choice accepts possible irreversible data loss.
2. Before any migration, obtain the existing required independent owner/security release-admission evidence, authenticate named Owner and Staff without bypassing Cloudflare access controls, and verify the 20-check preflight for this exact live project.
3. Apply AUTH-14, AUTH-15, AUTH-16, AUTH-17 and AUTH-18 **once** in canonical manifest order with reviewed production privileges. Stop on error, never invent migration receipts.
4. Re-run the new read-only **postflight**, inspect `failed_checks`, reconcile ledger and sessions, and accept only `POSTFLIGHT_PASS_RELEASE_NOT_AUTHORIZED` as the *database catalog* success—not as authorization to deploy.
5. Complete real owner/staff browser UAT, tenant isolation/access-denial, audit evidence and independent approval before coordinated exact Main API/Web Worker deployment and live smoke.

A synthetic PASS, read-only health endpoint or owner acceptance of no-backup risk **cannot stand in for the missing production security authorization or authenticated browser evidence**. No production migration or deployment was performed.
