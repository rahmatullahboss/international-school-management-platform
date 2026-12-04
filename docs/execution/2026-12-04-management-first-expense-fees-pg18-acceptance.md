# Management-first P0 — cashier, fee and expense acceptance

Source candidate: existing PR #222 at 1671d95. No new branch, separate backend, or runtime contract. Owner-approved ordering is `docs/execution/2026-12-04-management-first-release-plan.md`. Numeric UI budgets are not a release gate.

## Isolated native PostgreSQL 18.6 evidence (2026-12-04)

All commands used `tests/integration/verify-basic-v1-local-postgres.sh` with network-isolated, ephemeral `postgres:18` and synthetic fixtures, not production data.

- `cash`: PASS. Registration prerequisite, cash open, partial/full settlement, readback, replay, independent refund flow, ledger/account parity, close, permissions. Parallel collect on one invoice: exactly one accepted, competing request rejected with `balance-conflict`, remaining balance 20000 minor units and matching ledger.
- `fees`: PASS. Monthly/one-time/opening fee demand, deduplication and canonical invoice reuse, independent posting, collection, equity/income/receivable ledger parity; includes cash chain.
- `setup`: PASS. Full Basic management migrations/readiness and scoped functional SQL checks through BASIC-24, including account bootstrap, expense independent review and confirmed payout, salary period duplicate guard/ledger parity, expense cancellation/reversal/actual cash return, fiscal periods, permissions and management-read isolation.

This confirms local SQL behavior only. No production migration, DB writes or privileged identity changes occurred.

## Web and browser changes

- Expense page: distinct read-loading, denied/error and authorized empty results; explicit read retry, labelled keyboard-scrollable table. Refresh/date switch discards old financial record and pending review selection; blocks submission while the relevant read is pending. Unexpected network failure keeps existing idempotency receipt and permits only a same-body explicit retry, never an automatic duplicate mutation. Does not change salary/approval/payout policies.
- Fee demand page: explicit authorized empty draft-approval state and accessible labelled approval table only for actual rows; suppresses retry while reads are pending.
- Cashier/Expense/Fee: pending read prevents accidental write retry. Cash receipt and accounting contracts unchanged.
- Built Chromium synthetic fixture: additional finance expense request (2345 minor units) → separately permissioned admin approval → finance payout, three distinct mutation keys, without touching real users. Existing cashier end-to-end browser chain and print-media checks still pass. The browser fixture cannot substitute for real authenticated end-to-end live tests.

## Verification and blockers

- Isolated PG18 `cash`, `fees`, `setup`: PASS; final working-tree full Vitest regression: **1560 passed, 1 skipped** (Neon-direct integration unavailable). 
- Final scoped API/web interaction tests: **37/37 PASS**; built Chromium **3/3 PASS**; TypeScript, touched-file ESLint, production web build, PWA/route integrity, architecture/reachability and execution artifacts **PASS**.
- Repository-wide `npm run lint`: **FAIL (58 existing authentication-related issues)** in `school-mfa.ts`, `school-password.ts`, `school-native-routes.ts`, and `native-school-account.tsx`. Existing lint rules, secret guard and authentication semantics were not modified. This is a release blocker, not waived.
- Product-wide visual/accessibility sign-off, exact-final full release evidence, server-authenticated live workflows and Neon integration remain outstanding. ProductionReady/GO is not claimed. No Main merge/deploy.
