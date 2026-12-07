# School Management UI — Production release audit (read-only)

**Checked:** 2026-12-07 (UTC+06). **Application SHA:** `52576259318a5bbc399906af50cfcf1c0ea7506e`. **Scope:** merged Management UI refresh (PRs 265, 269, 274, 284, 286, 287, 289); this audit does not authorize production admission or rollout.

## Actual Cloudflare traffic versions (read-only Wrangler deployment history)

| Worker | Latest observed 100% production version | Deployed at |
| --- | --- | --- |
| Web `international-school-platform-web-production` | `9f39b7df-d4af-40e3-83b1-307d4811a97b` | 2026-12-06T12:18:55Z |
| API `international-school-platform-api-production` | `77a4d5d3-cf23-443f-be9c-d5c42a4769f5` | 2026-12-06T12:18:07Z |

The UI fixes merged after the S05 web deploy are **not yet confirmed to be served** from these live versions. Source history after S05 has **no subsequent `apps/platform-api/src` commits** through the reviewed SHA; that is not a substitute for runtime compatibility testing.

## Observed anonymous transport/security smoke

`node scripts/verify-production-pilot-readiness.mjs` at 2026-12-07T02:36:30Z:

| Check on custom-domain origin | Observed result |
| --- | --- |
| Public landing | HTTP 200, HTML |
| Native auth readiness | HTTP 200, `ready=true` |
| Projection Worker readiness | HTTP 200, `state=ready` |
| Anonymous `/auth/v1/workspace` | HTTP 401, denied |
| Anonymous `/auth/v1/operator/route-read?route=/finance/invoices` | HTTP 401, denied |
| `productionAdmission` | `NOT_VERIFIED` |

These anonymous probes **do not** establish owner-only Cloudflare Access, MFA/AAL2, school or role isolation, the existence of a protected pilot audience, or successful authenticated staff UAT. A separate HTTP client observed a different denial response for the landing; do not infer uniform Access policy from anonymous statuses alone. Direct `workers.dev` public fallback was observed HTTP 404, while repository config declares `workers_dev=false` and `preview_urls=false`; confirm remote configuration independently.

## Exact local source verification

- Repository Vitest: **1,768 PASS, 0 FAIL, 1 existing external Neon skipped** (315 passed files).
- Built Chromium management: **7/7 PASS**, synthetic data across Admin/Finance/Admissions/Staff mobile and desktop paths.
- Chromium print: **7/7 PASS**.
- TypeScript `npm run typecheck`: PASS.
- Production Web build: PASS.
- `npm run check:boundaries`: PASS, 71 reachable Web runtime files.
- Production Web Wrangler `--env production --dry-run`: PASS (packaging only).
- New read-only anonymous-denial automated checks: **16/16 targeted security/readiness tests PASS**.
- Committed owner pilot and general activation templates: fail-closed validation PASS (this means the templates **do not admit deployment**).

## Release decision and follow-through

**HOLD — authenticated release is not approved by the evidence available in this stream.** The site already has deployed S04/S05 API/Web versions, but **the new Management UI candidate has not been promoted**.

Before a controlled *owner-only* traffic promotion, the authorized release operator must verify and preserve: (1) actual owner-only Access or independently proven equivalent audience enforcement and one real tenant; (2) the source-pinned Owner Pilot admission checkpoints, including existing no-backup-risk waiver evidence, not a fabricated new approval; (3) applicable AUTH-14..18 and BASIC-25..28 canonical live migration receipts/catalog checks without replay; (4) an actual owner Admin and least-privilege Staff/Cashier/Admissions authenticated browser session including AAL2, permission denial, register results and reconciliation/printing; (5) the exact Web rollout version, deny tests, post-deployment smoke/monitoring and safe rollback.

The existing local remote-desktop devices were offline during this audit; therefore **real authenticated UAT and a physical-device visual acceptance could not be performed**, and no account credentials should be copied to a chat or repository. Cloudflare Access app/policy edit rights were previously denied (HTTP 403, as recorded in [private-ingress runbook](../deployment/2026-12-05-school-private-production-ingress.md)); current access-policy permissions have not been established by this audit.

**No deployment, database migration, live finance command or access-control relaxation was performed.** The broader software roadmap is a separate unfinished scope: S01/S02 and the complete S05 implementation remain partial, and S06–S12 are marked not started in the reviewed tracker. None of those is certified by this UI release.
