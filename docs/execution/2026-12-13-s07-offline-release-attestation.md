# S07-06 — Independent offline release attestation

**Disposition:** QA-only offline review contract. No live activation, SQL migration, authenticated approver enrollment, or financial write.

S07-02 stores operator/reviewer identifiers supplied by a privileged operator. That ledger is not independent identity evidence. This source-only step introduces a separate Ed25519 verification contract before designing an admitted migration controller.

## Review scope

The verifier requires a clean exact Git checkout. Run:

```sh
node scripts/validate-s07-release-attestation.mjs --plan
```

The plan emits the Git commit, fixed School project reference and SHA-256 digest of the ordered five S07-01 through S07-05 candidate SQL files. The aggregate is SHA-256 of the UTF-8 JSON array of ordered `[path, sha256]` pairs. This fingerprints the actual candidate bytes; it is not itself independent approval of their content.

Keep the trust registry and review packet **outside Git**. The trusted registry is supplied from an independently authenticated, authorized custody process, never from the signed packet alone. It has exactly `schemaVersion: 1`, `projectRef`, `tenantId`, and `signers`. Two entries, one `operator` and one `reviewer`, each contain `role`, `accountId`, `publicKeyPem` (SPKI Ed25519 public key only), `validFrom` and `validUntil`. Both account UUIDs and canonical public-key fingerprints must differ.

The review packet contains exactly `schemaVersion: 1`, `purpose: "school-s07-recurring-fee-release-review-v1"`, `projectRef`, `tenantId`, `releaseCommit`, `proposalSha256`, `evidenceSha256`, `trustSha256`, `reviewId` (UUID), `issuedAt`, `expiresAt`, `decision: "allow"` and `approvals`. Each approval contains `role`, `accountId`, and canonical Base64 Ed25519 `signature`. Sign exactly the UTF-8 bytes produced by exported `s07AttestationBytes(review, role, accountId)` using a separately controlled private key. Timestamps are canonical UTC with milliseconds; reviews may last at most 24 hours and both keys must be trusted for the complete interval.

```sh
node scripts/validate-s07-release-attestation.mjs --verify \
  /secure/review.json /secure/trusted-signers.json \
  TENANT_UUID INDEPENDENT_TRUST_SHA256 INDEPENDENT_EVIDENCE_SHA256
```

The operator must obtain the expected tenant and both digests independently; do not copy them from the untrusted packet. The output intentionally contains only `SIGNATURES_VERIFIED_OFFLINE`, `productionAuthorized: false` and `applied: false`. No database connection or production credentials are used. There is no apply mode.

## Remaining release blockers

This verifies signatures against externally pinned keys, not the real-world identity, AAL2 enrollment, active role, current revocation, or custody of those keys. The evidence digest binds the review to an independently checked evidence bundle but does not independently inspect that bundle. The review ID is signed; replay consumption and revocation enforcement must be implemented atomically in a separately reviewed release controller. Do not create real signing keys or trust entries until independently authorized operators and their identities are established. Do not add these candidates to production manifests or synthesize approval events on the basis of this tool. Live target TLS, current history and recovery/owner-risk evidence, tenant-scoped signed admission, migration review, and real financial acceptance remain separate.
