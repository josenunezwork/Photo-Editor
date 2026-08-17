import { describe, expect, it } from 'vitest';
import {
  CREATIVE_STUDIO_SYSTEM_PRESETS_V1,
  compileCreativeStudioDirectionsV1,
  createSystemPresetCandidateSpecV1,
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
  it('compiles exactly three distinct, fixed-preset directions into inert steps', async () => {
    const { directions, candidates } = await fixture();
    const result = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates });
    expect(result.code).toBe('compiled');
    if (result.code !== 'compiled') return;
    expect(result.candidates.map((candidate) => candidate.preset)).toEqual(['editorial-hero', 'asymmetric-poster', 'minimal-quote']);
    expect(result.candidates[0].steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'embed-source-composite' }),
      expect.objectContaining({ kind: 'apply-system-look', look: 'editorial-contrast' }),
      expect.objectContaining({ kind: 'add-editable-text-slot', slot: 'headline' }),
    ]));
    expect(Object.isFrozen(result.candidates[0].steps)).toBe(true);
  });

  it('rejects arbitrary design values and geometry that do not match an audited preset', async () => {
    const { directions, candidates } = await fixture();
    const changedValues = { ...candidates[0]!, elements: [{ ...candidates[0]!.elements[0]!, preset: 'bold' }] };
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [changedValues, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'unsupported-layout' });
    const shifted = { ...candidates[0]!, elements: [{ ...candidates[0]!.elements[0]!, x: 1 }, ...candidates[0]!.elements.slice(1)] };
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [shifted, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'unsupported-layout' });
  });

  it('fails closed for non-three batches, duplicate directions, and source drift', async () => {
    const { directions, candidates } = await fixture();
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions: directions.slice(0, 2), candidates: candidates.slice(0, 2) })).resolves.toEqual({ code: 'wrong-candidate-count' });
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions: [directions[0]!, directions[0]!, directions[2]!], candidates })).resolves.toEqual({ code: 'duplicate-direction' });
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [{ ...candidates[0]!, source: { ...source, sourceRevision: 8 } }, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'source-mismatch' });
  });
});
