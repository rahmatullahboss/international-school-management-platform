# Basic V1 management UX implementation contract — 2026-12-03
Owner approved the management-first review: desktop-first, compact Bengali office UI and responsive mobile. Scope BASIC-01–23, no advanced modules, no device commissioning. Preserve API, canonical data, tenant scope, permission, independent approval, idempotency, correction, audit and print semantics.

## Baseline
Local shared workspace main tracks origin/main behind 2 at initial inspection and includes substantial existing changes/untracked BASIC work. Do not reset, clean, stage all or merge this workspace. Source findings: ProductionBasicPortal home only instructs users to select navigation, pilot masthead is oversized, flat links, operator portal hardcoded demo branding, student registration precedes list, generic tables min-width 52rem. Existing functional acceptance is not visual acceptance.

## Implementation slices
- P0: reusable compact management shell, grouped capability-filtered navigation, role-specific home with actionable permitted links, school identity from existing authorized branding endpoint (neutral fallback), accessible skip/focus, mobile navigation. No invented metrics; live dashboard aggregates require authoritative scoped reads.
- P1: student list first, registration/import/ID/correction progressive disclosure, search and empty/loading feedback; daily attendance direct status selection and retained explicit unmarked state; responsive bounded tables, cashier search/transaction context, expense/staff workflow separation. Keep single-invoice cash semantics.
- P2: weekly class/teacher schedule view and exam workflow tabs, keyboard score entry; do not invent GPA/rank. Preserve existing timetable conflict/future rules.
- P3: grouped settings, existing scoped reports/CSV and print styles; never expose unauthorized data. Settings-driven school branding; no fixed school names.
- P4: focused unit tests, typecheck, production web build, browser acceptance using synthetic accounts/records, viewport 360/390/430/768/1366/1920, keyboard, focus, long Bengali strings, empty/error and no page-wide overflow. Rehearse actual print and retry. No production release until exact candidate reconciled.

## Design
Neutral #f3f5f7 surface, navy #153449 navigation, teal #0f766e primary, visible status text, Bengali-readable type, compact tables with local scroll only when essential. 44px mobile touch targets. Sidebar 220–240px, compact topbar, role-specific actions, no decorative hero. No hardcoded demo data or unavailable buttons; no unverified KPI numbers. Avoid adding dependencies. All new navigation links must have existing implementation and proper permissions; UI visibility never replaces server checks.

## Status
This is an implementation specification, not a release receipt. Record actual tests and outstanding slices separately.
