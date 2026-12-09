# S05 — Original Native Owner AAL1 can open the Component Marks UI

**Status:** source-only fix, 9 December 2026. Not yet deployed to Production.

## Problem

S05 SQL already authorizes the verified original Native Owner with a true password-only AAL1 session for signed component-grade preparation, result finalization and independent correction decisions. In contrast, the legacy `platform.basic_exam_marks` listing/detail from BASIC-12/20 retains its separate AAL2 approver gate and requires a staff assignment to act as a score writer. That is correct for **raw/legacy marks**, but the Web Marks page used it as the single source of exam listing and subject detail **before** attempting S05 component mode. For an original Owner AAL1, the legacy read returns `permission-denied` (HTTP 403), leaving the exam picker empty and preventing UI access to the valid component commands. The PG17/18 synthetic native Owner acceptance now asserts the real opposite responses: legacy marks list denies, authorized Exams list/detail allows published school exams, S05 component mode grants `canApprove=true`.

## Safe Web navigation fix

`apps/platform-web/src/basic-exam-marks.tsx` continues to prefer the legacy raw-marks list/detail for ordinary teachers and AAL2 approvers. **Only when the legacy endpoint returns HTTP 403 with exact `reason:permission-denied`**, the page tries the separate signed, server-authorized `/auth/v1/academics/exams` list and its `view=detail&examId` source. The list must have `canManage=true`; it displays only authorized published exams, never draft exams. Detail must belong to the exact selected exam, have published state and validated subject shape. No fallback is made after 401/session expiry, malformed payloads, unexpected server errors or denied Exams permissions.

The alternative Exams response supplies **navigation and subject options only**, never marks permissions. All Component Result controls are displayed only after `/auth/v1/academics/component-marks?examId=...` returns `ok=true, mode=component`; its `canApprove` is the sole approval flag and the server checks identity/role/tenant/signed data on every command. No legacy score UI is offered without the original legacy detail authorization, and no generic exam-publish AAL2 restriction is weakened.

## Acceptance

- New happy-dom browser tests in `basic-exam-marks-owner-fallback.test.tsx` verify original Owner AAL1 navigation and Component Result controls, deny a cross-role Exams fallback, fail closed when authorized detail denies, fail closed on component-mode permission denial, and never fall back on 401.
- Existing `basic-component-marks.test.tsx` and `basic-pilot-interactions.test.tsx` preserve Teacher/approver workflow.
- Isolated `verify-s05-original-native-owner-full-e2e.sql` uses genuine native Owner AAL1 and independent synthetic Teacher/AAL2 publisher to prove the actual `basic_exam_marks` denial, `basic_exams` authorized published list/detail, `basic_exam_component_marks` mode `canApprove=true`, finalization and two signed corrections 65→66→67. The fixture rolls back.
- Source-only UI, QA and docs: no SQL schema migration body, manifest source digest, backend permission or runtime role changes. Source merge is not Cloudflare deployment or real Owner/Teacher/Student/Guardian UAT.

Production remains S05 **0/11 applied** until verified-TLS, source-pinned release admission. Do not enable the S05 Web surface without its matching S05 SQL/functions being applied and postflight admission complete.
