import { describe, expect, it } from 'vitest';
import { coverReviewChangesWithRemainder, rankCrops } from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster, ReviewOverview } from './layerProgramTypes';
import {
  buildReviewPromptPayload,
  changedPixelsOutsideCrops,
  REVIEW_DIET_OVERVIEW_EDGE,
  reviewDraft,
  type ReviewPromptPayload,
} from './reviewContract';

const W = 1600;
const H = 1200;
const intent = [{ id: 'i-l1', layerId: 'l1', say: 'Remove the corner logo.' }];

function textured(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, o = 0; i < width * height; i += 1, o += 4) {
    const x = i % width, y = Math.floor(i / width);
    data[o] = (x * 7 + y * 3) & 255; data[o + 1] = (x * 5 + y * 11) & 255; data[o + 2] = (x ^ y) & 255; data[o + 3] = 255;
  }
  return { width, height, data };
}

function paint(raster: Raster, box: PixelRect, value: number): Raster {
  const data = new Uint8Array(raster.data);
  for (let y = box.y; y < box.y + box.height; y += 1) {
    for (let x = box.x; x < box.x + box.width; x += 1) data.fill(value, (y * raster.width + x) * 4, (y * raster.width + x) * 4 + 3);
  }
  return { ...raster, data };
}

function crop(raster: Raster, roi: PixelRect) {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let row = 0; row < roi.height; row += 1) {
    const start = ((roi.y + row) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(start, start + roi.width * 4), row * roi.width * 4);
  }
  return { width: roi.width, height: roi.height, data, roi };
}

function pair(id: string, before: Raster, after: Raster, roi: PixelRect, reason: CropPair['reason'] = 'peak-change', extra: object = {}): CropPair {
  return {
    id, layerId: 'l1', roi, reason, score: 1,
    normRect: {
      left: Math.round((roi.x / before.width) * 10000), top: Math.round((roi.y / before.height) * 10000),
      right: Math.round(((roi.x + roi.width) / before.width) * 10000), bottom: Math.round(((roi.y + roi.height) / before.height) * 10000),
    },
    before: crop(before, roi), after: crop(after, roi), ...extra,
  } as CropPair;
}

const before = textured(W, H);
const changeBox = { x: 1300, y: 1000, width: 120, height: 80 };
const after = paint(before, changeBox, 250);
const aligned: ReviewOverview = { before, after, maxEdge: 1024, aligned: true };
const packed = { packedCropPairs: true } as const;
const mainOf = (overview: ReviewOverview, crops: readonly CropPair[], options: object = packed) =>
  buildReviewPromptPayload(overview, crops, intent, { ...options, previewDiet: false });

function expectPrefixInOrder(payload: ReviewPromptPayload, attached: readonly CropPair[]): void {
  expect(payload.crops.map(c => c.id)).toEqual(attached.slice(0, payload.crops.length).map(c => c.id));
}

