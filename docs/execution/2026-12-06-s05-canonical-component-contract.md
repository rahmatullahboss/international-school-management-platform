# S05 — Canonical component grade contract (BASIC-30 candidate)

**Status:** stacked BASIC-29/30/31 source candidates, **not merged to Main and not deployed**. BASIC-28 institution policy publication is already in Production. The BASIC-31 signed component writer and Bengali Marks UI passed isolated verification on 4fb58f2; the reconciled source requires a fresh native run, but calculated-grade finalization, independent approval and report cards are not implemented. Do not treat these candidates as live.

## Source of truth

- **Policy:** existing `gradebook.grading_policy_version`, `gradebook.assessment_category`, `gradebook.grade_scale_level`, and the immutable `gradebook.school_grading_policy_config`.
- **Exam/subject/candidate:** `academics.basic_exam`, `academics.basic_exam_subject` and `academics.basic_exam_candidate`.
- **Actual marks:** existing `gradebook.assessment` and `gradebook.assessment_result`. Do **not** create a duplicate marks master.
- **BASIC-30 new join only:** `academics.basic_exam_component_assessment`, immutable mapping of one exam subject + one published policy category to one canonical assessment, with tenant composite foreign keys.
- **Calculation:** private `academics.basic_exam_subject_grade_preview(tenant,exam,subject,student)`. It does not write or publish grades. Direct runtime login execution/table reads are prohibited; only a future separately reviewed signed command may surface scoped results.

## Calculation contract

1. The exam must be published, the student must exist in the exam's frozen candidate roster, and the exam must have an exact, previously selected published policy version.
2. Every configured component must map to a canonical category and an assessment from the **same tenant, section, reporting period and policy**. Component weights must total 100%.
3. Use `raw_score / maximum_points × 100` for a recorded component; weight those component percentages by the policy's configured weight. The code compares each **unrounded** component percentage to its minimum-pass threshold.
4. A missing result row, null/unconfirmed result or exempt result means **incomplete**. A recorded `missing` result counts as zero **only** when its comment explicitly says `Absent in examination` and the immutable policy's missing rule is `zero`. Blank fields must never silently become zero.
5. Reject impossible recorded scores above maximum points instead of clamping them. Round the aggregate for display according to the policy's decimals, then select the immutable canonical grade-scale level. If a component minimum is not met, return `passing=false` and `gradePoint=null` even if the aggregate falls in a higher letter band.
6. Include assessment/result version and normalized-score evidence in the private response for a future immutable calculation snapshot. The current Basic marksheet remains a **raw-marks report**; do not label it as a calculated GPA report.

## Lock and isolation controls

- New component mapping is allowed only for a **published, prepared, unlocked** exam and only for a matching canonical assessment/category/policy. It cannot be updated or deleted.
- A scoped trigger rejects **new** gradebook assessment-result INSERTs for mapped components after the reporting period is locked; existing Gradebook guards already reject locked UPDATE/DELETE.
- Candidate hardening: reject attachment of assessments containing off-roster scores; reject new off-roster component results and reassignment of mapped score identities. The private preview rejects duplicate component codes and missing/malformed component fields. New regression assertions require native PG18 execution; this source revision is not yet QA-admitted.
- FORCE RLS and zero direct runtime table grants are enforced. The read-only calculator is private `SECURITY INVOKER`, with EXECUTE revoked from the runtime login.
- Any future writable component endpoint must authorize a real signed, tenant/campus-scoped teacher or approver session, use idempotency/CAS, and deny finalization by the actor who entered the results. Never ask the browser to supply the tenant or override the grade scale.

## Release blockers / next implementation

- **BASIC-31 candidate locally tested:** signed Prepare, Detail, Mode, Save and read-only Preview. Prepare reuses the canonical `records.reporting_period` and `gradebook.assessment`; teacher-scoped Save uses the existing `gradebook.assessment_result` with frozen roster, score validation, idempotency, CAS and absence evidence. This is not Production activated.
- **Mode isolation locally tested:** a guard rejects legacy raw-mark Prepare for policy-bound exams. The existing Marks page checks server mode before showing legacy actions and renders a separate component UI when bound. There is no component Finalize until the independent grade publisher is complete; old published exams remain unchanged.
- Calculate full student GPA from required/fourth-subject assignments in S04 and the selected immutable grading policy; handle qualitative/Noorani/Hifz programmes without inventing numeric GPA.
- Have an independent approver lock the period, write `gradebook.grade_calculation_snapshot` plus `grade_calculation_input` evidence and `grade_publication` in a single audited transaction. Add revision/correction and readback/print test cases.
- Verify signed real-school end-to-end acceptance before any Production feature activation. BASIC-29/30 are held as candidate migrations until their consumers and protected operational flow are complete.

