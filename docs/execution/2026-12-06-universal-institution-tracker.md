# Universal School & Madrasa — execution tracker

Roadmap: [S01–S12](2026-12-06-universal-institution-roadmap.md). Baseline 2026-12-06 Main `5ab2f03c3dc2e3b847f6d75703611946eb020a07`. This tracker is maintained in Git; update after each evidence-bearing checkpoint. Do not conflate test, merge, deploy, and live acceptance.

| Task | State | Evidence / next action |
|---|---|---|
| S01 Institution type / tracks | NOT_STARTED | Inspect canonical institution/curriculum APIs and reuse; design mixed education tracks |
| S02 Class, group, shift, section | NOT_STARTED | Reuse published grade and section identities; audit optional group/shift support |
| S03 Scoped subject identity | IN_PROGRESS | Confirmed actual tenant-level course_key/version uniqueness; implement stable scoped code and regression tests |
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
- 2026-12-06: Owner requested implementation. Roadmap and tracker created in branch `feat/universal-institution-foundation-20261206`; S03 first. Previous grade/subject preset features remain intact. No production mutation during planning.
- Next: S03 code, targeted tests, PR; then S01/S02/S04 foundation. Record actual blockers here, not in separate disconnected plans.
