# School Basic V1 — private Production Worker ingress hardening

**Date:** 2026-12-05. **Scope:** repository source/test only; no remote routing configuration, Cloudflare Access rule, migration, rollout, or published Worker version changed by this commit.

## Finding

The Production API and Web Wrangler environments previously both declared `workers_dev=true`; Version URLs inherited the publicly reachable default when no `preview_urls` value was specified. The Web Worker already has the custom domain `school.ozzyl.com`, and the Web Worker calls the API using a native `PLATFORM_API` Worker service binding, so direct external API routing is not necessary for the Management Basic V1 website.

Cloudflare documents that a Worker's `workers.dev` and Version URL are separate possible ingress paths. Access rules on a **custom domain** alone do not automatically guarantee every version/worker endpoint is private. With no Access app and an Access API token returning HTTP 403 on application creation, uploaded candidate-version URLs cannot be treated as private owner previews. See:

- https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/
- https://developers.cloudflare.com/workers/configuration/cloudflare-access/
- https://developers.cloudflare.com/workers/configuration/routing/workers-dev/

## Code-only changes

Both **Production** Wrangler environments now explicitly declare:

```json
"workers_dev": false,
"preview_urls": false
```

**Staging** retains its `workers_dev=true` synthetic QA configuration. The Web Worker preserves its existing `school.ozzyl.com` custom domain and the private `PLATFORM_API` service binding; the API Worker does not need a public URL for the Web front end's same-origin `/auth/*` proxy.

Production readiness `scripts/verify-production-pilot-readiness.mjs` now calls only the custom-domain Web landing + native login readiness + projection readiness via the Web → API service-binding route. It no longer probes or depends on either public Production `workers.dev` address. It does **not** expose raw response bodies. `configurationReady=true` remains a transport classification only: `productionAdmission=NOT_VERIFIED` always, and no MFA or account session can be certified from an anonymous health request.

`tests/school-production-operations-admission.test.ts` checks both direct-route and preview-route flags, the preserved private API service binding/custom domain, staging separation, and the still-unapproved Owner Pilot template. The production readiness regression tests also ensure every inspected URL uses the custom domain, and that malformed/denied responses fail closed.

## Actual current state and release instructions

At the time this change was prepared, the latest live API/Web Worker traffic versions were still from **2026-12-03**. The previously uploaded exact candidate versions had **not been traffic-promoted**. Cloudflare Access app creation attempted under the connected API token returned 403; the token does not have the necessary Access Apps/Policies edit entitlement. Thus this config edit is *not* proof that the live URLs have been disabled.

Read-only probe through `https://school.ozzyl.com` returned: landing HTML 200; native readiness 200/true; projection readiness 200/`ready`, no missing configuration. **This does not prove an Owner-only pilot audience, MFA/AAL2, tenant isolation, real authenticated user activity or a Production release.** The Owner Pilot Admission manifest remains fail-closed with `pilotAuthorized=false` and `scope.tenantId=null`. The existing 13-gate general Management V2 release contract remains untouched.

To actually secure the controlled pilot before any traffic promotion:

1. Verify a **real owner-only** Cloudflare Access application/policy or an independently tested equivalent enforcement at the *actual deployment boundary*, with deny-by-default and proper tenant isolation; using a known owner identity is not the same as displaying a login form. The currently scoped Cloudflare API token cannot modify Access apps; an authorized Access administrator needs to grant **Access: Apps and Policies — Edit**, or install the correct Access policy. Never expose/share candidate Version URLs as confidential before protection is verified.
2. Verify the exact Production Worker routing configuration when applying the change. Confirm both `workers.dev` and Version URLs are disabled using **actual remote settings and an anonymous negative test**; do not infer live protection from the local Wrangler file. Workers Preview custom domains and account-level routes must be inspected separately.
3. Confirm the custom-domain Web Worker still reaches the private API service binding for `/auth/*`, and genuine signed native Owner/Staff sessions, MFA/AAL2, cross-role denial and the exact pilot tenant work correctly under Access enforcement. Do not weaken app authorization.
4. Pin an exact current Main SHA and obtain the valid Owner Pilot three-checkpoint admission record with prior owner-risk no-backup waiver. Then only under admitted scope perform canonical live AUTH-14→18 migration, read-only 5/5-receipt + 17/17-catalog postflight, and controlled Worker/Cron traffic promotion with actual version/smoke/monitoring evidence.
5. Post-deploy Owner user-journey and alert testing remain **pending** until genuinely witnessed. Do not upgrade a read-only transport smoke to business acceptance. Do not require a manual production backup or OIDC/SSO.

## Reproducible non-mutating tests

```sh
npx vitest run tests/school-production-operations-admission.test.ts tests/verify-production-pilot-readiness.test.ts
npm run validate:production-activation-evidence
(cd apps/platform-api && npx wrangler deploy --dry-run --env production)
(cd apps/platform-web && npx wrangler deploy --dry-run --env production)
node scripts/verify-production-pilot-readiness.mjs
```

**Warning:** A future real Production deployment applying `workers_dev=false, preview_urls=false` is a routing/security change. It must be coordinated with the existing custom-domain route, valid service binding, real Access/audience protection and the correct current app version. Merely merging this code does not protect previously uploaded public version URLs.
