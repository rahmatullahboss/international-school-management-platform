# S06 Calendar — Live Read-only Migration Admission Review

**Date:** 2026-12-07 16:31–16:35 Asia/Dhaka. **Status:** **BLOCKED — S05 prerequisites are not admitted.** Production remains unchanged.

## Scope and trustworthy evidence

This review used the owner-linked **school-management PostgreSQL 17.12** project, not a mock or other project, and the deployed `https://school.ozzyl.com` custom domain. SQL calls were **BEGIN TRANSACTION READ ONLY**; all results below are aggregate counts, public catalog flags and source-defined migration identifiers. No staff/student, tenant UUID, user credentials or transaction data were read or returned.

| Read-only observation | Actual |
| --- | --- |
| Total `platform.schema_migration` receipts | **114** |
| Latest relevant deployed Basic stream | **BASIC-28** |
| Exact required **BASIC-29–35** receipts | **0/7** |
| S06-01 / S06-02 receipts | **0/2** |
| Reviewed executable production-runtime SECURITY DEFINER functions | **54** |
| Existing `academics.academic_year` published rows | **1** |
| Existing canonical instructional calendars | **0** |
| Existing canonical calendar days | **0** |
| Canonical instructional-calendar RLS / FORCE RLS | **both true** |
| **2026-12-08** existing published year within 1–731-day S06 limit | **1/1 eligible, 365 days** |
| **2026-12-08** published-year tenant with single campus | **1/1 eligible** |
| **2026-12-08** missing campus timezone | **0** |
| **2026-12-08** published-year record already carrying a calendar | **0** |
| **2026-12-08** initial Calendar Publish source eligibility | **1/1 published academic year publishable; all eligible (not release authorization)** |
| S06-01 `weekend_days`, immutability trigger and signed publisher | **absent** |
| S06-02 revision/revision-day tables and signed amendment function | **absent** |
| S06 receipt-command allowlist entries | **absent** |
| **S06 admission result** | **BLOCKED_S05_INCOMPLETE** |
| Production authorization | **false** |

The deployed web/native-auth/projection readiness probe returned HTTP 200/ready and two anonymous Management/Finance routes returned HTTP 401. This does **not** verify privileged Owner login/AAL2, actual pilot-only Cloudflare Access enforcement, tenant-specific signed operations or S06 application deployment. `productionAdmission=NOT_VERIFIED`.

## Reusable SQL and isolated negative-case QA

Source: [production catalog verifier](../../infra/database/verification/school-s06-01-02-production-preflight.sql). It is an inspection-only transaction, with bounded timeout. It does not need or expose tenant identifiers.

Run the exact SQL only against the approved school-management database under an authorized read-only connection:

```sh
psql -X -v ON_ERROR_STOP=1 -f infra/database/verification/school-s06-01-02-production-preflight.sql
```

For **synthetic, network-disabled PostgreSQL 18 only**, all four stages are checked using:

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_S06_CANDIDATE=1 \
SCHOOL_S06_AMENDMENT_CANDIDATE=1 SCHOOL_S06_PROD_PREFLIGHT_QA=1 \
RAYON_NUM_THREADS=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

| Synthetic stage | Correct status / meaning |
| --- | --- |
| Baseline after BASIC-28 | BLOCKED_S05_INCOMPLETE |
| After S05 BASIC-29–35, before S06-01 | S06_01_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED |
| After S06-01, before S06-02 | S06_02_SCHEMA_ELIGIBLE_RELEASE_NOT_AUTHORIZED |
| After S06-02 | S06_02_APPLIED_NEEDS_LIVE_POSTFLIGHT |
| Deliberately grant the amendment SECURITY DEFINER to PUBLIC, **synthetic database only** | BLOCKED_PARTIAL_APPLY_OR_CATALOG_DRIFT |
| Revoke accidental PUBLIC grant, **synthetic database only** | S06_02_APPLIED_NEEDS_LIVE_POSTFLIGHT |

**All stages PASS in isolated PostgreSQL 18.** The same signed functional QA still validates AAL2, tenant isolation, immutable calendar/day version snapshots, idempotent replay and runtime identity. The drift test is explicitly behind a synthetic-only environment flag, not a Production option.

The preflight also fails on partial receipts/catalog, unexpected function counts, missing fixed SECURITY DEFINER search paths, missing FORCE RLS, missing immutable revision triggers, public/anonymous exposure and direct production-runtime revision-table grants. It never returns an authorized Production release status, even if all schema checks pass.

## 2026-12-08 — live existing-academic-year compatibility check

