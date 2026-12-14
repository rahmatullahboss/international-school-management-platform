import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  schemaApprovalBytes,
  validateSchemaApproval,
  schemaApplySql,
} from '../scripts/apply-school-s07.mjs';
import {
  activationTrust,
  selectActivationSessions,
  activationVariables,
} from '../scripts/activate-school-s07.mjs';
import { pinnedBundle } from '../scripts/release-school-s07.mjs';

const encode = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const sha = (v: Uint8Array) => createHash('sha256').update(v).digest('hex');
const project = 'fzwvenbipiaqgexkpuhb';
const purpose = 'school-s07-schema-only-release-v1';
const tenant = 'a1700000-0000-4000-8000-000000000001';
const now = Date.parse('2026-12-14T00:00:00.000Z');
const keys = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];

function fixture() {
  const signers = ['operator', 'reviewer'].map((role, i) => ({
    role,
    accountId:
      i === 0 ? 'a1700000-0000-4000-8000-000000000004' : 'a1700000-0000-4000-8000-000000000014',
    publicKeyPem: keys[i].publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    validFrom: '2026-12-13T00:00:00.000Z',
    validUntil: '2026-12-15T00:00:00.000Z',
  }));
  const trust = { schemaVersion: 1, purpose, projectRef: project, signers };
  const recovery = encode({ synthetic: true, checkpoint: 'disposable-qa' });
  const review = {
    schemaVersion: 1,
    purpose,
    projectRef: project,
    releaseCommit: 'a'.repeat(40),
    bundleSha256: pinnedBundle().bundleSha256,
    baselineSha256: 'b'.repeat(64),
    recoveryEvidenceSha256: sha(recovery),
    trustSha256: '',
    reviewId: 'a1700000-0000-4000-8000-000000000034',
    issuedAt: '2026-12-13T23:55:00.000Z',
    expiresAt: '2026-12-14T00:15:00.000Z',
    decision: 'schema-only',
    approvals: signers.map((s) => ({ role: s.role, accountId: s.accountId, signature: '' })),
  };
  const expected = {
    releaseCommit: review.releaseCommit,
    bundleSha256: review.bundleSha256,
    baselineSha256: review.baselineSha256,
    trustSha256: '',
    nowMs: now,
  };
  function reseal(sameKey = false) {
    expected.trustSha256 = sha(encode(trust));
    review.trustSha256 = expected.trustSha256;
    for (const [i, a] of review.approvals.entries())
      a.signature = sign(
        null,
        schemaApprovalBytes(review, a.role, a.accountId),
        keys[sameKey ? 0 : i].privateKey,
      ).toString('base64');
  }
  reseal();
  return {
    signers,
    trust,
    review,
    recovery,
    expected,
    reseal,
    verify: (evidence = recovery) =>
      validateSchemaApproval(encode(review), encode(trust), evidence, expected),
  };
}
describe('S07 schema-only production authorization', () => {
  it('binds independently signed scope, recovery evidence and exact reviewed baseline', () => {
    const f = fixture();
    const approval = f.verify();
    expect(approval).toMatchObject({
      reviewId: f.review.reviewId,
      bundleSha256: f.review.bundleSha256,
      baselineSha256: f.review.baselineSha256,
    });
    const sql = schemaApplySql(approval);
    expect(sql).toContain('S07_APPROVED_BASELINE_MISMATCH');
    expect(sql).toContain('S07_FINANCIAL_PARITY_OR_APPROVAL_EXPIRED');
    expect(sql).toContain('202612140001_S07-07_verified_review_consumption');
    expect(sql).not.toContain('SELECT platform.s07_consume_verified_review(');
  });
  it('rejects activation disguised as schema approval', () => {
    const f = fixture();
    f.review.decision = 'allow';
    f.reseal();
    expect(() => f.verify()).toThrow('Schema approval scope mismatch');
  });
  it('rejects tampered recovery evidence', () => {
    const f = fixture();
    expect(() => f.verify(encode({ synthetic: false }))).toThrow(
      'Recovery evidence digest mismatch',
    );
  });
  for (const field of ['releaseCommit', 'bundleSha256', 'baselineSha256', 'trustSha256'] as const) {
    it('rejects substituted independent ' + field, () => {
      const f = fixture();
      f.expected[field] = 'd'.repeat(f.expected[field].length);
      expect(() => f.verify()).toThrow();
    });
  }
  it('rejects expired reviews and invalid signatures', () => {
    const f = fixture();
    f.expected.nowMs = Date.parse(f.review.expiresAt);
    expect(() => f.verify()).toThrow('Schema approval expired or invalid');
    const g = fixture();
    g.review.approvals[0].signature = g.review.approvals[1].signature;
    expect(() => g.verify()).toThrow('Schema signature invalid');
  });
  it('rejects different accounts sharing one signing key', () => {
    const f = fixture();
    f.signers[1].publicKeyPem = f.signers[0].publicKeyPem;
    f.reseal(true);
    expect(() => f.verify()).toThrow('Schema signer independence required');
  });
});
describe('S07 production activation session boundary', () => {
  function context() {
    const f = fixture();
    const trust = encode({
      schemaVersion: 1,
      projectRef: project,
      tenantId: tenant,
      signers: f.signers,
    });
    const signers = activationTrust(trust, tenant, sha(trust), now);
    const sessions = f.signers.map((s, i) => ({
      role: s.role,
      accountId: s.accountId,
      sessionId:
        i === 0 ? 'a1700000-0000-4000-8000-000000000022' : 'a1700000-0000-4000-8000-000000000024',
      expiresAt: '2026-12-14T00:10:00.000Z',
    }));
    return { trust, signers, sessions };
  }
  it('binds exactly one currently eligible registry session to each distinct signer', () => {
    const f = context();
    const current = selectActivationSessions([{ sessions: f.sessions }], f.signers, now);
    expect(current.sessions).toEqual(
      f.sessions.map(({ role, accountId, sessionId }) => ({ role, accountId, sessionId })),
    );
    expect(current.expiresAt).toBe(Date.parse(f.sessions[0].expiresAt));
  });
  it('rejects unpinned trust, wrong tenant, missing or ambiguous active sessions', () => {
    const f = context();
    expect(() => activationTrust(f.trust, tenant, '0'.repeat(64), now)).toThrow();
    expect(() =>
      activationTrust(f.trust, 'a1700000-0000-4000-8000-000000000099', sha(f.trust), now),
    ).toThrow();
    expect(() =>
      selectActivationSessions([{ sessions: [f.sessions[0]] }], f.signers, now),
    ).toThrow();
    expect(() =>
      selectActivationSessions([{ sessions: [...f.sessions, f.sessions[0]] }], f.signers, now),
    ).toThrow();
  });
  it('rejects wrong signer, shared session and expired session', () => {
    const f = context();
    f.sessions[0].accountId = f.sessions[1].accountId;
    expect(() => selectActivationSessions([{ sessions: f.sessions }], f.signers, now)).toThrow();
    const g = context();
    g.sessions[0].sessionId = g.sessions[1].sessionId;
    expect(() => selectActivationSessions([{ sessions: g.sessions }], g.signers, now)).toThrow();
    const h = context();
    h.sessions[0].expiresAt = '2026-12-13T23:59:00.000Z';
    expect(() => selectActivationSessions([{ sessions: h.sessions }], h.signers, now)).toThrow();
  });
  it('rejects fabricated unverified consumption arguments', () => {
    expect(() => activationVariables({ status: 'NOT_VERIFIED', args: [] })).toThrow(
      'Verified activation arguments required',
    );
  });
});
