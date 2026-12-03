# School UX V2 — continuation checkpoint (2026-12-03)

## Scope
- Keep the existing authorization and business workflows; reuse one production management shell across admitted Basic and specialist routes.
- Client-side history, back/forward, intent-based lazy module prefetch, route-local loading, responsive menu/search, quick actions and school branding.
- TanStack Query memory-only cache for campus summaries and branding, scoped to the mounted verified workspace; disable and rotate cache epoch on visibility restore, clear on logout, hide expired workspace. Student-specific and transactional reads remain authoritative. No auth API schema or database changes.
- React/React DOM 19.3.1, Vite 8.4.1, React plugin 6.3.1, TanStack Query 5.108.4. Vitest retains its compatible transitive Vite. Regenerate dependency licenses, notices and SBOM.

## Local verification
- Production build, repository TypeScript check, architecture boundaries and web reachability: PASS.
- Changed frontend files ESLint: PASS. Repository-wide ESLint: FAIL (68 errors in existing authentication/staff invitation files outside this change).
- Full Vitest with --maxWorkers=2: 1544 passed, 1 environment-dependent Neon integration skipped; initial unconstrained run hit host thread limit.
- Built Chromium management/public acceptance: 3/3 PASS; including six viewport widths, authenticated synthetic SPA navigation without extra document or workspace bootstrap requests, browser history, public/login fail-closed behavior.
- Production dependency audit: zero vulnerabilities. Dependency provenance and license checks: PASS (370 packages).
- Budget checker advisory mode: initial JS 235721 bytes under 250000; public gzip JS 79062 under 80000; dashboard JS 325147 and gzip 99238 exceed existing 310000/95000 limits. Total JS 754526 and CSS 146346 exceed existing advisory caps. Do not raise thresholds or claim live latency measurement.

## Release state
- Full-repository lint remains red and strict advisory performance targets are not all met. Authenticated live acceptance and deployment are not established by the isolated browser fixture. Do not claim complete production release or all-module redesign. Preserve unrelated Main changes; no migrations required for this frontend change.
