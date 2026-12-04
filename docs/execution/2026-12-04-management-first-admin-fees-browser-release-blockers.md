# Management-first — Admin/fee browser acceptance and release-blocker handoff

Candidate branch: `task/school-ux-v2-continuity-20261203`, preceding SHA `51af3f02984c0c6308c775a928c2a9dcc63bd479`, existing PR #222.

## Changes verified on this candidate
- Built-Chromium synthetic Admin workflow now includes authorised School Settings navigation, profile form disclosure, empty Fee Management read, explicit fee read denial/retry and no unauthorized approval controls, no cross-viewport document overflow, and no full-document navigation or additional workspace bootstrap. Existing admission, attendance, exams, Cashier (collect/receipt/print/refund), and Finance Expense request → independent Admin approval → payout flows remain covered.
- The Fee Management "নগদ ফি আদায়" link is available only with `billing.payment.verify`. It points to `/admin/cashier` for the existing Admin Fees route and `/finance/cashier` for Finance. No new route, permissions, transactions, or ledger semantics. Direct component regression checks both the missing-permission case and authorized admin navigation.
- No Guardian/Student/Teacher portal redesign.

## Verified gates (2026-12-04)
- Full Vitest regression: **1563 passed, 1 skipped** (unconfigured `tests/integration/neon-direct.test.ts`). Other test counts are included in this total.
- Built Chromium management/public: **3/3 PASS**, using intercept-only synthetic HTTP fixtures (NOT production authentication evidence).
- TypeScript, touched-file ESLint, Platform Web production build, architecture/reachability, PWA asset/route integrity, execution artifact validation: PASS.
- Earlier ephemeral PostgreSQL 18.6 `cash`, `fees`, and `setup` integration runs: PASS (including parallel competing collection, invoice/ledger parity, salary/expense and approval semantics). Previous receipts preserved; no change to database schema.
- No production data or schema writes.

## Mandatory release blockers — NO GO
1. Repository-wide `npm run lint`: **58 existing errors** in security/auth sources, predominantly unsafe `Buffer` type diagnostics in `school-mfa.ts` and `school-password.ts`, and separate violations in `school-native-routes.ts` and `native-school-account.tsx`. No rule disabled or lint gate waived.
2. The managed editor refused even a small direct edit to `school-native-routes.ts` because the source contains protected secret-looking content. Do not work around this guard by copying, shell mutation, credential disclosure or another write path. Requires approved, security-reviewed source update by an authorized environment/operator. The observed `Buffer` typing issue also needs a reviewed lint/type environment fix preserving Worker runtime behavior; no crypto migration performed.
3. Exact-candidate authenticated real HTTP/DB and production role/print acceptance, final dependency/release checks, and Neon-direct test remain outstanding.
4. PR #222 remains unmerged; Main/production unchanged by this slice. No claim of complete Management release.

## Follow-up
Resolve authentication lint under approved security toolchain, use existing PR #222 (avoid parallel implementation), run all mandatory gates against the exact final reviewed SHA; perform production migration/deploy only after verified GO and follow with authenticated live role-scoped checks. Retain current tenant isolation, minor-unit ledger arithmetic, idempotency, independent approval and rollback controls.