## BASIC-31 local acceptance checkpoint

The signed isolated browser/session tests cover component Prepare (approver only), Save (active assigned teacher only), Detail/Mode and read-only student Preview. Written 65/70 plus MCQ 26/30 yields 91% and A+ from the canonical policy. Recorded absence differs from blank missing. Invalid scores, forged students, stale revisions, idempotency repurposing and Save after gradebook lock are denied. The HTTP boundary forbids tenant overrides and enforces same-origin idempotent writes. Existing Marks UI hides raw controls for component-bound exams. **No calculated grade snapshot or report-card publication occurs.**

## Approval preflight candidate (not publication)

BASIC-31 now includes a signed, AAL2 marks-approver-only read path (`GET /auth/v1/academics/component-marks?examId=...&view=approval`). It rejects a raw/mixed, future-dated, unprepared or locked exam, denies an actor who has previously saved component scores using canonical result and command receipt evidence, and returns completeness counts for the entire frozen subject/candidate cross-product. It does not lock, publish or write a snapshot; finalization must revalidate in the same transaction as the writes. A failed subject is not treated as a missing subject. UUID case variations in duplicate score batches are rejected at both HTTP and DB boundaries. New native and API assertions are pending execution on this reconciled revision.

## BASIC-32 first slice — frozen GPA candidate

On a newly policy-bound exam's draft-to-published transition, retain the exact immutable S04 subject allocation revision. Historical exams are not backfilled. No allocation means numeric GPA is unavailable, not an assumed equal-weight GPA. Private preview resolves each required/fourth subject from that revision and canonical component grades. Optional/elective roles are explicitly excluded; multiple fourth subjects and missing required subjects block calculation. Numeric policy supplies bonus threshold/cap and maximum band point; qualitative programs return not-applicable without inventing a GPA. This preview is not a publication and is not runtime-executable. The migration and new isolated test cases are source-only and not QA-admitted. Independent atomic approval/publication, correction, report readback, and signed full S04-to-GPA integration are still required.

## BASIC-33 private atomic publication candidate

Private signed-session release plan reuses independent approval preflight, rejects mixed/locked/previously snapshotted periods, and hashes canonical subject grades, result versions and frozen GPA evidence. The writer requires the exact hash, locks the exam and canonical assessment/result rows, recalculates readiness, and atomically inserts canonical grade_calculation_snapshot, grade_calculation_input and grade_publication, plus append-only exam/student/subject identity bridges and an audited idempotent receipt. It closes/locks the period in that transaction. Component failure cannot be published with a passing grade label. No runtime EXECUTE or table grants; no HTTP/UI exposure. Source-only; positive signed end-to-end publication, independent writer history, concurrent writer/approval, rollback, legacy readback compatibility, corrections and report card remain release blockers. Do not activate this candidate before those gates.

## Signed publication interface candidate

The existing signed component-marks command now dispatches release-plan, finalize and published-result to BASIC-33 private helpers (migration stack required). Approver-only AAL2 and independent writer checks stay server-side. The HTTP mutation accepts only examId and exact evidenceHash, never caller grades or tenant. Bengali UI explicitly verifies readiness then confirms publishing, retains idempotent retry, and reads only immutable subject snapshots/publications with frozen student GPA evidence. No student/guardian access or print layout is enabled. The earlier private-only status is superseded for this unmerged candidate; no production activation. Fresh native successful publication, stale/concurrent checks, API/UI regression, recovery, and report consumer audit are mandatory before release.

## Published report card source candidate

Reuses the existing SchoolPrintHeader and A4 marksheet isolation stylesheet. Only signed approver-scoped published-result readback supplies report data; subject component scores come from immutable grade_calculation_input, percentages and points from canonical snapshots, and GPA from frozen release evidence. The UI checks returned exam/student identity and requires loaded tenant branding for printing. Legacy raw marksheet remains separate. Added browser print, qualitative and missing-brand assertions, plus unpublished-read denial. Fresh QA is pending; bulk print, correction/supersession and student/guardian access are not yet implemented.

## BASIC-34 — component result correction REQUEST (source only)

