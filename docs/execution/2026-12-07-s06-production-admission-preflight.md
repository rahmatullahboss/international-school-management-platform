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

## Required ordered work, no Production mutations authorized yet

1. Preserve actual single-tenant Owner pilot audience isolation and verify protected sessions. Validate the existing external Owner-pilot admission contract. No invented approvals or manual certification.
2. Independently review the **seven** absent S05 BASIC-29–35 migration sources, exact catalog/ACL and their own documented E2E, recovery and receipt evidence. S05-36, 37A, 37B have separate related dependencies and must not be silently skipped if their features are in the release; they are not a substitute for BASIC-29–35.
3. After S05 applies under a separately authorized migration admission, verify catalog and signed function count 56; only then review/admit **S06-01** (57 functions). Before S06-01, inspect existing calendar/day rows and verify backups/restoration evidence. Current counts were zero, but must be rechecked at release time.
4. Only after an exact S06-01 receipt and 57 signed functions, review/admit **S06-02** (58 functions). Repeat the SQL preflight after each step, validating RLS/ACL, immutable triggers, receipts, deny paths and failed-write rollback.
5. Deploy only exact reviewed API then Web builds in controlled pilot scope, test real authenticated Owner AAL2, Admin/Staff denial, list/publish/amend/replay/stale-version behavior, monitor deployed versions and rollback restrictions. Published historical academic/attendance/exam/fee records must remain unchanged. No automatic attendance/timetable policy binding.

The Owner's earlier backup-risk decision stands; it does not waive session security, multi-tenant isolation, migration integrity or the accurate distinction between source QA and live Owner UAT.

**Conclusion:** Source is merged and 35/35 Main Local CI previously PASS, but **S06-01 and S06-02 are not Production-ready or deployed**. Live read-only verification found a clean pre-S05/S06 schema and confirmed the exact missing prerequisite chain.
