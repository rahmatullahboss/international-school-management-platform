# S07 single-original-owner release — owner decision, 14 December 2026

The owner has explicitly chosen single-person approval for this owner-operated School installation. A second account or independent human reviewer is not required for this release mode. Do not create another account, reuse one signature as two signatures, or grant release authority to ordinary school administrators. This mode is separate from the earlier optional two-person controller.

## Authority and workflow

The single owner is the original native school owner, identified by the canonical owner-enrollment event, active account, matching tenant and campus binding, admin role, and current native AAL2 session. This is not ordinary role-based Admin access. The existing general login/MFA policy is unchanged; the sensitive release itself requires the owner's authenticated step-up and one Ed25519 signature. The trust anchor belongs to this one real owner and is pinned in the authorized local release environment. Chat approval records the policy choice, not a cryptographic signature or a production login.

The new SQL extension preserves the original six source pins and adds a distinct immutable owner review ledger. A single-owner release event has the real owner's account ID, a NULL reviewer, an explicit owner-event namespace and a matching verified review. No reviewer is fabricated. Existing two-person review evidence stays immutable. The owner-only consume function has no application-runtime grant; the usual staff permissions are unchanged. The function binds the reviewed schema receipt to the same owner and tenant, rechecks the live session, serializes on the canonical release lock, rejects expired, duplicated, stale or cross-tenant requests, and confirms the latest decision. Disable is a new append-only denial, not deletion of existing financial history.

## Owner release commands

The new controller is `scripts/owner-school-s07.mjs`. Use the clean exact reviewed checkout and the authorized, verified-TLS `SCHOOL_PRODUCTION_DATABASE_URL` locally. Do not paste passwords, database URLs, private signing keys, session cookies or MFA codes into chat or commit them.

Configure the actual School tenant and original owner account UUID with `SCHOOL_S07_TENANT_ID` and `SCHOOL_S07_OWNER_ACCOUNT_ID`. The owner's public trust registry is a JSON object with these exact fields: schemaVersion (1), purpose ("school-s07-original-owner-release-v1"), projectRef ("fzwvenbipiaqgexkpuhb"), tenantId, ownerAccountId, publicKeyPem (Ed25519 SPKI public key), validFrom and validUntil (canonical UTC milliseconds). Pin its exact SHA-256 independently as `SCHOOL_S07_OWNER_TRUST_SHA256`. The private key remains with the owner. The controller does not enroll keys, alter accounts or generate real approval signatures.

```sh
node scripts/owner-school-s07.mjs --plan
node scripts/owner-school-s07.mjs --inspect
```

Inspect the exact source bundle, owner session and current baseline. If schema is not applied, review actual recovery evidence or the owner's documented accepted recovery risk under the existing pilot policy. Pin the reviewed baseline digest in `SCHOOL_S07_BASELINE_SHA256`.

```sh
node scripts/owner-school-s07.mjs --prepare schema-only TRUST.json NEW_PRIVATE_DIRECTORY RECOVERY_EVIDENCE
```

The controller writes an unsigned review.json and the canonical payload.bin outside the source checkout. The owner reviews the scope and signs payload.bin with their own local Ed25519 key. For example, use OpenSSL pkeyutl with the owner's locally held key, input payload.bin and output a detached signature; encode the signature as canonical Base64 and set only the signature field in review.json. No second signature is needed. The review expires within 15 minutes and is bound to the current owner session.

With separate explicit `SCHOOL_S07_SCHEMA_WRITE=AUTHORIZED`:

```sh
node scripts/owner-school-s07.mjs --apply REVIEW.json TRUST.json RECOVERY_EVIDENCE
```

This commits the seven pinned sources atomically, checks unchanged financial evidence and writes the owner-specific schema receipt. No tenant is enabled by schema application alone.

To enable recurring billing, the same owner makes a separately scoped allow decision, not a second-person approval:

```sh
node scripts/owner-school-s07.mjs --prepare allow TRUST.json NEW_PRIVATE_DIRECTORY
node scripts/owner-school-s07.mjs --decide REVIEW.json TRUST.json
```

Sign the generated allow payload before the second command and configure `SCHOOL_S07_OWNER_DECISION_WRITE=AUTHORIZED`. To stop recurring billing, use the same procedure with deny instead of allow. Both decisions bind the last event token to prevent stale decisions. On uncertain results, reconcile the immutable record before retrying:

```sh
node scripts/owner-school-s07.mjs --reconcile REVIEW_UUID
```

The earlier two-person CLI remains separate for schools whose owners prefer it. It is not a prerequisite for this installation's single-owner mode. Deployment and real authenticated production UAT follow actual schema and activation decisions.

## Acceptance

- Seven new unit tests; 54/54 S07 focused tests overall, targeted lint and typecheck PASS.
- Full isolated S07 setup exited zero on PostgreSQL 17 and 18. The original pre-S07 fixture does not contain native identity migrations; the dedicated disposable clone applies the existing AUTH-09–13 sources first, without changing the source fixture or live database.
- Actual native SQL owner enrollment and MFA-enabled native session registration using synthetic credentials, one real Ed25519 fixture signature per action, schema-only commit with zero activation events, owner allow/deny commits, same-tenant native AAL2 Admin without owner provenance rejected, cross-tenant/wrong identity, AAL1, forged owner events, duplicate/stale review, immutable ledger and revoked session guards PASS.
- Existing two-person S07 tests and normal financial/recovery suites remain passing. The dedicated owner clone is dropped after acceptance; the existing S07 double cold restores concern the baseline and earlier committed review fixtures, not a separately restored single-owner ledger.
- The source bundle is pinned. Record exact candidate full CI and merge evidence separately in its pull request.

No production accounts, credentials, session data, trust registry, schema or release events were created. Production remains PG17, with PG18 compatibility. Actual release still requires the owner's real authenticated approval and authorized local release connection; a second person is no longer required.
