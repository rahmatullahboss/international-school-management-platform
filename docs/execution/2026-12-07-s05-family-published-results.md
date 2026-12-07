# S05 BASIC-36 — verified student/guardian published result readback

Date: 2026-12-07. Source scope: add **read-only** published S05 exam result details to the *existing* mobile Family dashboard. No new public endpoint, database table, privileged role or standalone SECURITY DEFINER execution privilege.

## Authorization and data contract

The existing `platform.resolve_mobile_family_dashboard(...)` is replaced forward-only without changing its identity inputs or grants. Before any exam result can be read, the established authority check requires a valid signed mobile identity, the exact requested tenant/campus/persona, one active person link, an active enrolled student at the requested campus and either (a) that student's own account or (b) a currently verified guardian with `portal_access=true` and valid effective dates. `grades.read.published` is required.

Only original `basic_exam_result_release` records with immutable subject snapshots and visible `grade_publication` rows are included. Approved immutable correction snapshots override the original subject display and the latest revised frozen GPA is returned, while the original publication SHA and revision SHA are kept separate. The original assessment result is never modified.

The new `publishedExamReports` property contains up to 12 most recently released exams. Subject components include code, state, score and maximum; no internal requester/approver account, correction reason, audit receipt, private draft, identity attributes or unrestricted table data are returned. A missing or partially unavailable subject publication excludes the entire report (fail closed).

The legacy `publishedResults`, timetable, attendance, student and other Family dashboard fields remain unchanged. API validation defaults a missing `publishedExamReports` field to an empty array (safe application-before-migration coexistence) and validates hashes, revision consistency, GPA, score ranges and bounded lists while stripping unexpected response fields.

## Executed isolated QA

- Production-matching PostgreSQL 17.12 family: `postgres:17` network-isolated full BASIC-29–36 signed acceptance **PASS**; original exam and correction E2E PASS, unlinked guardian/student denial, no new direct runtime table grants, credential role/privilege drift test PASS, 2 independent cold restores with ACL/RLS/fingerprint parity PASS.
- Repeat on `postgres:18`: same migration/ACL/cold restore suite **PASS**.
- Full Vitest **1,843 PASS / 0 FAIL / 1 external Neon-direct skipped**.
- Backend family result parser focused **3/3 PASS**; migration/recovery manifest focused **4/4 PASS**.
- TypeScript, lint, architecture check, API/Web builds **PASS**.

## Signed positive family identity acceptance

Added a real PostgreSQL signed synthetic test `tests/integration/verify-basic-family-published-reports-positive.sql` to the clean BASIC-36 migration runner. This constructs a synthetic student and verified guardian, two OIDC bindings and exact tenant/campus memberships, then verifies original/revised receipt identity, latest revised Written 66, GPA 5, and release hashes; another student and campus are denied, and guardian access immediately disappears when `portal_access` is revoked. **PASS** in network-isolated PostgreSQL 17 and PostgreSQL 18, each including independent double-cold-restore, role credential, ACL and RLS integrity. This is synthetic signed database acceptance; it does **not** replace live authenticated Student/Guardian browser/mobile UAT or production admission.

## Explicit release boundaries

The production project `school-management` was inspected read-only; it currently has PostgreSQL 17.12 and migration receipts only through BASIC-28. BASIC-29 through BASIC-36 have **not** been admitted live, and no actual application or database deployment was performed here. A previous owner waiver of optional data recovery does not replace verified release authorization or least-privilege/real-user security checks. Live authorized Student/Guardian browser/mobile UAT and a protected audience still require operator receipts.

**Repeated correction of an already approved subject remains deliberately denied by BASIC-35's source-version guard.** A separately reviewed effective-revision CAS chain, conflict resolution and history-preserving readback are required before allowing a second correction. Do not simply remove the unique index or bypass the guard.

S06-01 Calendar Publisher is a separate production activation. Current Main includes its credential compatibility correction (PR #303); a fresh combined S05 BASIC-36 + S06-01 candidate PostgreSQL 17 integration test, login role privilege verification and two cold restores passed. This does **not** authorize production S06 activation or bypass per-feature acceptance.
