# Basic V1 — functional integration and UI/UX handoff (2026-12-03)

Integration based on Main c14c14a8464cbac0e0d79e637213761b23987b38. BASIC-01 through BASIC-23, role-scoped routes, CSV and disabled device adapter. Preserves VPS PostgreSQL/Hyperdrive architecture handoff. No unrelated marketing, mobile redesign or design-agent changes included.

## Verification
- Isolated integration checkout: 23/23 migrations; PostgreSQL 18 restricted SQL; populated cold restore / ACL / RLS / role parity / rollback PASS; signed Chromium HTTP 1/1 PASS. Synthetic dump SHA256 6d69a307d74bc5947016fdcc2b78e2f8eb65ed7df0b20fca4665b07607ab4332. This evidence predates the compatible Hono and cross-spawn dependency updates.
- After dependency updates: frozen npm ci PASS, production npm audit 0, critical 0. Typecheck and web build PASS. Focused regression 114/114 PASS across 34 files; asynchronous bootstrap test explicitly waits for dynamic imports. Print 7/7 PASS on the integration checkout before dependency update.
- Full dependency audit still reports 21 development-tool findings (8 high, 13 moderate). General npm audit fix failed with npm edgesOut error; no forced upgrades. This is not production security clearance.

## UI/UX agent
Start from the merged functional baseline, preserve server permissions, canonical journal/attendance/exam history, tenant boundaries, idempotency, exact money values and existing API contracts. Improve navigation, Bangla labels, mobile/desktop layouts, loading/error/empty states, forms and printing. Verify actual compiled screens by role. Do not replace real data with demo rows or enable device ingress. No broad redesign performed here.

Production activation is separate: VPS PostgreSQL/Hyperdrive and real OIDC staging, full-screen acceptance, development dependency remediation and final CI/security/release review. No production migration, device connection or deployment authorized by this merge.
