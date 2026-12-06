# Universal School & Madrasa Management — engineering roadmap
Date: 2026-12-06. Owner requested documentation and implementation. Baseline Main: 5ab2f03c3dc2e3b847f6d75703611946eb020a07. Review baseline: e5c43d71b85ca46501dd7f056f4e65a3feb01783. Master release tracker: #227.

## Scope and non-goals
Support kindergarten, Bangla/English medium, primary/secondary/higher-secondary, Noorani/Maktab, Alia (Ebtedayi/Dakhil/Alim and customizable higher stages), Qawmi, Hifz, vocational and hybrid institutions. Presets are optional editable suggestions, not asserted official board syllabi. No hardcoded institution policy, fee, grade rules or admission prerequisites; no forced activation or external approval ceremony. Preserve existing tenant-scoped identities, academic histories, enrollment, assessments, financial postings, audit and authorization. Reuse canonical modules, not parallel masters. New DB changes must be forward-only, verified against PostgreSQL, with no historical reinterpretation. Never fabricate UAT or live receipts.

## Baseline findings
- Wizard supports editable class names, subjects, A–Z/custom sections, optional school/madrasa suggestions (PRs #267–268). Existing grade additions create additive programs, preserving published identities.
- School setup UI uses one curriculum at a time and shared changes are restricted to single-campus tenants. Institution preset choice is not a persistent institutional policy.
- Subject course_key + version_label unique per tenant (live catalog checked); preset codes BN/MATH/etc can collide when reused in a second curriculum. Fix before multi-track onboarding.
- BASIC-06/BASIC-13 exams and timetable currently enumerate published subjects from the section's base curriculum, not grade-specific allocation. BASIC-12 creates a traditional raw-marks grading policy; no Basic UI for component/pass/GPA rules. Attendance daily policy is limited to present/absent/excused. BASIC-03 fee schedules monthly/one-time.
- Existing foundational schemas may already implement advanced capabilities; inspect before adding anything. No authenticated production institution-specific UAT claimed.

## Work packages
| ID | Scope | Acceptance criteria | Dependencies |
|---|---|---|---|
| S01 | Institution profile and multiple education tracks | Editable institution type(s), distinct curricula/programs, language/timezone, optional templates; switch/reopen without losing existing identity; mixed Noorani+general school | S03 for subject creation |
| S02 | Class/grade/marhala, group, shift, section | Optional group and shift, natural order, custom labels, configurable capacities, bulk creation; existing sections and admissions remain valid; school without groups/shifts works | S01 |
| S03 | Scoped subject identity and duplicate handling | Same subject name/preset can exist in different curricula; stable retry-safe codes <=40 ASCII chars; existing subjects reused by name within same curriculum; tenant-level uniqueness respected; no changes to existing subject IDs | none |
| S04 | Class/section subject assignment | Effective dated compulsory/elective/fourth subject mapping, student elective selection where applicable; optional legacy compatibility; timetable/exam/registration/read APIs enforce mapped scope; tests for cross-tenant denial | S01,S02,S03 |
| S05 | Assessment and grade policy | Versioned configurable grade/GPA/qualitative rubrics, marks components (written/MCQ/oral/practical), pass rules, optional subject calculations, published result immutability; test representative configurations | S04 |
| S06 | Academic calendar | Custom term boundaries/count, holidays/weekends, academic year rollover and term/section migration without duplicate or history loss | S01,S02 |
| S07 | Fees and financial settings | Flexible recurrence, fee categories, concessions/scholarships, optional boarding/transport charges; existing ledger/idempotency, no silent posting | S02 |
| S08 | Attendance settings | Configurable attendance codes, late/excused, shift/period policy when enabled; daily simple mode retained; corrections and audits | S02,S06 |
| S09 | Reports and printing | Configurable report card, certificate, exam/attendance templates, Bengali/English labels and institution branding; desktop/mobile print tests | S04,S05 |
| S10 | Hifz and oral progression | Configurable memorization/revision milestones, oral assessment, no forced marks/GPA; integrate existing academic/assessment identities | S04,S05 |
| S11 | Optional residential/hostel features | Boarding status/room, capacity, fee link, reports, RBAC; hidden when disabled; no separate student master | S02,S07 |
| S12 | Guided setup + end-to-end release | Reusable progressive wizard, save/resume, smart suggestions, no duplicate writes, simple settings, representative institution E2E and real live checks | S01–S11 |

## Execution sequence
S03 first (concrete live constraint conflict), then S01/S02/S04 as additive foundation, S05, then S06–S10, S11, S12. Parallel work only with non-overlapping ownership; coordinate migration manifests and shared routes. Each task records baseline SHA, actual changed paths, tests and receipts, PR/merge, migration/production status, blockers. No claim of completion based solely on visible buttons.

## Test matrix
Use isolated synthetic tenants: kindergarten (Play/Nursery/KG, qualitative), primary (1–5), secondary (groups, optional subject, component pass), higher secondary (group subjects), Noorani (oral+written), Alia (Ebtedayi/Dakhil/Alim), Qawmi (custom marhala), Hifz (progress), English medium (custom year/grade), mixed curriculum and multicampus (shared config authorized scope), vocational (practical). For each: setup/reopen, admissions, subjects, timetable, attendance, fees, exams/result and print as applicable; negative permission/tenant, retry, historical preservation. Distinguish local tests, PG replay, live smoke and authenticated UAT.

## Tracker
Maintain [universal institution tracker](2026-12-06-universal-institution-tracker.md) after each task. Link actual evidence; use NOT_STARTED / IN_PROGRESS / TESTED / MERGED / DEPLOYED / VERIFIED, with explicit blockers. Review before any production mutation.
