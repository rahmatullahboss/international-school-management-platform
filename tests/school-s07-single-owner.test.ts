import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ownerBundle,
  ownerApprovalBytes,
  validateOwnerReview,
  ownerSchemaSql,
  ownerDecisionSql,
  ownerReconcileSql,
} from '../scripts/owner-school-s07.mjs';

const encode = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const sha = (v: Uint8Array) => createHash('sha256').update(v).digest('hex');
const now = Date.parse('2026-12-14T00:00:00.000Z');
const key = generateKeyPairSync('ed25519');
const otherKey = generateKeyPairSync('ed25519');

function fixture(decision: 'schema-only' | 'allow' | 'deny' = 'allow') {
  const tenantId = randomUUID(),
    ownerAccountId = randomUUID(),
    ownerSessionId = randomUUID();
  const purpose = 'school-s07-original-owner-release-v1',
    projectRef = 'fzwvenbipiaqgexkpuhb';
  const trust = encode({
    schemaVersion: 1,
    purpose,
    projectRef,
    tenantId,
    ownerAccountId,
    publicKeyPem: key.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    validFrom: '2026-12-13T00:00:00.000Z',
    validUntil: '2026-12-15T00:00:00.000Z',
  });
  const recovery = decision === 'schema-only' ? encode({ synthetic: true }) : null;
  const review = {
    schemaVersion: 1,
    purpose,
    projectRef,
    tenantId,
    ownerAccountId,
    ownerSessionId,
    releaseCommit: 'a'.repeat(40),
    bundleSha256: ownerBundle().bundleSha256,
    trustSha256: sha(trust),
    reviewId: randomUUID(),
    issuedAt: '2026-12-13T23:55:00.000Z',
    expiresAt: '2026-12-14T00:05:00.000Z',
    decision,
    baselineSha256: decision === 'schema-only' ? 'b'.repeat(64) : null,
    recoverySha256: recovery ? sha(recovery) : null,
    previousEventToken: decision === 'deny' ? 's07-owner:' + randomUUID() : null,
    signature: '',
  };
  const expected = {
    tenantId,
    ownerAccountId,
    ownerSessionId,
    releaseCommit: review.releaseCommit,
    trustSha256: sha(trust),
    nowMs: now,
    decision,
    baselineSha256: review.baselineSha256,
  };
  function reseal() {
    review.signature = sign(null, ownerApprovalBytes(review), key.privateKey).toString('base64');
  }
  reseal();
  return {
    review,
    expected,
    trust,
    recovery,
    reseal,
    verify: (recoveryOverride: Uint8Array | null = recovery) =>
      validateOwnerReview(encode(review), trust, recoveryOverride, expected),
  };
}
describe('single-original-owner S07 policy', () => {
  it('accepts exactly one original-owner signature without a reviewer field', () => {
    const f = fixture();
    const result = f.verify();
    expect(result).toMatchObject({
      tenant: f.review.tenantId,
      owner: f.review.ownerAccountId,
      session: f.review.ownerSessionId,
      decision: 'allow',
    });
    expect(result).not.toHaveProperty('reviewer');
    expect(result).not.toHaveProperty('reviewer_session');
    expect(result.packet).toMatch(/^[a-f0-9]{64}$/);
  });
  it('binds schema-only authority to actual baseline and recovery bytes', () => {
    const f = fixture('schema-only');
    expect(f.verify()).toMatchObject({
      decision: 'schema-only',
      baseline: f.review.baselineSha256,
    });
    expect(() => f.verify(encode({ changed: true }))).toThrow(
      'Owner baseline/recovery evidence mismatch',
    );
    f.expected.baselineSha256 = 'c'.repeat(64);
    expect(() => f.verify()).toThrow('Owner baseline/recovery evidence mismatch');
  });
  it('rejects wrong owner, tenant or current authenticated session', () => {
    const f = fixture();
    f.expected.ownerAccountId = randomUUID();
    expect(() => f.verify()).toThrow();
    const g = fixture();
    g.expected.tenantId = randomUUID();
    expect(() => g.verify()).toThrow();
    const h = fixture();
    h.expected.ownerSessionId = randomUUID();
    expect(() => h.verify()).toThrow('Owner approval scope mismatch');
  });
  it('rejects substituted release commit, bundle and trust', () => {
    const f = fixture();
    f.expected.releaseCommit = 'b'.repeat(40);
    expect(() => f.verify()).toThrow('Owner approval scope mismatch');
    const g = fixture();
    g.review.bundleSha256 = 'd'.repeat(64);
    g.reseal();
    expect(() => g.verify()).toThrow('Owner approval scope mismatch');
    const h = fixture();
    h.expected.trustSha256 = '0'.repeat(64);
    expect(() => h.verify()).toThrow('Independent owner trust pin required');
  });
  it('rejects other signing keys, expired reviews and long-lived approvals', () => {
    const f = fixture();
    f.review.signature = sign(null, ownerApprovalBytes(f.review), otherKey.privateKey).toString(
      'base64',
    );
    expect(() => f.verify()).toThrow('Owner signature invalid');
    const g = fixture();
    g.expected.nowMs = Date.parse(g.review.expiresAt);
    expect(() => g.verify()).toThrow('Owner approval expired or invalid');
    const h = fixture();
    h.review.expiresAt = '2026-12-14T01:00:00.000Z';
    h.reseal();
    expect(() => h.verify()).toThrow('Owner approval expired or invalid');
  });
  it('binds allow and deny to separate decisions and exact prior event', () => {
    const f = fixture('deny');
    expect(f.verify()).toMatchObject({
      decision: 'deny',
      previous_event: f.review.previousEventToken,
    });
    f.review.previousEventToken = 's07-owner:' + randomUUID();
    expect(() => f.verify()).toThrow('Owner signature invalid');
    const g = fixture();
    g.expected.decision = 'deny';
    expect(() => g.verify()).toThrow('Owner approval scope mismatch');
  });
  it('preserves a distinct schema receipt and private owner decision with read-only reconciliation', () => {
    expect(ownerSchemaSql()).toContain('202612140002_S07-08_single_owner_release');
    expect(ownerSchemaSql()).toContain('S07_ORIGINAL_OWNER_REQUIRED');
    expect(ownerSchemaSql()).toContain('S07_OWNER_SCHEMA_POSTFLIGHT_FAILED');
    expect(ownerDecisionSql()).toContain('platform.s07_consume_owner_review');
    expect(ownerDecisionSql()).toContain('ROLLBACK;');
    expect(ownerReconcileSql()).toContain('READ ONLY');
  });
});
