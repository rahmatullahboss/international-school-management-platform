# BASIC-08 — School-configurable identity and print templates

Owner directive: every school configures its own logo and details; research print best practices and implement print layouts before broad UI/UX review. No live devices or production changes.

## Design references
- NZ government print accessibility: https://govtnz.github.io/web-a11y-guidance/ka/accessible-ux-best-practices/designing-documents-for-print/ — clear hierarchy, legible type and spacing.
- University of Edinburgh accessible printed materials: https://information-services.ed.ac.uk/creating-accessible-printed-materials — consistent typography and readable structure.
- Bangladesh school admit-card example: https://bhsk.edu.bd/SMS/Report/AdmitCardOutside — exam identity and routine.
- School ID layout reference: https://shadinotatech.com/blog/school-id-card-design-guide/ — CR80, photo, name, school identity, class/roll/session. Avoid unnecessary pupil sensitive data.
Original implementation, not copied visual assets. White background, restrained accent, Bengali-friendly type, CR80 portrait, A4 examination/receipt/report, black/grayscale branding option. ID card small-format typography necessarily smaller than general 12pt document guidance.

## Implementation
BASIC-08 adds one guarded branding RPC (28 executable privileged functions), no extra school master: canonical tenant/campus name, campus-scoped existing entitlement configuration, existing private JPEG storage/document metadata; versioned save and idempotency, AAL2 school setup authority, explicit workflow read permission, server-owned scope and validated image digest. Max 200 KB JPEG normalized from JPEG/PNG/WebP; no arbitrary remote URL or SVG. Existing attendance policy remains intact. Replacing/removing deletes old image bytes while retaining document/audit metadata. No external scan-clearance claim.
Admin Settings includes logo upload/replace/remove, public school address, office phone/email, school code/EIIN, motto, palette (navy/green/maroon/slate), ink-saver and live header preview. Name and campus editing remain in existing profile settings. Shared school header used by ID card, routine, admit, final question paper, receipt and monthly attendance. Print branding fetched authenticated/no-store. Default navy and no logo when unset. Print button requires loaded branding, ID also requires loaded student photos. No actual real-school identity or design assets chosen by the assistant.

## Verified
- `SCHOOL_BASIC_V1_RECOVERY=1 bash tests/integration/verify-basic-v1-local-postgres.sh setup` exit 0, 55,354ms. Eight migrations, branding upload/keep/remove/replacement, stale/replay, AAL1/office write denial, cross-tenant default, preserved attendance config, exact credential guard, populated isolated two-restore parity. Synthetic dump digest c768dabcf91e9b7dcb2bde4c139b2b3d4cbb7852b505d4e6fd066866c705b732, fingerprint 65c65ff0dde9dcceae306b07487249b9e03d8f09ae307535ead0d9afde0712a6. First SQL syntax CASE comparison fixed, complete retest PASS.
- 38/38 focused API/UI regression across 12 files. Typecheck PASS. Initial missing hook fixed; full retest PASS.
- Chromium actual print rendering 3/3 with synthetic school logo and long Bangla name, 12 cards/12 admits, multi-page final question, grayscale mode. Receipt and monthly report share header but not separately exercised in branded Chromium suite. Real printers and real school content layout still to verify.
- Web build PASS. API Wrangler dry-run development target PASS, not deployed.
- Broad UI/UX review deferred until after print-design checkpoint per owner. Need actual authenticated browser-to-DB and production settings, accounting/identity onboarding, retention review, exact integration commit and release approval. No production merge/deploy. Physical ZKTeco connection remains deferred, optional database adapter not yet built.
