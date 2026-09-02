import { describe, expect, it } from 'vitest';
import { mapStudioFrameToPixelsV1 } from '@/lib/automation/studio/frameMapping';
import type { CreativeStudioLayoutFrameV1 } from '@/lib/automation/studio/contracts';
import { mapDesignFrameToPixelsV2, mapDesignMinEdgePermilleToPixelsV2 } from './frameMappingV2';

/** V1's frame carries nine authoring fields the mapping never reads. */
const v1Frame = (x: number, y: number, width: number, height: number): CreativeStudioLayoutFrameV1 => ({
  role: 'image', x, y, width, height, textSource: 'none', palette: 'brand-primary',
  emphasis: 'normal', preset: 'editorial', fit: 'cover', shape: null,
});

const FRAMES: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 10_000, 10_000],
  [0, 0, 10, 10],
  [9_990, 9_990, 10, 10],
  [600, 5_400, 6_000, 1_800],
  [7_800, 8_200, 1_600, 1_400],
  [400, 7_600, 9_200, 20],
  [3_330, 3_330, 3_340, 3_340],
];

const CANVASES: readonly (readonly [number, number])[] = [
  [1, 1], [3, 7], [128, 160], [512, 512], [1_920, 1_080], [2_048, 2_048],
];

describe('Design Spec V2 frame mapping', () => {
  it('agrees with V1 on every frame and canvas, so the two renderers cannot drift a pixel apart', () => {
    // The duplication is deliberate — V1's signature carries a role, a palette
    // token and an emphasis a V2 frame does not have — so it is pinned here
    // rather than trusted to stay in step by review.
    for (const [x, y, width, height] of FRAMES) {
      for (const [canvasWidth, canvasHeight] of CANVASES) {
        const label = `${x},${y} ${width}x${height} @ ${canvasWidth}x${canvasHeight}`;
        expect(mapDesignFrameToPixelsV2({ x, y, width, height }, canvasWidth, canvasHeight), label)
          .toEqual(mapStudioFrameToPixelsV1(v1Frame(x, y, width, height), canvasWidth, canvasHeight));
      }
    }
  });

  it('floors every extent at one pixel rather than emitting an empty layer', () => {
    // A hairline rule at a small canvas rounds both edges to the same row. One
    // pixel is the floor of the destination grid, not a repair of the geometry:
    // the parser already refused anything that leaves the canvas.
    const mapped = mapDesignFrameToPixelsV2({ x: 400, y: 7_600, width: 9_200, height: 20 }, 128, 160);
    expect(mapped).toMatchObject({ height: 1 });
  });

  it('refuses a canvas it cannot serve instead of guessing one', () => {
    for (const canvas of [[0, 10], [10, 0], [-1, 10], [10.5, 10], [Number.NaN, 10]] as const) {
      expect(mapDesignFrameToPixelsV2({ x: 0, y: 0, width: 10_000, height: 10_000 }, canvas[0], canvas[1])).toBeNull();
    }
  });

  it('takes type size and stroke width from the canvas MIN edge, not its height', () => {
    // Stated by DT0 as `DESIGN_TYPE_SIZE_REFERENCE_V2` and applied only here: a
    // wide banner and a tall poster compiled from one spec both get sane type.
    expect(mapDesignMinEdgePermilleToPixelsV2(1_200, 1_920, 1_080)).toBe(130);
    expect(mapDesignMinEdgePermilleToPixelsV2(1_200, 1_080, 1_920)).toBe(130);
    expect(mapDesignMinEdgePermilleToPixelsV2(1_200, 128, 160)).toBe(15);
    expect(mapDesignMinEdgePermilleToPixelsV2(20, 128, 160)).toBe(0);
  });
});
