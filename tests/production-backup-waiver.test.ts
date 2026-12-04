import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateProductionActivationEvidence } from '../scripts/validate-production-activation-evidence.mjs';

type Evidence = {
  status: string;
  evidenceRef: string | null;
  evidenceSha256: string | null;
  verifiedAt: string | null;
  verifiedByRole: string | null;
};
type Candidate = {
  productionAuthorized: boolean;
  releaseCommit: string | null;
  gates: Record<string, Evidence>;
  authorizations: Record<string, Evidence>;
};
const original: unknown = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../config/production/activation-evidence.template.json', import.meta.url),
    ),
    'utf8',
  ),
);

function candidate(): Candidate {
  const copy = structuredClone(original) as Candidate;
  copy.productionAuthorized = true;
  copy.releaseCommit = 'a'.repeat(40);
  for (const [name, gate] of Object.entries(copy.gates)) {
    gate.status = 'verified';
    gate.evidenceRef = 'evidence://release/gates/' + name;
    gate.evidenceSha256 = createHash('sha256').update(name).digest('hex');
    gate.verifiedAt = '2026-12-04T06:00:00Z';
    gate.verifiedByRole = name === 'deferredPortalAccessDenial' ? 'security' : 'engineering';
  }
  for (const [name, approval] of Object.entries(copy.authorizations)) {
    approval.status = 'verified';
    approval.evidenceRef = 'evidence://release/authorizations/' + name;
    approval.evidenceSha256 = createHash('sha256').update(name).digest('hex');
    approval.verifiedAt = '2026-12-04T06:00:00Z';
    approval.verifiedByRole = name === 'ownerAuthorization' ? 'owner' : 'security';
  }
  return copy;
}

function waived() {
  const copy = candidate();
  copy.gates.backupRestoreRollback = {
    status: 'waived-by-owner',
    evidenceRef: 'evidence://release/waivers/backup/owner-risk',
    evidenceSha256: createHash('sha256').update('synthetic-owner-risk-acceptance').digest('hex'),
    verifiedAt: '2026-12-04T06:00:00Z',
    verifiedByRole: 'owner',
  };
  return copy;
}

describe('only backup recovery may be explicitly waived by the owner', () => {
  it('accepts an evidenced owner waiver, without weakening unrelated gates', () => {
    expect(validateProductionActivationEvidence(waived())).toBe(true);
  });

  it('rejects waiver without the owner role or a distinct waiver evidence reference', () => {
    const improperRole = waived();
    improperRole.gates.backupRestoreRollback.verifiedByRole = 'engineering';
    expect(() => validateProductionActivationEvidence(improperRole)).toThrow();
    const improperReference = waived();
    improperReference.gates.backupRestoreRollback.evidenceRef =
      'evidence://release/gates/backupRestoreRollback';
    expect(() => validateProductionActivationEvidence(improperReference)).toThrow();
  });

  it('rejects missing evidence and waived unrelated security requirements', () => {
    const noHash = waived();
    noHash.gates.backupRestoreRollback.evidenceSha256 = null;
    expect(() => validateProductionActivationEvidence(noHash)).toThrow();
    const waivedPrivacy = waived();
    waivedPrivacy.gates.securityPrivacyReview.status = 'waived-by-owner';
    expect(() => validateProductionActivationEvidence(waivedPrivacy)).toThrow();
  });

  it('requires owner and security authorization even if backup is waived', () => {
    const noSecurity = waived();
    noSecurity.authorizations.securityAuthorization.status = 'pending-external';
    noSecurity.authorizations.securityAuthorization.evidenceRef = null;
    noSecurity.authorizations.securityAuthorization.evidenceSha256 = null;
    noSecurity.authorizations.securityAuthorization.verifiedAt = null;
    noSecurity.authorizations.securityAuthorization.verifiedByRole = null;
    expect(() => validateProductionActivationEvidence(noSecurity)).toThrow();
    const noRehearsal = waived();
    noRehearsal.gates.controlledRecoveryRehearsal.status = 'pending-external';
    noRehearsal.gates.controlledRecoveryRehearsal.evidenceRef = null;
    noRehearsal.gates.controlledRecoveryRehearsal.evidenceSha256 = null;
    noRehearsal.gates.controlledRecoveryRehearsal.verifiedAt = null;
    noRehearsal.gates.controlledRecoveryRehearsal.verifiedByRole = null;
    expect(() => validateProductionActivationEvidence(noRehearsal)).toThrow();
  });

  it('requires the native password/JWT auth gate and rejects a legacy OIDC gate', () => {
    const originalCandidate = candidate();
    expect(originalCandidate.gates).toHaveProperty('nativePasswordJwtAuth');
    expect(originalCandidate.gates).not.toHaveProperty('realExternalOidc');
    const legacyCandidate = candidate();
    legacyCandidate.gates.realExternalOidc = legacyCandidate.gates.nativePasswordJwtAuth!;
    delete legacyCandidate.gates.nativePasswordJwtAuth;
    expect(() => validateProductionActivationEvidence(legacyCandidate)).toThrow();
  });

  it('does not allow waiver fields in the committed pending template', () => {
    expect(validateProductionActivationEvidence(original, { requireTemplate: true })).toBe(true);
    const modified = structuredClone(original) as Candidate;
    modified.gates.backupRestoreRollback = waived().gates.backupRestoreRollback;
    expect(() =>
      validateProductionActivationEvidence(modified, { requireTemplate: true }),
    ).toThrow();
  });
});
