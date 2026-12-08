# S07 recurring fees — isolated forward-only migration rehearsal and double cold restore

**Date:** 2026-12-08

**Base Main:** `39d62714e548beeecb01d0ab6460f747270f4895`

**Status:** **QA rehearsal successful — Production release not authorized.** This is not a production migration artifact, release manifest entry, API activation or deployed UI feature.

## Reuses existing School platform contracts

The rehearsal takes place immediately after signed BASIC-15, which owns `platform.basic_fee_demands` and the canonical invoice writer. It applies the five previously SHA-256-pinned S07 **verification-only** SQL candidates together in one transaction using `tests/integration/apply-s07-recurring-candidate-atomic.sql`. It preserves the existing invoice, invoice_line, fee_item, fee_schedule, fee_assignment, cash-counter, payment allocation and ledger records; there is no parallel financial writer or second database.

The `infra/database/verification/s07-recurring-readonly-preflight.sql` checks the authoritative BASIC-15 schema migration receipt, existing signed writer and runtime permission, original service-period and assignment columns, PostgreSQL 17/18 compatibility and absence of already-applied S07 range columns. It returns only aggregate legacy invoice classification counts and a status with `production_authorized=false`. It runs in a read-only transaction; no source PII or credentials are emitted. It fails closed on unexpected catalog drift, and after the S07 candidate is applied the same baseline preflight must report `BLOCKED_SOURCE_OR_SCHEMA_DRIFT` to prove repeat admission is not silently allowed.

## Persisted synthetic financial evidence

Unlike earlier S07 transaction-rollback QA, the disposable recovery fixture **commits** one real signed quarterly fee flow into the network-disabled test database:

- signed fee item and quarterly schedule, with an authoritative server-derived occurrence;
- one canonical invoice for **17,500 minor BDT units (৳175)**;
- independent AAL2 invoice posting and journal entry;
- partial cash collection **7,500 minor units (৳75)**, outstanding **10,000 minor units (৳100)**.

The `verify-s07-recurring-restore-postflight.sql` read-only checks exactly one relevant invoice and line, persisted balance and allocation, the anchored quarterly service range, invoice due date, two original journal lines, six enabled provenance triggers and the expected private helper/runtime grants. It is run **before backup and in each restored database**.

## Cold recovery

Uses the existing `verify-basic-v1-populated-recovery.sh` rather than creating a separate recovery system. The harness produces a custom-format dump and no-password roles export, initializes a separate network-disabled PostgreSQL container, restores all tables, data, functions, triggers, RLS and role/ACL metadata and compares the full-schema/data catalog fingerprint. Then it intentionally introduces restore-only drift, checks the source remains unchanged, discards the modified restore and performs a **second cold restore** with the same fingerprint and S07 postflight checks.

**Both isolated commands exited 0:**

```bash
SCHOOL_S07_RECOVERY_QA=1 SCHOOL_BASIC_V1_RECOVERY=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup

SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_S07_RECOVERY_QA=1 \
  SCHOOL_BASIC_V1_RECOVERY=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

| Evidence | PostgreSQL 18 | PostgreSQL 17 |
| --- | --- | --- |
| Five exact SQL SHA-256 and five negative source-pin tests | PASS | PASS |
| Read-only BASIC-15 preflight | PASS | PASS |
| Five ordered S07 candidate components applied atomically | PASS | PASS |
| Already-applied baseline correctly blocked | PASS | PASS |
| Posted quarterly invoice and partial cash ledger | PASS | PASS |
| Original S07 postflight | PASS | PASS |
| First full cold restore and S07 postflight | PASS | PASS |
| Restore-only drift detected, unchanged source verified | PASS | PASS |
| Second full cold restore and S07 postflight | PASS | PASS |
| Remaining canonical BASIC setup regression | PASS | PASS |

The container has `--network none`, no published port, no persistent volume, temporary directory and an automatic teardown. This test deliberately does not access a Production database, cloud provider, remote student record, school credential or Worker deployment. It does not touch other agents' S05/S06 migration code.

## Release blockers that remain

1. Produce the **actual forward-only production migration** with reviewed SQL function and trigger names rather than `candidate` names, deterministic migration tracking, ownership/ACL and compatibility with the intended source-migration ordering. The five-file QA script is not that artifact and must never be applied to a live database.
2. Complete a true read-only preflight against the intended tenant's **actual** PG17 Production schema and historical financial records, and an independently reviewed rollback/restore plan before any approved write.
3. Review the source writer's security-definer ownership and grants under the intended restricted runtime, and test unauthorized alternate writers and immutable history against the live migration candidate.
4. Complete signed HTTP `occurrenceOn` contract, Fee Management UI readback, deactivation/revision UX and real browser UAT. Keep old monthly/one-time/opening-due commands backward compatible.
5. Termly billing must follow published academic term identity and calendar authority; no inferred term dates.
6. Full monorepo CI, release-operator admission, independently reviewed deployment and live user acceptance are not covered by the isolated rehearsal.

**Production database changes: none. Live deployment: none.**
