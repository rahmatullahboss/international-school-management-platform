# S10 — Optional Hifz lesson/revision/oral milestone planning

**Date:** 2026-12-07. **Exact Main baseline:** `15f530ba`. **Status:** read-only Web planning candidate, **not Production deployed**. No migration, permission, student record or signed API write.

## Source-based design boundary

School Setup already supports isolated Hifz/Qawmi curricula. Canonical S05 grading accepts `qualitative` with null GPA points, but **does not yet record per-student oral lesson, prior memorization and revision sessions**. It would be misleading to reclassify these educational observations as regular exam marks or claimed published GPA.

## Implemented

- In the existing Bengali Setup Wizard's **শ্রেণি** step, display an optional, folded Hifz planning panel when the selected curriculum explicitly contains `হিফজ` or `hifz`. The existing general/Noorani/Alia tracks are unaffected.
- A pure, reusable lesson planner accepts a selected *unit* (30 Juz/Para, or 114 Surah), an inclusive from/to range, a 1–10 unit grouping, and independently identifies New Memorization, Recent Revision and Long-Term Revision. No fixed printed Mushaf page count, syllabus or religious board rule is assumed.
- Every practice block defaults to **মৌখিক মূল্যায়ন এখনো হয়নি**. Four configurable *display labels* show unassessed, independent recital, guided recital or needs repetition; preview-only selection is explicitly not applied to all blocks or to a real pupil.
- Invalid units, stages, fractions, descending/out-of-bound ranges and untrusted outcomes fail closed. The preview contains no student/teacher identity, grades, GPA, pass/fail, invoice or session evidence; there are **zero fetch/POST/save controls** in this panel.
- Reuses existing Wizard markup/responsive layout. It does not create a parallel curriculum, assessment or student master.

## Evidence

| Gate | Result |
| --- | --- |
| Pure lesson/revision and oral-label tests | **7/7 PASS** |
| Mounted no-network planning UI tests | **4/4 PASS** |
| Existing Wizard regressions | **11/11 PASS** |
| Full repository Vitest | **1,897 PASS, 0 FAIL**, one pre-existing external Neon skip |
| Management Chromium | **7/7 PASS** |
| Print Chromium | **8/8 PASS** |
| TypeScript / ESLint / Web build / architecture / Wrangler dry-run | PASS |

## Still required for real Hifz operational readiness

1. A reviewed and versioned tenant/campus/student-linked oral progress schema on canonical learning identity. Store individual stage, subject/program, independently recorded dates, oral outcome, trusted teacher identity and previous revisions/audit; enforce section/teacher assignment, student eligibility, RLS and AAL.
2. Signed API with idempotency, optimistic CAS/immutable correction history, stage-specific oral-evidence and publication/report access, cross-tenant student denial and Guardian read scope.
3. Configurable local terminology, per-institution milestones and possible alternate script/recitation rubric; no universal grade/GPA assumption.
4. Isolated PostgreSQL 18 security/integration tests, recovery and two cold restores, exact Main admission, owner/teacher authenticated pilot and sanctioned Production rollout. Any mapping into qualitative S05 grading requires explicit schema/owner validation.

**S10 is started, not completed.** A planning preview is not an operational learner progress register. No student data were modified.
