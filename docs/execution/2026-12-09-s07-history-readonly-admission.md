# S07-01 — Production historical-fee read-only admission

**Date:** 2026-12-09

**Base Main:** `55adc2dbc949142e8856578d1f802846fb464e03`

**Disposition:** Read-only admission tooling only. No production SQL, financial writer, S05/S06 release workflow, database migration manifest, runtime activation or web deployment is changed.

## Scope and result

`infra/database/verification/s07-history-readonly-admission.sql` runs inside an explicit PostgreSQL `READ ONLY` transaction with bounded statement/lock timeouts and returns just **one row of aggregate counts**. It never returns a student identity, name, amount, payment reference, invoice number or database credential.

The audit checks the BASIC-15 signed writer's canonical schema and restricted runtime EXECUTE, PG17/18 compatibility, S07 receipt absence, old vs advanced service-range column shape, schedule constraint and unknown S07 helpers/triggers. It also counts across all billing entities: duplicate account-holder identities, duplicate account/schedule fee assignments, unknown legacy service periods, voided fee lines, duplicate account/item/service-period invoice groups, and pre-existing active nonmonthly schedules.

The result is always one of:

- `BLOCKED_SOURCE_OR_SCHEMA_DRIFT`: incompatible schema, applied or foreign S07 component, invalid writer or missing role assurance;
- `HISTORY_REVIEW_REQUIRED`: catalog baseline okay, but one or more ambiguous/duplicated historical fee indicators need individual financial reconciliation;
- `BASELINE_REVIEWABLE_NOT_AUTHORIZED`: neither automated catalog blockers nor the counted historical risks were detected; does **not** attest a complete accounting reconciliation or authorize an S07 release.

The read-only result always carries `production_authorized=false`.

## Target-verified inspector

`node scripts/inspect-school-s07.mjs --plan` generates an offline non-authorizing inspection plan. The optional `--inspect` entrypoint reuses the School project's existing S05/S06 **exact production project and TLS verify-full target validation**, rather than inventing another trust configuration. It does not expose the URI, credential or user-level data. Verified SQL source bytes are loaded into memory and sent to `psql` as one read-only script.

No `--apply`, migration or deploy action exists. If target identity/TLS fails, SQL fails, output is malformed or risk status is not `BASELINE_REVIEWABLE_NOT_AUTHORIZED`, the inspector exits nonzero. It never invokes any migration. Any future operator-run inspection requires separately provisioned authorized read-only credentials, the verified exact School Production URI and independent change control.

## Verified isolated evidence

- PostgreSQL 18 network-isolated Basic V1 setup with S07-01 release-shaped SQL: exit 0.
- Historical read-only baseline captured before migration. Disposable two-account same-holder and unclassified fee-line fixtures made it report `HISTORY_REVIEW_REQUIRED`; after exact cleanup the original aggregate row was identical. The system still refused to classify the anomaly as eligible.
- The remaining signed quarterly invoice, partial cash, accounting ledger, S07-01 receipt, six provenance triggers, eight private helpers, first and second cold restores and full BASIC regression passed on that PG18 run.
- PostgreSQL 17 in this update: source pin, read-only admission, negative fixtures/cleanup, S07-01 schema, invoice/ledger and release postflight all passed. The later full cold-restore run reached its execution timeout; this **specific run is incomplete**, not a full PG17 double-restore PASS. Independent earlier PR #342 PG17 double-restore evidence remains available.
- Built-in Node test runner: **4/4 PASS**, including offline plan, absent target, forged host, unsafe TLS, redirected URI and disallowed apply flags. Node syntax, release SQL source-pin verifier and Bash syntax checks PASS.
- No real target connection was made in this work session; no Production history assessment is claimed.

## Remaining hard blockers

1. Independently authorize a true **read-only** inspection against the actual pinned School PG17 target, collect aggregate status, and reconcile any historical anomalies without changing canonical finance records.
2. Review S07-01 release-shaped SQL ownership, grants, source hash and migration order independently; authorize and verify a real backup/restore checkpoint. The current production migration manifest deliberately excludes S07.
3. Only then consider separately authorized schema migration, authenticated HTTP activation, fee-management UI activation and real tenant-isolated financial E2E acceptance.
4. Do not enable Termly billing until academic term identity and published date ranges are verified.

**Production deployment: NOT PERFORMED. Production billing writes: NONE.**
