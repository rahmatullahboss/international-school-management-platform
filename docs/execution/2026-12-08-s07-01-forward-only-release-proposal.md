# S07-01 — Forward-only recurring-fee migration proposal

**Date:** 2026-12-08

**Base Main:** `ba274e7b4d03817a2d9b56919379c76a286753aa`
**Status:** **REVIEW PROPOSAL / NOT IN RELEASE MANIFEST / NOT DEPLOYED**

## Proposed source

`infra/database/post-integration-migrations/202612080001_S07-01_recurring_fee.sql`

One self-contained SQL migration (SHA-256:
`310495a90c8b5a9689539e222801e3a301e96af07de8428003fb6574c4114157`).

The proposal is deterministically built from the five **existing, individually SHA-256-pinned** S07 QA components. The builder `tests/integration/verify-s07-release-source.py` checks every input hash, exact order, proposed file bytes and no remaining QA-only function names. It also fails closed if the proposal ID or path appears in any database migration manifest. `--generate` explicitly writes the static SQL file; normal invocation verifies only and never opens a database.

The SQL has a fail-closed BASIC-15 preflight that rejects missing canonical signed writer or production-runtime execute grant, missing validated fee-schedule constraint, prior S07 receipt, partially applied advanced range schema, foreign S07 helper/trigger definitions and unsupported PostgreSQL versions. All five canonical components execute **in the same migration-controller transaction**; the `S07-01` schema-migration receipt is inserted only after the full source succeeds. Repeat admission is rejected, never silently skipped. The proposal uses stable `billing.s07_*` and `billing.basic_fee_occurrence` names and retains the existing signed `platform.basic_fee_demands` writer, journal and cash-counter workflows.

**Important:** This is a proposed migration source, **not** an accepted production migration. The containing directory is not release authorization. No production manifest entry, host SQL execution, Cloudflare deploy or account/tenant mutation was made.

## Isolated verification

Opt-in release-shape QA sets `SCHOOL_S07_RELEASE_SHAPE_QA=1` alongside `SCHOOL_S07_RECOVERY_QA=1` and `SCHOOL_BASIC_V1_RECOVERY=1`. The existing network-disabled Docker harness first checks source pins, verifies the legacy baseline read-only, applies the proposed migration as one transaction and confirms the already-applied baseline cannot pass again.

It then commits a synthetic signed quarterly invoice (BDT 175.00), independently posts it and collects BDT 75.00. A read-only postflight verifies BDT 100.00 due, source-linked service dates, real journal lines, six enabled provenance triggers and private runtime grants. The additional release-shape-only postflight verifies exactly one `S07-01` schema receipt, all eight private helpers, two advanced constraints, no QA helper leakage and untouched pre-existing legacy invoice lines.

The existing full-schema/data/ACL/RLS/role fingerprinting harness independently cold-restores a backup, deliberately introduces restore-only drift, detects it, discards that restore, performs a **second clean cold restore**, and verifies the S07 postflight on both.

Both full isolated BASIC setup commands **exited 0**:

```bash
SCHOOL_S07_RELEASE_SHAPE_QA=1 SCHOOL_S07_RECOVERY_QA=1 \
  SCHOOL_BASIC_V1_RECOVERY=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup

SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_S07_RELEASE_SHAPE_QA=1 \
  SCHOOL_S07_RECOVERY_QA=1 SCHOOL_BASIC_V1_RECOVERY=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

All-S07 preflight, schema receipt, postflight, first restore, second restore and full BASIC setup passed on PostgreSQL 18.6 and PostgreSQL 17. `npm run validate:artifacts` and `npm run check:boundaries` also passed. Neither a container's temporary financial fixture nor its SQL was applied to a live target.

## Admission blockers

1. **Independent review** of the 56 KB source, schema/ACL and SECURITY DEFINER ownership, and drift-safe production migration controller integration. Production migration manifest remains untouched and activation is denied.
2. **Live read-only target inspection** against the pinned School PostgreSQL 17 Production database identity and TLS, with exact BASIC-15 and subsequent migration-order comparison, historical unclassified/voided/reversed/overlapping fee audit, tenant and role access analysis. This isolated regression does not establish real historical eligibility.
3. **Approved real backup and restore** with independently verified credentials and recovery destination. The isolated double restore is not a substitute.
4. **Signed HTTP and Fee Management UI activation** only after a trusted migration receipt/catalog state and exact deployed source are verified. Current HTTP parser explicitly denies advanced cadence by default.
5. **Termly** must be based on authoritative published academic calendar and term identity; this migration deliberately does not enable it.
6. Full monorepo CI, real browser E2E, independently observed posting/collection/refund across tenant boundaries and live user acceptance are still required.

**No actual Production migration was executed.**
