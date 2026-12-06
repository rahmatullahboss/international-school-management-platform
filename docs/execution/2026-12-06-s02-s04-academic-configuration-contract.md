# S02/S04 — section delivery and class-wise subject contract
Date: 2026-12-06. Status: DESIGN and first S02 section-label implementation. Source of truth: universal institution roadmap + tracker. Keep all tenant/campus authorization server-side.

## Verified baseline
- Canonical `academics.class_section` stores a tenant-scoped section ID, course, academic year, term, campus, code, title, capacity and publication state. There is **no separate group/shift column** (read-only Production catalog checked on 2026-12-06).
- Current Guided Wizard `createWizardSections` uses the canonical `school.basic.section` writer with program/grade/course validation, 1–26 sections, and no extra DB identity. S02 first slice adds optional group and shift text to section titles, hashed code and retry protection; this is NOT scheduling.
- Existing `academics.program_grade_level_identity` identifies the program's grades; `academics.course_version` identifies published courses in its curriculum; `student_lifecycle.basic_section_placement` maps section to grade. The Basic timetable (`BASIC-21`) and exam subject (`BASIC-06`) use same-curriculum checks but do **not** enforce per-grade subject allocations. Production schema check found no dedicated grade-course mapping table.

## S02 phase 2 — structured section delivery
Forward-only `academics.basic_section_delivery` (proposed, **not yet migrated**):
- Composite tenant + section FK referencing canonical `class_section`, optional `group_key` and group display name, optional `shift_key` and shift display name; campus and year/term must be verified via section.
- Optional operational start/end time, overnight support and timezone; these fields must be explicit, never guessed from labels.
- Version + actor audit and idempotent command receipt. Existing sections without metadata retain current schedule/attendance behavior. Do not parse labels retroactively to infer authority or time.
- Owner/Admin permissions enforced by the canonical authenticated school setup context, not just UI gating. Force RLS, tenant-scoped constraints, no direct browser SQL. Draft suggestions may be skipped.
- Separate shift definitions or reusable templates (future) only if needed; avoid duplicating timetable and attendance policy models.

## S04 phase 1 — grade-level subject assignment
Forward-only `academics.basic_grade_course_assignment` (proposed, **not yet migrated**):
- Unique (tenant_id, program_version_id, grade_level_id, course_version_id[, effective period]) with FKs preserving tenant identities. Validate grade belongs to program; course belongs to program curriculum and is published. Verify at the database function boundary.
- Optional `required/optional/fourth/elective` classification and effective date; default mapping when no configuration exists must be **legacy all-curriculum availability**, never an empty dropdown. Once configured, new timetable/exam drafts may only select allotted courses. Explicit reset is a governed audit action.
- Existing published exams, assessments, timetable, student rosters, financial documents and historical course identities remain unchanged; no silent retroactive filtering. Prevent changing policy retroactively if referenced by released academic records.
- Grade-level eligibility is different from student's optional subject selection; student choices require a separate future assignment linked to the student with consent/term rules.
- Command authorization: tenant/campus scope from signed membership and `school.basic.setup`; use existing platform operator command receipts and conflict-safe repeat writes. Negative tests for cross-tenant, cross-curriculum, unauthorized roles, cross-grade and stale policy revisions.

## Implementation order / acceptance tests
1. Create an additive SQL migration **only after** checking current canonical migration manifest, roles, registered function signatures and parallel agents' work. No writes to Production during development. Build isolated PostgreSQL 18 tests, indexes, FORCE RLS and ACL negative cases.
2. Expose dedicated scoped read/write API or extend the canonical setup function through a reviewed protected migration; do not create a separate student master. Include immutable audit and read-after-write.
3. Wire simple Wizard/Advanced UI for grade and elective type. Defer selection effects until data is saved; preserve default behavior for old schools.
4. Update Basic timetable and exam draft/read paths, with compatibility fallback when unconfigured, and deny forged off-grade subject writes. Re-run at least General grade 1/10, Science/Humanities, Noorani, Dakhil/Alim, Hifz, multi-curriculum, mixed campus and cross-tenant negative tests.
5. Record receipt SHA, full-source CI result, migration admission, authenticated live business flow and rollback evidence separately. Do not mark S04 complete until verified.
