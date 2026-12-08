# S07 — Canonical invoice provenance and source-pinned verification

**Review date:** 2026-12-08

**Base Main at start:** `585e8a36555147aeaac6a483b39fe7e8b3d58850`
**Status:** **isolated QA candidate only**; no Production migration, permission enablement, API/Web release or real financial mutation.

## Existing canonical components

The S07 candidate extends the existing BASIC-15 signed `platform.basic_fee_demands` writer, billing invoice/invoice_line, fee_item, fee_schedule, fee_assignment, account, cashier, journal and receipt paths. It does **not** establish a second billing ledger, parallel invoice model or new unreviewed writer. The original monthly, one-time and opening-due paths remain unchanged.

Previous S07 stages established a service-occurrence calculator, immutable advanced service ranges, conservative legacy-history overlap guard, weekly/quarterly/annual signed invoice generation and two-connection overlap acceptance on PG17/PG18. These components still reside under `infra/database/verification`, not in a Production migration manifest.

## Added verification-only controls

1. New advanced invoice lines are accepted only if the canonical parent, account holder, fee item, current schedule, active assignment, service key and anchored occurrence agree, and invoice amount, original due date and income account match the signed source. A forged direct-SQL line cannot inherit another account or an unrelated idempotency key.
2. An advanced period key with no explicit service range is rejected; old monthly and one-time lines are unaffected. Already-generated advanced lines remain immutable.
3. Once an advanced invoice exists, its parent invoice's billed amount, original due date, billed identity, account link, document number, creation evidence and idempotency key cannot be rewritten. Legitimate status, journal posting, allocations, balance and independent cash/refund operations are allowed.
4. Its originating fee assignment cannot be repointed to another schedule/account or have historical coverage, quantity or identity rewritten.
5. Its fee schedule's original fee item, frequency, start/end, due-day rule, section and identity cannot be rewritten. `active=false` is still allowed to stop new fees.
6. Its billing account's holder reference, currency and identity cannot be reassigned to another student. Suspension/reactivation remains allowed.
7. All guard functions use fixed schema-qualified references, an explicit search path and no PUBLIC direct EXECUTE grant. This is intended to keep the historical lookup authoritative even if a caller's ordinary RLS visibility is narrower.

## Exact QA evidence

| Validation | PG 18.6 | PG 17 image |
| --- | --- | --- |
| Complete BASIC setup with canonical signed weekly/quarterly/annual generation | PASS | PASS |
| Independent posting, partial collection, reversal and Cash/AR/Income ledger parity | PASS | PASS |
| Forged line, unbounded advanced period, parent/assignment/schedule/account-holder mutation denied | PASS | PASS |
| Advanced source deactivation and status operations preserved | PASS | PASS |
| Source-pin check before signed candidate tests | PASS | PASS |
| Real two-connection same-schedule semantic reuse and weekly/quarterly overlapping demand | PASS | PASS |
| Lock wait observed, no duplicate invoice/journal or rejected-command success receipt | PASS | PASS |
| Existing BASIC legacy regression | PASS | PASS |

All four commands completed with exit code 0 in network-disabled, ephemeral PostgreSQL Docker environments:

```bash
SCHOOL_S07_WEEKLY_SIGNED_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup
SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_S07_WEEKLY_SIGNED_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup
SCHOOL_S07_CONCURRENCY_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup
SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_S07_CONCURRENCY_QA=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

The signed-invoice suite wraps the S07 schema and financial fixtures in a transaction that is rolled back before the remaining BASIC setup checks. The separate concurrency fixture exists only in the disposable container, which is destroyed at the end of the run.

## Source pin, not migration authority

`infra/database/verification/s07-recurring-qa-source-manifest.json` pins the exact SHA-256 bytes of five candidate SQL files, in order: occurrence, service range, signed writer, provenance and account holder. `tests/integration/verify-s07-recurring-source-pins.py` checks all five source hashes and exact paths and independently rejects five in-memory negative cases (changed hash, order, enabling Production, missing source and file-path replacement).

The verifier executes automatically in both S07 isolated test modes. The manifest explicitly marks `productionAuthorized=false`, `inProductionMigrationManifest=false` and `migrationApplicationSupported=false`. A passing source checksum is **not** authorization to deploy any SQL file.

## Remaining before release

- Construct and review an actual **forward-only, source-pinned migration** with explicit schema/ACL, separated from verification code and historical-data write prevention; no migration source is marked production-ready here.
- Run read-only target catalog/history checks, existing tenant and role grants, backup/restore and paired migration rehearsal, and migration-order dependency admission against the actual intended PG17 Production target.
- Validate signed HTTP `occurrenceOn` input contract, Fee Management UI activation and real end-to-end user acceptance; keep old month/opening workflows compatible.
- Resolve termly cadence only from authoritative published academic terms. Avoid inventing term dates.
- Full repository CI, deployed API/Web and live PostgreSQL acceptance remain outstanding.

**No Production database/schema migration or Cloudflare deployment was performed.**
