import { describe, expect, it } from 'vitest';
import {
  CREATIVE_STUDIO_SYSTEM_PRESETS_V1,
  CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1,
  CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1,
  CREATIVE_STUDIO_MATERIALIZER_VERSION_V1,
  compileCreativeStudioDirectionsV1,
  createSystemPresetCandidateSpecV1,
  verifyCompiledCandidateMaterializationDigestV1,
  validateCompiledCandidatePlanV1,
} from './compiler';
import { CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1, type CreativeDirectionV1, type StudioDigest } from '../contracts';

const digest = (char: string) => char.repeat(64) as StudioDigest;
const source = { sourceDigest: digest('a'), sourceRevision: 7 } as const;
const briefDigest = digest('b');

async function fixture() {
  const directions = await Promise.all(['Editorial hero', 'Asymmetric poster', 'Minimal quote'].map(async (direction) => {
    const item: CreativeDirectionV1 = Object.freeze({
      version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction, rationale: `A distinct ${direction} direction`, hierarchy: Object.freeze(['Headline', 'Image']), referenceDigests: Object.freeze([]),
    });
    return item;
  }));
  const directionDigests = await Promise.all(directions.map(digestCreativeStudioArtifactV1));
  const candidates = ['editorial-hero', 'asymmetric-poster', 'minimal-quote'].map((preset, index) => createSystemPresetCandidateSpecV1({
    briefDigest, brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: directionDigests[index]!, preset: preset as keyof typeof CREATIVE_STUDIO_SYSTEM_PRESETS_V1, canvasWidth: 1200, canvasHeight: 1500,
  }));
  return { directions, candidates };
}