Reuses gradebook.grade_change_request instead of introducing another marks or correction master. An immutable private bridge captures exam, subject, student, component and assessment identity, source score version and original publication hash. Strict scoped request checks: active assigned teacher, released and locked exam, frozen student roster, original canonical grade-calculation input, numerical score bounds, length-limited reason, idempotency, and one pending request per source. A linked canonical correction request cannot be updated/deleted through the legacy correction workflow. Direct canonical `grade_change_decision` INSERT/UPDATE/DELETE is also guarded for linked requests, so a separate decision writer cannot bypass the hold. New link insertions also require a matching frozen publication input, actual assessment result/version, subject, roster and release hash; tenant-only foreign keys are not treated as proof of source identity. Creating a request never changes released scores, GPA, original snapshots, locks or result visibility. No runtime EXECUTE or browser UI is exposed; no approval or supersession is available until the atomic revision mechanism is separately implemented and verified. New native test and recovery checks are source-only, not QA PASS.

## BASIC-33 release positive signed E2E acceptance (source test only)

Added an isolated PostgreSQL18 signed fixture that creates a new S04-frozen exam after BASIC-32, prepares/captures three students' Written and MCQ scores, rejects teacher self-approval and stale evidence hashes, verifies atomic independent publication, same-key replay, released per-component marks, one required-subject GPA and locked-after-publish denial. Owner-role postflight checks one release, three student/subject snapshots, six canonical inputs, three publications and period lock/close. This is a test definition, **not a test execution or PASS claim**. Keep feature behind draft gates until execution, double cold restore, TypeScript/browser QA and independent review.

## BASIC-34 private correction request after successful release (source test only)

A follow-on PG18 fixture uses the signed `platform.basic_exam_component_marks` correction-source/read and correction-request commands for the synthetic released student to submit a one-component correction request, replay the idempotency key, deny a second pending request, reject stale source versions/hashes, reject no-change input, and assert the canonical original score, calculated snapshot and publication counts are unchanged. Directly marking the request approved is blocked until revised publication exists. This is executable QA source but has **not** been executed in this turn.

## BASIC-32 mixed-allocation publication hardening

The draft-to-published allocation trigger now verifies that every existing section placement with a mapped S04 allocation resolves to exactly the same policy. A mixture of two policies or mapped/unmapped placements raises an explicit error instead of selecting an arbitrary policy; frozen revision existence is verified and locked before binding. Fully unconfigured sections remain fail-closed at GPA preview without fabricating historical policy data. Added PostgreSQL function-contract assertion; a multi-program fixture and full E2E native run remain unverified.

## BASIC-31 signed migration canonical repair

The previous unmerged candidate SQL had **three** function endings/receipts and an unterminated evidence-hash regular expression. This is a migration-blocking syntax fault; earlier BASIC-31 QA cannot be applied to it. Rebuilt the file from the last valid approval-preflight revision (`d7c884b1`) with exactly one canonical function and one migration receipt. Restored strict BASIC-33 release-plan/finalize/readback and BASIC-34 teacher correction-request dispatch, maintaining legacy/component separation. Added automated source-level integrity assertions. No PostgreSQL run has passed on this repaired candidate yet.

## Signed teacher correction-read and request-only HTTP API

The same signed component command now returns `correction-source` readback for a specific assigned teacher, released student, subject and component; it requires frozen canonical grade input, original version and release hash. A strict `correct-request` HTTP mutation requires exact schema, valid score/absence, reason, version, hash and idempotency; BASIC-34 stores only a pending canonical grade_change_request. Invalid forged tenant fields, malformed hashes, bogus state and unauthenticated requests have negative Vitest definitions. No approval/revision is exposed; Bengali submission UI and native PG18 test are still outstanding.

## BASIC-34 teacher correction request form candidate

The published component marks page now offers an assigned teacher a narrowly scoped correction-request form: choose a student, retrieve a frozen original score/version/release hash, supply a bounded new mark or explicit absence, add a reason and confirm. All requests use the existing signed mutation/idempotency retry. Submission creates only a pending request and explicitly tells the user that the published GPA/report remain unchanged; approver-only publication UI remains absent to teachers. Added mounted form-visibility/test mocks. Fresh browser/TypeScript and PostgreSQL tests remain unexecuted.

The approver-only pending review queue now has signed SQL E2E checks for teacher denial, immutable original score vs. proposed score, one pending request and requester-account redaction. The forged-bridge negative fixture now uses its independently created request ID, ensuring it tests the publication-source guard rather than accidentally exercising a duplicate primary-key constraint. App-level signed path is tested instead of invoking the internal private request function directly. Still source-only, not PG18 PASS.

