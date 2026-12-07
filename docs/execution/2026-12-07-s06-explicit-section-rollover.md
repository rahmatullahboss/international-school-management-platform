# S06 — Explicit, retry-safe Section-only Year Rollover candidate

**Date:** 2026-12-07. **Exact baseline Main:** `782ec9d`. **State:** implemented and local QA PASS; **not Production deployed**. **No new migration, permission or API writer**.

## Canonical reuse

Reuse the existing tenant/campus-scoped `GET /auth/v1/school/setup` and signed, audited `POST /auth/v1/school/setup` with `action=section`. Each new section uses the existing `academics.class_section`, `student_lifecycle.basic_section_placement` association, program grade identity and current user AAL2 permission gate. No new parallel year/section master, no independent roster/master writer, no automatic enrollment or fee posting.

In Setup Wizard → **শ্রেণি-শাখা**, an expandable panel guides a qualified single-campus Setup operator to explicitly pick:

1. A saved earlier academic year whose **last term ends on the year's final date**.
2. A later non-overlapping saved academic year whose **first term begins on the year's start**.

The planner previews all eligible sections from the earlier year's final term, distinguishing **already present** (exact matching destination identity) from **new structural copies**. It validates program, grade, course, name and capacity before writing anything. All source sections are left untouched. No more than 100 source sections can be handled in one operation; unsupported, ambiguous or misconfigured source records fail closed.

After a specific, clear operator confirmation, each missing destination section is created using **only** the existing signed `school.basic.section` command. The source and destination term IDs are part of deterministic stable section codes, and the real saved state is freshly fetched after every command. Repeated runs skip exact existing destination sections; conflicting name/program/grade/course/capacity stops instead of overwriting or guessing. Mid-flight interruption may leave *some new sections created*—the confirmation states this, and a retry resumes from remaining sections rather than duplicating completed ones.

## Strict exclusions

The workflow **never** automatically updates, backfills or promotes any:
- Student enrollment, roll number, guardians or active section roster.
- Teacher/staff assignments or attendance.
- Timetable, exams, historical marks, gradebook snapshots or academic publications.
- Fee schedule, invoice, cash, ledger or salary.

Creating a new, empty section is **not** an admission or a student promotion. No source academic data are retired/deleted. Existing published year, term, source sections and source placements remain unchanged.

## QA

| Gate | Result |
| --- | --- |
| Pure plan / retry executor | **7/7 PASS**, including interruption+resumption, duplicate/conflict protection, unauthorized/multi-campus denial, incorrect term/year chronology |
| Mounted UI interactions | **2/2 PASS**, including no-write on declined confirmation, explicit signed section POST, no student/staff fields, unauthorized state |
| Existing Wizard tests | **11/11 PASS** |
| Full repository Vitest (`RAYON_NUM_THREADS=1 --maxWorkers=1`) | **1,814 PASS / 0 FAIL**, one existing external Neon skipped |
| TypeScript, changed-source ESLint, architecture and Web build | PASS |
| Built Chromium Management | **7/7 PASS**, including opened rollover panel/320px overflow/no-action when only one year exists |
| Chromium Print | **7/7 PASS** |
| Production Web Wrangler dry-run | PASS, **no deploy** |

An initial two-worker regression had **one transient failure** in a pre-existing Noorani track creation test because its fixed 20ms wait raced an asynchronous multi-request save under load. This exact assertion was stabilized using a bounded wait for persisted second curriculum; a subsequent focused test and full single-worker run passed. Do not misrepresent this as independent production/browser stress proof.

## Production release and roadmap restrictions

- Source can be merged to Main, but deployment must follow exact-source CI, guarded Web release admission, authorized Owner AAL2 account UAT and live evidence. **No Production writes or migrations in this task.**
- This stage copies the **structure**, not individual student promotions. A separate transactional, explicitly approved and audited admission/roster migration is needed to complete S06 Year Rollover. It must validate completed academic periods, target roster capacity, student eligibility, cross-tenant/CAS/deduplication, no duplicate active enrollment and history retention. The new UI must not be presented as student promotion.
- S06 Calendar signed publication remains separate candidate S06-01. Its **publish-once** limitation and versioned correction, plus attendance/timetable opt-in, require independent engineering and QA.
- Still outstanding for whole universal-platform roadmap: S01/S02/S05 incomplete stages, S07–S12 and real authenticated multi-institution E2E.

This is a **section-only production candidate**, not a claim that entire S06 or school platform is complete.
