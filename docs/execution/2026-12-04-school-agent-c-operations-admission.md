# School Management V1 — Agent C operations and release-admission evidence

**Assessment date:** 2026-12-04 (Asia/Dhaka). **Status: SOURCE-READY / PRODUCTION ADMISSION BLOCKED.**
**Exact source baseline:** GitHub Main `42e63d36de2dacd400f9b04738483676d1cd5da8` before this Agent C configuration correction; this change must receive its own reviewed commit and CI receipt. Track [release #227](https://github.com/rahmatullahboss/international-school-management-platform/issues/227).

## Owner-decided release scope (no more approval loops)

- Native verified school email/password + signed JWT; **no external OIDC/SSO**.
- Basic V1 **Management-first** scope, including separate *security-verified denial* for Teacher, Guardian and Student unauthorized management/API access. Do not require deferred-portal feature completion.
- Manual production backup **not required**. Owner accepts possible unrecoverable data loss with a dedicated, genuine `waived-by-owner` backup-risk evidence record. This is never a restore PASS. The independent controlled **projection/dead-letter** recovery rehearsal remains required.
- Never change the checked-in `config/production/activation-evidence.template.json` from `productionAuthorized=false` or manufacture a reviewer, a signed receipt or login evidence.

## Agent C direct findings

| Gate/check | Observed evidence | Admission decision |
| --- | --- | --- |
| Exact live PostgreSQL admission | Supabase project `fzwvenbipiaqgexkpuhb`, PG **17.12**, 105 migration receipts; exact read-only AUTH-14..18 preflight **20/20 PASS**, zero applied, no partial migrations | **Schema preflight PASS; release NOT authorized** |
| Existing local release CI | Tested combined source `ad21730a0acbb73cd6bf80d9737406616351f1c4` was **35/35 LOCAL_PASS** in `.tmp/local-ci/ad21730a0acb-q1RT5T/receipt.json`; subsequent Main has independent deferred-role QA on `42e63d3` | Reuse as engineering history; obtain exact-candidate receipt for this config change |
| Production API binding configuration | Two distinct named Hyperdrive bindings `DATABASE_HYPERDRIVE` and `PROJECTION_HYPERDRIVE`; production `DATABASE_TRANSPORT=hyperdrive`; native sign-in enabled; bounded projection batch 20 / retry 5 | **Config-check PASS**, live credential entitlement not certified |
| Remote production API secret inventory | Wrangler lists secret **names only** `AUTH_NATIVE_MFA_KEY`, `AUTH_SESSION_SECRET`, `AUTH_TRANSACTION_SECRET`, `DATABASE_URL`, `RESEND_API_KEY`. No values were exposed. Production projection uses the distinct Hyperdrive binding rather than a similarly named raw secret. | Inventory observed; successful real privileged login and rotation remain **PENDING** |
| Cron projection scheduling | Staging Wrangler environment declared `*/5 * * * *`; Production environment **did not declare any trigger** despite having a scheduled handler. This branch adds the same bounded five-minute Cron trigger to Production config and static regression checks. API Worker **production-target dry-run PASS**, without deployment. | **Repository config corrected; live Cron installation/processing NOT_VERIFIED** |
| Projection worker credential, runtime role and recovery | Fresh isolated PG18 `tests/integration/verify-basic-v1-local-postgres.sh security`: worker role isolation, privilege-drift, security-definer hygiene, runtime scoping, and synthetic dead-letter retry/recovery **PASS** | Engineering proof only; external controlled production-like exercise pending |
| Database backup rehearsal | Fresh isolated PG18 `...sh recovery`: synthetic dump/restore/rollback **PASS**. Owner does **not** require a new production backup or real backup restore. | Historical engineering evidence only; no Production backup was taken or requested |
| Monitor, alert, incident custody | `projection-operations-policy.json` requires an external 60-second monitor, **two actual alert destinations**, two distinct operators, dedicated monitor/recovery credentials. `incident-response-evidence-retention-policy.json` requires incident system, evidence store, security/communication owners and independent response. All corresponding `externalBindings` are `required-external`. | **BLOCKED** until actual destinations, owners, custody and delivered-alert rehearsal are proven |
| Production activation template | Management V2 contract, **13/13 gates pending-external**, separate Owner + independent Security records pending, `releaseCommit=null`, `productionAuthorized=false` | **BLOCKED**; no forged `verified` or `waived-by-owner` record |
| Live business UAT / independent approval | Owner/Staff real mailbox, native password, JWT expiry/revocation, AAL2, scoped Management E2E, deferred-portal denial with actual authorized identities not witnessed in this Agent C workspace; no named reviewer signed external evidence | **BLOCKED** |
| Production migration and deployment | AUTH-14→18 **0/5** on actual project at this assessment. No new Worker release/trigger applied by this branch. | **NOT PERFORMED** |

**Important:** `/auth/v1/runtime-projection-worker/readiness` returning `ready` proves only declared runtime readiness, **not** that a Cron trigger is deployed or delivering jobs. Merely declaring a Cron in Wrangler config does not install it until an authorized Worker deployment. A successful independent alert-delivery rehearsal is distinct from a projection worker health endpoint.

## Mandatory external decisions/evidence, assigned once

1. **Primary and secondary incident operations owners:** Identify real primary and secondary incident/alert recipients, secure alert route, monitor poller schedule (policy 60 s), on-call ownership, evidence store and custody. Verify actual delivery and escalation, and store redacted evidence with UTC and SHA-256. Do not put phone numbers, addresses, credentials or tokens in source/issue comments.
2. **Security reviewer (separate named authorized human):** Review release exact SHA, Supabase Advisor findings, secrets and Hyperdrive privilege boundary, live JWT auth/session revocation and AAL2, denied Teacher/Guardian/Student management/API access, and final secure release approval. Distinct `deferredPortalAccessDenial` and `deployedManagementV1E2e` evidence required.
3. **Owner or authorized delegate:** Provide real Management V1 Owner/Staff UAT acceptance and exact-candidate **no-backup permanent-data-loss waiver evidence** in approved external custody. Do not request a manual backup. Owner consent in chat establishes intent but cannot fabricate an externally witnessed record.
4. **Release operator:** Verify all **13** Management V2 gates and **2** independent approvals, exact candidate 40-hex SHA, protected evidence references, allowed roles and integrity hashes. Leave the repository's template untouched. If any required evidence missing, **STOP**.
5. **Only after admission:** Re-run exact Main read-only [AUTH14–18 preflight](../../infra/database/verification/school-auth14-18-production-preflight.sql); apply AUTH-14 through AUTH-18 **exactly once** in canonical order; run the [17-check read-only postflight](../../infra/database/verification/school-auth14-18-production-postflight.sql), with 5/5 exact receipts and 17/17 catalog/ACL passes. Then deploy exact reviewed API+Web Workers (including the reviewed Production Cron), record actual version IDs and schedule, perform authenticated Management/negative-role smoke, monitor delivery and incident response verification. A dry-run cannot count as deployment.

### Reproducible, non-mutating commands

```sh
npm run validate:production-activation-evidence
npm run validate:projection-operations-policy
npm run validate:incident-response-evidence-retention
npx vitest run tests/school-production-operations-admission.test.ts
(cd apps/platform-api && npx wrangler deploy --dry-run --env production)
```

Run both isolated `bash tests/integration/verify-basic-v1-local-postgres.sh security` and `... recovery` only on the local ephemeral PG18 sandbox, not on Production. Never use `wrangler triggers deploy`, a production DDL, or `wrangler deploy` until the actual external release authorization exists.

**Conclusion:** Agent C configuration improvement and local verification can be merged; **actual Production AUTH-14..18 migration, Cron activation and API/Web deployment must remain BLOCKED** while human Owner/Security and operational incident/monitoring evidence is unavailable.