## Independent approver: pending correction review (read-only)

The same signed command's `correction-review` action now requires approver permission plus AAL2 and a released exam. It reads at most the newest 50 pending canonical `grade_change_request` entries joined to the original immutable published component input; only student name, subject/component, original and proposed marks, and reason are returned. It excludes requester account, raw audit identity and unpublished/cross-tenant evidence. The GET route `?examId=...&view=corrections` rejects unauthenticated callers. A Bengali read-only table is shown to approvers; **there is no approve/reject button** and no result/GPA change. Auth/role UI tests are authored but not run. Approved revised-result publication remains a separately gated change.

## Component failed-subject grade integrity (BASIC-30/33)

When a mandatory component is below minimum but the weighted total reaches a passing band, subject preview now selects the configured nonpassing grade band and its exact point before GPA aggregation. Finalization no longer silently rewrites only the letter grade; it rejects any mismatched evidence. Weighted percent remains visible for audit. Added existing synthetic failure-case F/0 assertion. Source-only; native PostgreSQL execution remains required.

## BASIC-35 independent correction decision / revised snapshot (SOURCE CANDIDATE)

Introduces an immutable decision receipt for a canonical correction request and independent AAL2 approver. For a first approved correction to a subject, recalculates the affected subject exclusively from frozen Gradebook inputs plus the requested new score/absence; appends a new grade_calculation_snapshot, calculation_input rows and grade_publication. It never rewrites the original assessment_result, original snapshot, original release or original GPA. Recalculates the student's required/fourth-subject GPA from frozen S04 allocation and previously approved revisions of other subjects. Updates the canonical grade_change_request/grade_change_decision in the SAME transaction only after the immutable decision receipt exists; legacy out-of-band decisions remain denied. Rejections write only the canonical decision and no calculated snapshot. Idempotency is account/scoped and the requester/original marks writer cannot approve.

**Important scope limit:** one approved correction per student+subject in this V1; a further correction must acquire a new effective source version in a future revision design. This is not yet available as an HTTP/UI action until release-readback and native QA are complete. The implementation is source-only and has NOT passed PG18 tests, authorization review or cold restore. No Main/Production release.

## BASIC-35 atomicity refinement

Moved ALL new calculation snapshot/input/publication INSERTs to occur only **after** both the revised subject calculation and the complete frozen GPA/allocation validation succeed. A failed validation now returns without introducing a partial corrected snapshot; statement failures in later writes still roll back the function's subtransaction. Before a correction decision, the original live assessment version, state and score must exactly match the frozen first-publication input. This is a source safety refinement; a real PG18 rollback test is still required.

## BASIC-35 immutable revision-aware readback

The signed published-result action now calls a private readback that performs the existing canonical AAL2/campus/student/original-publication check, then overlays only approved append-only revised subject snapshots and the latest revision's frozen GPA onto the report data. It validates consecutive per-student revision sequencing and nonempty component evidence. The original report hash and snapshots remain accessible in immutable history; rejected requests change no result. A4 Report Card marks revised outcomes with revision number and separate revision hash. This remains source-only until native QA and secure UI approval controls are verified.

## BASIC-35 signed approver correction decision API

The existing signed `platform.basic_exam_component_marks` dispatcher now exposes `correct-decide` only under AAL2 + `academics.marks.approve`; it validates exact exam/request identity, decision (approved or rejected), bounded decision note and source publication hash. The private atomic worker separately resolves tenant/campus, demands a different approver than the requester/original marks writer, locks the exam and request, checks source CAS and idempotency, and then either records rejection without changing grade or creates a new immutable revised subject snapshot and frozen GPA. The HTTP parser now denies extra caller-provided tenant fields and bogus decision parameters. Test definitions are not yet run.

## Independent correction decision UI candidate

The approver review table now requires a per-request decision note (8–500 characters) before showing enabled "approve & publish revised result" or "reject" buttons. A separate confirmation explains that approval appends a new immutable Gradebook snapshot/GPA while original results remain unchanged. The signed POST carries exact request identity, decision, note and reviewed publication hash; server rechecks AAL2, campus and independent actor. On success the screen refreshes. No teacher-side decision controls. Updated fixture expects disabled decision controls until a reason is present; full interactive browser and native PG18 tests have NOT been executed.

## BASIC-35 atomic correction E2E fixture (source only)

