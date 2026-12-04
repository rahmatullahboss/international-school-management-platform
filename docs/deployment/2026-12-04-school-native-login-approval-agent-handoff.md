# Independent approval agent handoff — Native Password + JWT School V1 release

**Owner's decisions (final; do not ask again):**
- Authentication is **native school email/password + signed JWT cookie**, not OIDC or third-party SSO.
- Owner accepts the risk of possible permanent loss of existing production data on Supabase Free with **no backup and no PITR**. The owner-approved `backupRestoreRollback` waiver is allowed **only** with real owner-risk evidence.
- No new features or guardian/teacher/student redesign; management, admin, cashier, staff, admissions and finance release verification first.

## Paste this task to an independent authorized release/security agent

**Repository:** `rahmatullahboss/international-school-management-platform`  
**Production Supabase project:** `fzwvenbipiaqgexkpuhb`, PostgreSQL 17  
**Release tracker:** https://github.com/rahmatullahboss/international-school-management-platform/issues/227

> Review the latest **exact GitHub Main SHA**, not a stale local branch. First read `docs/deployment/2026-12-04-native-password-jwt-release.md`, `docs/deployment/basic-v1-pilot-readiness.md`, `docs/deployment/2026-12-04-supabase-managed-recovery-owner-decision.md`, `docs/execution/59-basic-v1-management-production-activation-contract-v2.md` and `config/production/activation-evidence.template.json`.
>
> The owner has selected **native password + signed JWT** only. **Do not install, enable or request OIDC, OAuth provider metadata, JWKS endpoints or an external login client secret.** Native login is already implemented. Verify instead: real owner mailbox confirmation/password setup/login, staff invitation/password setup/login, password reset, optional MFA and required AAL2, JWT signature and expiry, HttpOnly/Secure/SameSite cookie, current database session registry, logout/password-change/role-change session revocation, rate limiting, cross-tenant denial, least-privilege admin/staff/cashier/finance/admissions routes and negative access cases. Do not put passwords, JWTs or personal data in logs or evidence.
>
> The exact **Management V2** production release contract requires **both** `deployedManagementV1E2e` for Admin, Admissions, Finance/Cashier, Staff and Platform/Support, **and** `deferredPortalAccessDenial` for Teacher/Guardian/Student negative role/tenant/API access, verified by an independent Security reviewer. The historical `deployedSevenPersonaE2e` is **not** a Basic V1 requirement and cannot authorize this V2 contract. Never claim excluded portal feature completeness or skip access denials. Verify all remaining required gates with genuine external evidence. `nativePasswordJwtAuth` replaces `realExternalOidc`. Do not force external OIDC as a release blocker. Reuse documented owner acceptance of **unrecoverable data-loss risk** from PR #234 and the backup waiver rule; do not request another manual dump or backup. A backup waiver is **not** a successful restore. `controlledRecoveryRehearsal` is still a different required gate concerning projection/dead-letter recovery.
>
> Separately obtain real **Owner** and **Security** authorization from identified persons with the appropriate authority. As an AI agent you may research, test, prepare evidence and recommend approval; you cannot impersonate human signatories or invent their signatures. Store only opaque `evidence://` refs, digests and UTC verification timestamps in the approved external evidence system. An actual production activation manifest must remain outside Git; never change the checked-in template to `productionAuthorized=true`.
>
> Before Production writes, verify exact release SHA, branch protections and full CI evidence; dry-runs are not deployed evidence. Run the repo's read-only `infra/database/verification/school-auth14-18-production-preflight.sql`; verify migration ledger AUTH-14–18 not partially applied, source tenant/access state, canonical SQL order and security boundary. Keep live pupils, staff and financial records intact; do not inject synthetic QA data into the live tenant.
>
> Only **if every mandatory gate and independent approval has actually passed**, follow the authorized controlled sequence: apply AUTH-14→AUTH-18 exactly once, reconcile their receipts, verify roles, session revocation and tenant separation, then deploy the exact tested API and Web Workers, recording both Cloudflare deployment version IDs, real authenticated and anonymous smoke tests and rollback limitations. **Otherwise DO NOT DEPLOY**. Return the exact failed/pending gates and who must act, with no false PASS.
>
> Report in Bengali: Main SHA; verified pass/fail gate table; actual signed human owner/security release approvals (or explicit absence); live migration receipts; Worker IDs and deployed versions (only if actually deployed); remaining blockers. Update Issue #227 with links to actual evidence and no confidential values.

## Safety contract

A development agent can finish source changes and run tests, but cannot issue independent Owner/Security attestation merely by declaring PASS. Even though the owner accepts no-backup loss risk, separate identity/permission checks remain required. OIDC is not an acceptance requirement and should never appear as a remaining blocker under this release decision.
