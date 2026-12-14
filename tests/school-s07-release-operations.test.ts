import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  denialApprovalBytes,
  validateDenial,
  denialSql,
  reconciliationSql,
  reconciliationVariables,
  statusSql,
} from '../scripts/operate-school-s07.mjs';
import { pinnedBundle } from '../scripts/release-school-s07.mjs';

const tenant = randomUUID();
const project = 'fzwvenbipiaqgexkpuhb';
const now = Date.parse('2026-12-14T00:00:00.000Z');
const encode = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const sha = (v: Uint8Array) => createHash('sha256').update(v).digest('hex');
const keys = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];
function fixture() {
  const sessions = ['operator', 'reviewer'].map((role) => ({
    role,
    accountId: randomUUID(),
    sessionId: randomUUID(),
  }));
  const trust = encode({
    schemaVersion: 1,
    projectRef: project,
    tenantId: tenant,
    signers: sessions.map((s, i) => ({
      role: s.role,
      accountId: s.accountId,
      publicKeyPem: keys[i].publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      validFrom: '2026-12-13T00:00:00.000Z',
      validUntil: '2026-12-15T00:00:00.000Z',
    })),
  });
  const review = {
    schemaVersion: 1,
    purpose: 'school-s07-denial-only-v1',
    projectRef: project,
    tenantId: tenant,
    releaseCommit: 'a'.repeat(40),
    bundleSha256: pinnedBundle().bundleSha256,
    trustSha256: sha(trust),
    reviewId: randomUUID(),
    issuedAt: '2026-12-13T23:55:00.000Z',
    expiresAt: '2026-12-14T00:05:00.000Z',
    previousEventToken: 's07-review:' + randomUUID(),
    reason: 'Authorized incident containment',
    operatorSessionId: sessions[0].sessionId,
    reviewerSessionId: sessions[1].sessionId,
    decision: 'deny',
    approvals: sessions.map((s) => ({ role: s.role, accountId: s.accountId, signature: '' })),
  };
  const expected = {
    tenantId: tenant,
    releaseCommit: review.releaseCommit,
    trustSha256: sha(trust),
    nowMs: now,
    sessions,
  };
  function reseal() {
    for (const [i, a] of review.approvals.entries())
      a.signature = sign(
        null,
        denialApprovalBytes(review, a.role, a.accountId),
        keys[i].privateKey,
      ).toString('base64');
  }
  reseal();
  return {
    review,
    expected,
    reseal,
    verify: () => validateDenial(encode(review), trust, expected),
  };
}
describe('S07 controlled denial and receipt reconciliation', () => {
  it('binds denial to the previous event and independent identities', () => {
    const f = fixture();
    const out = f.verify();
    expect(out).toMatchObject({
      tenant,
      previous_event: f.review.previousEventToken,
      review_id: f.review.reviewId,
      operator_session: f.review.operatorSessionId,
    });
    expect(out.reason).toContain('Authorized incident containment');
    expect(denialSql()).toContain('S07_DENIAL_STALE_OR_REPLAY');
    expect(denialSql()).not.toContain('INSERT INTO platform.s07_verified_review');
  });
  it('rejects a signed allow disguised as denial', () => {
    const f = fixture();
    f.review.decision = 'allow';
    f.reseal();
    expect(() => f.verify()).toThrow('Invalid denial scope');
  });
  it('rejects mutation of previous decision, reason or tenant after signature', () => {
    const f = fixture();
    f.review.previousEventToken = 's07-review:' + randomUUID();
    expect(() => f.verify()).toThrow('Denial signature invalid');
    const g = fixture();
    g.review.reason = 'Different incident containment';
    expect(() => g.verify()).toThrow('Denial signature invalid');
    const h = fixture();
    h.review.tenantId = randomUUID();
    expect(() => h.verify()).toThrow('Invalid denial scope');
  });
  it('rejects expired or overly long approval and reused signature', () => {
    const f = fixture();
    f.expected.nowMs = Date.parse(f.review.expiresAt);
    expect(() => f.verify()).toThrow('Denial approval expired or invalid');
    const g = fixture();
    g.review.expiresAt = '2026-12-14T01:00:00.000Z';
    g.reseal();
    expect(() => g.verify()).toThrow('Denial approval expired or invalid');
    const h = fixture();
    h.review.approvals[0].signature = h.review.approvals[1].signature;
    expect(() => h.verify()).toThrow('Denial signature invalid');
  });
  it('rejects wrong current session and unpinned trust', () => {
    const f = fixture();
    f.expected.sessions[0].sessionId = randomUUID();
    expect(() => f.verify()).toThrow('Invalid denial signer/session');
    const g = fixture();
    g.expected.trustSha256 = '0'.repeat(64);
    expect(() => g.verify()).toThrow('Independent activation trust pin required');
  });
  it('uses read-only tenant-scoped reconciliation with explicit current admission', () => {
    expect(statusSql()).toContain('READ ONLY');
    expect(reconciliationSql()).toContain('READ ONLY');
    expect(reconciliationSql()).toContain('REVIEW_EVENT_MISMATCH');
    expect(reconciliationSql()).toContain('SCHEMA_NOT_APPLIED');
    expect(reconciliationSql()).toContain('currentlyAdmitted');
    expect(() => reconciliationVariables(tenant, 'not-a-uuid')).toThrow();
    const id = randomUUID();
    expect(reconciliationVariables(tenant, id)).toEqual({ tenant, review_id: id });
  });
});
