# School Basic V1 Management V2 — deferred-portal denial and Native Login browser QA

**Date:** 2026-12-04  
**Release tracker:** https://github.com/rahmatullahboss/international-school-management-platform/issues/227  
**Base Main:** `c174957862ae53cdcdf949386c91aa6bde68d9e9`  
**Environment:** local **isolated PostgreSQL 18** and synthetic Playwright browser sessions routed through the actual API Worker request handler. **Not live Production acceptance.**

## Engineering checks completed

### Actual signed browser requests against isolated PostgreSQL 18

Added a separate test to `tests/basic-v1/authenticated-http.browser.ts` creating role-scoped test accounts for Guardian and Student, in addition to the existing Teacher. The test uses independently signed, session-registered browser contexts and the actual `/auth/v1/*` Worker API surface, **not** hidden buttons, a mocked authorization response or a live customer tenant.

For **each** of Teacher, Guardian, Student, these **seven** restricted management API reads must return **403**:

1. `/auth/v1/office/students`
2. `/auth/v1/school/student-lifecycle`
3. `/auth/v1/finance/fee-demands`
4. `/auth/v1/finance/expenses`
5. `/auth/v1/school/management-read`
6. `/auth/v1/school/staff`
7. `/auth/v1/school/finance-setup`

**Result: 21/21 forbidden-role API checks PASS**. The separate anonymous Management request returned **401**. No sensitive mock student identifier was present in those denied responses. The original positive Registration → Finance → Attendance → Exam signed HTTP fixture also PASS, giving **2/2 browser integration tests**. The isolated AUTH-14→18 migration catalog postflight, owner/staff roles, revocation, tenant isolation and double cold restore suite PASS.

An initial new fixture incorrectly reused an existing QA staff account UUID, causing a `duplicate key account_pkey` setup failure before any test ran. The new Guardian/Student test fixture identifiers were changed to unique synthetic UUIDs; the full isolated replay then PASS. No production data was involved.

### Browser routing and management UI regression

The Management-browser suite exposed a **stale Public Landing test** still trying to load a legacy OIDC sign-in link after PR #239 had intentionally switched to **Native Password/JWT only**. The stale test timed out (30 seconds), while other management UI checks passed. Corrected the **test fixture** to return `/auth/v1/native/readiness` and require visible native email/password inputs and a native Sign in button, with **zero** calls to the old `/auth/v1/readiness`, `/auth/v1/login` or `/auth/v1/callback` routes.

After the correction the Management browser suite reports **3 test files / 4 tests PASS**, covering public landing, mobile/desktop management layouts, a built management SPA using synthetic reads, and custom-staff least privilege/denied cross-scope navigation. No production UI/runtime auth implementation was modified.

## External live status / evidence gap

The actual School Supabase project `fzwvenbipiaqgexkpuhb` was queried read-only: PostgreSQL **17.12**, **105** application migration receipts, and **0/5** AUTH-14–18 applied at the check. Live Supabase security advisor findings (including INFO RLS no policy on three private `attendance.basic_device*` tables and WARN mutable `search_path` findings on other historical functions) require separate security adjudication, not ad hoc DDL.

The connected browser has **two open School tabs** (`https://school.ozzyl.com/admin` and `/admin/settings`), but read-only page-content access fails because the browser extension has not been granted permission for the School host. Thus actual authentication cannot be established from those tabs. The authorized Desktop Commander devices for both connected accounts were **offline**. Therefore no valid real Owner/Staff browser acceptance, real Teacher/Guardian/Student denied-access receipt, external Security approval, actual live schema migration, or Worker deployment was possible through these sources.

**Release decision: engineering regression PASS; `deferredPortalAccessDenial` and `deployedManagementV1E2e` external V2 gates remain `pending-external`. Do not turn these isolated tests into signed production approval.** No extra OIDC or manual backup required by owner decision.
