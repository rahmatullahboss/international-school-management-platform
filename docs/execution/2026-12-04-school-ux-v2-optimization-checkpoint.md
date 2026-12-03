# School UX V2 — continuation optimization

Base: dd1ac34553585f3db18238d6f90932a4b9cec652. Preserve Main default school setup and existing authorization.

- Extract the existing daily finance snapshot and shared finance formatting from the full expense task module. Existing exports remain compatible. The management shell no longer eagerly imports the expense editor or CSV export.
- Use the existing Basic JSON reader and string-only form fields in account security and staff invitations. No authentication policy or server contract changes.
- Full typecheck, web production build, architecture/reachability, changed-file lint, affected Vitest 18/18, built Chromium 3/3: PASS.
- Management shell JS 76570 → 61620 bytes (approximately 19.5% reduction); dashboard JS 325147 → 310381 bytes; dashboard gzip JS 99238 → 95865 bytes. Thresholds unchanged (310000 raw, 95000 gzip). Total JS/CSS advisory limits remain exceeded; do not claim strict performance PASS.
- Repository lint 68 → 58 errors. Remaining four files: school-mfa.ts, school-password.ts, school-native-routes.ts, native-school-account.tsx. Explicit Buffer import did not resolve lint type conflict and was reverted. Managed editor rejected native-route and native-account changes; no guard bypass. Resolve with reviewed Node/Worker typing and authorized editor access, without weakening cryptographic behavior or lint rules.
- No production deployment or authenticated live verification performed. Full release remains NO-GO pending remaining gates and module-specific acceptance.
