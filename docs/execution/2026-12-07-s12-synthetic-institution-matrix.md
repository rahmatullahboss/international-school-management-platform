# S12 — Universal institution synthetic Setup acceptance matrix

**Date:** 2026-12-07. **Exact source baseline:** Main `69fd2c64`. **State:** unit/in-memory acceptance candidate. No Production deployment, database migration or school data changes.

## Goal and scope

Verify the existing **canonical** School Setup sequence can admit multiple education tracks into one single-campus school without replacing or conflating existing curriculum/program/grade/subject/section records. This is the first S12 synthetic acceptance slice, **not an actual PostgreSQL or authenticated real-school integration test**.

## Implemented test-only matrix

A new source-level test under `tests/basic-v1/universal-institution-setup-matrix.test.ts` uses the existing functions:

1. `addInstitutionTrack` — reuse the existing canonical curriculum, deterministic normalized track codes, no second institution or student master.
2. `addWizardGrades` — canonical additive per-curriculum program and grade, no mutation of earlier programs.
3. `addWizardSubjects` — same subject name (`বাংলা`) in multiple curricula, but different tenant-wide unique subject codes per track.
4. `createWizardSections` — term/grade/program/subject-aligned new section, strict cross-curriculum course rejection.

Eight institution presets: General, Noorani/Maktab, Alia Madrasa, Hifz, Kindergarten, Qawmi, English Medium and Technical/Vocational. Each profile runs the complete four-step **synthetic Setup** chain. All eight are then added to **one** fixture institution, with original General track identities compared against a pre-add snapshot.

Negative/continuation checks verify: re-running the exact same eight profiles makes **zero new writes or duplicates**; a course from a different curriculum cannot create a section; blocked Setup permission or unsupported multicampus self-service makes **zero writes**; a custom curriculum is additive without changing old programs, courses or sections. Bengali Unicode NFKC normalization and lowercase SHA-generated source codes are accepted in the simulator, matching the existing pure helper contracts. IDs are synthetic local fixture identities.

The simulator stores only curriculum/program/course/section objects. It does not hold actual students, appointments, medical data, teachers, financial postings or external credentials. All writes are intercepted **in memory**.

## QA

| Gate | Result |
| --- | --- |
| New eight-track matrix + combined replay/scope/permission tests | **12/12 PASS** |
| Entire repository Vitest | **1,920 PASS, 0 FAIL**, one existing external Neon-direct skipped |
| Built Management Chromium | **7/7 PASS** |
| Chromium Print | **8/8 PASS** |
| TypeScript, changed-file ESLint, architecture and Web build | PASS |

The first separate Chromium run lacked a built `apps/platform-web/dist/index.html` in the isolated worktree, resulting in fixture-loading failures. Creating the Web build and repeating the exact Chromium suite resulted in the stated PASS results; no product change was needed to resolve it.

## Release restrictions / next S12 gates

- This is **not** real PostgreSQL 18 signed session execution, tenant isolation, RLS/FORCE-RLS verification, authenticated student/guardian E2E, or an actual multi-campus onboarding deployment.
- Build a source-pinned, disposable PG18 test matrix with signed policy/role/campus/tenant denial for the same eight school profiles, admissions and lifecycle, fee and ledger invariants, timetable, attendance, exams/GPA and report rendering. Follow with two independent cold restores and workload limits before Production.
- Complete school Owner/Manager/Teacher/Cashier and Guardian authenticated browser UAT on test accounts. Capture screenshot/HTTP evidence, accessible desktop/mobile checks, accepted release receipt and reversal/rollback steps. Do not overstate synthetic unit results as real-school acceptance.
- S01–S11 incomplete functional requirements (e.g., S06 Calendar publication/rollover enrollment, S07 persisted non-monthly fee policy, S08 configurable attendance, S10 per-student oral progress, S11 signed actual hostel allocation) remain separate work.

**S12 IN_PROGRESS, not complete or deployed.**