describe('review preview diet (request assembly)', () => {
  it('sizes the overview pair to 768 px when the real crop pipeline shows every changed pixel 1:1', () => {
    const ranked = rankCrops(before, after, [], 4);
    const { crops, uncovered } = coverReviewChangesWithRemainder(before, after, ranked, 7, 'l1');
    expect(crops.length).toBeGreaterThan(0);
    expect(uncovered).toHaveLength(0);
    const main = mainOf(aligned, crops);
    const diet = buildReviewPromptPayload(aligned, crops, intent, packed);
    expect(main.overview.maxEdge).toBe(1024);
    expect(diet.overview.maxEdge).toBe(REVIEW_DIET_OVERVIEW_EDGE);
    expectPrefixInOrder(diet, crops);
    // Pre-mortem 1: no changed pixel left outside the 1:1 crops the critic still gets.
    expect(changedPixelsOutsideCrops(before, after, crops.slice(0, diet.crops.length))).toBe(0);
    if (diet.crops.length === main.crops.length) expect(diet.instructions).toBe(main.instructions);
  });

  it('drops a trailing crop that repeats pixels an earlier crop shows, keeping order', () => {
    const big = pair('crop-1', before, after, { x: 1280, y: 980, width: 200, height: 160 });
    const inner = pair('crop-2', before, after, { x: 1300, y: 1000, width: 60, height: 60 }, 'seam-ring');
    const same = pair('crop-3', before, after, { x: 1280, y: 980, width: 200, height: 160 }, 'protected-detail');
    const diet = buildReviewPromptPayload(aligned, [big, inner, same], intent, packed);
    expect(diet.crops.map(c => c.id)).toEqual(['crop-1']);
    expect(diet.previewCount).toBe(3);
    expect(mainOf(aligned, [big, inner, same]).previewCount).toBe(5);
    expect(diet.instructions).not.toContain('crop-2 (');
  });

  it('never drops a middle crop, a control crop, or a crop adding a difference panel its container lacks', () => {
    const big = pair('crop-1', before, after, { x: 1280, y: 980, width: 200, height: 160 });
    const inner = pair('crop-2', before, after, { x: 1300, y: 1000, width: 60, height: 60 });
    const elsewhere = pair('crop-3', before, after, { x: 100, y: 100, width: 64, height: 64 });
    expect(buildReviewPromptPayload(aligned, [big, inner, elsewhere], intent, packed).crops.map(c => c.id)).toEqual(['crop-1', 'crop-2', 'crop-3']);
    const control = pair('control', before, after, { x: 1290, y: 990, width: 64, height: 64 }, 'control');
    expect(buildReviewPromptPayload(aligned, [big, control], intent, packed).crops.map(c => c.id)).toEqual(['crop-1', 'control']);
    const diff = pair('crop-2', before, after, { x: 1300, y: 1000, width: 60, height: 60 }, 'peak-change', { difference: crop(after, { x: 1300, y: 1000, width: 60, height: 60 }) });
    expect(buildReviewPromptPayload(aligned, [big, diff], intent, packed).crops.map(c => c.id)).toEqual(['crop-1', 'crop-2']);
  });

  it('returns main\'s request when a changed pixel is outside the crops, a region is uncovered, or the review is not packed and aligned', () => {
    const partial = pair('crop-1', before, after, { x: 1300, y: 1000, width: 60, height: 60 });
    expect(JSON.stringify(buildReviewPromptPayload(aligned, [partial], intent, packed))).toBe(JSON.stringify(mainOf(aligned, [partial])));
    const full = pair('crop-1', before, after, { x: 1280, y: 980, width: 200, height: 160 });
    const uncovered = { ...aligned, uncovered: [{ roi: { x: 0, y: 0, width: 10, height: 10 }, changedPixels: 0 }] } as ReviewOverview;
    expect(JSON.stringify(buildReviewPromptPayload(uncovered, [full], intent, packed))).toBe(JSON.stringify(mainOf(uncovered, [full])));
    const reframed: ReviewOverview = { before, after, maxEdge: 1024 };
    expect(JSON.stringify(buildReviewPromptPayload(reframed, [full, full], intent, packed))).toBe(JSON.stringify(mainOf(reframed, [full, full])));
    expect(JSON.stringify(buildReviewPromptPayload(aligned, [full, full], intent))).toBe(JSON.stringify(mainOf(aligned, [full, full], {})));
    const small = { before: textured(700, 500), after: paint(textured(700, 500), { x: 10, y: 10, width: 20, height: 20 }, 250), maxEdge: 1024, aligned: true } as const;
    const smallCrop = pair('crop-1', small.before, small.after, { x: 0, y: 0, width: 64, height: 64 });
    expect(buildReviewPromptPayload(small, [smallCrop], intent, packed).overview.maxEdge).toBe(1024);
  });

  it('reaches the transport through reviewDraft: the critic is asked with the dieted payload', async () => {
    const big = pair('crop-1', before, after, { x: 1280, y: 980, width: 200, height: 160 });
    const inner = pair('crop-2', before, after, { x: 1300, y: 1000, width: 60, height: 60 });
    const seen: ReviewPromptPayload[] = [];
    await reviewDraft(aligned, [big, inner], intent, async payload => { seen.push(payload); return { findings: [] }; }, { packedCropPairs: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.overview.maxEdge).toBe(REVIEW_DIET_OVERVIEW_EDGE);
    expect(seen[0]!.crops.map(c => c.id)).toEqual(['crop-1']);
  });
});
