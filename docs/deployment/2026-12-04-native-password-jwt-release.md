# School V1 — Native Password + JWT is the only production sign-in

**Owner decision:** 2026-12-04. External OIDC, enterprise SSO and third-party identity-provider credentials are **not required** for the School Management Basic V1 release. Keep the sign-in experience minimal: email, password, and an authenticator code only when MFA is enabled.

## Reuse the implemented identity system

- Owner: creates school account, verifies mailbox and chooses a password.
- Staff: gets an authorized invitation, verifies mailbox and chooses a password (or links an existing verified native account).
- Passwords are processed with existing salted **scrypt** verification (`N=32768,r=8,p=3`), never stored or inserted into JWT claims.
- Successful native login issues an **HS256 signed JWT** carried only in an **HttpOnly, Secure, SameSite=Lax** cookie. The database-backed browser session registry and live IAM membership/permission checks are the authorization source of truth; claims alone do not grant access. The application supports session revocation on role or password changes and on logout.
- Password reset uses the verified email flow. MFA is optional for ordinary sign-in, but sensitive operations still require enforced AAL2/approved step-up where the canonical authorization model requires it.
- The production UI checks `/auth/v1/native/readiness` and renders `/auth/v1/native/login`. It must **not** redirect users to OIDC as a fallback. If native login is unavailable, fail closed with a user-friendly retry path.
- With production `AUTH_NATIVE_ENABLED=true`, the old `/auth/v1/login` and `/auth/v1/callback` OIDC routes return **410**, even if external provider credentials are configured. Non-production legacy compatibility is not a release dependency.
- **Do not** invent a second JWT scheme, send credentials in JWTs, store session JWTs in browser localStorage, or use user-controlled claims in authorization. Review token expiration and revocation in deployed acceptance.

## Activation contract and required proof

The production evidence gate is `nativePasswordJwtAuth` instead of `realExternalOidc`. An external provider's metadata, authorization endpoint, JWKS, client ID or client secret is not needed for Basic V1. The existing contract still requires genuine independent evidence, including:
- Actual mailbox-confirmed owner sign-up, password setup and login to the correct school workspace.
- Authorized invited staff password setup/login, permitted routes and denied routes; wrong-school/other-tenant access rejected.
- MFA/AAL2 where required, incorrect credentials rejected, rate limits enforced, logout and password/role change revoke old sessions, JWT signature and expiry tampering rejected, secret values not exposed.
- Runtime credential/permission controls, **Management V1** authenticated E2E and independent Teacher/Guardian/Student unauthorized-management-access denial, monitored operations, owner UAT and **separate** authorized security approval. See the [current Management V2 release contract](../execution/59-basic-v1-management-production-activation-contract-v2.md).
- Existing owner-approved no-backup risk waiver is retained only for `backupRestoreRollback`. It does not establish a real rollback or waive other release gates.

The committed `config/production/activation-evidence.template.json` stays `productionAuthorized=false`. Real evidence must be verified externally against the exact merge/release SHA; no placeholders and no copied user passwords or JWTs in reports.

## Execution order

1. Source review, CI, isolated PostgreSQL signed HTTP and JWT security tests.
2. Read-only actual Supabase migration ledger and preflight, verify no partial AUTH-14–18 apply.
3. Authorized independent security, operations and Owner/Staff acceptance with real named approvers and signed receipts. Do not fabricate these from synthetic tests.
4. When all release requirements pass: controlled AUTH-14→18 migration in canonical order and post-migration tenant/role/session checks, then exact API/Web release with version receipts and smoke tests.
5. Never claim Production deploy succeeded based on a Worker dry-run, transport readiness probe or GitHub merge.

Owner explicitly declined manual backup and accepted potential permanent data loss on the Supabase Free plan; this choice is separately documented. No extra manual backup should be requested again.

References: `docs/deployment/basic-v1-pilot-readiness.md`, `docs/execution/58-production-activation-evidence-contract-v1.md`, [release tracker #227](https://github.com/rahmatullahboss/international-school-management-platform/issues/227).
