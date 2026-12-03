# Basic V1 PostgreSQL foundation handoff — 2026-12-02

Status: PARTIAL — not a release candidate. Goal: docs/agent-prompts/2026-12-02-basic-v1-goal.md.
Workspace: /home/user/dev/school-management; initial main base 3c45dd6, existing dirty worktree preserved. No deployment or new release commit.

## Executed evidence

- PostgreSQL 18.6, disposable Docker container, network disabled, no published port, repository bind read-only, database tmpfs, cleanup on exit. Run `bash tests/integration/verify-basic-v1-local-postgres.sh <mode>` separately for each gate to avoid the execution service's short aggregate run limit.
- `recovery`: existing database backup/restore/rollback verifier passed, 74-migration gate. Latest dump SHA256 ea5ff7bbc2375470d5ef10b9a2bdcea5ebd14375f076f66fdc2baaddc138a2b3.
- `prod08`: existing PROD-08 recovery/security verifier passed, 75-migration gate. Dump SHA256 8860175128791ce44c82e2b496a790f7cda8d259af6f3513f4bb2be15d020bd8.
- `admissions`: exit 0, durable auth, scoped production runtime, operator work queue, offer issue, acceptance/conversion and lifecycle queue passed. Existing application-based workflow; not direct registration.
- `persona`: exit 0; 40 canonical + 27 post-integration migrations, 7 session rows, no direct app_runtime access to protected auth tables; admissions/finance/support database persona receipts and audit counts each 3. This is database evidence, not browser E2E or cash collection.
- `npm run typecheck`: passed before verifier-only changes.
- `npm test -- --maxWorkers=1 --reporter=dot`: 1439 pass, 1 timeout, 1 skip; the timed-out permissions test file passed 4/4 when rerun alone with `--testTimeout=30000`. A clean full-suite rerun remains outstanding. Initial unconstrained parallel run exhausted host thread resources.
- `npm run verify:staging-readiness -- --expect auto`: health ok, fail-closed. Browser OIDC missing provider-metadata, provider-endpoint-origins, provider-client-credential, transaction-signing-key and session-signing-key; projection database-url missing. Do not bypass.

## Changes

Added local PostgreSQL harness; synchronized five existing recovery/auth/runtime/security verifiers with reviewed 27-entry post-integration manifest and exact 67/72/74/75 cumulative counts. Fixed expired fixed-date offer and conversion test fixtures by deriving dates once from database time; preserved identical retry payload and distinct conflict payload. No migrations or product behavior changed by these fixes. Dump hashes are test receipts, not retained backup artifacts.

## Remaining implementation and acceptance

1. Direct office registration, scoped student list/search/edit, stable student number/roll and class-section assignment, idempotent CSV import. Reuse people, student lifecycle and section roster records; existing offer conversion is insufficient.
2. Atomic monthly/one-time/opening fee invoice and cash payment allocation, cashier, ledger, audit, receipt/reprint/reversal and outstanding balance. Use existing billing and ledger tables, do not use the in-memory service as persistent authority. Verify BDT 1000/400/600 scenario, retry, parallel overpayment prevention and reversal.
3. Daily attendance section-scoped draft/submit/correction/monthly reporting backed by existing attendance and roster tables; prove teacher scope and finalization.
4. Student ID, exam schedule and admit card, teacher question paper draft/approval/print, private photos and Bangla print layouts.
5. Real authenticated browser-to-HTTP-to-PostgreSQL acceptance for each workflow, tenant isolation and permissions, then restore of final candidate, exact source SHA, independent acceptance, and staging readiness. Obtain pilot/printer evidence separately according to goal.

Do not certify the current tree or call it an RC: these product workflows have not been implemented and verified during this foundation pass.
