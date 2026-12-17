/**
 * The preview diet on the live receipt shape (1000 px square draft, one grounding preview, so 7 crop slots), as
 * measured from the live0430 critic turns: it fires when the kernel's crops show every changed pixel, and returns
 * main's request byte-identically when an uncovered entry is listed or any pixel outside the crops differs (also a
 * sub-visible one: no live request was refused by sub-visible differences alone, so the diet keeps zero tolerance).
 */
import { describe, expect, it } from 'vitest';
import { coverReviewChangesWithRemainder, GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS, rankCrops, type UncoveredChange } from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster } from './layerProgramTypes';
import { buildReviewPromptPayload, REVIEW_DIET_OVERVIEW_EDGE } from './reviewContract';

const SIZE = 1000;
const GROUNDING_PREVIEWS = 1;
const SLOTS = GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS - 2 - GROUNDING_PREVIEWS;
const intent = [{ id: 'i-l1', layerId: 'l1', say: 'Remove the lower-right logo.' }];
const packed = { packedCropPairs: true } as const;

function textured(): Raster {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0, o = 0; i < SIZE * SIZE; i += 1, o += 4) {
    const x = i % SIZE, y = Math.floor(i / SIZE);
    data[o] = (x * 7 + y * 3) & 255; data[o + 1] = (x * 5 + y * 11) & 255; data[o + 2] = (x ^ y) & 255; data[o + 3] = 255;
  }
  return { width: SIZE, height: SIZE, data };
}

function paint(raster: Raster, box: PixelRect, value: number): Raster {
  const data = new Uint8Array(raster.data);
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) data.fill(value, (y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3);
  }
  return { ...raster, data };
}

/** Nudges the red channel by `level` on a sparse grid far from the change (compositor-rounding shape). */
function nudge(raster: Raster, level: number): Raster {
  const data = new Uint8Array(raster.data);
  for (let y = 20; y < 400; y += 37) for (let x = 20; x < 400; x += 41) {
    const o = (y * SIZE + x) * 4;
    data[o] = data[o]! >= 128 ? data[o]! - level : data[o]! + level;
  }
  return { ...raster, data };
}

const before = textured();
const changeBox = { x: 820, y: 860, width: 120, height: 80 };
const after = paint(before, changeBox, 250);

/** Crops come from the kernel on `cropDraft` (default: the reviewed draft), so a later outside change stays outside. */
function review(draft: Raster, uncovered?: readonly UncoveredChange[], cropDraft: Raster = draft) {
  const ranked = rankCrops(before, cropDraft, [], 4);
  const coverage = coverReviewChangesWithRemainder(before, cropDraft, ranked, SLOTS, 'l1');
  const overview = { before, after: draft, maxEdge: 1024, aligned: true as const, ...(uncovered ? { uncovered } : {}) };
  const crops: readonly CropPair[] = coverage.crops;
  return {
    coverage,
    main: buildReviewPromptPayload(overview, crops, intent, { ...packed, previewDiet: false }),
    diet: buildReviewPromptPayload(overview, crops, intent, packed),
  };
}

describe('review preview diet on the live receipt shape (1 grounding preview, 7 crop slots)', () => {
  it('fires when the change is confined to the attached crops', () => {
    const { coverage, main, diet } = review(after);
    expect(coverage.uncovered).toHaveLength(0);
    expect(coverage.crops.length).toBeLessThanOrEqual(SLOTS);
    expect(main.overview.maxEdge).toBe(1024);
    expect(diet.overview.maxEdge).toBe(REVIEW_DIET_OVERVIEW_EDGE);
  });

  it('returns main\'s request byte-identically for a real change outside the crops (level > 2)', () => {
    const draft = nudge(after, 40);
    const { main, diet } = review(draft, undefined, after);
    expect(diet.overview.maxEdge).toBe(1024);
    expect(JSON.stringify(diet)).toBe(JSON.stringify(main));
  });

  it('returns main\'s request byte-identically for a sub-visible outside difference (zero tolerance kept)', () => {
    const { coverage, main, diet } = review(nudge(after, 1), undefined, after);
    expect(coverage.uncovered).toHaveLength(0);
    expect(JSON.stringify(diet)).toBe(JSON.stringify(main));
  });

  it('returns main\'s request byte-identically when an uncovered entry is listed', () => {
    const { main, diet } = review(after, [{ roi: { x: 40, y: 40, width: 64, height: 64 }, changedPixels: 0 }]);
    expect(main.instructions).toContain('Flagged spots no attached crop shows');
    expect(JSON.stringify(diet)).toBe(JSON.stringify(main));
  });
});
