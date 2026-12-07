# S06 — Academic calendar, first implemented slice

**Date:** 2026-12-07. **Baseline:** `afbd07ede24d626cb51dda3ef78aa555e1d6e780`. **Scope:** guided academic-year and term planning only; S06 remains IN_PROGRESS. **Release:** development/QA, **not Production**.

## Existing canonical storage reused

The current signed tenant-scoped school setup command handles `year` and `term`. The canonical SQL allows term `sequence` from 1 through 12, and protects existing published academic years against overlap. Term rows enforce a tenant/year/sequence uniqueness boundary and an overlap check in the writer. This slice reuses these existing commands: **no new SQL schema, role, permission or direct database writer**.

## Implemented

- Configurable **1–12 terms** in the existing Bengali Setup Wizard, with an inclusive date-range preview before any command.
- Strict Gregorian ISO date validation, including leap-year handling and rejecting impossible dates such as February 30.
- Add a **new academic year** while preserving existing year/term identities, dates and published history. Year code fallback handles a second, non-overlapping academic year beginning within a calendar year.
- If a year was already created but term creation was interrupted, an exact matching year is reused on retry, and previously saved matching terms are not inserted again.
- A plan that conflicts with an existing term boundary is explicitly rejected instead of silently skipped or rewriting published dates; operator can inspect the existing Advanced Settings for custom boundaries.
- School owners with more than one campus still follow pre-existing permission denial. Teacher, Guardian, Student, Finance and other roles gain no calendar writer.

## QA evidence on source candidate

| Gate | Result |
| --- | --- |
| `school-wizard-data.test.ts` and `school-setup-wizard.test.tsx` | **20/20 PASS** (including 12 terms, leap dates, new-year add, retry recovery and conflict/no-write) |
| Full `npm exec --offline -- vitest run --maxWorkers=2` | **1,773 PASS**, 0 failures; one existing external Neon skipped |
| TypeScript, changed-source ESLint, Web build and architecture reachability | PASS |
| Built Chromium Management browser | **7/7 PASS** |
| Chromium print | **7/7 PASS** |

Tests are local fixture/synthetic browser QA; the previously completed PostgreSQL 18 isolated signed-HTTP integration verified the underlying school setup domain before this UI slice, **not a live S06 rollout**.

## Not yet implemented

- Configurable weekend definitions and holiday dates, campus-specific `instructional_calendar` / `calendar_day` persistence, and enforcing closures in attendance and timetable.
- Explicit academic-year rollover of sections, rosters or enrollments with admin preview, deduplication, effective dates, and historical preservation. A new year is additive only; no student/section is silently promoted.
- Owner-only protected Production pilot release, signed real-school browser verification and physical mobile acceptance.

**Next ownership:** S06 calendar persistence should reuse `academics.instructional_calendar` and `academics.calendar_day` where possible, with dedicated signed APIs/immutable receipts, forward-only migrations only when unavoidable, PG18 negative access/tenant tests, and no backfill of published lesson/financial history. Coordinate with S02/S04/S05 agents before modifying shared exam/attendance/section functions.
