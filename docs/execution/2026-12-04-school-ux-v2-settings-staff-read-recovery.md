# School UX V2 — settings and staff interaction recovery

Base: 0489f35add31c2360c43f6f7c07febdd0ea0d3f1. Follow DESIGN.md; no numeric UX budgets.

- Staff management, school settings, and finance setup reuse the existing ManagementReadStatus component. Initial reads and refresh are explicit; same-context records remain visible during a read, while mutation controls are disabled. Read denial clears prior data and offers explicit read retry. Mutation success and uncertain-write messages remain independent; preserve original idempotency keys and confirmation behavior.
- Staff search uses normalized case-insensitive text, announces the result count, shows a real no-results state, and uses a named keyboard-scrollable table. Staff mutation handler additionally checks existing step-up assurance for link/update actions; no server authorization changes.
- New mounted tests hold a staff refresh and verify that an attempted stale submit produces zero writes, check empty staff filtering, and verify school/finance setup denial and read recovery. Existing creation/link and finance setup regression remain green.
- TypeScript, changed-file ESLint, production web build, required asset/route integrity, architecture and reachability PASS. Mounted interactions 20/20 PASS; existing built-browser management/public tests 3/3 PASS. These tests are local synthetic evidence, not live or complete per-module visual acceptance.
- Remaining: full visual/accessibility acceptance, existing auth lint failures, exact-candidate full CI and live release verification. No Main merge, deployment, migration, finance ledger mutation or permission changes.
