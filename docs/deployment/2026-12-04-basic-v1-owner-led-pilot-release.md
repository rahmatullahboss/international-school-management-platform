# Basic V1 — Owner-led pilot release policy amendment

Date: 2026-12-04. Tracker: #227. Baseline: 98f5ffc72519560e7df8d8da61221fc7f875c29c.

## Owner direction

Owner explicitly requested fewer release gates, deployment, and personal testing after deployment ("koro tahole ebong gate aro komao ami nijei sob test korbo tumi sob deploy diye deo"). This records the direction, not completed UAT, independent security attestation, or a verified deployment. Existing decisions: native email/password and signed JWT, management-first, no OIDC/SSO, no mandatory manual backup/PITR; prior informed permanent-loss risk acceptance remains in effect. Do not ask the same decisions again.

## Proposed three engineering checkpoints for an owner-only pilot

1. **Candidate integrity and security:** clean exact-source checkout, applicable CI/build and dependency security, native authentication/session/revocation/AAL2, role and tenant isolation, financial integrity and negative Teacher/Guardian/Student API/browser tests in a controlled environment. Adjudicate material advisor findings. Keep actual credentials scoped and confidential. Automated evidence can satisfy engineering controls; do not require a separate ceremonial certificate for each test. Resolve failures before exposing real data.
2. **Database and rollout:** actual live read-only schema/privilege preflight, canonical ordered AUTH-14–18 apply after valid admission, 5/5 receipts, 17/17 postflight, reviewed exact API/Web/Cron deployment. Honor existing backup-risk waiver, never claim restore PASS. Verify runtime access, no drift, health and anonymous denial. Stop on actual failure or missing authority. No synthetic transactions against live school records. Use an authorized test tenant for pilot testing, preserve access controls and do not expose unverified capabilities to unrelated schools.
3. **Post-deploy owner testing:** actual Owner tests management workflows, mobile and desktop. Verify authenticated login, access denial, tenant/role boundaries, projection/Cron, alert delivery and monitoring. Record failures and fix; no claim of full production acceptance before actual results. Owner's instruction to test later is not a PASS receipt.

## Administrative simplification

- Move manual business UAT and deployed smoke/operational rehearsal to the appropriate post-deploy phase for a controlled owner pilot, rather than requiring final live evidence before it can exist.
- No new certification service, new portal, SSO, manual backup or repeated approval request for settled choices.
- Use one release dossier, existing on-call/alert infrastructure and automated CI receipts rather than 13 separate manual approval workflows. Retain incident runbook, monitoring, credential hygiene, evidence privacy, destructive recovery protections and all application authorization checks.
- Do not disable MFA/AAL2, RLS, tenant isolation, JWT revocation, independent financial approvals, idempotency, or audit logging. Keep independent technical security evaluation; actual reviewer decisions must not be fabricated.
- A controlled pilot admission and general production completion are different states. General rollout must not be claimed from an owner request or staging result.

## Implementation status

The owner-pilot **v1 source contract is now implemented** as `config/production/owner-pilot-admission.template.json` and strict `scripts/validate-owner-pilot-admission.mjs`, with [runbook](../execution/2026-12-04-school-owner-led-pilot-admission-v1.md) and fail-closed tests. It defines exactly three engineering checkpoints, preserves the owner's earlier no-backup risk acceptance and keeps post-deploy Owner UAT pending rather than fabricating a PASS. The Management V2 13-gate general-release contract and validator are unchanged. No checked-in manifest is authorized. Any actual pilot requires a genuine isolated tenant UUID, exact SHA, externally evidenced access restriction and correct live preflight; if isolation cannot be established, **do not deploy broadly**. This implementation is not evidence that production access, migration or Owner post-deploy testing has already happened.

Fresh access check: connected school checkout is dirty and 278 commits behind origin/main; all three connected remote desktop devices offline. No production migration, deployment, CI rerun or real UAT performed for this amendment. Preserve existing work and do not deploy from stale checkout.
