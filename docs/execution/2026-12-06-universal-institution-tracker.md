# Universal School & Madrasa — execution tracker

Roadmap: [S01–S12](2026-12-06-universal-institution-roadmap.md). Baseline 2026-12-06 Main `5ab2f03c3dc2e3b847f6d75703611946eb020a07`. This tracker is maintained in Git; update after each evidence-bearing checkpoint. Do not conflate test, merge, deploy, and live acceptance.

| Task | State | Evidence / next action |
|---|---|---|
| S01 Institution type / tracks | IN_PROGRESS — first slice DEPLOYED | PR #276 merged Main eb3aae5adf95 and Web d17fdb3c-2e13-44ef-a5c6-374dee7fe614 at 100% live. Canonical separate curricula for optional General/Noorani/Alia/Qawmi/Hifz/KG/English/Vocational/custom tracks; 62/62 targeted, 5/5 Chromium, typecheck/lint/build PASS. Full institution metadata, multicampus and authenticated real-school UAT pending. |
| S02 Class, group, shift, section | NOT_STARTED | Reuse published grade and section identities; audit optional group/shift support |
| S03 Scoped subject identity | DEPLOYED | PR #273 merged Main 899d497627c8, included in current Web d17fdb3c-2e13-44ef-a5c6-374dee7fe614 at 100%; targeted 74/74, Chromium 5/5, isolated PG18 recovery PASS. Full 35/35 CI receipt and authenticated two-curriculum live UAT still absent. |
| S04 Class-subject mapping | NOT_STARTED | Audit canonical curriculum and subject assignment tables; enforce across exam/timetable |
| S05 Assessment and GPA | NOT_STARTED | Inspect canonical gradebook; remove Basic raw-only limitation via configurable policy |
| S06 Calendar | NOT_STARTED | Configurable terms/holidays/rollover |
| S07 Fee flexibility | NOT_STARTED | Reuse billing, preserve ledger and historical postings |
| S08 Attendance policy | NOT_STARTED | Daily default retained; configurable codes and shifts |
| S09 Report/print | NOT_STARTED | Reuse branding, report renderer, print system |
| S10 Hifz progression | NOT_STARTED | Optional progress and oral evaluation, integrate assessment |
| S11 Residential | NOT_STARTED | Optional boarding, fee and room configuration |
| S12 Wizard/E2E | NOT_STARTED | Synthetic institution matrix, live verified acceptance |

## Execution log
- 2026-12-06: S01 first slice merged [PR #276](https://github.com/rahmatullahboss/international-school-management-platform/pull/276) (Main eb3aae5adf95), Web-only Production Worker d17fdb3c-2e13-44ef-a5c6-374dee7fe614 100% traffic. Live HTML/Settings 200, signed login and database readiness 200/ready, anonymous workspace 401, new Wizard asset 200 and new-track UI text present. No live school setup row was inserted during smoke checks. Real authenticated multi-track setup UAT remains pending; S01 overall IN_PROGRESS.

- 2026-12-06: S03 merge + Web deployment verified: GitHub PR #273 merged at 899d497627c8; Web Worker 5af940ab-bc06-42fd-bde6-7f55ea629e44 100% live. No new migration, real two-curriculum authenticated UAT still pending.
- 2026-12-06: S01 first foundation in separate task branch: extra education-track presets, add/reuse canonical curriculum with stable generated key, school-wide setup permission preserved; grade suggestions offered but not applied until selected. Unit/mounted UI incl existing admissions 62/62 PASS, typecheck/lint/build PASS; no production writes or migration. Track type is currently identifiable through curriculum name, not a dedicated immutable typed policy; complete institution type, calendar/group/shift and multicampus configuration in later steps.

- 2026-12-06: Owner requested implementation. Roadmap and tracker created in branch `feat/universal-institution-foundation-20261206`; S03 first. Previous grade/subject preset features remain intact. No production mutation during planning.
- Next: S01 dedicated track configuration and institution metadata; S02 groups/shifts and S04 subject allocation. Record actual blockers here, not in separate disconnected plans.

- 2026-12-06: S03 final integration checkpoint: the latest Main UI changes merged without conflict. Exact integrated candidate passed 74/74 targeted unit/mounted UI, 5/5 Chromium, TypeScript, Web build and route-integrity. Isolated PG18 signed-HTTP plus cold restore PASS on preceding subject-code source; isolated mobile bootstrap PASS after fixing PostgreSQL readiness fallback. Full 35/35 CI not certified because runner timeout interrupted a source-pinned receipt; do not fabricate completion. No live migration or deployment. PR #273 ready for review.\n- 2026-12-06: S03 implementation checkpoint: generated subject code helper `school-subject-identity.ts`, Wizard and default runner integration, new cross-curriculum and retry regressions committed. Existing subject IDs and explicit Advanced Settings codes unchanged. The exact helper source and its normalization function were reproduced in an isolated TypeScript/Node harness: strict compilation and 7/7 checks PASS (format, scope, length, legacy preset distinctness, normalized retries, case/space normalization, invalid blank values). This is not full repository CI; new mounted UI and unit regression cases have not yet been executed against the branch. No production deployment or database changes. Documentation-only PR #272 merged Main `00cf5647ea832b4319227ff6cf4cc1ebec898974`. Next: execute exact-source tests, inspect Advanced code entry and validate multi-curriculum flow before marking S03 TESTED; then S01/S02/S04.
