# School S05/S06 — Existing Owner MFA (AAL2) readiness

**Reviewed:** 2026-12-07 (Asia/Dhaka), connected School Management Production PostgreSQL 17.12. **No live authentication, schema mutation or private credential read performed.**

## Read-only actual state

The authorized Production connection returned **aggregate counts only** in an explicit `BEGIN TRANSACTION READ ONLY` with an 8-second timeout:

| Source observation | Count |
| --- | ---: |
| Active tenant | 1 |
| Native credential | 1 |
| Credential with MFA enabled | **0** |
| Credential without MFA | **1** |
| Active native AAL2 Admin | **0** |
| Pending owner enrollment | 0 |
| Pending staff invitation | 0 |

This does **not** mean the Owner has a bad password, a broken login, or no account. It means that calendar Publish/Amend and permission-management **AAL2** checks cannot yet be accepted via the existing native account. Do not assert a real Owner AAL2 UAT pass.

## Existing safe remediation, not a new authentication feature

An authenticated Owner opens **https://school.ozzyl.com/account-security**. The existing `/auth/v1/native/security` route uses a valid session, verified current password, sealed MFA secret and a matching six-digit time-based Authenticator code. On successful `iam.school_native_enable_mfa`, it atomically enables the credential and revokes existing browser sessions; the Owner signs in again with MFA. No password, JWT, enrollment secret, six-digit code or personal identity information should be pasted in chat or logs.

The existing isolated `tests/integration/verify-native-optional-mfa.sql` already checks AAL1 login/reset, verified MFA enrollment, old-session revocation, MFA bypass rejection and replay denial; the original privileged permission checks remain fail-closed. No new role, approval level or table grant is added.

## User experience improvement

- The Account Security screen now explains that ordinary password login can remain MFA-optional, while calendar publication/amendment and role/permission changes require AAL2.
- A signed Calendar read `permission-denied` gives a contextual link to Account Security for already-authorized Owners/Admins, instructs re-login, and explicitly says MFA does not grant a new role.
- A service outage does **not** suggest MFA is the fix. The calendar publishes nothing without signed readback and explicit confirmation.

Focused frontend regression **12/12 PASS**, TypeScript and changed-file lint PASS. Production Owner MFA activation and authenticated Owner/Staff UAT are **not done by engineering**; Owner must supply their own password and authenticator codes only in the website.

## Separate migration prerequisite

Current live S05 BASIC-29–35 and S06-01/02 receipts remain missing as separately verified by the source-pinned S05/S06 read-only preflights. Enabling MFA does not apply or authorize database migrations. The ordinary public website does not require a separate Cloudflare Access application; its native session, tenant isolation and AAL2 controls remain mandatory.
