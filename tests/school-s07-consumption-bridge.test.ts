import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  s07AttestationBytes,
  s07ProposalDigest,
} from '../scripts/validate-s07-release-attestation.mjs';
import { prepareS07VerifiedConsumption } from '../scripts/prepare-s07-verified-consumption.mjs';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const tenant = 'a1700000-0000-4000-8000-000000000001';
const project = 'fzwvenbipiaqgexkpuhb';
const keys = [generateKeyPairSync('ed25519'), generateKeyPairSync('ed25519')];

function fixture() {
  const sessions = [
    {
      role: 'operator',
      accountId: 'a1700000-0000-4000-8000-000000000004',
      sessionId: 'a1700000-0000-4000-8000-000000000022',
    },
    {
      role: 'reviewer',
      accountId: 'a1700000-0000-4000-8000-000000000014',
      sessionId: 'a1700000-0000-4000-8000-000000000024',
    },
  ];
  const review = {
    schemaVersion: 1,
    purpose: 'school-s07-recurring-fee-release-review-v1',
    projectRef: project,
    tenantId: tenant,
    releaseCommit: 'a'.repeat(40),
    proposalSha256: s07ProposalDigest().proposalSha256,
    evidenceSha256: '',
    trustSha256: '',
    reviewId: 'a1700000-0000-4000-8000-000000000034',
    issuedAt: '2026-12-13T04:00:00.000Z',
    expiresAt: '2026-12-13T10:00:00.000Z',
    decision: 'allow',
    approvals: sessions.map((s) => ({ role: s.role, accountId: s.accountId, signature: '' })),
  };
  const evidence = {
    schemaVersion: 1,
    purpose: 'school-s07-consumption-evidence-v1',
    projectRef: project,
    tenantId: tenant,
    releaseCommit: review.releaseCommit,
    reviewId: review.reviewId,
    consumptionSha256: '860c05feed7f51600570fd0c3d2baef6474dbd6d3e8296096d3a7dd178ebe641',
    sessions: sessions.map((s) => ({ ...s })),
  };
  const trust = {
    schemaVersion: 1,
    projectRef: project,
    tenantId: tenant,
    signers: sessions.map((s, i) => ({
      role: s.role,
      accountId: s.accountId,
      publicKeyPem: keys[i].publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      validFrom: '2026-12-12T00:00:00.000Z',
      validUntil: '2026-12-14T00:00:00.000Z',
    })),
  };
  const trustBytes = encode(trust);
  const expected = {
    tenantId: tenant,
    releaseCommit: review.releaseCommit,
    proposalSha256: review.proposalSha256,
    evidenceSha256: '',
    trustSha256: sha(trustBytes),
    nowMs: Date.parse('2026-12-13T05:00:00.000Z'),
    sessions: sessions.map((s) => ({ ...s })),
  };
  function reseal() {
    expected.evidenceSha256 = sha(encode(evidence));
    review.evidenceSha256 = expected.evidenceSha256;
    review.trustSha256 = expected.trustSha256;
    for (const [i, a] of review.approvals.entries()) {
      a.signature = sign(
        null,
        s07AttestationBytes(review, a.role, a.accountId),
        keys[i].privateKey,
      ).toString('base64');
    }
  }
  reseal();
  const prepare = (bytes = encode(review)) =>
    prepareS07VerifiedConsumption(bytes, trustBytes, encode(evidence), expected);
  return { review, evidence, expected, reseal, prepare };
}

describe('S07 verified consumption bridge', () => {
  it('binds both signatures, independently authenticated sessions, exact evidence and source', () => {
    const f = fixture();
    const result = f.prepare();
    expect(result.status).toBe('VERIFIED_CONSUMPTION_ARGUMENTS');
    expect(result.productionAuthorized).toBe(false);
    expect(result.applied).toBe(false);
    expect(result.args.slice(0, 6)).toEqual([
      f.review.reviewId,
      tenant,
      f.expected.sessions[0].accountId,
      f.expected.sessions[1].accountId,
      f.expected.sessions[0].sessionId,
      f.expected.sessions[1].sessionId,
    ]);
    expect(result.args[10]).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.isFrozen(result.args)).toBe(true);
  });
  it('does not permit a different session for the same authenticated account', () => {
    const f = fixture();
    f.expected.sessions[0].sessionId = 'a1700000-0000-4000-8000-000000000099';
    expect(() => f.prepare()).toThrow('Authenticated session does not match signed evidence');
  });
  it('rejects signed session evidence for an account other than its signer', () => {
    const f = fixture();
    f.evidence.sessions[0].accountId = f.evidence.sessions[1].accountId;
    f.reseal();
    expect(() => f.prepare()).toThrow('Authenticated session does not match signed evidence');
  });
  it('rejects unsigned evidence substitutions', () => {
    const f = fixture();
    f.evidence.sessions[0].sessionId = 'a1700000-0000-4000-8000-000000000099';
    expect(() => f.prepare()).toThrow('Evidence bytes mismatch');
  });
  it('rejects different consumption source even with fresh signatures', () => {
    const f = fixture();
    f.evidence.consumptionSha256 = '0'.repeat(64);
    f.reseal();
    expect(() => f.prepare()).toThrow('Invalid scoped consumption evidence');
  });
  it('rejects substituted proposal or evidence review identity', () => {
    const f = fixture();
    f.expected.proposalSha256 = '0'.repeat(64);
    expect(() => f.prepare()).toThrow('Reviewed proposal source drift');
    const g = fixture();
    g.evidence.reviewId = 'a1700000-0000-4000-8000-000000000099';
    g.reseal();
    expect(() => g.prepare()).toThrow('Invalid scoped consumption evidence');
  });
  it('rejects tampered signatures and expired evidence', () => {
    const f = fixture();
    f.review.approvals[0].signature = f.review.approvals[1].signature;
    expect(() => f.prepare()).toThrow('Signature verification failed');
    const g = fixture();
    g.expected.nowMs = Date.parse(g.review.expiresAt);
    expect(() => g.prepare()).toThrow();
  });
  it('keeps a canonical packet digest across harmless JSON reformatting', () => {
    const f = fixture();
    const pretty = new TextEncoder().encode(JSON.stringify(f.review, null, 2));
    expect(f.prepare(pretty).args[10]).toBe(f.prepare().args[10]);
  });
  it('rejects malformed UTF-8 and oversized input', () => {
    const f = fixture();
    expect(() => f.prepare(new Uint8Array([255]))).toThrow();
    expect(() => f.prepare(new Uint8Array(65537))).toThrow('Invalid bounded evidence bytes');
  });
});
