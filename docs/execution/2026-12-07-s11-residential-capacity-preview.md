# S11 — Optional Residential capacity planning first slice

**Date:** 2026-12-07. **Baseline Main:** `ea92fe63`. **State:** local QA candidate, **not Production deployed**. No SQL migration, hostel allocation command, permission change, boarding fee, health/guardian record or student write.

## Existing source ownership

The repository already provides an independent `residential-catering` domain with concepts such as hostel buildings, rooms, beds, resident allocation, visitor/security incidents, maintenance, and meal billing. But the Basic School Setup/Finance flow lacks a reviewed signed tenant/campus/guardian-authorized live room/bed workflow. It would be unsafe to build a second student master or silently activate boarding charges by adding a form.

## Delivered preview

- New folded **ঐচ্ছিক আবাসিক ব্যবস্থা — কক্ষ ও শয্যার পরিকল্পনা** in existing Setup Wizard Finance step, explicitly optional for institutions with boarding.
- Local-only room draft with alphanumeric capped room code, 1–50 beds per room, separate **occupied, reserved, out-of-service** quantities, and total/available/full room summary. Up to 50 rooms per draft.
- Pure safety calculator validates no duplicate room codes (case insensitive), no fraction/negative/NaN inputs, and no overbooked rooms; fails closed and does not display a false available count on conflicts. No learner/guardian identifier, housing category, health note, paid fee or meal order enters the planner.
- UI can add/edit/remove local draft rooms with no API call, submitted form, persistent storage, invoice or financial side effect; bound to current School Setup permissions because it is an optional subpanel of the protected Wizard.
- Existing residential domain remains intended owner of **future persisted** hostel and room/bed state. No new parallel production master.

## Local QA

| Gate | Result |
| --- | --- |
| Pure room/capacity validation | **7/7 PASS** |
| Mounted UI: no-network, add/edit/remove, overbooking denial | **4/4 PASS** |
| Existing School Setup Wizard regression | **11/11 PASS** |
| Full repository Vitest | **1,908 PASS, 0 FAIL**, one external Neon-direct skip |
| Management Chromium | **7/7 PASS** |
| Print Chromium | **8/8 PASS** |
| TypeScript / changed-source ESLint / Web build / architecture | PASS |
| Wrangler Production Web dry-run | PASS (no deploy) |

## Before real S11 adoption

1. Reuse canonical student enrollment plus existing residential-catering building/bed identities, never a separate local student registry. Establish scoped room/bed assignment, eligible guardian and resident relationship, safe sharing and sensitive note isolation.
2. Tenant/campus/builder/room/bed RLS, strict role/authorization/assurance and resident access, signed idempotent assignment/check-in/out, overlapping-date prevention and approved correction/audit receipts.
3. Boarding fee schedule and meal-charge proposals need deliberate Owner-signed creation via existing billing legal entity, ledger and posted invoice immutability; old accounts, refunds, salary and tax are never auto-changed.
4. End-to-end school/hostel/guardian UAT, disaster recovery tests, authenticated reports and signed production migration admission.

**S11 is started, not complete.** This planner does not establish actual occupancy or room availability at any live school.
