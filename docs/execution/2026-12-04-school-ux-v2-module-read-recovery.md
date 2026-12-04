# School UX V2 — module read recovery

Base: 9da2f4438265d31bbbaf6ec64245dd525c9e72d8. Apply DESIGN.md experience quality policy; no fixed numeric UX gates.

- Shared accessible read status differentiates loading, denial/network error, and authorized empty results. Retry is an explicit read, never an automatic mutation retry.
- Staff attendance: daily/monthly selected state, accessible scrollable labelled tables, no empty table during initial loading or failed reads; existing confirmation and idempotency remain.
- Student lifecycle: explicit empty/error/loading and retry, labelled keyboard-scrollable table; guard form search submission while mutation is pending.
- Timetable: independent listing and version detail read states, version-keyed detail data, remove denied or unauthorized version rows; refresh/retry does not publish changes.
- Mounted interaction suite 16/16 PASS including new denial/retry tests and existing attendance save, lifecycle withdrawal and timetable interactions. Full TypeScript, touched-file ESLint, production web build, asset/route integrity, architecture and reachability PASS. Existing built management/public Chromium 3/3 PASS. Dedicated built-browser visual acceptance for these three modules is still open; mounted test evidence is not a substitute.
- Existing auth lint defects and full release acceptance remain unresolved. No merge, production deploy, database or permission changes.
