# S09 — Source-scoped CSV identity and print versioning

**Date:** 2026-12-07. **Baseline Main:** `522ebab6`. **State:** locally verified candidate, *not Production deployed*. **No SQL migration, new permission, API writer or school data change.**

## Problem

The current Basic Exam Marks CSV and Class Routine CSV used the same filenames (`exam-marks.csv` and `class-routine.csv`) for every exam, subject and published timetable version. Multiple downloads are therefore hard to distinguish, especially when printed/saved with their original generic names.

## Solution

- Added pure helper `scopedBasicReportName` supporting exactly two existing report types, allowing at most two valid opaque source IDs and an optional positive safe integer version; output is all lowercase `[a-z0-9-]`, max 100 characters to satisfy the existing `ReportCsv` filename allowlist. Invalid or untrusted data falls back to `<kind>-scope-unavailable` rather than embedding a free-text title, personal name, email, path traversal or invalid control character in the name.
- Exam Marks CSV filename now uses existing signed-read `detail.examId`, selected subject `current.id` and exam `detail.version`. Subject, exam and version changes produce distinct filenames. The number of exported records and CSV columns are unchanged; existing BOM, size/row/column and spreadsheet-formula protections remain in force.
- Routine CSV filename uses selected published routine `selected` and its source version from `data.versions`. Routine names and staff names never become filenames.
- Existing `ExamMarksheet` displays the exam source record version next to the printed title. Existing `TimetableDocument` prints the selected published routine version, when available. Both reuse their existing branded A4 source and print-only CSS; this is **not** a new approval or publication.
- **No** student data changes, report calculation, CSV payload changes, approval state, direct personal-data exposure, database or backend changes.

## QA — exact source

| Check | Result |
| --- | --- |
| New scoped filename tests | **6/6 PASS** — distinct sources/versions, case-normalization, max-length, invalid/PII rejection |
| Existing secure CSV test | **3/3 PASS**, including formula protection and Bengali roundtrip |
| Full repository Vitest | **1,886 PASS / 0 FAIL**, one historical external Neon-direct skip |
| Print Chromium A4 (including verified exam/routine version visible) | **8/8 PASS** |
| Management Chromium | **7/7 PASS** |
| TypeScript / changed-source ESLint / Web build / architecture | PASS |
| Wrangler production Web packaging dry-run | PASS (packaging only) |

A live authenticated school Owner export and its downloaded file inspection remain unverified. Synthetic Chromium fixture tests are not real-school UAT.

## Pending S09 / platform

- Configurable report catalog and report permission visibility per school/role.
- Secure PDF/export delivery from actual published immutable records, exact access/audit and role-based dissemination.
- Full print design parity for non-Basic tracks including Hifz/Noorani, boarding, fee concessions and grading variations.
- Real Owner/Cashier/Teacher UAT, platform release admission, monitoring and rollback.

This completes a **limited S09 first slice**, not the complete reporting roadmap.
