# School Basic V1 — Production deployment receipt (2026-12-05)

**Release source / GitHub Main at deployment:** `0f3a8ba3a1ee366b0e28e4968958e99a14f707aa`.
**Deployment status:** API and Web **LIVE at 100% traffic**; schema migrations **applied**; authenticated Owner/Staff UAT **pending**.

## Owner's confirmed release direction
The owner explicitly requested the general deployment at `school.ozzyl.com` without a separate Cloudflare Access/owner-only preview application, requested merge and migration, and will personally test the workflows afterward. **The extra edge Access app is not a requirement for this owner-authorized public website rollout.** Preserve native email/password, signed JWT, MFA/AAL2 for privileged actions, role/tenant permissions, session revocation, finance SoD, database RLS/least privilege, audit and rate limits. This is **not** evidence of a separate independent Security reviewer approval or signed Owner UAT. The older owner-only pilot Access requirement is inapplicable to this public-site rollout; do not silently treat its unfinished template as a successful assessment.

Owner's earlier no-mandatory-manual-backup/PITR decision and informed risk acceptance remain unchanged. No database restore was claimed for the real production database. Reverting a Worker version does **not** undo schema migrations.

## Exact database migration execution
Authorized School Supabase project `fzwvenbipiaqgexkpuhb`, PostgreSQL 17.12. Immediately before migration: 105 application migration receipts, AUTH-14..18 0/5, BASIC-25 0/1, one active school tenant; canonical AUTH read-only preflight **20/20 PASS**, catalog security screen **6/6 PASS**.

Applied exactly in order via the connected Supabase migration service, preserving the exact SQL files pinned at the release SHA:

1. `202612030006_AUTH-14_staff_login_reactivation.sql`
2. `202612030007_AUTH-15_school_role_creation.sql`
3. `202612030008_AUTH-16_staff_role_reassignment.sql`
4. `202612030009_AUTH-17_custom_staff_workspace.sql`
5. `202612030010_AUTH-18_personal_staff_permissions.sql`
6. `202612050001_BASIC-25_office_student_pagination.sql`

Results: six successful migration responses; canonical AUTH postflight **5/5 exact receipts, 17/17 PASS, drift 0**. Final application receipt count **111**, AUTH-14..18 **5/5**, BASIC-25 **1/1**. BASIC-25 function exists; anonymous and `authenticated` SQL roles cannot execute; `app_production_runtime` can. The **actual runtime login** `app_production_runtime_login` has 52 approved executable SECURITY DEFINER functions, zero direct table/sequence rights, no forbidden ledger privileges, valid production membership, and no legacy membership. The readiness function returns false under SQL editor's privileged `postgres` `session_user` by design; **the actual live Production Worker runtime credential endpoint returned HTTP 200, ready=true**.

## Cloudflare deployments and routing
Used `wrangler deploy --env production --keep-vars --strict` from the clean source worktree after successful API and Web dry-runs. Production Hyperdrive bindings and pre-auth rate limiter were retained.

| Worker | Prior 2026-12-03 traffic version | Current live version | Deployment observed UTC | Traffic |
| --- | --- | --- | --- | --- |
| `international-school-platform-api-production` | `2dcd0411-1af6-40cd-b433-53858f643e6f` | `19c15681-8056-4c56-aaa4-480e4e3f9a6b` | 2026-12-05T04:04:20Z | 100% |
| `international-school-platform-web-production` | `24b99d02-fecf-4945-ba80-6c3ed2ab0124` | `5b629cb2-75fc-4d65-acb7-5b99a4807dfa` | 2026-12-05T04:04:50Z | 100% |

API Cron `*/5 * * * *` attached. Web custom domain `school.ozzyl.com` attached with private `PLATFORM_API` service binding. Production `workers_dev=false` and `preview_urls=false` are deployed; actual anonymous GET against API/Web workers.dev and previously uploaded version-preview URLs returned **HTTP 404**. Public custom-domain landing remains accessible; no Cloudflare Access app needed for ordinary public landing.

## Live verification after deployment
- `GET https://school.ozzyl.com/` → **200** HTML.
- `GET /auth/v1/native/readiness` → **200**, `ready=true`.
- `GET /auth/v1/database-credential/readiness` → **200**, `ready=true`.
- `GET /auth/v1/runtime-projection-worker/readiness` → **200**, `state=ready`, zero missing configuration.
- `GET /auth/v1/workspace` without authentication → **401**, no session granted.
- Public shell routes `/admin`, `/finance`, `/admissions` → **200** HTML. This confirms shell delivery **not** authenticated role access.
- Cloudflare deployment lists independently confirmed **100%** traffic on both exact version IDs.

## Test evidence and remaining owner testing
The earlier exact Main `a5765be` had clean full 35/35 LOCAL_PASS (historical, not this release). For `0f3a8ba`, frozen install, formatting, lint, architecture, secret boundary, incident policy, projection policy, activation contract, typecheck, unit coverage, production build and artifacts passed (13 individual steps); API and Web Wrangler dry-runs passed. The native PG18 fixture repeatedly reached AUTH postflight and double cold restore PASS, and the negative signed-role tests passed; the subsequent complete browser/request fixture **intermittently failed due host `spawn docker EAGAIN` / cgo `pthread_create` exhaustion**. Therefore **there is no clean 35/35 LOCAL_PASS receipt for this exact release commit**. Never misstate that as a completed pass. Prior independent synthetic role-denial tests remain code-level evidence, not live role UAT.

Actual Owner/Staff mailbox login, MFA/AAL2, ordinary/custom Staff and Admin/Finance work, mobile/desktop cross-tenant and permission denials, incident/alert drill and projection execution **remain to be observed**. No supplied real account/session was impersonated or tested. Record and fix owner-reported defects; do not invent pass receipts or human signatures.

## Roll-forward / rollback
Versions are retained in Cloudflare deployment history. Code-only rollback to previously observed versions is possible if live regression occurs, with bounded monitoring and explicit acknowledgement that all six additive migrations remain in production. Do not drop migrated functions or revert migration ledger merely to roll back Worker code.

Tracker: https://github.com/rahmatullahboss/international-school-management-platform/issues/227
