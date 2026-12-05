# School Basic V1 — Owner-led controlled pilot admission v1

**Status (2026-12-04): Contract implemented in source and tested. No pilot admission, migration or deployment performed.**
**Policy:** [owner-led pilot release instruction](../deployment/2026-12-04-basic-v1-owner-led-pilot-release.md).
**General rollout:** existing Management V2 contract `config/production/activation-evidence.template.json` is **unchanged**, still requires full external evidence and still prohibits general Production authorization.

## The owner's settled decisions

Native email/password and signed JWT; management-first Basic V1; no OIDC/SSO; no extra portal features. **No manual backup or PITR upgrade required.** The owner's existing informed acceptance of possible permanent data loss must be linked to a preserved `evidence://release/waivers/backup/...` record, with digest and UTC timestamp; this is never a successful restore. Do not ask the owner to repeat the same policy decision.

The owner will perform Management business UAT after controlled pilot deployment. It is never honest to report UAT, alert delivery or operational performance as pre-deploy PASS.

## Three checkpoints before a *single-tenant, owner-only* pilot

| Checkpoint | What the reviewed evidence must actually establish |
| --- | --- |
| `candidateIntegritySecurity` | Exact source SHA with completed applicable build/tests, native JWT/session/revocation, MFA/AAL2 for privileged accounts, negative Teacher/Guardian/Student Management API and tenant checks, integrity/security issue adjudication and safe roll-forward migration assumptions |
| `tenantAndAudienceIsolation` | An **existing real school tenant UUID**, verified owner-only audience restriction at the actual deployment boundary (e.g., Cloudflare Access policy and server-side tenant-scoped permissions), cross-tenant deny tests, no unrelated schools or anonymous visitors receiving new unverified Management features |
| `liveMigrationPreflight` | Read-only live PG17 20-check AUTH-14–18 preflight against the exact authorized project, canonical migration order and existing receipts/digest, no partial apply or unsafe grants, deployment/incident operators identified |

These are **three engineering evidence records**, not 13 extra certificates. Automated evidence can support a checkpoint. Each record must be genuine: an `evidence://` reference, SHA-256, UTC timestamp and authorized role. All three records and the already accepted no-backup risk evidence must be **distinct**.

The controlled admission file is the separately maintained **external** manifest shaped like `config/production/owner-pilot-admission.template.json`, with `pilotAuthorized=true`, exact reviewed 40-hex `releaseCommit` and a real isolated `scope.tenantId`. The template committed to Git stays `pilotAuthorized=false`, `productionAuthorized=false` and `tenantId=null`. The strict validator will reject public rollout, general Production authorization, unpinned release SHA, missing isolated tenant or verification records, unauthorized evidence roles, missing risk proof, duplicate evidence and any claim of completed post-deployment Owner testing.

**Private Worker routing:** Production API/Web must disable both the direct `workers.dev` route and Version URLs while preserving the custom-domain Web → private API service binding. See the [private Production ingress hardening runbook](../deployment/2026-12-05-school-private-production-ingress.md). Actual Cloudflare Access/pilot audience verification remains mandatory.

**Important:** Neither code configuration nor a successful local/isolated test **proves** that school.ozzyl.com is restricted to a single tenant and real owner audience. This must be observed in the *actual* Cloudflare/authorization configuration before admitting even a controlled pilot. A source-only Cron trigger and Worker dry-run do not count as deployed evidence.

## Validation commands

```sh
# Always run safely; committed templates remain unauthorized:
npm run validate:production-activation-evidence
node scripts/validate-owner-pilot-admission.mjs --template
npx vitest run tests/school-owner-pilot-admission.test.ts

# Exact-source pilot admission. This command NEVER migrates or deploys:
node scripts/validate-owner-pilot-admission.mjs \
  --manifest /secure/external/pilot-release.json \
  --expected-commit <exact-reviewed-40-hex-sha>
```

No real credentials, JWTs, employee/student records, customer data, phone numbers, or raw URLs belong in the manifest or commit. Keep real evidence outside Git in owner-approved, least-privileged custody.

## Rollout and post-deploy sequence (only after actual admission)

1. Verify one real pilot tenant and existing owner-only exposure restrictions; freeze the exact reviewed Git SHA; validate all three checkpoints and existing Owner's no-backup-risk evidence. **If the isolation proof or candidate security evidence is missing, stop.**
2. Execute the canonical production [20-check read-only AUTH preflight](../../infra/database/verification/school-auth14-18-production-preflight.sql), then AUTH-14 → AUTH-18 **exactly once** only under approved release privileges. Run the [17-check postflight](../../infra/database/verification/school-auth14-18-production-postflight.sql) and demand exact **5/5 receipts**, **17/17 permissions/catalog checks** and no drift. Stop on first real failure.
3. Deploy only the exact reviewed API and Web Workers and production Cron after migration/postflight success; capture actual version IDs, access policy scope, health and **anonymous/other-tenant denial**. Any inability to restrict pilot audience blocks deployment.
4. Owner then performs **real** authenticated desktop/mobile Management acceptance: account/password setup, MFA/AAL2, Admin, Admissions, Finance/Cashier, ordinary/custom Staff, support, denied permissions, due/refund and tenant isolation. Operations verifies projection execution, alert delivery, incident escalation, live monitoring and access revocation. Record what was observed, not what was planned.
5. If Owner testing finds failures, hold new rollout and remediate. A controlled owner pilot can be `pilotAuthorized=true` with `postDeploy.ownerUat=pending-owner-test` **without claiming general Production completion**. The old broader V2 contract is still separate and unchanged.

## Actual situation when this contract was written

- Earlier exact Main security verification: 6/6 live catalog checks PASS, including attendance device direct and indirect grants; unresolved `citext` public location reviewed separately.
- Latest observed live School Supabase PG17.12: **105 migration receipts**, AUTH-14–18 **0/5 applied**.
- School browser session unavailable in this ChatGPT-originated context; connected Desktop Commander devices were offline. Owner-only Cloudflare access enforcement and real staff acceptance could not be witnessed, so this pilot template remains **NOT AUTHORIZED**.
- A verified clean local CI receipt is source/QA evidence only, never a fake live security approval or post-deploy UAT.

**Do not silently apply this pilot contract as general Production authorization.** It is a narrow, versioned implementation of the owner's request to reduce ceremonial gates while preserving security, audience isolation and traceable risk.
