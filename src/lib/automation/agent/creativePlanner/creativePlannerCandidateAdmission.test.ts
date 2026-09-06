import { describe, expect, it } from 'vitest';
import type { CreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { admitCreativePlannerCandidatesV1 } from './creativePlannerCandidateAdmission';

const request: CreativePlanningRequestV1 = { version: 'creative-planning-request-v1', mode: 'initial', requestId: 'request-1', sessionId: 'session-1', source: { documentId: 'doc-1', revision: 0, generation: 1, resourceGeneration: 1, snapshotId: 'source-1' }, referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null, intentRevision: 0, sequence: 1, admissionDigest: 'admission-1', goal: 'A warm evening', allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 2, scope: 'whole-photo', images: [{ partId: 'image-1', role: 'current', candidateId: null, digest: 'image-digest', width: 100, height: 100 }] };
const reply = (candidates: readonly unknown[]) => ({ version: 'creative-candidates-v1', requestId: request.requestId, candidates });

describe('bounded candidate admission', () => {
  it('admits two structural strategies without claiming visual distinctness', () => {
    expect(admitCreativePlannerCandidatesV1(reply([{ templateId: 'temperature-v1', temperaturePermille: 180 }, { templateId: 'exposure-v1', exposureMilliEv: 300 }]), request).code).toBe('proposed');
  });
  it('does not sell two scalar strengths as two initial strategies', () => {
    expect(admitCreativePlannerCandidatesV1(reply([{ templateId: 'temperature-v1', temperaturePermille: 180 }, { templateId: 'temperature-v1', temperaturePermille: 300 }]), request)).toEqual({ code: 'refused', reason: 'insufficient-alternatives' });
  });
  it('allows one correction, retaining the canonical selected-reference binding', () => {
    const correction: CreativePlanningRequestV1 = { ...request, mode: 'correction', referenceCandidateId: 'reference-1', parentCandidateId: 'parent-1', maxCandidates: 1, images: [{ ...request.images[0]!, role: 'candidate', candidateId: 'parent-1' }] };
    expect(admitCreativePlannerCandidatesV1(reply([{ templateId: 'temperature-v1', temperaturePermille: 80 }]), correction).code).toBe('proposed');
  });
  it('rejects extra operation bags, stale replies, and catalog range violations', () => {
    for (const raw of [reply([{ templateId: 'temperature-v1', temperaturePermille: 3000 }]), { ...reply([{ templateId: 'temperature-v1', temperaturePermille: 180 }]), requestId: 'old-request' }, reply([{ templateId: 'temperature-v1', temperaturePermille: 180, operations: [] }])]) {
      expect(admitCreativePlannerCandidatesV1(raw, request)).toEqual({ code: 'refused', reason: 'invalid-response' });
    }
  });
});
