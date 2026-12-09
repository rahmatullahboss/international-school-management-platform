# S05 — Protect marks approval if the assurance policy drifts

**Scope:** source-only S05 pre-Production candidate, December 9, 2026. The live School Production database and Cloudflare Workers are not changed.

## Defect and required invariant

The original-native-Owner MFA-optional change in PR #345 introduced an intentionally narrow AAL1 branch for S05 component approvals. But the primary `marks.approve` branch also relied on the central permission evaluator returning `allowed=true` without independently requiring `ctx.assurance_level=aal2`. The normal `iam.permission.required_assurance` value is AAL2, so normal tests and configurations rejected other AAL1 Admins. In a misconfigured database or future migration that accidentally downgrades the generic `academics.marks.approve` requirement to AAL1, that branch could incorrectly admit a non-Owner.

BASIC-31 and BASIC-37C's public signed component command and BASIC-33 / BASIC-35 / BASIC-37C's private helpers now require **both** actual AAL2 on the resolved signed session and an allowed canonical role permission. Separately, the restricted original native Owner may use their actual AAL1 session only with valid original-enrollment/session evidence and `step-up-required` evidence from the canonical evaluator. There is no forged AAL2 status. Every assurance or permission response must evaluate to a definite true/false rather than leaking SQL three-valued NULL logic.

## Negative PostgreSQL verification

`tests/integration/verify-s05-marks-optional-mfa-assurance-drift.sql` is deliberately destructive **inside a rolled-back transaction in a disposable Docker PostgreSQL 17/18 fixture only**. It grants `marks.approve` to a synthetic AAL1 Admin and temporarily lowers `iam.permission.required_assurance` to AAL1. It proves that the generic permission evaluator returns `allowed=true` while the S05 signed component modes/correction, private finalize, published-result read and correction-decision helper still return `permission-denied`. The command is run after the genuine native Owner's S05 AAL1 fixture, which separately verifies that the permitted Owner path continues to function and that unrelated finance/role privilege elevation remains denied.

The release controller and 13-step immutable-order manifest remain source-pinned; only the SHA-256 values of the four changed unapplied SQL sources are updated. Existing S05 receipt counts, S06 source bytes, authenticated role identities and release authorization rules are unchanged.

**Release:** This QA is not a substitute for the real Owner's fully published result + correction acceptance. No live schema update is authorized by a green isolated test; signed Owner release-risk decision, target verification, controlled deployment and authentic Teacher/Approver/Guardian UAT remain separately required.