The exact SQL now includes aggregate-only `campus_source` and `year_source` sections. They evaluate the actual **already-published academic year**, not student, staff, calendar content, identifiers or credentials. The signed S06 publisher already requires a **single-campus tenant**, a nonempty campus timezone, and a published year covering **1–731 days**, with no earlier original calendar for the same year. These checks had previously only been implicit in the publisher and missing from the Production preflight report.

An authorized connection to the existing School PostgreSQL 17.12 project returned **one published academic year, length 365 days, one campus, no missing timezone and zero calendar rows for that year**. New fields `source_invalid_year_spans=0`, `source_non_single_campus_years=0`, `source_missing_timezone_years=0`, `source_years_with_calendar=0`, `source_publishable_years=1`, `initial_publish_source_eligible=true` were read back from the revised query **inside an explicit read-only transaction**. The publishable count is per existing year: one incompatible multi-campus school does not conceal another school's eligibility. The aggregate all-eligible boolean remains false if any published-year source is incompatible.

**Important distinction:** `initial_publish_source_eligible=true` means the existing-year configuration is compatible with the signed S06 publication contract. It **does not** mean S05/S06 migrations are applied, the user has an AAL2 Owner session, or a calendar may be published. The actual schema status remains `BLOCKED_S05_INCOMPLETE` and `production_authorized=false`. Once a calendar is published, the same source flag will correctly become `false` for **initial** publication; existing published calendars must use signed list/amend history instead of duplicate publication.

Run the expanded synthetic readback together with the existing S06 migration/ACL negative case tests, **only in the network-disabled PostgreSQL 18 fixture**:

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_S06_CANDIDATE=1 \
SCHOOL_S06_AMENDMENT_CANDIDATE=1 SCHOOL_S06_PROD_PREFLIGHT_QA=1 \
SCHOOL_S06_SOURCE_COMPAT_QA=1 RAYON_NUM_THREADS=1 \
bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

**Actual isolated PostgreSQL 18 QA:** the existing security fixture deliberately contains **three published academic years** across legitimate and adversarial school/campus setups. The revised preflight returned `source_publishable_years=1/3`; the other two are correctly excluded by the single-campus requirement. The complete S06 source compatibility opt-in run **PASS**, including S06-01 signed publication and immutable original days, S06-02 signed amendment v2/v3 and replay/CAS, Owner AAL2/tenant denial, all four preflight stages and the deliberately introduced/revoked PUBLIC EXECUTE drift. An initial assertion and a follow-up parser test failed during development (synthetic multi-campus years and psql BEGIN/COMMIT blank output); both were corrected before the final successful rerun. Do not count the failed runs as PASS.

No new migration, schema object, writer, permission, published calendar, or API/Web deployment is part of this source-readiness work. The Owner's earlier no-manual-backup instruction remains unchanged and must not be misrepresented as a verified Supabase PITR restore point.

## Required ordered work, no Production mutations authorized yet

1. Preserve actual single-tenant Owner pilot audience isolation and verify protected sessions. Validate the existing external Owner-pilot admission contract. No invented approvals or manual certification.
2. Independently review the **seven** absent S05 BASIC-29–35 migration sources, exact catalog/ACL and their own documented E2E, recovery and receipt evidence. S05-36, 37A, 37B have separate related dependencies and must not be silently skipped if their features are in the release; they are not a substitute for BASIC-29–35.
3. After S05 applies under a separately authorized migration admission, verify catalog and signed function count 56; only then review/admit **S06-01** (57 functions). Before S06-01, inspect existing calendar/day rows and verify backups/restoration evidence. Current counts were zero, but must be rechecked at release time.
4. Only after an exact S06-01 receipt and 57 signed functions, review/admit **S06-02** (58 functions). Repeat the SQL preflight after each step, validating RLS/ACL, immutable triggers, receipts, deny paths and failed-write rollback.
5. Deploy only exact reviewed API then Web builds in controlled pilot scope, test real authenticated Owner AAL2, Admin/Staff denial, list/publish/amend/replay/stale-version behavior, monitor deployed versions and rollback restrictions. Published historical academic/attendance/exam/fee records must remain unchanged. No automatic attendance/timetable policy binding.

The Owner's earlier backup-risk decision stands; it does not waive session security, multi-tenant isolation, migration integrity or the accurate distinction between source QA and live Owner UAT.

**Conclusion:** Source is merged and 35/35 Main Local CI previously PASS, but **S06-01 and S06-02 are not Production-ready or deployed**. Live read-only verification found a clean pre-S05/S06 schema and confirmed the exact missing prerequisite chain.
