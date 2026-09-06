import { describe, expect, it } from 'vitest';
import type { CreativeTwoRegionCompositionInputV1, CreativeCompositionFrameV1, CreativeSourceStampV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativeTwoRegionCompositionRegistryV1, evaluateCreativeTwoRegionCompositionV1, creativeCompositionSampleBoundV1 } from './regionalCompositionProof';

function fixture(): CreativeTwoRegionCompositionInputV1 {
  const source: CreativeSourceStampV1 = { documentId: 'doc', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'source' };
  const q = Uint8Array.from([255, 128, 0, 64]);
  const reference = Float32Array.from([.25,.25,.25,1,.25,.25,.25,1,.25,.25,.25,1,.25,.25,.25,1]);
  const revised = Float32Array.from([.5,.5,.5,1,.5,.5,.5,1,.5,.5,.5,1,.5,.5,.5,1]);
  const candidate = reference.slice();
  for (let y = 0; y < 2; y += 1) for (let x = 0; x < 2; x += 1) for (let c = 0; c < 3; c += 1) candidate[(y * 2 + x) * 4 + c] = .25 + q[(1 - y) * 2 + x]! / 255 * .25;
  const frame = (role: CreativeCompositionFrameV1['role'], candidateId: string, recipeDigest: string, data: Float32Array): CreativeCompositionFrameV1 => ({ role, candidateId, recipeDigest, source, rendererGeneration: 1, pixels: { version: 1, role: 'resource-color', width: 2, height: 2, origin: 'webgl-lower-left', storage: 'rgba16f-float32', data } });
  const maskDigest = reviewedSelectionAlpha8DigestV1(2, 2, q)!;
  return {
    reference: frame('reference', 'reference', 'reference-recipe', reference), outside: frame('outside', 'candidate', 'outside-recipe', reference.slice()), inside: frame('inside', 'candidate', 'inside-recipe', revised), candidate: frame('candidate', 'candidate', 'recipe', candidate),
    region: { binding: { acceptanceId: 'region', referenceCandidateId: 'reference', source, width: 2, height: 2, maskDigest, sourceGridMapping: 'identity-v1' }, approvedAlpha8: q, resourceGeneration: 1 },
    binding: { candidate: { sessionId: 'session', candidateId: 'candidate', parentCandidateId: 'parent', referenceCandidateId: 'reference', source, intentRevision: 1, sequence: 1 }, recipeDigest: 'recipe', insideRecipeDigest: 'inside-recipe', outsideRecipeDigest: 'outside-recipe', referenceRecipeDigest: 'reference-recipe', referenceCandidateId: 'reference', parentCandidateId: 'parent', regionAcceptanceId: 'region', maskDigest, rendererGeneration: 1, proofDigest: 'not-a-proof' },
  };
}

