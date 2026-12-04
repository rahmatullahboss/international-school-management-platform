# School Management Basic V1 — three independent release-agent assignments

**Tracker:** https://github.com/rahmatullahboss/international-school-management-platform/issues/227  
**Required starting point:** Fetch and pin the **latest exact Main SHA**; do not rely on an older assistant message or the dirty/default local checkout.  
**Canonical source:** `docs/execution/59-basic-v1-management-production-activation-contract-v2.md` (`schemaVersion=2`, `contractId=production-activation-evidence-management-v2`).  
**Production Supabase:** `fzwvenbipiaqgexkpuhb`, PostgreSQL 17.  
**Owner's final constraints:** Native verified Email/Password with signed JWT session; no OIDC/SSO; management-first Basic V1; no new portal feature work; no new manual backup. Owner explicitly accepts possible permanent data loss without backup/PITR, subject to a genuine owner-evidenced `waived-by-owner` record. No bypass of any other security or operations gate.

## Agent A — Independent Security Reviewer (must be different from release implementer)

> Audit exact latest Main source, native login, privileged DB functions, production runtime auth, JWT cookie/expiry/revocation, MFA/AAL2, CSRF/origin and rate limits, IAM permissions/tenant isolation, and Supabase security-advisor findings. Use the isolated 21/21 Teacher/Guardian/Student restricted API negative regression and 4/4 management browser regression **only** as engineering reference, not as real deployed evidence. Review `docs/execution/2026-12-04-school-management-v2-isolated-denial-qa.md`.
>
> Independently execute/observe **real authorized** Teacher, Guardian, Student credentials (if no real identities exist, use approved isolated/staging accounts, never seed fake pupils in Production). Check unauthorized Admin, Admissions, Finance/Cashier, Staff management and support pages **and** corresponding direct server API calls. Confirm other-tenant and IDOR paths are denied and sensitive data not disclosed. Record real evidence for `deferredPortalAccessDenial`, and ensure its evidence URI/SHA-256 differs from Management E2E. Its verifier role must be `security`; engineering cannot self-certify it.
>
> Classify each Supabase Advisor finding by actual schema exposure, PUBLIC/anon/authenticated rights, RLS and definer context; distinguish informational hardening advice from exploitable access. No blind Production DDL or grant changes. Review `nativePasswordJwtAuth` and `securityPrivacyReview` gates. Prepare exact-SHA evidence digests, timestamps and clearly marked PASS/FAIL/PENDING, **without any real passwords, cookies, JWTs or personal records in logs**.
>
> Obtain a genuinely authorized **human Security reviewer** decision; an AI agent's recommendation alone is not a signature. **Do not approve** securityAuthorization without external, verifiable independent evidence. Post the findings and blockers on Issue #227.

## Agent B — Real Owner/Staff UAT and Management QA

> On the exact latest Main candidate in an authorized staging/production-like environment, perform actual mailbox verification, Owner password setup/login, Staff invitation/password setup/login, password reset, optional MFA and enforced AAL2, JWT cookie protections, logout, revocation of an old session after password/role changes, invalid JWT and wrong-school denial, and safe fail-closed behavior.
>
> Exercise the **Management V2** scope on desktop **and** phone widths: Owner/Admin school setup and staff assignments, Admissions registration/search/identity, Finance/Cashier fee demand/collection/receipt/refund/due and expense approval separation, ordinary/custom Staff attendance and denied finance/admin permissions, Platform/Support least privilege. Include real negative cross-tenant/cross-role attempts at both browser URL and API level. The Teacher/Guardian/Student new portal feature suite is not in Basic V1, but access denial remains covered by Agent A.
>
> Use authorized non-sensitive accounts and safely record screenshots/hashed evidence; never copy secrets or personal student/finance data into chat/Git. Real Owner UAT approval must come from the Owner or an explicitly delegated, documented signatory; do not synthesize it. Supply `deployedManagementV1E2e`, `ownerUat` and native-login evidence only for steps actually observed. Mark unresolved real-session access **BLOCKED**, not PASS. Update Issue #227.

## Agent C — Operations, Release Admission, Migration & Deployment

> Freeze the latest Main SHA, inspect exact CI receipts, preflight/postflight SQL and the **V2** external evidence template. Reuse valid prior engineering regressions rather than reimplementing features or requesting OIDC/backup. Review operational gates `productionRuntimeCredential`, `projectionCredentialsAndSchedule`, `alertDestinationsAndOwners`, `monitorAlertRehearsal`, `controlledRecoveryRehearsal` (projection/dead-letter, distinct from the DB backup waiver), `credentialRotationRevocation`, `incidentOperationsAcceptance`, and waiver provenance. Verify actual primary/secondary alert destinations, on-call operators, Cron bindings and isolated controlled recovery. No owner credentials in source, screenshots or logs.
>
> Build a genuine **external** v2 `production-activation-evidence-management-v2` record bound to the exact 40-hex Main SHA. Leave the checked-in template `productionAuthorized=false`, all pending. Attach only reviewed `evidence://` refs, artifact SHA-256, UTC timestamp and authorized reviewer role. Only `backupRestoreRollback` may be `waived-by-owner` using genuine owner acceptance evidence; do **not** claim a successful restore or require a new manual backup. Ensure distinct actual named **Owner + independent Security** signoffs and confirmation that all **13 V2 gates** pass. The existing synthetic QA, local CI and readiness endpoints cannot substitute for signed external acceptance.
>
> Before any live write, execute the canonical `infra/database/verification/school-auth14-18-production-preflight.sql` SELECT against the correct Supabase project, compare exact expected AUTH-14→18 ordered SQL and current migration ledger, and check for partial/drifted records. **If any mandatory gate or human approval is absent, STOP without Production migration/deploy** and provide a concise blocker report.
>
> **Only after every admission requirement is genuinely met**, apply the canonical AUTH-14 through AUTH-18 migration exactly once using approved production migration privileges; immediately execute `infra/database/verification/school-auth14-18-production-postflight.sql` and require the exact 5/5 receipts, 17/17 permission/catalog checks and no drift. Stop on first failure. Deploy exactly approved API+Web Cloudflare Worker builds, capture both actual version IDs, perform authenticated/anonymous Management smoke, deferred-role negative access and tenant-denial checks with the independent reviewers. If smoke fails, stop and report the owner's explicitly accepted possibility that a DB rollback may not be available. Never declare success merely from Wrangler dry-run or old readiness.
>
> Report actual receipts and exact pending requirements in Bengali in Issue #227; do not fabricate credentials, human signatures, migration receipts or deployments.

## Current evidence (engineering only, not production authorization)

- Isolated PostgreSQL18: Teacher/Guardian/Student signed browser sessions against seven Management API reads each: **21/21 denial PASS**; anonymous Management read **401**; all original Management HTTP workflow tests PASS.
- Management UI browser suite after updating stale OIDC expectation to Native JWT: **4/4 PASS**, desktop/mobile and least privilege.
- Live School Supabase remains PG17.12, 105 migration receipts, AUTH-14–18 **0/5** last read-only inspection. Connected Desktop Commander devices were offline; two School browser tabs exist, but the browser extension lacks permission to read the School host, so no verified live session/UAT evidence could be obtained.
- Owner's no-backup risk consent is recorded. Actual independent Security, Owner UAT, operations acceptance, live AUTH migration, Cloudflare production deploy remain unverified.

**Handoff rule:** An agent may perform engineering tests and prepare a review, but must not impersonate the human who is authorized to sign Owner or Security release approval.