Added a separate signed disposable PG18 scenario after BASE publication and pending correction fixture: denies teacher self-approval and stale release hash without writes; approver publishes a new snapshot/GPA, exact same-key replay is idempotent, modified-key replay conflicts; revised signed published-result shows Written 66 / original 65, 92% / original 91%, unchanged GPA 5 and original source still intact. A second student correction can be rejected with a canonical decision but no additional snapshot. Fixed weighted-percentage recomputation to use full numeric precision, rounding only the stored per-component evidence (parity with BASIC-30). **The SQL test has not been executed.**

## Interactive approval regression

The mounted approver test now asserts that Approve and Reject are disabled without a decision reason, uses an actual textarea change to unlock independent approval, submits the signed `correct-decide` action and verifies the request ID, approved decision and exact reviewed release hash. The PG18 test fixture no longer contains an unused sentinel lookup. Tests still require actual execution.

## First-revision source CAS limit

Once a subject correction has been independently approved, the teacher-facing correction-source read and the signed request writer return an explicit `already-revised` outcome rather than attempting to reuse the frozen original version. This V1 deliberately fails closed on repeat corrections rather than silently writing against stale original marks. An immutable next-source-version protocol is required before multi-revision corrections can be enabled. Native negative assertion authored, not executed.

## HTTP conflict responses for new correction lifecycle

Updated the existing HTTP reason mapping to return a bounded 409 conflict for not-released, already-revised, duplicate-pending, no-change, grade-policy/score and frozen GPA-allocation failures. Previously those database rejection reasons fell through to a 503 transient error; the browser retained the same idempotency retry key and could block subsequent corrected requests. Bengali form messages now explain the invalid allocation/score reason. This is source-only pending HTTP regression execution.

## BASIC-35 recovery receipt parity

Native PostgreSQL populated cold-restore verification now expects exactly **35 BASIC stream receipts**, including the newly declared BASIC-35 immutable correction decision. The same canonical manifest test now checks BASIC-35 presence, legacy/native partition counts and the explicit missing-receipt guard. This fixes source-level recovery test alignment only; cold restores have not been executed with this candidate.

## BASIC-35 approved evidence is non-null by construction

Hardened the correction-decision table CHECK against PostgreSQL three-valued NULL semantics. All approved revisions now explicitly require a non-null revised snapshot, component failures, GPA object, hash and revision sequence. A missing hash/GPA cannot satisfy a CHECK through UNKNOWN. Added PG constraint inspection fixture (not yet executed).

## Candidate QA

Isolated PG18 native fixture exercises signed exam selection/publication and old `basic_exam_marks.prepare`; canonical category/assessment/results; exact weighted scores; component-pass override; explicit absence vs unknown missing; over-max rejection; cross-tenant/student denial; append-only mapping; locked-period insert denial; and no new calculated snapshot/publication. Run the established native login/ACL/RLS gate, two cold restores, TypeScript + test/build gates and authenticated browser UAT before release.


## S05 isolated QA checkpoint — 2026-12-07

Ran on a distinct, clean PR #285 Git worktree with `npm ci` and a cached `postgres:18` Docker image; PostgreSQL had `--network none` and no published port. Verified targeted Vitest **23/23 PASS**, `npm run typecheck` **PASS**, full `npm run lint` **PASS**, and `SCHOOL_NATIVE_AUTH=1` `setup` E2E through BASIC-35 **PASS**. The signed synthetic acceptance includes unchanged original gradebook, release-plan/finalize, pending correction request, idempotency, rejection, independent approval, revision readback, revised GPA, and one-per-subject stale-source hold. Independent populated PostgreSQL 18 **two cold restores PASS**, with role, ACL/RLS and fingerprint parity. Corrected the discovered review SQL alias, decision SQL alias, variable ambiguity and SQL test fixture errors; result is from isolated test data only. Real school browser UAT, broader site integration and Production admission are **not asserted**; no Main merge or deployment in this checkpoint.


## Chromium report-card print QA — 2026-12-07

The existing print fixture was not discovered by default Vitest because its filename ended in `.browser.tsx` rather than `.test.tsx`. Added `print-render.browser.test.tsx` test entry and updated the one-command verifier. In a real headless Chromium environment, **8/8 print tests PASS**, including original and approved-revised Component Report Cards: correct school branding, A4 single-page PDF, separate original/revised hashes, updated Written score, and exclusion of private draft controls. Evidence is synthetic browser rendering, not production-user session UAT.
