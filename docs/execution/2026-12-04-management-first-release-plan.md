# Management-first release plan — owner direction 2026-12-04

Authority: PRODUCT.md, DESIGN.md experience quality policy and ADR-008. Start from existing PR #222 / a3f7b5e050233694c4000c83cf01e70c5476f4c5. No duplicate implementation, no fixed UX asset-size or timing budgets.

## Scope and sequence

| Priority | Workstream | Acceptance required | State |
| --- | --- | --- | --- |
| P0 | Admin dashboard and shared management shell | Authoritative scoped KPIs, permission-aware drill-down, navigation continuity, keyboard/mobile | Synthetic Admin Settings/Fee browser flows PASS; authenticated/live sign-off open |
| P0 | Cashier and fee collection | Search, opening/closing, exact collection, receipt/reprint, due, refund independent approval, read failure and retry, duplicate-safe writes | Ephemeral PG18 and built-browser PASS; release blockers in 2026-12-04-management-first-admin-fees-browser-release-blockers.md |
| P0 | Admissions and student registration | Search, registration, corrections, profile, ID, print, lifecycle, isolation | Read refresh and stale-revision protection PASS; role/browser/print final review open |
| P0 | Fee demands and accounting | Fee item/schedule, draft generation/posting, opening due, cash collection, expense/salary, approvals, reconciliation | Local PG18 cash/fees/setup and scoped browser PASS; full release checks open |
| P1 | Staff and attendance | Staff create/link, staff/student attendance, corrections, reports | Existing partial evidence; final review open |
| P1 | Academics and exams | Academic setup, timetable, exam workflow, marks, publication, print | Existing partial evidence; final review open |
| P1 | Settings and permissions | Editable defaults, branding, roles, step-up, finance setup, permissions | Existing partial evidence; final review open |
| P1 | Management reporting and print/export | Scoped totals, drill-down, actual records, CSV/PDF/print where implemented | Existing partial evidence; final review open |

Defer separate Guardian, Student and Teacher portal redesign until Management acceptance and release. Keep their current functionality and shared security intact; teacher operations used by authorized management remain in scope. Do not add features solely to fill a checklist: distinguish existing, incomplete and missing capabilities. Escalate genuinely missing product decisions rather than inventing accounting policy.

## Definition of done

- Modern compact desktop and mobile operational UI, consistent hierarchy, readable Bengali/English, keyboard access, appropriate touch targets, focus, semantic forms/tables, distinct pending/empty/error states and recoverability. Use existing shared components and authorized routes.
- Preserve tenant/campus/identity boundaries, assurance, capability checks, exact minor-unit arithmetic, canonical ledger, independent approvals, revision conflicts, idempotency and audit. Never fabricate results or retry mutations automatically.
- Real built-browser tests for each management workflow, cold/warm navigation, repeated search, slow/failed reads, back/forward, mobile/desktop, keyboard and print; signed HTTP/database verification for affected business contracts. Synthetic fixture evidence is not live verification.
- Full exact-candidate regression, lint, typecheck, architecture, build integrity, dependency security/provenance, applicable database/migration/restore tests. Resolve known auth lint blockers without weakening security. Merge only reviewed candidate with mandatory gates green. Production deploy only authorized exact candidate and verify live authenticated role-scoped workflows; no test writes against real school records.
- Record exact SHA and test evidence for each slice. No claims of full completion on the basis of local build or partial browser coverage.

## First slice

Cashier and fee demands: separate read recovery from transaction outcomes, block stale-context writes during refresh/search, guard receipt request identity/order, preserve server-confirmed receipt and idempotency. Then extend built browser acceptance and complete remaining management modules.
