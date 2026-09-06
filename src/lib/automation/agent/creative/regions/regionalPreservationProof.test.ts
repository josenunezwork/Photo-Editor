import { describe, expect, it } from 'vitest';
import type { CreativePreservationInputV1, CreativePreservationFrameV1, CreativeSourceStampV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativePreservationProofRegistryV1, evaluateCreativePreservationV1 } from './regionalPreservationProof';

function fixture(): CreativePreservationInputV1 {
  const source: CreativeSourceStampV1 = { documentId: 'doc', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'source' };
  const q = Uint8Array.from([255, 128, 0, 64]);
  const reference = Float32Array.from([.25,.25,.25,1,.25,.25,.25,1,.25,.25,.25,1,.25,.25,.25,1]);
  const revised = Float32Array.from([.5,.5,.5,1,.5,.5,.5,1,.5,.5,.5,1,.5,.5,.5,1]);
  const candidate = reference.slice();
  for (let y = 0; y < 2; y += 1) for (let x = 0; x < 2; x += 1) for (let c = 0; c < 3; c += 1) candidate[(y * 2 + x) * 4 + c] = .25 + q[(1 - y) * 2 + x]! / 255 * .25;
  const frame = (role: CreativePreservationFrameV1['role'], candidateId: string, recipeDigest: string, data: Float32Array): CreativePreservationFrameV1 => ({ role, candidateId, recipeDigest, source, rendererGeneration: 1, pixels: { version: 1, role: 'resource-color', width: 2, height: 2, origin: 'webgl-lower-left', storage: 'rgba16f-float32', data } });
  const maskDigest = reviewedSelectionAlpha8DigestV1(2, 2, q)!;
  return {
    reference: frame('reference', 'reference', 'reference-recipe', reference), parent: frame('parent', 'parent', 'parent-recipe', reference.slice()), revised: frame('revised', 'candidate', 'recipe', revised), candidate: frame('candidate', 'candidate', 'recipe', candidate),
    region: { binding: { acceptanceId: 'region', referenceCandidateId: 'reference', source, width: 2, height: 2, maskDigest, sourceGridMapping: 'identity-v1' }, approvedAlpha8: q, resourceGeneration: 1 },
    binding: { candidate: { sessionId: 'session', candidateId: 'candidate', parentCandidateId: 'parent', referenceCandidateId: 'reference', source, intentRevision: 1, sequence: 1 }, recipeDigest: 'recipe', referenceRecipeDigest: 'reference-recipe', referenceCandidateId: 'reference', parentCandidateId: 'parent', regionAcceptanceId: 'region', maskDigest, rendererGeneration: 1, proofDigest: 'not-a-proof' },
  };
}

describe('native creative preservation oracle', () => {
  it('maps upper-left masks to native rows and proves exact protected samples plus feather', () => {
    const result = evaluateCreativePreservationV1(fixture());
    expect(result.code).toBe('proven');
    expect(result.protectedSamples).toBe(4);
    expect(result.protectedMismatches).toBe(0);
    expect(result.maxFractionalError).toBeLessThan(2 ** -11);
  });
  it('gives protected samples zero tolerance and detects parent baseline drift', () => {
    const wrongCandidate = fixture();
    wrongCandidate.candidate.pixels.data[0] = .2500001;
    expect(evaluateCreativePreservationV1(wrongCandidate).code).toBe('failed');
    const wrongParent = fixture();
    wrongParent.parent.pixels.data[0] = .2500001;
    expect(evaluateCreativePreservationV1(wrongParent).code).toBe('failed');
  });
  it('rejects a doubled feather or a geographically inverted mask application', () => {
    const doubled = fixture();
    doubled.candidate.pixels.data[4] = .25 + (64 / 255) ** 2 * .25;
    expect(evaluateCreativePreservationV1(doubled).code).toBe('failed');
    const inverted = fixture();
    inverted.candidate.pixels.data[0] = .5;
    expect(evaluateCreativePreservationV1(inverted).code).toBe('failed');
  });
  it('calls missing/stale/malformed evidence unverifiable, never proven', () => {
    const input = fixture();
    expect(evaluateCreativePreservationV1({ ...input, candidate: { ...input.candidate, rendererGeneration: 2 } }).code).toBe('unverifiable');
    expect(evaluateCreativePreservationV1({ ...input, reference: { ...input.reference, recipeDigest: 'foreign' } }).code).toBe('unverifiable');
    expect(evaluateCreativePreservationV1({ ...input, region: { ...input.region, approvedAlpha8: new Uint8Array(4) } }).code).toBe('unverifiable');
    input.revised.pixels.data[3] = .5;
    expect(evaluateCreativePreservationV1(input).code).toBe('unverifiable');
  });
});

describe('preservation proof identity', () => {
  it('mints only from evidence and computes its own retained digest', () => {
    const registry = createCreativePreservationProofRegistryV1();
    const input = fixture();
    const handle = registry.provePreservation(input)!;
    expect(handle).not.toBeNull();
    const binding = registry.resolvePreservationProof(handle)!;
    expect(binding.proofDigest).not.toBe(input.binding.proofDigest);
    expect(registry.preservationProofIsCurrent(handle, binding)).toBe(true);
    expect(registry.resolvePreservationProof({ ...handle })).toBeNull();
    expect(registry.preservationProofIsCurrent(handle, { ...binding, candidate: { ...binding.candidate, sequence: 2 } })).toBe(false);
    expect(registry.preservationProofIsCurrent(handle, { ...binding, candidate: { ...binding.candidate, sessionId: 'new-session' } })).toBe(false);
    input.candidate.pixels.data[0] = .5;
    expect(registry.provePreservation(input)).toBeNull();
    expect(registry.resolvePreservationProof(handle)).toEqual(binding);
    registry.revokePreservationProof(handle);
    expect(registry.resolvePreservationProof(handle)).toBeNull();
    const next = registry.provePreservation(fixture())!;
    registry.clear();
    expect(registry.resolvePreservationProof(next)).toBeNull();
  });
});
