# Basic V1 pilot release checklist — 2026-12-03

Scope: existing Basic V1 school office, academic and financial workflows; responsive desktop/mobile browser. No new modules, production biometric device enrollment or live school writes in QA. The school owner will provision the first pilot school's real identity and master data after engineering admission. Native mobile app readiness is tracked separately from mobile-browser UX.

## Current verified evidence

- Main functional integration is present; UI/management candidate remains PR #210.
- Local CI policy Main commit `05e851a0633226422709cfa20658ef4efc432da2` disables automatic GitHub Actions. All release testing is local.
- Candidate baseline `173917419d34535404b7c161e98f199f5b879d98`. Frontend hardening: explicit string conversion for URL/form inputs, unknown-error handling, typed JSON boundary, malformed cash-balance guard, accessible mobile table/row/cell semantics, regression using semantic Chromium locators.
- Local shared workspace: TypeScript PASS; web build PASS; focused 53/53 PASS; management Chromium 2/2 PASS (six viewport widths and actual built SPA fixture); print Chromium 7/7 PASS. Scoped ESLint exceeded the connector's 90s command limit, so no lint PASS claim. Previous full coverage, lint and total asset budget gates remain open.
- Prior isolated BASIC-01–24 PG18, signed HTTP, backup/restore and rollback PASS evidence remains historical; exact revised clean SHA must be locally verified. Shared worktree is dirty and behind Main; no exact-SHA release receipt exists.
- Local dependency audit found 23 advisories (1 critical, 8 high, 14 moderate), including local Hono. GitHub candidate already has Hono 4.13.23 and cross-spawn 7.1.2; local installation is older, so this audit is not exact-candidate evidence. Non-force npm audit fix dry-run and compatible patched version lock resolution both failed with npm Arborist `Cannot read properties of null (reading 'edgesOut')`, including npm 10.9.7. Manifest trials rolled back. No untested lockfile upgrade accepted; repair in a clean candidate checkout, regenerate provenance, re-audit.
- Read-only live production probe `node scripts/verify-production-pilot-readiness.mjs`, 2026-12-03T02:01:48Z: API health HTTP 200 production; browser auth and web proxy HTTP 200 but incomplete; projection worker readiness ready. Browser auth missing provider-metadata, provider-endpoint-origins and provider-client-credential. Native mobile readiness HTTP 404. Wrangler secret list showed AUTH_SESSION_SECRET, AUTH_TRANSACTION_SECRET, DATABASE_URL names only; no values read. Configuration readiness is not authenticated login or DB parity.

## Engineering admission (before pilot setup)

1. Sync exact reviewed PR candidate into a clean local checkout. Resolve npm lockfile generation without force or altered peer dependency semantics; preserve existing patched versions. Frozen install, dependency audit, SBOM/NOTICE provenance, and full `npm run ci:local` with exact SHA receipt. Fix real lint, coverage and bundle failures without relaxing thresholds. Do not invoke GitHub Actions.
2. Verify desktop/mobile browser workflows with synthetic school personas: admin setup/branding, admissions registration and ID card, daily student/staff attendance and correction, routine, exam/marks/approval/print, fee posting/cash collection/receipt/refund, expense/salary approval/payment, reports. Existing signed HTTP fixtures exercise the canonical backend, while built SPA fixture exercises selected UI flows; a real signed full UI run is still required.
3. Merge exact locally admitted candidate. Confirm clean production backup generation and tested restore/rollback. Apply only missing ordered migrations through the approved restricted runtime/DBA role chain and verify migration ledger and permissions. Do not run local synthetic fixtures against production.
4. Owner-controlled identity provider configuration: actual OIDC issuer, client ID, authorization/token/JWKS endpoints, exact HTTPS endpoint origin allowlist and confidential client credential. Use the production web callback URI in Wrangler config; register it with the provider. Store the credential in the secret manager, never chat or Git. Preserve existing transaction/session signing keys and verify restricted database roles, projection readiness and signed browser login/denial for each role. Run the read-only production probe again. No dummy login or auth bypass.
5. Deploy only the exact admitted source/artifacts. Record API/web deployed versions, database receipts, backup evidence and actual authenticated smoke; rollback on genuine regression.

## First pilot school (owner)

After engineering admission: create the real school and campus, school branding, legal currency/time zone, fiscal/academic periods, classes/sections, subjects, teacher and staff records and role assignments; create named accounts with least privilege and verify membership bindings. Configure fee items and opening balances after reconciliation. Enter limited real records with authorized users only; no mass import until receipt/ledger/report parity is verified. Run a short operational pilot and record feedback. Keep ZKTeco disabled until separate commissioning.

Current decision: NO-GO for real-school use. The checklist is not a production activation receipt.
