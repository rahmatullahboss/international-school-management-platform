# S06 — Weekend and holiday planning preview (NOT published)

**Date:** 2026-12-07. **Baseline Main:** `4da50cac9cb678dc988a7c4a3931d048e38a63b0`. **Status:** source-tested draft UI; **no Production deployment or calendar policy persistence**.

## User-facing changes

The current Bengali Academic Year/Term stage of the School Setup Wizard now includes a collapsed **Weekend and Special Holiday — Plan Preview**. The operator can choose any combination of weekly closure days, enter up to 100 individually named special holidays within the selected year, remove them and view accurate counts of total instructional, weekend-closed and holiday-closed days. An optional holiday on a weekend counts **once** as a closure; the label takes priority. The preview handles leap years and inclusive UTC calendar-day boundaries without browser-timezone drift.

No weekday is automatically selected. Institutions must explicitly select any closures (e.g. Friday only, Friday+Saturday, Saturday+Sunday or another weekly pattern). The UI **unambiguously says this is an unsaved draft**, with no Save/Publish control or silent side-effect. The existing Year/Term Save action continues to persist **only the year and term** under the previously admitted signed server command.

### Bounded, fail-closed validation

- Strict real `YYYY-MM-DD` dates, no February 30 or date rollover normalization.
- Academic span 1–731 days, maximum 100 named holiday entries.
- Weekend values are unique integer weekday IDs 0–6; no duplicates or unknown weekdays.
- Each holiday date must fall within the selected year and be unique; label must be nonempty, trimmed, max 120 characters, no ASCII control characters.
- No client `fetch`, API call, sessionStorage persistence, database update, attendance/timetable manipulation, roster promotion or historical rewrite is made by this component.
- Uses existing responsive Wizard styles, semantic controls and a screen-reader disclosure; 320px Chromium overflow and selected-Friday state were verified in the built Management SPA.

## Engineering evidence

| Gate | Result |
| --- | --- |
| Pure calendar engine | **17/17 PASS** |
| Mounted reactive draft UI | **4/4 PASS**, including no-network guard |
| Existing Wizard/term behavior | **11/11 PASS** |
| Whole repository Vitest | **1,794 PASS; 0 FAIL; 1 historical External Neon skip** (317 files passing) |
| TypeScript | PASS |
| Changed-source ESLint | PASS |
| Architecture/runtime reachability | PASS, 73 reachable files |
| Web production build | PASS |
| Chromium Management browser | **7/7 PASS**, with new 320px S06 preview screenshot assertion |
| Chromium Print | **7/7 PASS** |
| Wrangler Production Web dry-run | PASS (packaging only) |

The long synthetic Management browser scenario experienced one prior fixture-startup timeout and passed on rerun and full-suite rerun. Do not claim repeated stress stability. A local fixture run is **not real signed school owner UAT**.

## Follow-up candidate — per-term instructional-day breakdown

The existing `buildAcademicCalendarPreview` day snapshot is reused to derive each **proposed term's instructional/closed-day counts**, without adding a second calendar implementation or a server write. Dates are checked for contiguous full-year coverage, correct sequence, non-overlap, and at most 12 terms. A missing, duplicated or out-of-year term fails closed rather than displaying misleading totals. The Bengali Wizard passes its existing year/term preview boundaries into the same draft planner; its per-term list updates when weekly closures or holidays change. Empty term input remains supported by the standalone preview component.

**QA for this additive follow-up candidate** (separate from merged PR #295): focused calendar engine/UI/Wizard **35/35 PASS**, full repository Vitest **1,797 PASS / 0 FAIL / 1 existing external Neon skipped**, Management Chromium **7/7**, Print Chromium **7/7**, TypeScript, ESLint, format, architecture, build and Production Web dry-run PASS. This does **not** mean the new per-term counts have been merged or deployed. No migration, new writer or authenticated real-school UAT.

## Remaining S06 engineering work — do not mark complete

1. Implement protected signed campus/year calendar **authoring/publication** using canonical `academics.instructional_calendar` and `academics.calendar_day`, not a parallel school calendar master. Include AAL2 setup policy, tenant/campus checks, idempotency/CAS, immutable published snapshot/versioning, holiday and weekday persistence, scoped readback, direct runtime access denial, audit evidence and PostgreSQL 18 negative security tests.
2. Only after signed persistence and acceptance, bind published instructional vs closed day policy to future attendance/timetable scheduling with explicit opt-in and historical preservation.
3. Separately implement explicit academic-year **section, roster and enrollment rollover** with preview, deduplication, permissions, and no automatic promotion.
4. Require exact-source full local CI, migration/catalog and recovery review, protected owner pilot admission, authenticated real-school acceptance, Cloudflare release receipts and safe rollback for any rollout.

**Independent release history:** The previous S06 academic year/1–12 term slice is already deployed as Web version `be1a6e56-b0c5-4153-b5d9-461da2725a8c`, which is **not** this new unsaved preview slice.
