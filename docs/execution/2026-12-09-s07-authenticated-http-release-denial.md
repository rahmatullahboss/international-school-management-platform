# S07 — Signed browser HTTP denial after isolated S07-01 migration

**QA date:** 2026-12-09

**Based on Main:** `26979f8d8e7efc044df381c2c0b92251c703b2b6`
**Status:** verification-only. No production rollout or activation.

## Verified risk

Before Production admission, the S07-01 migration may be present in a release rehearsal and all catalog/runtime readiness prerequisites may be true, but the browser HTTP writer must still **not** accept a weekly, quarterly or annual financial mutation without a separately reviewed release gate. Request-body fields or a user-provided flag must not become that gate.

## Authenticated end-to-end execution

Extended the existing `tests/basic-v1/authenticated-http.browser.ts` acceptance using the actual Playwright Chromium browser, signed browser-session cookie, the real Production Worker handler, signed session registry and isolated PostgreSQL runtime. The opt-in test runs only when `SCHOOL_S07_RELEASE_SHAPE_QA=1`. The usual local HTTP acceptance without an S07 migration does not run this test. The QA setup reuses the full source-pinned S07-01 release-shaped migration, local recovery, historic finance admission checks and existing site isolation; it does not create a new API or bypass the live handler.

Once an S07-01 migration receipt is verified in the disposable PostgreSQL database, the acceptance test submits:

- weekly, quarterly, annually and termly `fee-schedule` payloads as real signed **Finance and Admin** browser users (8 denied);
- `fee-generate` payloads with `occurrenceOn`, a valid student ID, mixed month/occurrence, forged `s07Verified`, a request-body feature flag and forged tenant ID as **both signed Finance and Admin** (12 denied);
- an anonymous `fee-generate` payload (denied).

All 21 HTTP responses are **400 invalid** by the existing strict HTTP parser. It also captures aggregate fee schedules, invoices, journal entries and payment-record counts for the signed test tenant immediately before and after these calls; every count must be unchanged. This proves a request cannot create an unapproved recurring financial record even when the database has the migration receipt and the caller is signed in with finance permissions. It does not substitute for the **positive** recurring HTTP acceptance that will be required after explicit release authorization.

The baseline signed browser test continues to cover a complete monthly invoice, independent approval, cash collection, student registration, attendance and exams.

## Executed evidence

Both commands exited zero:

```bash
SCHOOL_BASIC_V1_HTTP=1 SCHOOL_S07_RELEASE_SHAPE_QA=1 \
  SCHOOL_S07_RECOVERY_QA=1 SCHOOL_BASIC_V1_RECOVERY=1 \
  GOMAXPROCS=2 bash tests/integration/verify-basic-v1-local-postgres.sh setup

SCHOOL_V1_PG_IMAGE=postgres:17 SCHOOL_BASIC_V1_HTTP=1 \
  SCHOOL_S07_RELEASE_SHAPE_QA=1 SCHOOL_S07_RECOVERY_QA=1 \
  SCHOOL_BASIC_V1_RECOVERY=1 GOMAXPROCS=2 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

| Verification | PG18 | PG17 |
| --- | --- | --- |
| S07 exact migration source, historical-risk preflight and runtime tamper guards | PASS | PASS |
| Signed browser Finance/Admin/anonymous blocked mutation, unchanged invoice/ledger/payment counts | PASS | PASS |
| Existing signed browser monthly/cash/attendance/exam integration | PASS | PASS |
| Signed browser Vitest | **3/3 PASS** | **3/3 PASS** |
| First and second independent cold restores, RLS/ACL/data parity | PASS | PASS |

The database is a temporary, `--network none` PostgreSQL Docker container. All site-specific accounts and financial values are synthetic. This test does **not** connect to a live school, Production credentials, real student data or a production endpoint.

## Release blockers unchanged

The Production School database did not pass the project's exact-target/TLS verification for read-only inspection in this session. S07-01 remains outside the production migration manifest. Verified read-only production history reconciliation, a separately authorized and observed migration/cold recovery, signed HTTP **positive** weekly/quarterly/annual user acceptance, deployed UI activation and an authoritative term-calendar mapping all remain outstanding.

**No Production database or web deployment performed.**
