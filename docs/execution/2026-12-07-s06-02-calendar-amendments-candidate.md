# S06-02 — Versioned instructional calendar amendment candidate

**Date:** 2026-12-07. **Source baseline:** Main `afeebdff`. **State:** isolated development candidate, NOT Production-admitted or deployed.

## Problem and design

S06-01 published a single immutable campus/year calendar. It deliberately blocks editing the canonical `academics.instructional_calendar` and `academics.calendar_day` after publication. The original "publish once" design cannot correct a holiday/weekend error without breaking the immutability contract.

**S06-02 introduces append-only calendar revisions rather than mutating the original publication.**

- Canonical `academics.instructional_calendar` stays published at version 1; its original `academics.calendar_day` remains immutable.
- Add `academics.instructional_calendar_revision` (calendar, revision, exact weekends/holidays, reason, actor, immutable request hash) and `academics.instructional_calendar_revision_day` (one date row per version).
- Each correction creates version 2, 3, etc. in one transaction and an immutable `academics.calendar.amend` operator receipt + audit event.
- Authoritative **signed S06 calendar list** returns the latest revision and its own stored daily closed/instructional counts; it does not rewrite the original calendar/day history.
- Read-only signed revision-history endpoint returns version, actor, reason and timestamp for an authorized administrator.
- The new mutation requires a signed active AAL2 session, existing `school.basic.setup` permission, exactly one verified campus, a fresh `expectedVersion`, a unique idempotency key and a 10–500-character reason. Client tenant/campus fields are rejected.
- Weekdays are distinct indices 0–6; holiday dates must be valid, unique, within the published academic year and bounded to 100. Revised day snapshots cover every date (up to 731).
- All revised rows use FORCE RLS, no direct runtime table privileges and UPDATE/DELETE-blocking triggers.
- This adds exactly one reviewed signed SQL function (57 → 58) after the S05-first/S06-01 migration chain; an unexpected function count fails migration admission.
- In Bengali Settings Wizard, published policies remain read-only until the user explicitly starts amendment editing, supplies a reason and confirms publication of the new version; Cancel reloads authoritative values.

## Critical non-goals

**An amended calendar does not silently revise attendance, timetables, exams, Gradebook, issued reports, accounting, existing academic-year terms or student rosters.** Those consumers still use their existing date policies; S06-02 updates only the new signed calendar list's effective readback. Downstream eligibility changes require their own separately approved version-aware contracts and test evidence.

There is no new staff role, approval gate, permission bypass, direct runtime database access, remote certification or bulk automatic correction.

## Local verification

Run the candidate **only in the network-isolated PostgreSQL 18 fixture** after the S05 chain and S06-01:

```sh
SCHOOL_NATIVE_AUTH=1 SCHOOL_S06_CANDIDATE=1 SCHOOL_S06_AMENDMENT_CANDIDATE=1 RAYON_NUM_THREADS=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup

SCHOOL_NATIVE_AUTH=1 SCHOOL_S06_CANDIDATE=1 SCHOOL_S06_AMENDMENT_CANDIDATE=1 \
  SCHOOL_BASIC_V1_HTTP=1 RAYON_NUM_THREADS=1 \
  bash tests/integration/verify-basic-v1-local-postgres.sh setup
```

Both PG18 source/ACL/replay and actual signed Chromium Worker/HTTP tests passed in the isolated fixture; focused API/UI **14/14 PASS**, TypeScript and changed-source ESLint PASS. Full exact-commit CI and recovery acceptance need their own final receipts.

## Production admission — NOT APPROVED

Before Production apply, verify S05/S06-01/02 migration order and exact catalog/ACL signatures, source SHA, idempotent receipt coverage, two independent cold restores, the 58-function production runtime login, real Owner AAL2 end-to-end UAT, and a reviewed downstream-version adoption policy. Use API/database migration before deploying the Web UI. The calendar migration is not added to the automatic Basic V1 Production manifest.

No Production table, attendance/report data, calendar policy or Worker route has been modified by this candidate.
