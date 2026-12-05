import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateOwnerPilotAdmission } from '../scripts/validate-owner-pilot-admission.mjs';

type Receipt = {
  status: string;
  evidenceRef: string | null;
  evidenceSha256: string | null;
  verifiedAt: string | null;
  verifiedByRole: string | null;
};
type Pilot = {
  schemaVersion: number;
  contractId: string;
  environment: string;
  pilotAuthorized: boolean;
  productionAuthorized: boolean;
  releaseCommit: string | null;
  scope: { tenantId: string | null; accessMode: string; publicRollout: boolean };
  checkpoints: Record<string, Receipt>;
  noBackupRiskAcceptance: Receipt;
  postDeploy: { ownerUat: string; monitoringAndAlerts: string };
};

const rawTemplate: unknown = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../config/production/owner-pilot-admission.template.json', import.meta.url),
    ),
    'utf8',
  ),
);
const sha = 'a'.repeat(40);
const names = [
  'candidateIntegritySecurity',
  'tenantAndAudienceIsolation',
  'liveMigrationPreflight',
];

function verified(label: string, role: string): Receipt {
  return {
    status: 'verified',
    evidenceRef: 'evidence://pilot/checkpoints/' + label,
    evidenceSha256: createHash('sha256')
      .update('synthetic-' + label)
      .digest('hex'),
    verifiedAt: '2026-12-04T17:00:00Z',
    verifiedByRole: role,
  };
}
function admitted(): Pilot {
  const candidate = structuredClone(rawTemplate) as Pilot;
  candidate.pilotAuthorized = true;
  candidate.releaseCommit = sha;
  candidate.scope.tenantId = '2d6a8024-d4ce-4b53-858f-940af3dbb1f1';
  candidate.checkpoints.candidateIntegritySecurity = verified('candidate', 'engineering');
  candidate.checkpoints.tenantAndAudienceIsolation = verified('tenant-isolation', 'security');
  candidate.checkpoints.liveMigrationPreflight = verified('read-only-preflight', 'operations');
  candidate.noBackupRiskAcceptance = {
    ...verified('owner-risk', 'owner'),
    status: 'waived-by-owner',
    evidenceRef: 'evidence://release/waivers/backup/owner-risk-record',
  };
  return candidate;
}
function rejects(label: string, update: (candidate: Pilot) => void) {
  it('rejects ' + label, () => {
    const candidate = admitted();
    update(candidate);
    expect(() => validateOwnerPilotAdmission(candidate, { expectedCommit: sha })).toThrow();
  });
}

describe('Owner-led isolated pilot v1 evidence contract', () => {
  it('accepts the tracked pending template without authorizing a pilot', () => {
    expect(validateOwnerPilotAdmission(rawTemplate, { requireTemplate: true })).toBe(true);
  });
  it('accepts exact-source and isolated-tenant pilot engineering admission with Owner risk evidence', () => {
    const candidate = admitted();
    expect(validateOwnerPilotAdmission(candidate, { expectedCommit: sha })).toBe(true);
    expect(candidate.postDeploy.ownerUat).toBe('pending-owner-test');
    expect(candidate.productionAuthorized).toBe(false);
  });
  rejects('a missing independently pinned exact release SHA', (m) => {
    m.releaseCommit = null;
  });
  rejects('an expected SHA mismatch', (m) => {
    m.releaseCommit = 'b'.repeat(40);
  });
  it('rejects accepting an alleged pilot without the expected SHA passed by the operator', () => {
    expect(() => validateOwnerPilotAdmission(admitted())).toThrow();
  });
  rejects('missing enforceable tenant scope', (m) => {
    m.scope.tenantId = null;
  });
  rejects('a malformed tenant ID', (m) => {
    m.scope.tenantId = 'test-tenant';
  });
  rejects('public rollout', (m) => {
    m.scope.publicRollout = true;
  });
  rejects('an uncontrolled pilot access mode', (m) => {
    m.scope.accessMode = 'public';
  });
  rejects('general production authorization', (m) => {
    m.productionAuthorized = true;
  });
  rejects('the old Management V2 contract identity', (m) => {
    m.contractId = 'production-activation-evidence-management-v2';
  });
  rejects('new unreviewed metadata fields', (m) => {
    (m as Pilot & { randomExtra?: boolean }).randomExtra = true;
  });
  rejects('missing Security/tenant isolation proof', (m) => {
    m.checkpoints.tenantAndAudienceIsolation.status = 'pending-external';
    for (const key of ['evidenceRef', 'evidenceSha256', 'verifiedAt', 'verifiedByRole'] as const) {
      m.checkpoints.tenantAndAudienceIsolation[key] = null;
    }
  });
  rejects('an unauthorized tenant isolation verifier', (m) => {
    m.checkpoints.tenantAndAudienceIsolation.verifiedByRole = 'owner';
  });
  rejects('duplicate evidence URI across engineering checkpoints', (m) => {
    m.checkpoints.liveMigrationPreflight.evidenceRef =
      m.checkpoints.candidateIntegritySecurity.evidenceRef;
  });
  rejects('duplicate evidence digest for independent checks', (m) => {
    m.checkpoints.liveMigrationPreflight.evidenceSha256 =
      m.checkpoints.candidateIntegritySecurity.evidenceSha256;
  });
  rejects('missing signed owner no-backup risk evidence', (m) => {
    m.noBackupRiskAcceptance.status = 'pending-external';
    for (const key of ['evidenceRef', 'evidenceSha256', 'verifiedAt', 'verifiedByRole'] as const) {
      m.noBackupRiskAcceptance[key] = null;
    }
  });
  rejects('fake backup waiver verified by engineering', (m) => {
    m.noBackupRiskAcceptance.verifiedByRole = 'engineering';
  });
  rejects('unscoped owner backup-risk evidence', (m) => {
    m.noBackupRiskAcceptance.evidenceRef = 'evidence://pilot/checkpoints/backup';
  });
  rejects('unverified data in a pending checkpoint', (m) => {
    m.checkpoints.liveMigrationPreflight.status = 'pending-external';
  });
  rejects('a malformed SHA256 evidence digest', (m) => {
    m.checkpoints.candidateIntegritySecurity.evidenceSha256 = 'not-a-digest';
  });
  rejects('secret-bearing URL in evidence', (m) => {
    m.checkpoints.candidateIntegritySecurity.evidenceRef = 'https://example.com/secret';
  });
  rejects('declaring post-deploy Owner UAT completed before the actual pilot', (m) => {
    m.postDeploy.ownerUat = 'passed';
  });
  rejects('declaring post-deploy monitoring complete before the actual pilot', (m) => {
    m.postDeploy.monitoringAndAlerts = 'passed';
  });
  it('does not accept an authorized manifest as the committed template', () => {
    expect(() =>
      validateOwnerPilotAdmission(admitted(), { expectedCommit: sha, requireTemplate: true }),
    ).toThrow();
  });
  it('refuses an unauthorized unpinned manifest even when structurally valid', () => {
    const pending = structuredClone(rawTemplate);
    expect(validateOwnerPilotAdmission(pending)).toBe(true);
    expect((pending as Pilot).pilotAuthorized).toBe(false);
  });
  it('defines exactly three pre-pilot engineering checkpoints', () => {
    expect(Object.keys((rawTemplate as Pilot).checkpoints)).toEqual(names);
  });
});
