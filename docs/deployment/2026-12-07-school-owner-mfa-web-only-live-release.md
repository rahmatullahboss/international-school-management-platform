# School Management — Owner MFA guidance Web-only Production release

**Date:** 2026-12-07 (Asia/Dhaka). **Result:** deployed to the existing public `school.ozzyl.com` custom domain. This is **a Web-only hotfix**, not activation of S05/S06 server-side calendar or exam functions.

## Source provenance and QA

The previous live Web source was exact Main `2f3f07e9e45054fafc2936189dd395ca5dd56e66`, deployed on 2026-12-07 as Cloudflare Web version `16fadafa-a002-4756-b230-e1f98fe70004`. Main PR [#321](https://github.com/rahmatullahboss/international-school-management-platform/pull/321) had subsequently merged the **Owner MFA (AAL2) guidance**, but Main also contained S05/S06 DB/API-dependent changes that were **not** admitted to Production.

To avoid accidentally deploying those new dependencies, we created a separate, isolated release worktree based exactly on **the previous live Web source**, and took **only** these two existing Main files:

1. `apps/platform-web/src/school-account-security.tsx` — explanatory Bengali text for the pre-existing native MFA enrollment, AAL2 calendar/role actions, and mandatory re-login after session revocation.
2. `apps/platform-web/src/school-account-security.test.tsx` — regression tests (no MFA secret before verified enrollment, no redundant enrollment when enabled).

The exact [deployable release commit](https://github.com/rahmatullahboss/international-school-management-platform/commit/16265caea6c971ac27c0c25d5b2e634ca1d44800) is pushed to the separate `release/school-mfa-web-20261207` branch. No Production API source, SQL migration, function grant, credential handling, Calendar editor, role authorization or database table was modified. The Backport's scoped Git diff contains **exactly these two files**.

| Release evidence | Verified value |
| --- | --- |
| Historical base Web source | `2f3f07e9e45054fafc2936189dd395ca5dd56e66` |
| Web-only release commit | `16265caea6c971ac27c0c25d5b2e634ca1d44800` |
| Release tree | `6ad0b0fc21b3fe021694a08e8f0a32decccdd867` |
| Complete exact-source Local CI | **35/35 LOCAL_PASS** |
| CI receipt | `.tmp/local-ci/16265caea6c9-928620/receipt.json` in the local release worktree |
| Receipt SHA-256 | `f9fc0a41a7b3737e50ef455eea12b0bb198e363f85b5ce3784daeeb214d86808` |
| Git tree before/after CI | `dirtyBefore=false`, `dirtyAfter=false`, `sameHead=true` |
| Targeted MFA/calendar pre-release unit tests | **7/7 PASS** |

The 35 gates include frozen install, all unit coverage, lint, typecheck, architecture, provenance, Web build and integrity, real isolated PostgreSQL 18 signed HTTP/security and separate cold restores, three Browser Platform shards, Management/Print Chromium, Worker API/Web dry-runs and dependency audit. Existing API and migration sources were not changed by the hotfix.

## Actual Cloudflare Production write

Executed from the clean release worktree's **`apps/platform-web`** directory:

```sh
npx --no-install wrangler deploy --env production --keep-vars --strict \
  --message 'Owner MFA Account Security guidance hotfix from stable Web 2f3f07e, commit 16265cae; exact-tree 35/35 LOCAL_PASS'
```

| Exact deployment | Observed |
| --- | --- |
| Worker | `international-school-platform-web-production` |
| New version | **`4f74627e-a761-4886-b4c3-1221241cae16`** |
| Deployment created UTC | **2026-12-07T13:33:08.685Z** |
| Production traffic | **100%** on new version (fresh Wrangler deployments readback) |
| Previous version retained | `16fadafa-a002-4756-b230-e1f98fe70004` |
| Domain | `school.ozzyl.com` |
| Web Worker resource bindings | Existing private `PLATFORM_API` service and `APP_ENV=production` preserved |
| Asset upload | 34 new/modified build artifacts uploaded; 26 reused, 63 build assets read |
| **API Worker remained** | `77a4d5d3-cf23-443f-be9c-d5c42a4769f5` at 100% |
| Production PostgreSQL | **No schema/migration/data writes** |

Although 34 assets received new build hashes, the diff of Web release source to its previously live source was limited to the two Account Security files above; asset-rebuild churn is not evidence of extra functional changes.

## Independent live postflight

Verified custom-domain HTTP calls with a normal browser User-Agent. Cloudflare may serve generic automation clients a 403 even on `/`; this is not equivalent to the signed account access policy.

| Read-only live check | Result |
| --- | --- |
| `/`, `/login`, `/account-security` | HTTP **200** |
| `/auth/v1/native/readiness` | HTTP **200**, ready |
| Projection Worker readiness | HTTP **200**, ready, zero missing bindings |
| Unauthenticated `/auth/v1/workspace` | HTTP **401**, denied |
| Unauthenticated Finance register | HTTP **401**, denied |
| Exact remote MFA JS asset | `/assets/school-account-security-B4GCeTm2.js` |
| Remote and build asset SHA-256 | **Identical:** `ea7831ba91e57b53ac91ac5669d342d3ada0db41b0b33d8ce78fb391d26f9cbb` |
| Live Chrome desktop 1440 × 900 and mobile 390 × 844 | **8/8 PASS**, four routes each (`/`, `/login`, `/account-security`, `/admin`) |
| JS page errors / horizontal overflow | **0 / 0** |

Anonymous `/account-security` and `/admin` display authentication UI, not private account data. All personal credentials, MFA secrets and signed Owner sessions remain outside this evidence.

## Precise remaining blockers and owner action

A fresh **post-deployment** authorized live PG17.12 read-only catalog inspection confirmed one active tenant and one native account, **0 MFA-enabled accounts / 0 active native AAL2 Admins**, **0/11** S05 BASIC-29 through BASIC-37C receipts, and **0/2** S06-01/02 receipts. This Web release did **not** alter those facts or try to impersonate the Owner.

**Real Owner action:** sign in at [School Management](https://school.ozzyl.com/login), then open [Account Security](https://school.ozzyl.com/account-security), provide the current password **in that page only**, enroll an authenticator and verify a fresh six-digit code. Existing sessions are revoked by the canonical database function; sign in again with MFA. This is a real user action, **not** an engineering approval or developer-controlled credential operation.

Calendar Publish/Amend and S05 assessment workflows remain **unavailable until their own ordered Production migrations, API release, permission/UAT evidence and actual signed Owner AAL2 authentication** are complete. Previously accepted optional backup-risk waiver does not certify recoverability. The separate older Owner-pilot `productionAdmission=NOT_VERIFIED` field is not a requirement for the Owner-authorized public website deployment.

## Rollback and scope boundary

Prior Web version `16fadafa-a002-4756-b230-e1f98fe70004` is retained in Cloudflare deployment history but **no rollback was performed**. Reverting Web assets would never roll back a database; no schema was changed in this deployment. API version and native security controls remain as before. Do not claim live authenticated MFA enrollment, real Owner/Staff UAT, S05/S06 migration activation or new calendar persistence from this source-only guidance release.
