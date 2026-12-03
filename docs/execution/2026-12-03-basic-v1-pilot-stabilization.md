# Basic V1 pilot stabilization — 2026-12-03

Base candidate: `965bc4b4ffd804847e34cc2d8412b4b3d0157156`, PR #210. The exact base was fetched into a dedicated detached local worktree. The original shared development checkout was not reset, cleaned, staged, or merged. GitHub-hosted CI remains disabled; no hosted test execution was requested.

## Resolved gates

- Exact base frozen install succeeded. Baseline audit: 21 development advisories (8 high, 13 moderate, zero critical). Earlier patched Hono/cross-spawn preserved.
- npm 10.9.x Arborist lock resolution failed with `edgesOut`; npm 11 resolved the candidate lockfile without force, then npm 10.9.8 frozen install succeeded. Update compatible Vitest, coverage, ESLint, TypeScript-ESLint, Wrangler and Vite patch/minor versions. Security overrides pin patched undici, ws, source-map-js and affected Vite 8 versions while retaining the web workspace Vite 7. Final full npm audit: zero vulnerabilities; licenses/provenance: PASS (392 packages).
- Full lint: zero errors/warnings; formatting, architecture boundaries, TypeScript and API/web build PASS. No lint/coverage threshold relaxed. Explicit untrusted request object validation, shared browser JSON transport boundary and fixture contracts; control-character guards and binary handling retain fail-closed behavior. HMAC signatures now require exact 64-character hex and constant-time byte comparison. ZKTeco remains disabled; only existing code/test hygiene.
- Full functional suite: 274 files passed, 1 skipped; 1,488 tests passed, 1 skipped (external DB transport). `npx vitest run --maxWorkers=4 --reporter=dot` exit 0. The mock regression from the earlier lint refactor was fixed and the complete suite rerun.
- PG18 isolated BASIC-01–24 replay, tenant/permission checks, signed HTTP 1/1, populated separate-instance cold restore and second restore rollback: PASS. Dump SHA256 `9b70bb36189827a1e2deadd4792d12b537f9800bf1ad7b4a7e43dfc551a52e10`, fingerprint `4c1eca2d466bae436ed14bfbe0d2ffb20e68e4830a473bd8675f3c931ac6f5e9`.
- Built management SPA Chromium 2/2 PASS including six viewport widths; print Chromium 7/7 PASS.

## Remaining gates, no production authorization

- Last completed coverage run had 80.56% functions vs 83.8% required and 83.88% lines vs 83.9% required before final test-mock repair. Subsequent coverage command timed out; do not claim PASS. Full non-coverage regression is green. Additional meaningful runtime coverage is required.
- Initial JS/CSS 203,952/15,461 bytes are within 250,000/50,000 caps; aggregate JS/CSS 615,571/121,043 exceed the exact candidate's 425,000/100,000 caps. No budget changed.
- Prior read-only live probe: API and web auth proxy HTTP 200, projection ready, OIDC metadata/origins/client credential missing, native mobile readiness HTTP 404. No provider secret, production DB migration receipt or actual authenticated production acceptance verified. No production deployment.
- Exact committed candidate still needs a complete green local CI receipt and full pilot UI acceptance. No production use of synthetic fixtures. Existing approved local CI policy and pilot-readiness checklist remain authoritative.

