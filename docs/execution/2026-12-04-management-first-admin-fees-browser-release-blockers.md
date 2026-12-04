# Management-first final code acceptance and production NO-GO — 2026-12-04

Scope: existing School Management UX V2, Admin, Cashier, Admissions, Finance and AUTH-14–18 integration, without separate Guardian/Student/Teacher portal redesign. No arbitrary bundle-size or latency budgets. The original UX PR #222 is **closed after integration**, reviewed integration #225 entered Main at `7101e947`. This branch includes Main through `f4c2790` plus the permission-scoped Fee → Cashier navigation delta from `0acd968`. Exact commit after this checkpoint must be recorded upon push.

## Remaining management UX change

- Admin Fee Management links to `/admin/cashier`, Finance Fee Management to `/finance/cashier`; both appear only when `billing.payment.verify` is in the authorized capability set. No separate authority or unguarded route.
- Isolated built-browser tests confirm Admin Settings navigation, named fields, permitted and denied Fee listing, retry, mobile no-overflow, session-preserving navigation and existing Cashier/Expense/Admissions flows. Tests use synthetic fixtures, not live roles.
- No ledger arithmetic, approval, database, API or runtime auth changes in this delta.

## Integrated local verification results

- Repository-wide ESLint **PASS** after merging the already-reviewed Main AUTH-14–18 changes; the earlier 58 historical lint errors are **resolved on this combined candidate**, not waived. TypeScript, Prettier, local CI self-test, source security boundaries and build integrity **PASS**.
- Full `npm run ci:local:quick`: **12/12 PASS**, receipt marked `DIAGNOSTIC_ONLY` by design; this is not the full 33-gate production release receipt. `npx vitest run --maxWorkers=2`: **1577 passed, 1 skipped** (legacy Neon-direct external dependency). Full web/API build **PASS**.
- Built Chromium: management **4/4 PASS** (including least-privilege Staff workspace), branded print **7/7 PASS**. Six existing Playwright suites: platform **101/101**, SIS **2/2**, Finance **2/2**, Integrations **1/1**, Student Support **3/3**, Experience **6/6** = **115/115 PASS**.
- Synthetic network-isolated PostgreSQL 18: `setup` with `SCHOOL_BASIC_V1_HTTP=1 SCHOOL_BASIC_V1_RECOVERY=1 SCHOOL_NATIVE_AUTH=1` **PASS** including AUTH-09–18, admitted student→Finance→Attendance→Exam signed HTTP journey, session revocation and independent populated cold restore/rollback. `persona`, `admissions`, `mobile`, `security`, `recovery` and `prod08` each independently **PASS**. Combined `all` invocation exceeded the execution window after the first recovery step; both `recovery` and `prod08` were then rerun separately and passed. Do not label the timed-out composite run itself PASS.
- Production-target API and Web Worker Wrangler `--dry-run`: **PASS**. `npm audit --audit-level=high`: **0 vulnerabilities**; licenses **PASS** (370 packages); provenance generation **PASS**.
- No actual production migration, test-tenant write, secret retrieval or Worker deployment. Historical Main exact-commit 33/33 LOCAL_PASS evidence is recorded in `docs/deployment/basic-v1-pilot-readiness.md`; the new UI delta has the green individual gates above, not a new single-run 33/33 receipt.

## Production authorization still NO-GO

Authoritative `docs/deployment/basic-v1-pilot-readiness.md` (Main `f4c2790`) reports live Supabase Free PostgreSQL **17.12**, existing school identity records, AUTH-09–13 present but **AUTH-14–18 0/5** applied. Live full database backup, encrypted off-site copy, independent retrieval/restore, explicit rollback/admission receipt and post-migration authenticated owner/staff browser acceptance are not yet verified. Production external OIDC activation evidence also remains incomplete. The latest locally tested PG18/PG17 synthetic compatibility does not authorize migration on a populated live database. Production API/Web Workers remain on older deployed versions.

Consequently: a reviewed **source-code Main merge** may be considered separately once the exact code PR and its checks are verified, but **do not run production migration/deploy or claim ProductionReady** without the owner/security/DBA live database gates, signed recovery evidence and authenticated post-deploy validation. Do not invent credentials, disable rules, circumvent editor secret guards, or write QA data to live accounts.

## Status

Code and isolated acceptance: green for the management delta. Production: **NO-GO** pending external recovery, migration and live access prerequisites. This supersedes the previous 58-lint-error blocker in this document.
