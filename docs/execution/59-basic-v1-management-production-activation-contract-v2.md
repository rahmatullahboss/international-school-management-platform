# Basic V1 Management-first — Production Activation Evidence Contract v2

**Date:** 2026-12-04  
**Program:** International School Management Platform, Basic V1  
**Status:** engineering contract amendment, **not** Production authorization  
**Contract identity:** `schemaVersion=2`, `contractId=production-activation-evidence-management-v2`  
**Canonical template:** `config/production/activation-evidence.template.json`  
**Strict validator:** `scripts/validate-production-activation-evidence.mjs`  
**Tracker:** https://github.com/rahmatullahboss/international-school-management-platform/issues/227

## Owner-approved release scope

**In-scope operational personas** for deployed, real-session E2E:

| Persona | Mandatory acceptance |
| --- | --- |
| School Owner/Admin | Native password/JWT login, school setup, scoped administrative permission, staff role assignment and approval/denial |
| Admissions/Reception | New student registration, search, student identity, enrollment and access limited to own school |
| Finance/Cashier | Fee demand, cash/other supported collection, receipt, due/refund controls, expense approval boundaries and audit trail |
| Ordinary/Custom Staff | Scoped attendance and assigned operational tasks, custom role grant/revoke, denied Admin/Finance functions |
| Platform/Support | Only authorized support/operations tasks; customer records and tenant access denied without explicit scope |

These are **capability checks**, not a request for more UI or modules. Where a single real role has multiple duties, demonstrate every listed duty and its denied boundary, without inventing a new role. Include management mobile/desktop browser acceptance and negative cases under the exact reviewed release.

**Deferred Basic V1 portal work:** Teacher, Guardian and Student portals are **not feature-completeness release requirements**. No new portal, SSO or optional feature should be built for this release. Existing application routes and roles are not removed; instead they must be verified **not to confer unauthorized management, tenant, student, financial or support access**. Do not label deferred portal UI feature coverage PASS, and do not advertise it as part of the management-only rollout.

## Versioned replacement of the seven-persona gate

The historical v1 contract required `deployedSevenPersonaE2e`, which bundled all portals and conflicted with the approved Basic V1 scope. This v2 contract **replaces** it with **two independent, mandatory gates**, rather than weakening or marking the old gate PASS:

1. `deployedManagementV1E2e` (**required, verified**) — real authenticated, deployed production-like E2E for Admin, Admissions, Finance/Cashier, ordinary/custom Staff and Platform/Support capabilities. Include legitimate allowed operations, wrong-role 403/permission denial, cross-tenant isolation, owner/staff Native Password + JWT sign-in, workflow audit/receipts, phone/desktop layout and error handling. A signed isolated SQL/HTTP regression or Worker readiness result is useful engineering evidence, but not deployed acceptance.
2. `deferredPortalAccessDenial` (**required, verified by independent `security` role**) — prove that any Teacher/Guardian/Student persona with an existing or possible account cannot access unauthorized Admin, Admissions, Cashier, Finance, Staff management, other-school or support operations. Verify browser URLs **and** server-side API calls; a hidden button is insufficient. Any existing role-scoped portal must remain protected by its role/tenant policy, and its untested feature completeness remains deferred. Evidence **cannot** be waived, and must be independent of management E2E evidence (distinct `evidenceRef` and SHA-256 digest).

**Fail closed:** the validator rejects the v1 `deployedSevenPersonaE2e` key, omitted/pending/waived v2 E2E or denied-role gate, unreviewed gate expansion, reused gate evidence, legacy `contractId`/`schemaVersion`, and any attempt to use Engineering instead of Security as the deferred-role denial verifier.

## All other production gates remain mandatory

The v2 contract requires **13 total gates**: `nativePasswordJwtAuth`, `productionRuntimeCredential`, the two gates above, `projectionCredentialsAndSchedule`, `alertDestinationsAndOwners`, `monitorAlertRehearsal`, `controlledRecoveryRehearsal`, `credentialRotationRevocation`, `securityPrivacyReview`, `backupRestoreRollback`, `ownerUat` and `incidentOperationsAcceptance`.

- **Native login only:** email, verified password, signed JWT session, secure cookie, MFA/AAL2 where required, session revocation, least privilege and rate limiting. OIDC/SSO is **not** required.
- **Privacy review still covers actual Teacher/Guardian/Student data and access boundaries**, despite deferral of their new UI features. Do not drop incident, alert, projection, backup-risk or credential duties.
- The owner's **explicit acceptance of possible permanent data loss** permits only `backupRestoreRollback.status=waived-by-owner` with a genuine owner-signed `evidence://release/waivers/backup/...` artifact. This is not a successful backup/restore. No additional manual backup is required by the owner decision. `controlledRecoveryRehearsal` is a distinct mandatory projection/dead-letter recovery gate and is **not** waived.
- Both **Owner** and independent **Security** authorization must be genuinely verified, using separate immutable evidence references/digests, and bind to the exact 40-character release SHA.
- The committed template must remain `productionAuthorized=false`, `releaseCommit=null`, every gate and authorization `pending-external`. Real signed external evidence may never be fabricated or committed with credentials, passwords, JWTs, student/financial data or signed secrets.
- A version v1 activation manifest cannot authorize v2. Create and verify a **new v2 exact-SHA release manifest outside Git**, not by renaming an old signed artifact or changing an earlier signature.

## Required actual acceptance plan

**Before live DDL**, complete authorized reviewer/source checks, read-only 20-check AUTH-14–18 preflight and valid production admission, verify actual reviewed Waiver evidence, security review, release operations, nonmutating Owner/Staff login and denial tests on an authorized controlled environment, and the relevant v2 contract gates. Do not use synthetic student transactions on the live school.

**Only when live migration is authorized**, apply AUTH-14→18 once in canonical order and verify exact receipts with the 17-check read-only postflight, role grants and deny tests. A failed or partial postflight is NO-GO. Then complete the genuinely authenticated deployed management/negative persona test evidence, exact API/Web Worker versions and rollback limitations before claiming Production-complete.

**No deployment has been authorized by adopting this scope amendment alone.** Changes to required gates or effective scope must be independently reviewed; no Engineering agent may impersonate the Owner or Security approvers. Portal-completeness E2E for Teacher/Guardian/Student becomes a **separate future release contract** requiring its own exact-source, access and UAT evidence.

Historical (superseded for new Basic V1 activation): `docs/execution/58-production-activation-evidence-contract-v1.md`.
