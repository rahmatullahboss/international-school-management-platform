# School UX V2 — session lifecycle checkpoint

Base: 206a7d14c67aa0ac584164c14a2bf3bd1f9b26b4.

The existing session-scoped TanStack Query provider now removes the authenticated task tree during visibility restoration checks and logout, resets the cache epoch, and remounts only fresh task data after server workspace verification. Permission changes and unavailable/anonymous session checks fail closed. An in-flight verification cannot reopen a workspace after logout begins.

Trade-off: unsaved forms are reset when a tab is hidden/restored. The existing workspace response does not expose a stable server-issued identity scope, so retaining prior task state across that boundary is not safe. Normal in-app routing remains client-side and unchanged. Do not claim a scope identity was added.

Verification: new session lifecycle tests 3/3 PASS; changed-file ESLint PASS; full TypeScript check PASS; production web build PASS; Chromium management/public 3/3 PASS; architecture and reachability PASS. These are local synthetic acceptance results, not live production evidence.

Repository-wide lint still has 58 known errors in four authentication files. Reordering Node/Worker lint type definitions did not resolve the issue; reverted without weakening rules. Existing strict bundle targets, all-module visual acceptance, merge, deployment and authenticated live verification remain open. No production changes or database migration.
