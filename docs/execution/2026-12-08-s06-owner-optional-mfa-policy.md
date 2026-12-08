# S06: Original School Owner MFA-optional calendar permission

**Scope:** School Management S05/S06 source candidate, 2026-12-08. **Deployment:** not applied to Production.

## Product decision and intended behavior

The original, verified native School Owner may **opt out of MFA enrollment** and still publish or amend that Owner's **own single-campus School** instructional calendar. This is not a general AAL2 bypass:

- Native password login without an MFA envelope produces an **AAL1** browser session, never counterfeit AAL2.
- The canonical \`iam.evaluate_browser_permission(session,'school.basic.setup')\` already authorizes exactly the original native Owner's AAL1 exception. The predicate \`iam.is_native_school_owner_session\` requires original owner enrollment evidence, active unrevoked same-tenant membership/role binding, admin role, and a current native credential with MFA disabled.
- S06-01 and S06-02 previously added a second, contradictory hard-coded \`ctx.assurance_level='aal2'\` test. Their signed functions now defer to the existing permission evaluator; no permission, tenancy, role, function grant, direct table ACL or independent financial approver policy was changed.
- Other AAL1 Admins, Teachers, Staff, expired/revoked sessions and cross-school requests remain denied. Enrolled MFA accounts still need their second factor at login. Finance refund approval, role management, support access and other AAL2 functions stay unchanged and may still require MFA.
- Publication and amendment retain exact tenant/campus scope, immutable original/day snapshots, strict validation, idempotent command receipt, CAS/version conflict checks and audit journal.

## Exact source control

Changed migration candidates (neither applied to live Production):

| Stream | SHA-256 of SQL source |
| --- | --- |
| S06-01 | \`e3fadc42a96446f31fe89e58e54b97ecf4e459037512b7ed5eccbed055d0f76b\` |
| S06-02 | \`7289e80e1396ba5e7019713e3abcdc08b27533baf3dc784930cb597cbad39737\` |

The exact 13-step \`infra/database/school-s05-s06-release-manifest.json\` is updated. S05 BASIC-29–37C source remains unchanged. Do not copy a historic QA receipt or authorize Production until the updated manifest and clean reviewed release commit pass all admission gates. The S06 scope still requires completed/admitted S05 and separate S06 operator authorization.

## Verification

\`tests/integration/verify-s06-native-owner-optional-mfa.sql\` creates a fully synthetic original native Owner in a single rolled-back transaction, logs in without MFA, publishes a signed calendar, publishes a signed amendment, confirms signed readback and immutable version history, checks that a same-tenant non-native AAL1 Admin cannot list/history, and checks the owner does **not** gain unrelated AAL2 finance or role-management powers. No real school records are modified. Existing S06 tests cover AAL2 Admin workflows, other roles, peer/tenant access, malicious payloads, duplicate replay, version conflicts and snapshot immutability.

## Release admission

MFA enrollment is opt-in and **must not be listed as a prerequisite to ordinary login, S05/S06 schema migration or native Owner Calendar UAT**. Authenticated UAT still must verify at least one native Owner without MFA, an unprivileged staff denial, an independently approved sensitive workflow requiring AAL2, and tenant boundaries, using the exact deployed API/Web and migration source. This policy is not a waiver of production authorization, recovery-risk acceptance, restore evidence, TLS-verified operator credentials, postflight or application compatibility checks. No production deployment or Owner session was performed by this change.