describe('Creative Studio fixed candidate compiler', () => {
  it('exports exactly three named, distinct canonical presets', () => {
    expect(CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1).toEqual(['editorial-hero', 'asymmetric-poster', 'minimal-quote']);
    expect(CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1.map((id) => CREATIVE_STUDIO_SYSTEM_PRESETS_V1[id].label)).toEqual(['Editorial Signal', 'Expressive Color', 'Quiet Precision']);
    expect(new Set(CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1)).toHaveLength(3);
  });

  it('compiles exactly three distinct, fixed-preset directions into inert steps', async () => {
    const { directions, candidates } = await fixture();
    const result = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates });
    expect(result.code).toBe('compiled');
    if (result.code !== 'compiled') return;
    expect(result.candidates.map((candidate) => candidate.preset)).toEqual(['editorial-hero', 'asymmetric-poster', 'minimal-quote']);
    expect(result.candidates[0].steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'embed-source-composite', fit: 'cover' }),
      expect.objectContaining({ kind: 'apply-system-look', look: 'editorial-contrast' }),
      expect.objectContaining({ kind: 'add-editable-text-slot', slot: 'headline' }),
    ]));
    for (const candidate of result.candidates) {
      const preset = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[candidate.preset];
      expect(candidate.layoutFrames).toBe(preset.frames);
      expect(candidate.steps).toHaveLength(preset.frames.length);
      expect(candidate.steps.map((step) => step.frame)).toEqual(preset.frames);
      expect(validateCompiledCandidatePlanV1(candidate)).toBe(true);
      await expect(verifyCompiledCandidateMaterializationDigestV1(candidate)).resolves.toBe(true);
      expect(candidate.materializationDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(candidate.materializerVersion).toBe(CREATIVE_STUDIO_MATERIALIZER_VERSION_V1);
      expect(candidate.mappingVersion).toBe(CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1);
      expect(candidate.layoutFrames.every((frame) => [frame.x, frame.y, frame.width, frame.height].every((value) => Number.isInteger(value) && value >= 0 && value <= 10_000))).toBe(true);
    }
    expect(Object.isFrozen(result.candidates[0].steps)).toBe(true);
  });

  it('has deterministic, bounded canonical plan output', async () => {
    const { directions, candidates } = await fixture();
    const [first, second] = await Promise.all([
      compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates }),
      compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates }),
    ]);
    expect(first.code).toBe('compiled');
    expect(second).toEqual(first);
    if (first.code !== 'compiled') return;
    expect(first.candidates.every((candidate) => candidate.steps.length <= 5 && candidate.layoutFrames.length <= 5)).toBe(true);
  });

  it('materializes the asymmetric vector shape and rejects reordered, missing, or duplicated plan steps', async () => {
    const { directions, candidates } = await fixture();
    const result = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates });
    expect(result.code).toBe('compiled');
    if (result.code !== 'compiled') return;
    const asymmetric = result.candidates[1];
    expect(asymmetric.steps).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'add-editable-shape-slot', shape: 'rectangle' })]));
    expect(asymmetric.steps.map((step) => step.frame.role)).toEqual(['image', 'shape', 'headline', 'body', 'treatment']);
    const reordered = { ...asymmetric, steps: Object.freeze([asymmetric.steps[1]!, asymmetric.steps[0]!, ...asymmetric.steps.slice(2)]) };
    const missing = { ...asymmetric, steps: Object.freeze(asymmetric.steps.slice(1)) };
    const duplicated = { ...asymmetric, steps: Object.freeze([asymmetric.steps[0]!, asymmetric.steps[0]!, ...asymmetric.steps.slice(2)]) };
    expect(validateCompiledCandidatePlanV1(reordered)).toBe(false);
    expect(validateCompiledCandidatePlanV1(missing)).toBe(false);
    expect(validateCompiledCandidatePlanV1(duplicated)).toBe(false);
    await expect(verifyCompiledCandidateMaterializationDigestV1({ ...asymmetric, materializationDigest: digest('d') })).resolves.toBe(false);
    await expect(verifyCompiledCandidateMaterializationDigestV1({ ...asymmetric, materializerVersion: 'legacy-materializer' })).resolves.toBe(false);
    await expect(verifyCompiledCandidateMaterializationDigestV1({ ...asymmetric, mappingVersion: 'legacy-mapping' })).resolves.toBe(false);
  });

  it('rejects arbitrary design values and geometry that do not match an audited preset', async () => {
    const { directions, candidates } = await fixture();
    const changedValues = { ...candidates[0]!, elements: [{ ...candidates[0]!.elements[0]!, preset: 'bold' }] };
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [changedValues, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'unsupported-layout' });
    const shifted = { ...candidates[0]!, elements: [{ ...candidates[0]!.elements[0]!, x: 1 }, ...candidates[0]!.elements.slice(1)] };
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [shifted, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'unsupported-layout' });
    const maxCanvas = (['editorial-hero', 'asymmetric-poster', 'minimal-quote'] as const).map((preset, index) => createSystemPresetCandidateSpecV1({ briefDigest, brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: candidates[index]!.directionDigest, preset, canvasWidth: 100_000, canvasHeight: 100_000 }));
    const maxDrift = { ...maxCanvas[0]!, elements: [{ ...maxCanvas[0]!.elements[0]!, x: maxCanvas[0]!.elements[0]!.x + 1 }, ...maxCanvas[0]!.elements.slice(1)] };
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [maxDrift, maxCanvas[1]!, maxCanvas[2]!] })).resolves.toEqual({ code: 'unsupported-layout' });
  });

  it('fails descriptor-hostile compiled envelopes and steps without evaluating getters', async () => {
    const { directions, candidates } = await fixture();
    const result = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates });
    if (result.code !== 'compiled') throw new Error('Expected compiled fixture.');
    const plan = result.candidates[0];
    expect(validateCompiledCandidatePlanV1({ ...plan, command: 'run-anything' })).toBe(false);
    expect(validateCompiledCandidatePlanV1(Object.assign(Object.create({ inherited: true }), plan))).toBe(false);
    let getterRead = false;
    const getterPlan = { ...plan };
    Object.defineProperty(getterPlan, 'steps', { enumerable: true, get: () => { getterRead = true; return plan.steps; } });
    expect(validateCompiledCandidatePlanV1(getterPlan)).toBe(false);
    expect(getterRead).toBe(false);
    expect(validateCompiledCandidatePlanV1({ ...plan, steps: Object.freeze([{ ...plan.steps[0]!, command: 'run-anything' }, ...plan.steps.slice(1)] as unknown as typeof plan.steps) })).toBe(false);
  });

  it('fails closed for non-three batches, duplicate directions, and source drift', async () => {
    const { directions, candidates } = await fixture();
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions: directions.slice(0, 2), candidates: candidates.slice(0, 2) })).resolves.toEqual({ code: 'wrong-candidate-count' });
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions: [directions[0]!, directions[0]!, directions[2]!], candidates })).resolves.toEqual({ code: 'duplicate-direction' });
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [{ ...candidates[0]!, source: { ...source, sourceRevision: 8 } }, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'source-mismatch' });
  });
});
