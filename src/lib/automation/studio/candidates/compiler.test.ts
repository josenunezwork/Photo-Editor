import { describe, expect, it } from 'vitest';
import {
  CREATIVE_STUDIO_SYSTEM_PRESETS_V1,
  CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1,
  CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1,
  CREATIVE_STUDIO_MATERIALIZER_VERSION_V1,
  compileCreativeStudioDirectionsV1,
  createCreativeStudioCandidateSpecV1,
  createSystemPresetCandidateSpecV1,
  verifyCompiledCandidateMaterializationDigestV1,
  validateCompiledCandidatePlanV1,
} from './compiler';
import { CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1, parseCreativeLayoutV1, type CreativeDirectionV1, type StudioDigest } from '../contracts';

const frame = (role: string, x: number, y: number, width: number, height: number, textSource: string, preset: string, fit: string | null = null, shape: string | null = null) => ({ role, x, y, width, height, textSource, palette: 'neutral-light', emphasis: 'normal', preset, fit, shape });
/** An inset image window: a layout no built-in preset can reproduce. */
const novelLayout = { version: CREATIVE_STUDIO_V1, kind: 'creative-layout', look: 'quiet-monochrome', frames: [
  frame('image', 1_000, 1_000, 8_000, 6_000, 'none', 'soft-photo', 'cover'),
  frame('headline', 1_000, 7_500, 8_000, 1_200, 'brief-objective', 'minimal'),
  frame('body', 1_000, 8_900, 5_000, 600, 'brief-required-copy-1', 'minimal'),
  frame('treatment', 0, 0, 10_000, 10_000, 'none', 'minimal'),
] } as const;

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

  it('pins the three built-in layouts to golden digests and keeps their frames byte-identical', async () => {
    // The preset trio is authored data now. Its geometry did not move in CS4a,
    // so these digests are the anchor any future re-skeleton has to move on
    // purpose, in a reviewed diff.
    await expect(Promise.all(CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1.map((id) => digestCreativeStudioArtifactV1(CREATIVE_STUDIO_SYSTEM_PRESETS_V1[id].layout)))).resolves.toEqual([
      '13fcd404a216cea233990bfdd11c9aef7d2582543200d03126041717883b910a',
      '541d6e6de1ef7cb2fe2cfc64f86ada7e4af8cabc400e6862715add18151b8c7e',
      'fc190580530d1b17d7b6b0c784efcddd57b38ea9ab4cc063875a24fc61400975',
    ]);
    expect(CREATIVE_STUDIO_SYSTEM_PRESETS_V1['editorial-hero'].frames).toEqual([
      { role: 'image', x: 0, y: 0, width: 10_000, height: 10_000, textSource: 'none', palette: 'neutral-light', emphasis: 'normal', preset: 'soft-photo', fit: 'cover', shape: null },
      { role: 'headline', x: 600, y: 680, width: 8_800, height: 1_600, textSource: 'brief-objective', palette: 'neutral-light', emphasis: 'strong', preset: 'editorial', fit: null, shape: null },
      { role: 'body', x: 600, y: 2_520, width: 5_800, height: 760, textSource: 'brief-required-copy-1', palette: 'neutral-light', emphasis: 'normal', preset: 'editorial', fit: null, shape: null },
      { role: 'treatment', x: 0, y: 0, width: 10_000, height: 10_000, textSource: 'none', palette: 'neutral-light', emphasis: 'normal', preset: 'high-contrast', fit: null, shape: null },
    ]);
    for (const id of CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1) {
      const preset = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[id];
      expect(preset.frames).toBe(preset.layout.frames);
      expect(preset.look).toBe(preset.layout.look);
      // Every built-in frame is contained and quantized, so nothing in the trio
      // depends on the mapper clamping it back into range.
      for (const frame of preset.frames) {
        expect(frame.x + frame.width).toBeLessThanOrEqual(10_000);
        expect(frame.y + frame.height).toBeLessThanOrEqual(10_000);
        for (const value of [frame.x, frame.y, frame.width, frame.height]) expect(value % 10).toBe(0);
      }
    }
  });

  it('compiles exactly three distinct, fixed-preset directions into inert steps', async () => {
    const { directions, candidates } = await fixture();
    const result = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates });
    expect(result.code).toBe('compiled');
    if (result.code !== 'compiled') return;
    expect(await Promise.all(result.candidates.map((candidate) => digestCreativeStudioArtifactV1(CREATIVE_STUDIO_SYSTEM_PRESETS_V1[(['editorial-hero', 'asymmetric-poster', 'minimal-quote'] as const)[result.candidates.indexOf(candidate)]!].layout)))).toEqual(result.candidates.map((candidate) => candidate.layoutDigest));
    expect(result.candidates[0].steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'embed-source-composite', fit: 'cover' }),
      expect.objectContaining({ kind: 'apply-system-look', look: 'editorial-contrast' }),
      expect.objectContaining({ kind: 'add-editable-text-slot', slot: 'headline' }),
    ]));
    for (let index = 0; index < result.candidates.length; index += 1) {
      const candidate = result.candidates[index]!;
      const preset = CREATIVE_STUDIO_SYSTEM_PRESETS_V1[CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1[index]!];
      expect(candidate.layout).toEqual(preset.layout);
      expect(candidate.steps).toHaveLength(preset.frames.length);
      expect(candidate.steps.map((step) => step.frame)).toEqual(preset.frames);
      expect(validateCompiledCandidatePlanV1(candidate)).toBe(true);
      await expect(verifyCompiledCandidateMaterializationDigestV1(candidate)).resolves.toBe(true);
      expect(candidate.materializationDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(candidate.materializerVersion).toBe(CREATIVE_STUDIO_MATERIALIZER_VERSION_V1);
      expect(candidate.mappingVersion).toBe(CREATIVE_STUDIO_MATERIALIZATION_MAPPING_VERSION_V1);
      expect(candidate.layout.frames.every((frame) => [frame.x, frame.y, frame.width, frame.height].every((value) => Number.isInteger(value) && value >= 0 && value <= 10_000))).toBe(true);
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
    expect(first.candidates.every((candidate) => candidate.steps.length <= 5 && candidate.layout.frames.length <= 5)).toBe(true);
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

  it('compiles a novel authored layout through the same path as a built-in one', async () => {
    const { directions, candidates } = await fixture();
    const authored = createCreativeStudioCandidateSpecV1({
      briefDigest, brandPolicyDigest: null, referenceBoardDigest: digest('c'), source,
      directionDigest: candidates[0]!.directionDigest, layout: novelLayout, canvasWidth: 1200, canvasHeight: 1500,
    });
    const result = await compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [authored, candidates[1]!, candidates[2]!] });
    expect(result.code).toBe('compiled');
    if (result.code !== 'compiled') return;
    const compiled = result.candidates[0];
    expect(compiled.layout).toEqual(parseCreativeLayoutV1(novelLayout));
    expect(compiled.layoutDigest).toBe(await digestCreativeStudioArtifactV1(parseCreativeLayoutV1(novelLayout)));
    expect(CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1.map((id) => CREATIVE_STUDIO_SYSTEM_PRESETS_V1[id].layout)).not.toContainEqual(compiled.layout);
    expect(compiled.steps.map((step) => step.kind)).toEqual(['embed-source-composite', 'add-editable-text-slot', 'add-editable-text-slot', 'apply-system-look']);
    expect(compiled.steps.some((step) => step.kind === 'apply-system-look' && step.look === 'quiet-monochrome')).toBe(true);
    expect(validateCompiledCandidatePlanV1(compiled)).toBe(true);
    await expect(verifyCompiledCandidateMaterializationDigestV1(compiled)).resolves.toBe(true);
    // The plan is bound to its own layout: swapping in a built-in one fails.
    await expect(verifyCompiledCandidateMaterializationDigestV1({ ...compiled, layout: CREATIVE_STUDIO_SYSTEM_PRESETS_V1['minimal-quote'].layout })).resolves.toBe(false);
    await expect(verifyCompiledCandidateMaterializationDigestV1({ ...compiled, layoutDigest: digest('d') })).resolves.toBe(false);
  });

  it('refuses malformed, out-of-bounds, and incoherent layouts rather than repairing them', async () => {
    const { directions, candidates } = await fixture();
    const specFor = (layout: unknown) => ({ ...candidates[0]!, layout });
    const outOfBounds = { ...novelLayout, frames: [{ ...novelLayout.frames[0], x: 4_000, width: 8_000 }, ...novelLayout.frames.slice(1)] };
    const unquantized = { ...novelLayout, frames: [{ ...novelLayout.frames[0], y: 1_005 }, ...novelLayout.frames.slice(1)] };
    const incoherent = { ...novelLayout, frames: novelLayout.frames.slice(1) };
    const foreignLook = { ...novelLayout, look: 'cinematic' };
    for (const layout of [outOfBounds, unquantized, incoherent, foreignLook, null, { command: 'editor.file.save' }]) {
      await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [specFor(layout), candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'unsupported-layout' });
    }
    // Well-formed layout, but the pixel elements are not its exact projection.
    const authored = createCreativeStudioCandidateSpecV1({ briefDigest, brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: candidates[0]!.directionDigest, layout: novelLayout, canvasWidth: 1200, canvasHeight: 1500 });
    const drifted = { ...authored, elements: [{ ...authored.elements[0]!, x: authored.elements[0]!.x + 1 }, ...authored.elements.slice(1)] };
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [drifted, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'unsupported-layout' });
    const shortened = { ...authored, elements: authored.elements.slice(1) };
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [shortened, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'unsupported-layout' });
    // Two directions proposing the same layout is a duplicate candidate set.
    const duplicate = createSystemPresetCandidateSpecV1({ briefDigest, brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: candidates[1]!.directionDigest, preset: 'editorial-hero', canvasWidth: 1200, canvasHeight: 1500 });
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [candidates[0]!, duplicate, candidates[2]!] })).resolves.toEqual({ code: 'duplicate-candidate' });
    expect(() => createCreativeStudioCandidateSpecV1({ briefDigest, brandPolicyDigest: null, referenceBoardDigest: digest('c'), source, directionDigest: candidates[0]!.directionDigest, layout: outOfBounds, canvasWidth: 1200, canvasHeight: 1500 })).toThrow('Invalid Creative Studio layout.');
  });

  it('fails closed for non-three batches, duplicate directions, and source drift', async () => {
    const { directions, candidates } = await fixture();
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions: directions.slice(0, 2), candidates: candidates.slice(0, 2) })).resolves.toEqual({ code: 'wrong-candidate-count' });
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions: [directions[0]!, directions[0]!, directions[2]!], candidates })).resolves.toEqual({ code: 'duplicate-direction' });
    await expect(compileCreativeStudioDirectionsV1({ briefDigest, directions, candidates: [{ ...candidates[0]!, source: { ...source, sourceRevision: 8 } }, candidates[1]!, candidates[2]!] })).resolves.toEqual({ code: 'source-mismatch' });
  });
});
