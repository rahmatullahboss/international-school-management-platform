# S07-10 — Production schema and tenant-activation controller handoff

Status: guarded source implementation and dual-engine isolated acceptance. **Live release is not authorized or applied.** PG17 remains the production engine; PG18 is a compatibility target.

## Separation of authority

- `scripts/apply-school-s07.mjs` implements schema-only inspection and apply. The existing six SQL files remain exact source-pinned candidates until a real independent schema review approves their exact bytes and release commit. Schema apply is not billing activation.
- `scripts/activate-school-s07.mjs` implements a separate tenant-scoped preparation and activation controller. It derives currently eligible AAL2 sessions from the canonical database registry for the two independently trusted signer accounts, not from the submitted review packet. No application runtime grant, signing key, password, approver account or real approval is created by either controller.
- Both controllers require the clean reviewed checkout, exact School Production project and verified TLS connection. The existing privileged release-operator connection is required; the application runtime must never receive the release credential. Do not provide credentials, signing keys or session cookies in chat or commit them to Git.
- The external trust registry, actual human identities, approval custody and recovery evidence must be independently established by the authorized owner/release operator. A caller-supplied digest or synthetic QA key is not real identity or approval evidence.

## 1. Schema-only release

Read-only command (using the authorized local `SCHOOL_PRODUCTION_DATABASE_URL`, never a browser/runtime credential):

```sh
node scripts/apply-school-s07.mjs --inspect
```

The result pins the release commit, six-source bundle SHA-256 and catalog/history baseline SHA-256. The historical status must be BASELINE_REVIEWABLE_NOT_AUTHORIZED. The digest describes the reviewed catalog/history state, not a live backup certification. Independently review actual target recovery evidence, exact SQL sources and the inspection result.

The schema trust registry is JSON with exact fields `schemaVersion:1`, `purpose:"school-s07-schema-only-release-v1"`, `projectRef:"fzwvenbipiaqgexkpuhb"` and `signers`: two objects with `role` (operator/reviewer), `accountId`, public Ed25519 SPKI `publicKeyPem`, canonical UTC `validFrom` and `validUntil`. The review contains these exact top-level fields:

- schemaVersion, purpose, projectRef
- releaseCommit, bundleSha256, baselineSha256
- recoveryEvidenceSha256 (digest of independently reviewed recovery evidence bytes), trustSha256 (digest of the exact independently pinned trust registry bytes)
- reviewId, issuedAt, expiresAt (canonical UTC milliseconds, at most 24 hours)
- decision: schema-only
- approvals: two objects with role, accountId, signature

Each independent signer uses `schemaApprovalBytes(review, role, accountId)` from the schema controller to sign the exact review with their own Ed25519 key. Signatures are canonical Base64. Signing and verification are separate from actual identity enrollment/custody. The controller never generates real keys or signs on behalf of an approver.

After real approval and independent trust/baseline pins are established by the release operator, the authorized command is:

```sh
node scripts/apply-school-s07.mjs --apply REVIEW.json TRUST.json RECOVERY_EVIDENCE
```

Requires `SCHOOL_S07_SCHEMA_WRITE=AUTHORIZED`, `SCHOOL_S07_BASELINE_SHA256` and `SCHOOL_S07_SCHEMA_TRUST_SHA256`, supplied independently of the submitted packet. It rechecks the baseline in the write transaction under the release and financial-table locks, verifies unchanged invoice/payment/journal evidence, checks approval expiry again, and commits the six sources plus the S07-07 schema-only receipt. All tenants remain denied; zero activation events and zero release role grants are expected. Any SQL failure rolls the transaction back. On timeout or unknown result reconcile the durable receipt; do not automatically retry.

## 2. Tenant activation

After independently reviewed schema admission, authorize the real operator/reviewer identities and their existing scoped roles through the owner's authorized identity/permission workflow. Both must establish current AAL2 sessions; do not make MFA mandatory for ordinary Basic V1 login. The controller checks current registry, membership, permissions and actual distinct accounts. No raw session cookie is needed by the CLI.

With the independently enrolled tenant-scoped trust registry and locally configured `SCHOOL_S07_TENANT_ID` and `SCHOOL_S07_ACTIVATION_TRUST_SHA256`:

```sh
node scripts/activate-school-s07.mjs --prepare TRUST.json NEW_PRIVATE_DIRECTORY
```

The registry format follows S07-06 (schemaVersion, projectRef, tenantId, signers). Preparation requires the exact schema-only receipt for the reviewed release commit and bundle. It creates two protected local files outside the Git checkout: unsigned review.json and exact evidence.json. Each signer independently signs `s07AttestationBytes(review, role, accountId)` using the existing S07-06 contract; keep evidence.json unchanged. The release operator independently pins its exact digest and verifies real authorization/custody before consuming the review.

```sh
node scripts/activate-school-s07.mjs --activate REVIEW.json TRUST.json EVIDENCE.json
```

Requires separate `SCHOOL_S07_ACTIVATION_WRITE=AUTHORIZED` and `SCHOOL_S07_ACTIVATION_EVIDENCE_SHA256`. The controller resolves current eligible sessions again, verifies exact signed evidence with the S07-08 bridge, and invokes the private consumption function in a transaction. The database revalidates active sessions/permissions and rejects expired, revoked, duplicate or cross-scope reviews. A successful result identifies the consumed review, not API/Web deployment or completed live UAT. Deployment, actual financial acceptance and an authorized emergency-denial runbook remain distinct operational steps.

## Evidence and current production blocker

PG17 and PG18 full isolated S07 setup both exited zero with the new schema-only signed apply transaction and activation controller checks. The schema clone verifies stale baseline, expiry, atomic receipt, finance preservation and duplicate apply. A separate disposable activation clone verifies missing receipt rejection, actual database registry session discovery, signed activation commit, duplicate consumption and revoked-session rejection. The activation clone uses an explicitly synthetic schema receipt; the schema-apply clone separately exercises its actual signed creation. No test identity or approval is live. Existing signed HTTP 5/5 per engine (four unrelated opt-in skips), S07 concurrency, signed consumption and cold restores passed.

Focused controller/attestation tests: 41/41 PASS, including the 13 new tests for schema scope, trust/recovery/source/baseline mismatch, expiry, signature independence and activation session ambiguity. Full clean CI and final merge evidence are recorded in the pull request.

Fresh read-only Production query: PG17.12; 127 migration receipts; S07 receipts 0; currently active AAL2 accounts 0; S07 release permissions 0; verified review ledger absent. No live mutation, real approval, runtime rollout or live UAT was performed. The owner must provide actual independent approval/custody and the authorized release-operator credential in the approved local environment. The connector query does not certify the privileged CLI connection or a recovery checkpoint. Do not invent these inputs or silently weaken the approved release policy. A real PG17-to-PG18 managed-engine upgrade needs its own authorized copy rehearsal.