describe('native two-region composition', () => {
  it('compares outside to the rendered outside branch, retaining original only as provenance', () => {
    const input = fixture();
    input.reference.pixels.data.fill(.125);
    for (let i = 3; i < 16; i += 4) input.reference.pixels.data[i] = 1;
    const result = evaluateCreativeTwoRegionCompositionV1(input);
    expect(result.code).toBe('proven');
    expect(result.comparedSamples).toBe(16);
    expect(result.outsideSamples).toBe(4);
    expect(result.outsideMismatches).toBe(0);
    expect(result.maxError).toBeLessThan(2 ** -11);
  });
  it('gives q=0 zero tolerance even when branches are HDR', () => {
    const input = fixture();
    input.candidate.pixels.data[0] = .2500001;
    expect(evaluateCreativeTwoRegionCompositionV1(input).code).toBe('failed');
  });
  it('derives single-ULP bounds from each branch binade with no global dark-pixel relaxation', () => {
    expect([.5,1,2,4,8,16].map(x => creativeCompositionSampleBoundV1(x, x, 'rgba16f-float32'))).toEqual([1,1,2,4,8,16].map(x => x * 2 ** -11));
    expect(creativeCompositionSampleBoundV1(3.69140625, 3.689453125, 'rgba16f-float32')).toBe(2 ** -9);
    expect(creativeCompositionSampleBoundV1(16, 0, 'rgba8')).toBe(1 / 255);
    const input = fixture();
    // Full support HDR red does not relax the unrelated dark feather green.
    input.inside.pixels.data[8] = 16;
    input.candidate.pixels.data[8] = 16;
    input.candidate.pixels.data[5] += .001;
    expect(evaluateCreativeTwoRegionCompositionV1(input).code).toBe('failed');
  });
  it('admits the observed full-step HDR framebuffer result under its own branch envelope', () => {
    const input = fixture();
    input.region.approvedAlpha8[3] = 4;
    const maskDigest = reviewedSelectionAlpha8DigestV1(2, 2, input.region.approvedAlpha8)!;
    const boundInput = { ...input, region: { ...input.region, binding: { ...input.region.binding, maskDigest } }, binding: { ...input.binding, maskDigest } };
    input.outside.pixels.data[4] = 3.69140625;
    input.inside.pixels.data[4] = 3.689453125;
    input.candidate.pixels.data[4] = 3.689453125;
    for (const channel of [5, 6]) input.candidate.pixels.data[channel] = .25 + 4 / 255 * .25;
    const result = evaluateCreativeTwoRegionCompositionV1(boundInput);
    expect(result.code).toBe('proven');
    expect(result.maxError).toBeCloseTo(.001922487745098067, 14);
    expect(result.bound).toBe(2 ** -9);
  });
  it('rejects nonfinite, out-of-catalog, alpha and dimension evidence', () => {
    for (const value of [NaN, Infinity, -.001, 16.01]) {
      const input = fixture(); input.inside.pixels.data[8] = value;
      expect(evaluateCreativeTwoRegionCompositionV1(input).code).toBe('unverifiable');
    }
    const alpha = fixture(); alpha.outside.pixels.data[3] = .5;
    expect(evaluateCreativeTwoRegionCompositionV1(alpha).code).toBe('unverifiable');
    const dimensions = fixture(); dimensions.inside.pixels.width = 1;
    expect(evaluateCreativeTwoRegionCompositionV1(dimensions).code).toBe('unverifiable');
  });
  it('rejects stale source, candidate, recipe, renderer, role and region bindings', () => {
    const input = fixture();
    for (const key of ['reference', 'outside', 'inside', 'candidate'] as const) {
      const original = input[key];
      for (const frame of [
        { ...original, source: { ...original.source, revision: 9 } },
        { ...original, candidateId: 'foreign' },
        { ...original, recipeDigest: 'foreign' },
        { ...original, rendererGeneration: 9 },
        { ...original, role: (key === 'inside' ? 'outside' : 'inside') as 'inside' | 'outside' },
      ]) expect(evaluateCreativeTwoRegionCompositionV1({ ...input, [key]: frame }).code).toBe('unverifiable');
    }
    input.region.approvedAlpha8[0] = 1;
    expect(evaluateCreativeTwoRegionCompositionV1(input).code).toBe('unverifiable');
  });
  it('detects geographic inversion and recursive feathering', () => {
    const input = fixture(); input.candidate.pixels.data[4] = .25 + (64 / 255) ** 2 * .25;
    expect(evaluateCreativeTwoRegionCompositionV1(input).code).toBe('failed');
    const inverted = fixture(); inverted.candidate.pixels.data[0] = .5;
    expect(evaluateCreativeTwoRegionCompositionV1(inverted).code).toBe('failed');
  });
});

describe('private composition proof lifecycle', () => {
  it('copies evidence, rejects forged handles and fences all advanced recipes plus source/session changes', () => {
    const registry = createCreativeTwoRegionCompositionRegistryV1();
    const input = fixture();
    const handle = registry.proveComposition(input)!;
    expect(handle).not.toBeNull();
    const binding = registry.resolveCompositionProof(handle)!;
    expect(binding.proofDigest).not.toBe(input.binding.proofDigest);
    expect(registry.compositionProofIsCurrent(handle, binding)).toBe(true);
    expect(registry.resolveCompositionProof({ ...handle })).toBeNull();
    for (const key of ['insideRecipeDigest','outsideRecipeDigest','referenceRecipeDigest','recipeDigest','maskDigest','parentCandidateId','referenceCandidateId','regionAcceptanceId'] as const) {
      expect(registry.compositionProofIsCurrent(handle, { ...binding, [key]: 'foreign' })).toBe(false);
    }
    for (const candidate of [{ ...binding.candidate, sessionId: 'new-session' }, { ...binding.candidate, sequence: 2 }, { ...binding.candidate, source: { ...binding.candidate.source, revision: 2 } }]) {
      expect(registry.compositionProofIsCurrent(handle, { ...binding, candidate })).toBe(false);
    }
    input.candidate.pixels.data[0] = .5;
    expect(registry.proveComposition(input)).toBeNull();
    expect(registry.resolveCompositionProof(handle)).toEqual(binding);
    registry.revokeCompositionProof(handle);
    expect(registry.resolveCompositionProof(handle)).toBeNull();
    const next = registry.proveComposition(fixture())!;
    registry.clear();
    expect(registry.resolveCompositionProof(next)).toBeNull();
  });
  it('refuses shared mutable native carriers', () => {
    const input = fixture();
    if (typeof SharedArrayBuffer === 'undefined') return;
    input.inside.pixels.data = new Float32Array(new SharedArrayBuffer(64));
    input.inside.pixels.data.set(fixture().inside.pixels.data);
    expect(createCreativeTwoRegionCompositionRegistryV1().proveComposition(input)).toBeNull();
  });
});
