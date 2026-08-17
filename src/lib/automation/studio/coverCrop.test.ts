import { describe, expect, it } from 'vitest';

import { compileExactCreativeStudioCandidateV1, createSystemPresetCandidateSpecV1 } from './candidates/compiler';
import { digestCreativeStudioArtifactV1, type StudioDigest } from './contracts';
import { coverCropStudioRgba8V1 } from './coverCrop';
import { mapStudioFrameToPixelsV1 } from './frameMapping';
import { plannedStudioCandidateBytesV1, STUDIO_PREPARATION_LIMITS_V1 } from './prepareCandidate';
import { CREATIVE_STUDIO_SYSTEM_PRESETS_V1 } from './presets';

const d = (value: string): StudioDigest => value.repeat(64) as StudioDigest;

describe('Creative Studio pixel preparation primitives', () => {
  it('filters straight-alpha pixels in premultiplied linear light', () => {
    const transparentEdge = coverCropStudioRgba8V1({ width: 2, height: 1, pixels: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 0]) }, 1, 1, 4);
    expect(Array.from(transparentEdge ?? [])).toEqual([255, 0, 0, 128]);
    const opaqueMidpoint = coverCropStudioRgba8V1({ width: 2, height: 1, pixels: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]) }, 1, 1, 4);
    expect(Array.from(opaqueMidpoint ?? [])).toEqual([188, 188, 188, 255]);
    const invisibleColors = coverCropStudioRgba8V1({ width: 2, height: 1, pixels: new Uint8Array([255, 0, 255, 0, 0, 255, 0, 0]) }, 1, 1, 4);
    expect(Array.from(invisibleColors ?? [])).toEqual([0, 0, 0, 0]);
  });

  it('rounds normalized edges identically for small asymmetric canvases', async () => {
    const preset = CREATIVE_STUDIO_SYSTEM_PRESETS_V1['asymmetric-poster'];
    for (const size of [1, 25, 75, 125, 175]) {
      for (const frame of preset.frames) {
        const mapped = mapStudioFrameToPixelsV1(frame, size, size);
        expect(mapped, `${size}px ${frame.role}`).not.toBeNull();
        expect(mapped!.x + mapped!.width).toBeLessThanOrEqual(size);
        expect(mapped!.y + mapped!.height).toBeLessThanOrEqual(size);
      }
      const direction = { version: 'creative-studio-v1', kind: 'creative-direction', direction: 'Expressive Color', rationale: 'A bounded direction', hierarchy: ['Headline'], referenceDigests: [] } as const;
      const spec = createSystemPresetCandidateSpecV1({ briefDigest: d('a'), brandPolicyDigest: null, referenceBoardDigest: d('b'), source: { sourceDigest: d('c'), sourceRevision: 1 }, directionDigest: await digestCreativeStudioArtifactV1(direction), preset: 'asymmetric-poster', canvasWidth: size, canvasHeight: size });
      await expect(compileExactCreativeStudioCandidateV1(direction, spec)).resolves.not.toBeNull();
    }
  });

  it('charges retained pixel buffers but not the non-materialized treatment step', async () => {
    const direction = { version: 'creative-studio-v1', kind: 'creative-direction', direction: 'Editorial Signal', rationale: 'A bounded direction', hierarchy: ['Headline'], referenceDigests: [] } as const;
    const directionDigest = await digestCreativeStudioArtifactV1(direction);
    const spec = createSystemPresetCandidateSpecV1({ briefDigest: d('a'), brandPolicyDigest: null, referenceBoardDigest: d('b'), source: { sourceDigest: d('c'), sourceRevision: 1 }, directionDigest, preset: 'editorial-hero', canvasWidth: 4_000, canvasHeight: 4_000 });
    const compiled = await compileExactCreativeStudioCandidateV1(direction, spec);
    expect(compiled).not.toBeNull();
    const planned = plannedStudioCandidateBytesV1(compiled!);
    expect(planned).toBe(75_832_320);
    expect(planned).toBeLessThan(STUDIO_PREPARATION_LIMITS_V1.maxPreparedBytes);
  });
});
