import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateProductionActivationEvidence } from '../scripts/validate-production-activation-evidence.mjs';

interface EvidenceRecord {
  status: string;
  evidenceRef: string | null;
  evidenceSha256: string | null;
  verifiedAt: string | null;
  verifiedByRole: string | null;
}
interface Manifest {
  schemaVersion: number;
  contractId: string;
  productionAuthorized: boolean;
  releaseCommit: string | null;
  gates: Record<string, EvidenceRecord>;
  authorizations: Record<string, EvidenceRecord>;
}

const template = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL('../config/production/activation-evidence.template.json', import.meta.url),
    ),
    'utf8',
  ),
) as Manifest;

function syntheticEvidence(name: string, role: string): EvidenceRecord {
  return {
    status: 'verified',
    evidenceRef: 'evidence://synthetic/gates/' + name,
    evidenceSha256: createHash('sha256')
      .update('synthetic-gate:' + name)
      .digest('hex'),
    verifiedAt: '2026-12-04T12:00:00Z',
    verifiedByRole: role,
  };
}

function fullyVerifiedSynthetic(): Manifest {
  const manifest = structuredClone(template);
  manifest.productionAuthorized = true;
  manifest.releaseCommit = 'a'.repeat(40);
  for (const name of Object.keys(manifest.gates)) {
    manifest.gates[name] = syntheticEvidence(
      name,
      name === 'deferredPortalAccessDenial' || name === 'securityPrivacyReview'
        ? 'security'
        : 'engineering',
    );
  }
  manifest.authorizations.ownerAuthorization = syntheticEvidence('ownerAuthorization', 'owner');
  manifest.authorizations.securityAuthorization = syntheticEvidence(
    'securityAuthorization',
    'security',
  );
  return manifest;
}

describe('Basic V1 management-first production activation contract (synthetic evidence)', () => {
  it('requires the versioned contract and leaves the checked-in template unauthorized', () => {
    expect(template.schemaVersion).toBe(2);
    expect(template.contractId).toBe('production-activation-evidence-management-v2');
    expect(Object.keys(template.gates)).toHaveLength(13);
    expect(template.gates).toHaveProperty('deployedManagementV1E2e');
    expect(template.gates).toHaveProperty('deferredPortalAccessDenial');
    expect(template.gates).not.toHaveProperty('deployedSevenPersonaE2e');
    expect(template.productionAuthorized).toBe(false);
    expect(validateProductionActivationEvidence(template, { requireTemplate: true })).toBe(true);
  });

  it('accepts only the fully evidenced synthetic schema shape, never as actual external approval', () => {
    expect(validateProductionActivationEvidence(fullyVerifiedSynthetic())).toBe(true);
  });

  it('rejects a legacy seven-persona gate as a substitute for management E2E', () => {
    const manifest = fullyVerifiedSynthetic();
    manifest.gates.deployedSevenPersonaE2e = manifest.gates.deployedManagementV1E2e!;
    delete manifest.gates.deployedManagementV1E2e;
    expect(() => validateProductionActivationEvidence(manifest)).toThrow();
  });

  it('rejects v1 contract identity and schema so old signed manifests cannot silently authorize v2', () => {
    const legacyId = fullyVerifiedSynthetic();
    legacyId.contractId = 'production-activation-evidence-v1';
    expect(() => validateProductionActivationEvidence(legacyId)).toThrow();
    const legacySchema = fullyVerifiedSynthetic();
    legacySchema.schemaVersion = 1;
    expect(() => validateProductionActivationEvidence(legacySchema)).toThrow();
  });

  it('rejects missing or pending management E2E and deferred-portal denial evidence', () => {
    for (const name of ['deployedManagementV1E2e', 'deferredPortalAccessDenial']) {
      const missing = fullyVerifiedSynthetic();
      delete missing.gates[name];
      expect(() => validateProductionActivationEvidence(missing)).toThrow();
      const pending = fullyVerifiedSynthetic();
      pending.gates[name] = structuredClone(template.gates[name]!);
      expect(() => validateProductionActivationEvidence(pending)).toThrow();
    }
  });

  it('requires independent security verification for deferred portal access denial', () => {
    const engineeringOnly = fullyVerifiedSynthetic();
    engineeringOnly.gates.deferredPortalAccessDenial!.verifiedByRole = 'engineering';
    expect(() => validateProductionActivationEvidence(engineeringOnly)).toThrow();
    const waived = fullyVerifiedSynthetic();
    waived.gates.deferredPortalAccessDenial!.status = 'waived-by-owner';
    expect(() => validateProductionActivationEvidence(waived)).toThrow();
  });

  it('requires distinct management and deferred-portal test evidence', () => {
    const sameRef = fullyVerifiedSynthetic();
    sameRef.gates.deferredPortalAccessDenial!.evidenceRef =
      sameRef.gates.deployedManagementV1E2e!.evidenceRef;
    expect(() => validateProductionActivationEvidence(sameRef)).toThrow();
    const sameDigest = fullyVerifiedSynthetic();
    sameDigest.gates.deferredPortalAccessDenial!.evidenceSha256 =
      sameDigest.gates.deployedManagementV1E2e!.evidenceSha256;
    expect(() => validateProductionActivationEvidence(sameDigest)).toThrow();
  });

  it('keeps unrelated security and real owner/security approvals mandatory', () => {
    const noPrivacy = fullyVerifiedSynthetic();
    noPrivacy.gates.securityPrivacyReview = structuredClone(template.gates.securityPrivacyReview!);
    expect(() => validateProductionActivationEvidence(noPrivacy)).toThrow();
    const noSecurity = fullyVerifiedSynthetic();
    noSecurity.authorizations.securityAuthorization = structuredClone(
      template.authorizations.securityAuthorization!,
    );
    expect(() => validateProductionActivationEvidence(noSecurity)).toThrow();
  });
});
