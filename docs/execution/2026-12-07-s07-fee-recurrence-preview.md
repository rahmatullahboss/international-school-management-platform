# S07 — Fee recurrence planning preview (read-only first slice)

**Date:** 2026-12-07. **Base Main:** `afeebdff`. **Status:** source-implemented development candidate; not Production deployed. **No database migration, new API, customer invoice or ledger mutation.**

## Problem / source findings

The canonical `billing.fee_schedule.frequency` schema permits one-time, weekly, monthly, termly and annually. However, the current signed `parseFeeDemandMutation` and `platform.basic_fee_demands` workflow intentionally accepts and invoices **only monthly and one-time**. Enabling any other frequency in a UI dropdown without changing the signed writer, idempotency keys, service-period accounting, paid history, refunds and ledger parity would be unsafe.

This first S07 slice introduces a **clearly unpersisted quote/plan** for exploring recurrence options without implying any new payment capabilities.

## Implemented

- In authorized existing Fee Setup, add a folded Bengali **আরও নমনীয় ফি — সময়সূচির খসড়া হিসাব** section. No extra route, permission or parallel Fee Item master. It uses existing, scoped fee items, their authoritative minor-unit amounts and the current school's date.
- Operator can preview one-time, weekly, monthly, quarterly or annual schedules; input start/end dates and 0–365 due days. **Weekly, quarterly and annual options are marked planning-only**; current monthly and one-time signed schedule+generate workflows are unchanged.
- Pure UTC Gregorian date-only recurrence engine produces ISO service/due dates, counts and exact **BigInt** potential totals for one learner; one-time 1 occurrence, weekly every seven days, monthly/quarterly/annually anchored to the original day-of-month (Jan31→Feb28/29; future Mar31 not Mar28). Leap-day annual anniversary clamps safely to Feb28 in nonleap years. Exact ISO validation (including years 0–99), 1–731 inclusive plan days and 0–365 due offset; fails closed on invalid dates, unknown frequencies, negative/zero/non-integral minor units, amounts beyond 18 digits, overflows past four-digit ISO years.
- Fee Page currency amounts now reuse existing **BigInt-safe BDT minor-unit formatter** rather than `Number(value)/100`; avoids JS precision loss in fee item, assigned schedule and invoice amount display. This is presentation-only; no amount submitted has been modified.
- No form post, `fetch` or mutation button from the draft component. Existing signed API boundary test explicitly rejects `weekly`, `quarterly`, `termly` and `annually` in a `fee-schedule` POST, including forged fields. Consequently the backend never silently activates a preview-only billing mode.

### Not implemented / deliberately excluded

No termly recurrence (requires canonical year/term boundaries and publication), no custom schedule persistence, no weekly/quarterly/annual invoice generation, scholarship or concession rules, optional boarding/transport fee linking, financial settlement, payment, refunds, posting or historical corrections. Reusing existing schema frequencies does *not* mean those behaviors are production-ready. S07 remains IN_PROGRESS.

## QA — exact source candidate

| Gate | Status |
| --- | --- |
| New cadence engine, leap/date, exact-money and overflow tests | **18/18 PASS** |
| Mounted safe Fee Preview/no-network tests | **4/4 PASS** |
| Signed API negative boundary tests | **3/3 PASS** (including unsupported cadence) |
| Existing fee page boundary | PASS |
| Full repository Vitest | **1,875 PASS, 0 FAIL**, one pre-existing external Neon skipped; one historic Neon-direct skip |
| TypeScript, changed-source ESLint, Web build and architecture checks | PASS |
| Chromium Management | **7/7 PASS** |
| Chromium Print | **8/8 PASS** |
| Wrangler Web Production dry-run | PASS, no deploy |

The full repository run emitted existing Wizard React act() test warnings without failures. Isolated local QA **must not** be represented as authenticated live school acceptance.

## Next safe steps

1. Design the first *persisted* additional recurrence (weekly or annual) using the existing billing schedule, not parallel Fee masters. Explicit account/section/term eligibility, expiry, idempotency business-key uniqueness and ledger/accounting-day semantics required.
2. Ensure existing posted invoices and unclassified ledger entries cannot be reinterpreted; upgrade the signed function only in a **forward-only migration**, with real isolated PostgreSQL 18, AAL2/tenant/role/campus negative cases, two cold restores and rollback plan.
3. Add explicit scholarship/concession application per student/section/category with eligible dates, caps and immutable discount audit. Never silently reduce already-issued invoices.
4. Implement optional boarding, transport and Hifz categories only after canonical enrollment/student configuration and fee owner consent.
5. Exact Main source-pinned local CI, Owner-authenticated pilot, production migration admission and release receipts before any new money-posting mode.

Do **not** deploy preview as if weekly or annual billing were enabled. No live school data, bank, salaries, invoice or production PG were changed.
