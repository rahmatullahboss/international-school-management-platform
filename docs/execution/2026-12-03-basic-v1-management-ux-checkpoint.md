# Basic V1 management UX checkpoint — 2026-12-03

Scope: approved desktop-first management UX specification in docs/design/2026-12-03-basic-v1-management-ux-implementation.md. Actual local edits, not a deployment or full acceptance.

## Implemented
- Shared management shell for Basic Admin/Teacher and Admissions/Finance production operator workspaces, collapsible desktop sidebar, mobile menu, grouped capability-aware navigation, skip link, visible focus, compact context. Support layout retained. Existing authorized school branding read, neutral fallback; removed demo school name from operator header.
- Role-specific actionable home; authorized daily financial snapshot reads existing /auth/v1/finance/expenses endpoint. No synthetic school KPI values. Overall student/attendance/approval aggregates not implemented.
- Student list-first with collapsible registration, import, ID/photo and correction, current loaded list class filter and matching scoped CSV, mobile stacked records.
- Attendance direct status buttons with explicit unmarked state and original draft/submit guards.
- Cashier split invoice/payment layout, existing single-invoice payment and retry. Expense summary cards; existing expense and salary controls preserved.
- Staff directory search/status filter; progressive registration and identity linkage. Restored reachable staff attendance and expense panels in specialist portal with existing capability checks.
- Published timetable weekly/day view with class/teacher filters; existing print and versioning retained. Marks entry Enter-to-next input and completion summary. Settings grouped into profile/branding, academic, assignments, attendance, accounting, status and permission sections.
- No database, migration, device, approval, calculation or business workflow rewrite.

## Evidence
- npm run typecheck: PASS (exit 0).
- npm run build --workspace=@school/platform-web: PASS (exit 0).
- Focused 13-file Vitest regression: 48/48 PASS, exit 0. Previous hook-mock sequencing and async entry test failures resolved by isolating shell hooks and awaiting actual navigation registration; command/queue assertions retained.
- tests/basic-v1/vitest.management.config.ts: 2/2 PASS. Chromium layout smoke at 360, 390, 430, 768, 1366, 1920; no page-wide overflow in fixture. Built SPA synthetic intercepted reads: mobile menu, student list, registration toggle and direct attendance mark/unmark; incomplete submit disabled, no page errors. Initial locator timeout fixed. Not real OIDC or real PG18 click-through.
- Existing tests/basic-v1/vitest.print.config.ts: 7/7 PASS. Original isolated print fixtures, not full end-to-end physical printer verification.

## Outstanding
- Full dashboard aggregate/approval queue (requires authoritative scoped reads), unified student profile with fees/results/history, more detailed cashier keyboard/reprint/refund tabs, complete exam stages and cross-route navigation continuity, further reports and role-specific mobile layouts.
- Finish visual review and actual authenticated all-screen acceptance including real backend/print/retry, accessible table semantics, contrast and performance; no full WCAG claim.
- Initial shared workspace main behind origin/main by two commits with substantial pre-existing changes. No reset, stage-all, commit, merge, production migration or deployment. Reconcile exact Main and preserve concurrent changes before release.
