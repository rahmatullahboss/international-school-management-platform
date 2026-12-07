# S06 S06-01 — Signed instructional calendar publication candidate

**Checked:** 2026-12-07. **Baseline Main:** `ff880aa4` (includes S05 PR #300 and S06 rollover PR #302). **State:** development candidate, *not* an admitted Production migration or release.

**Migration identity correction:** The calendar uses its own `S06-01` stream because the separate S05 assessment-policy PR #281 already reserves `BASIC-29` for exam policy binding. Only the unadmitted candidate filename, migration receipt ID and stream ID changed; SQL calendar behavior, signed API and Web UI remain identical. The old S06 `BASIC-29` candidate was never admitted to Production. Keep S05 and S06 receipt streams independent and verify migration dependencies again before any Production admission.

## Reuse and engineering contract

New forward-only migration:
`infra/database/post-integration-migrations/202612070001_S06-01_school_instructional_calendar.sql`.

This extends canonical `academics.instructional_calendar` by an exact `weekend_days` smallint-array field, **without creating a new year/calendar master**, and populates existing `academics.calendar_day` one row per Gregorian date in the published year. Canonical `academics.academic_year` must already be published via existing signed Basic Setup.

- Signed SQL endpoint: `platform.basic_school_instructional_calendar(session, action, payload, key)`.
- API: `GET /auth/v1/school/instructional-calendar` for scoped published readback, `POST` for explicit immutable first publication.
- Publish input: **only** `action=publish, yearId, weekends, holidays, expectedVersion=0`; server derives tenant, campus, timezone, authorization and year date range from verified browser session/database.
- Auth: AAL2, existing `school.basic.setup` permission, active scoped session, exactly one campus. No role, permission, new campus authority, direct runtime table grants or bypass.
- Bounds: 1–731 real calendar days, 0–7 distinct weekdays 0–6, up to 100 unique in-year named holiday dates; labels 1–120 characters, trimmed, no controls; strict payload fields.
- Publication: advisory-lock serialized, idempotent by signed existing `platform.operator_domain_command_receipt` and SHA-256 request hash. Same key/replay returns immutable receipt; modified replay conflicts. A different key for same campus/year returns revision conflict. One audit event includes actor, year, campus, count and correlation.
- Calendar-day triggers check **both OLD and NEW calendar owners** on UPDATE; published child INSERT/UPDATE/DELETE and published parent mutation fail. This prevents reparenting a published day to a draft calendar.
- Readback includes calendar ID, year, published version/state, timezone, exact selected weekend days, total/closed day counts and named special holidays, all tenant/campus scoped.
- Existing attendance, exam, timetable, gradebook and published academic history **are not updated, backfilled or automatically blocked** by this publication.

## Frontend UX

Existing Bengali School Setup Wizard's draft Weekend/Holiday preview now optionally reads authoritative published calendars **only when an existing saved year is selected**. It verifies stored selected days/holidays against the signed server's total/closed counts; malformed/missing authoritative data fails closed rather than presenting an invented published schedule. A newly added year must be saved first. Unpublished years show a separate **Publish this Year Calendar** action, protected by a direct user confirmation explaining irreversibility and no retrospective attendance/timetable changes. Published controls are locked read-only, and a second publication is not offered. GET/POST use authenticated same-origin fetch, no-store and the existing idempotency-key contract.

**Safety distinction:** The draft preview itself does not issue a write. A successful publish is an explicit signed, auditable write; this is a behavior change and therefore MUST NOT be activated before authorizing the new migration/API and completing actual Owner acceptance. The UI and API are source-tested but **not deployed**.

## Exact-source tests

| Gate | Result |
| --- | --- |
| Disposable PostgreSQL 18 `SCHOOL_NATIVE_AUTH=1 SCHOOL_S06_CANDIDATE=1` | **PASS** — full setup chain, S06-01, scoped auth, tenant denial, duplicate/invalid holidays, full day snapshot, published parent/day mutation + reparent denial, receipt and audit |
| Same isolated PostgreSQL 18 with `SCHOOL_BASIC_V1_HTTP=1` | **3/3 PASS** — real Worker/browser signed HTTP; includes new calendar publish, replay, rejection and list readback |
| Focused UI/API tests | **22/22 PASS** (8 calendar preview, 11 Wizard, 3 HTTP boundary) |
| Full repository Vitest | **1,803 PASS, 0 FAIL**, one pre-existing external Neon skip (318 passed files) |
| TypeScript, changed-source ESLint and architectural boundaries | PASS |
| Web build | PASS |
| Built Chromium Management tests | **7/7 PASS** |
| Chromium Print tests | **7/7 PASS** |
| Production Web Wrangler dry-run | PASS — packaging only |

The environment briefly hit a Rolldown worker thread limit; limited-concurrency reruns completed successfully. Do not interpret a local signed fixture test as a real Production Owner session.

To reproduce in a fresh isolated machine with Docker and reviewed `postgres:18`, run:

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_S06_CANDIDATE=1 SCHOOL_BASIC_V1_HTTP=1 RAYON_NUM_THREADS=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

The harness mounts a disposable PostgreSQL container with no network, no published port and automatic cleanup; this command must **never target the live school database**.

## Before any Production application

1. Independent migration source/hash/catalog and backward compatibility review, including current production rows in both canonical calendar tables, triggers, `weekend_days` column, cross-system admission scheduling dependency and signed function count **S05 56 → S05+S06 57**. The candidate now fails closed without S05 BASIC-35 receipt and exactly 56 pre-existing reviewed runtime functions. Forward-only migration and version receipt only after Owner release admission.
2. Owner acceptance of the **publish-once** restriction: after publication the calendar is immutable and there is currently **no amendment/version-correction mechanism**. A controlled replacement/correction design may be necessary before real schools use it.
3. Full source-pinned 35-gate local CI, exact migration rehearsal and two independent cold restores; reconcile credential and function allowlists (Production Runtime count 57 when coactivated with S05) and deploy order API before Web. Isolated S05→S06 PostgreSQL 18 replay and signed HTTP/credential security now pass; restore/catalog and real Production admission remain separate gates.
4. Protected Owner-only session/MFA/AAL2 and least-privilege/tenant negative UAT in a real pilot account, then release receipt, monitoring/rollback. The previously reported `productionAdmission=NOT_VERIFIED` still applies to this new API/database feature.

## Still unfinished in S06 and wider platform

- Explicit future attendance/timetable eligibility based on *published* non-instructional dates, safe opt-in and published-history preservation.
- Section-only academic year structure rollover merged in PR #302, **not deployed**; real student enrollment promotion and roster movement remain separate, never silent.
- Multicampus and cross-country institution metadata/policy, and all other unfinished S01/S02/S05/S07–S12 roadmap work.

**No Production migration, deployment, live financial or school data write, or Access-policy relaxation occurred in this workstream.**
