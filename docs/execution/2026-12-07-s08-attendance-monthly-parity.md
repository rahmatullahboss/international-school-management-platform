# S08 — Monthly Attendance Late/Remote display and print parity

**Date:** 2026-12-07. **Main source baseline:** `69a9b69d`. **Status:** local QA candidate, not Production deployed. No migration, API change, authorization change or attendance write.

## Source findings and minimal change

The existing signed monthly attendance reader already returns five numeric counters for each student: `present`, `absent`, `excused`, `late`, `remote`, plus authoritative `days` from finalized attendance and approved amendments. Its CSV export includes **all five status counters**. But the on-screen and A4 `MonthlyAttendanceTable` exposed only present, absent, excused and total days. For institutions with Late/Remote records, the CSV and printed register therefore disagreed.

The shared table now:
- Renders the exact old **five-column** compact view if every record has zero late and remote.
- Adds Bengali **বিলম্বে উপস্থিত** and/or **দূরবর্তী উপস্থিতি** columns only when the corresponding record count exists anywhere in the authorized monthly rows.
- Displays the numeric values returned by the canonical monthly read without recomputing, double-counting, guessing whether remote means present, changing `days` or altering the CSV.
- Reuses the same component for on-screen and print, and remains subject to the existing scoped/authorized signed monthly read.

This does **not** permit Late/Remote entry in the current P/A/E daily teacher register. No new attendance policy was published. No student, payroll, billing or historical report mutations occurred.

## Exact-source validation

| Gate | Result |
| --- | --- |
| New direct table SSR regression | **5/5 PASS** — compact mode, Late-only, Remote-only, mixed, empty, immutable input |
| Existing daily attendance page regression | PASS |
| Full repository Vitest | **1,880 PASS, 0 FAIL**, one historical external Neon skip |
| 100-row multi-page A4 with Late+Remote columns | PASS, within **8/8 Chromium Print** |
| Management Chromium | **7/7 PASS** |
| TypeScript, changed-source ESLint, Web build and architecture reachability | PASS |
| Wrangler Web Production dry-run | PASS; package only |

Synthetic fixture QA is not authenticated live-school Owner acceptance. Web release would need exact-source CI and guarded Production admission.

## Remaining S08 work

Actual configurable attendance codes, late thresholds, time-based shift/period attendance, published calendar closure participation, per-student teacher/office permission policy, amendment/CAS/audit consistency, attendance monthly English/Bengali print settings, and real owner/staff UAT remain **unimplemented or unverified**. Daily Present/Absent/Excused remains the only signed Basic teacher entry mode.

Do not call S08 complete based on new display columns.
