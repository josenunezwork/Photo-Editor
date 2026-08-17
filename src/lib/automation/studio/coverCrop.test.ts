import { describe, expect, it } from 'vitest';
import { coverCropRgba8V1 } from './coverCrop';
import { mapStudioFrameToPixelsV1, frozenStudioLookV1 } from './materializationMapping';
import { CREATIVE_STUDIO_SYSTEM_PRESETS_V1 } from './presets';
import { compileCreativeStudioDirectionsV1, createSystemPresetCandidateSpecV1 } from './candidates/compiler';
import { CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1, type CreativeDirectionV1 } from './contracts';
import { prepareCreativeStudioPublicationV1 } from './preparePublication';

describe('Creative Studio pure materialization helpers', () => {
  it('takes a deterministic centered cover crop with straight RGBA bytes', () => {
    const pixels = new Uint8Array(4 * 2 * 4);
    for (let index = 0; index < 8; index += 1) pixels[index * 4] = index;
    const cropped = coverCropRgba8V1({ width: 4, height: 2, pixels }, 2, 2);
    expect(cropped).not.toBeNull();
    expect([cropped![0], cropped![4], cropped![8], cropped![12]]).toEqual([1, 2, 5, 6]);
    expect(coverCropRgba8V1({ width: 4, height: 2, pixels }, 2, 2, 4)).toBeNull();
  });

  it('maps every frozen preset frame with the compiler rounding rule', () => {
    for (const preset of Object.values(CREATIVE_STUDIO_SYSTEM_PRESETS_V1)) {
      for (const frame of preset.frames) {
        const mapped = mapStudioFrameToPixelsV1(frame, 1000, 777);
        expect(mapped).not.toBeNull();
        expect(mapped!.x + mapped!.width).toBeLessThanOrEqual(1000);
        expect(mapped!.y + mapped!.height).toBeLessThanOrEqual(777);
      }
    }
  });

  it('uses literal, version-pinned stacks for all three system looks', () => {
    expect(frozenStudioLookV1('editorial-contrast').nodes.map((node) => node.type)).toEqual(['brightness-contrast', 'vibrance', 'sharpen', 'vignette']);
    expect(frozenStudioLookV1('warm-asymmetric').nodes.map((node) => node.type)).toEqual(['color-temperature', 'vibrance', 'vignette']);
    expect(frozenStudioLookV1('quiet-monochrome').nodes.map((node) => node.type)).toEqual(['black-white', 'brightness-contrast', 'vignette', 'noise-rgb']);
  });

  it('turns canonical frames into exact layer bounds while retaining no guide frames', async () => {
    const hex = (value: string) => value.repeat(64);
    const directions: CreativeDirectionV1[] = await Promise.all(['one', 'two', 'three'].map(async (direction) => ({ version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction, rationale: 'A valid local direction', hierarchy: Object.freeze(['headline']), referenceDigests: Object.freeze([]) })));
    const directionDigests = await Promise.all(directions.map(digestCreativeStudioArtifactV1));
    const source = Object.freeze({ sourceDigest: hex('a'), sourceRevision: 1 });
    const candidates = (['editorial-hero', 'asymmetric-poster', 'minimal-quote'] as const).map((preset, index) => createSystemPresetCandidateSpecV1({ briefDigest: hex('b'), brandPolicyDigest: null, referenceBoardDigest: hex('c'), source, directionDigest: directionDigests[index]!, preset, canvasWidth: 80, canvasHeight: 100 }));
    const compiled = await compileCreativeStudioDirectionsV1({ briefDigest: hex('b'), directions, candidates });
    expect(compiled.code).toBe('compiled'); if (compiled.code !== 'compiled') return;
    const brief = { version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: 'Signal', audience: 'Designers', deliverable: 'Poster', hierarchy: ['Headline'], requiredCopy: ['Supporting copy'], constraints: ['Local'], acceptanceCriteria: ['Readable'] };
    const brand = { version: CREATIVE_STUDIO_V1, kind: 'brand-policy', summary: 'Brand', allowedColors: ['#123456', '#abcdef'], allowedFontFamilies: ['Inter, system-ui, sans-serif'], rules: ['Accessible'] };
    const pixels = new Uint8Array(80 * 100 * 4); pixels.fill(255);
    for (const candidate of compiled.candidates) {
      const prepared = await prepareCreativeStudioPublicationV1({ compiled: candidate, brief, brandPolicy: brand, source: { width: 80, height: 100, pixels }, fontReadiness: { fontStack: 'Inter, system-ui, sans-serif', witness: {}, assertReady: () => true } });
      if (typeof document === 'undefined') { expect(prepared).toBeNull(); continue; }
      expect(prepared).not.toBeNull();
      expect(prepared!.document.revision).toBe(1); expect(prepared!.document.layoutFrames).toEqual([]);
      expect(prepared!.layers.map((item) => item.layer.name)).toEqual(candidate.preset === 'asymmetric-poster' ? ['Studio Image', 'Studio Shape', 'Studio Headline', 'Studio Body'] : ['Studio Image', 'Studio Headline', 'Studio Body']);
      expect(prepared!.layers[0]!.layer.effects.map((node) => node.type)).toEqual(frozenStudioLookV1(candidate.steps.find((step) => step.kind === 'apply-system-look')!.look).nodes.map((node) => node.type));
      expect(prepared!.layers.every((item) => item.pixels.byteLength === item.width * item.height * 4)).toBe(true);
    }
  });
});
