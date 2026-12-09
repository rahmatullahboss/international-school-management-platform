# S07 — Connected School Supabase project read-only preflight evidence

**Reviewed:** 2026-12-09

**Status:** Observed read-only database evidence; **not** Production migration authorization.

## Scoped connection

Connected Supabase account's `school-management` project, ref `fzwvenbipiaqgexkpuhb` (the same project ref pinned by the School S05/S06 release controller), reported `ACTIVE_HEALTHY`. Its project metadata identifies PostgreSQL 17, and a read-only SQL query returned `server_version=17.12` and database `postgres`.

This inspection used the **authenticated Supabase project connector**, rather than the application's pinned direct `postgresql://` runtime connection. The separate `node scripts/inspect-school-s07.mjs --inspect` direct-TLS workflow continued to fail its target/TLS precondition. **Do not treat the connector inspection as verification of the deployment credential, direct TLS verify-full runtime route, or operator release approval.**

Only SQL `SELECT` statements were issued through the connector; no DML, DDL, migration, temporary table, function, extension, role grant or data correction was executed. The Supabase connector session itself was not read-only, so the unchanged database claim derives from the actual SQL issued, not session-level `transaction_read_only=on`.

## Reviewed source and observations

For historical admission, the exact tracked file `infra/database/verification/s07-history-readonly-admission.sql` passed its existing SHA-256 source pin:

`ba5ca009161cc8339adb4bf0f917719c26e2df968a979468dbeb8d98e388b130`

Only its final aggregate **read-only CTE/SELECT** was sent to the scoped Supabase SQL connection. The psql `\\set`, transaction and session-setting wrapper was not sent through the connector. The source itself was not edited. The subsequent runtime readiness query came from the API-owned `infra/database/verification/s07-runtime-schema-readiness.sql` after running its existing source-parity verifier.

| Read-only evidence | Result |
| --- | --- |
| PostgreSQL version supported | true, PG 17.12 |
| Canonical BASIC-15 receipt | 1 |
| Canonical signed `platform.basic_fee_demands` and restricted runtime grant | present |
| Original three BASIC billing columns | present |
| S07 advanced service-range columns | 0 |
| S07-01 migration receipt | 0 |
| Unknown S07 function/trigger objects | 0 |
| Fee frequency constraint | validated |
| Legal entities in audited database | 1 |
| Invoices | 0 |
| Invoice lines | 0 |
| Fee schedules and assignments | 0 |
| Duplicate account-holder identities | 0 |
| Duplicate fee assignments | 0 |
| Unclassified legacy service periods | 0 |
| Voided fee lines | 0 |
| Duplicate account/item/period invoice groups | 0 |
| Active non-monthly fee schedules | 0 |

Historical aggregate status: **`BASELINE_REVIEWABLE_NOT_AUTHORIZED`**. The row explicitly returned `production_authorized=false`.

The API-owned S07 runtime readiness `SELECT` independently returned `exact_migration_receipt=false`, `canonical_writer=false` (the *new S07 function body* is absent), `private_helpers=false`, `protected_triggers=false`, `service_range_constraints=false`, `quarterly_constraint=false` and `advanced_columns=false`. Baseline PostgreSQL support and absence of QA helpers were `true`.

This is a currently **unmigrated S07 baseline**. No fee records in this specific project does not prove historical data is empty in any other School tenant, database or connected system.

## Release implications

1. Existing BASIC-15 baseline and the specific audit's catalog/history conditions are reviewable for this identified connected Supabase project **as of the inspection**. This snapshot is advisory and can become stale after new billing entries or another agent's migration.
2. S07-01 is **not installed**, no Weekly/Quarterly/Annual finance HTTP write activation has been admitted and Termly is not enabled.
3. Direct verified TLS/runtime credentials and exact deployed database identity, review of any current migration-order drift, a real backup/independent restore checkpoint, operator authorization, the S07-01 migration manifest admission and *positive* signed HTTP/browser financial E2E are outstanding.
4. Before any eventual Production schema write, re-run the source-pinned aggregate preflight on the **same exact runtime target** with explicit read-only role and validated TLS, then reconcile any new source records. Preserve the fail-closed default.

**No live database write, production schema migration, API or Web deployment occurred during this inspection.**
