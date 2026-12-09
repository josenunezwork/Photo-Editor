import { describe, expect, it } from 'vitest';
import {
  coverReviewChangesWithRemainder, GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH, rankCrops, rankCropsWithOptions, type ReviewCropPair,
} from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster } from './layerProgramTypes';

// Synthetic scenes only (no photo data).

function flat(width: number, height: number, grey = 255): Raster {
  const data = new Uint8Array(width * height * 4).fill(grey);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

function fillRect(raster: Raster, rect: PixelRect, rgb: readonly [number, number, number]): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const o = (y * raster.width + x) * 4;
      raster.data[o] = rgb[0]; raster.data[o + 1] = rgb[1]; raster.data[o + 2] = rgb[2];
    }
  }
}

const inside = (outer: PixelRect, inner: PixelRect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** Crumbs removed across a 900 px wide strip of a white table, plus three unchanged marks a witness flagged. */
function crowdedScene() {
  const before = flat(1200, 900);
  let s = 3;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  for (let n = 0; n < 60; n++) fillRect(before, { x: 150 + Math.floor(rand() * 895), y: 60 + Math.floor(rand() * 400), width: 5, height: 4 }, [150, 120, 90]);
  const after = flat(1200, 900);
  const marks: PixelRect[] = [{ x: 100, y: 760, width: 20, height: 16 }, { x: 560, y: 780, width: 20, height: 16 }, { x: 1000, y: 770, width: 20, height: 16 }];
  for (const mark of marks) { fillRect(before, mark, [40, 40, 40]); fillRect(after, mark, [40, 40, 40]); }
  const hotspots = marks.map((box, index) => ({ box, reason: 'unchanged-target' as const, layerId: 'remove-mark', score: 3 - index }));
  return { before, after, hotspots };
}

const hotspotCount = (crops: readonly CropPair[], marks: readonly PixelRect[]) =>
  marks.filter(mark => crops.some(crop => crop.reason !== 'control' && inside(crop.roi, mark))).length;

describe('re-tiling keeps supplied hotspot crops', () => {
  const scene = crowdedScene();
  const marks = scene.hotspots.map(h => h.box);
  const ranked = rankCropsWithOptions(scene.before, scene.after, [], 4, { hotspots: scene.hotspots });

  it('three tier-5 hotspots plus a 900 px scattered edit keep two hotspot crops and report what the cut tile dropped', () => {
    console.log(`ranked ${ranked.map(c => `${c.id}:${c.reason}${(c as ReviewCropPair).hotspot ? '*' : ''}@${c.roi.x},${c.roi.y},${c.roi.width}x${c.roi.height}`).join(' ')}`);
    expect(hotspotCount(ranked, marks)).toBe(2);
    const { crops, uncovered } = coverReviewChangesWithRemainder(scene.before, scene.after, ranked, 4, 'remove-mark');
    console.log(`retiled ${crops.map(c => `${c.id}:${c.reason}@${c.roi.x},${c.roi.y},${c.roi.width}x${c.roi.height}`).join(' ')}; uncovered ${JSON.stringify(uncovered)}`);
    expect(crops).toHaveLength(4);
    expect(hotspotCount(crops, marks)).toBe(2);
    expect(crops.some(c => c.reason === 'control')).toBe(true);
    expect(crops.filter(c => c.id.startsWith('coverage-'))).toHaveLength(1);
    expect(uncovered.length).toBeGreaterThan(0);
  });

  it('a hotspot crop the re-tile cannot keep is reported in uncovered by its box', () => {
    const { crops, uncovered } = coverReviewChangesWithRemainder(scene.before, scene.after, ranked, 3, 'remove-mark');
    const second = ranked[1]!;
    expect((second as ReviewCropPair).hotspot).toBe(true);
    expect(crops).not.toContain(second);
    expect(crops.filter(c => c.id.startsWith('coverage-'))).toHaveLength(1);
    const reported = uncovered.find(u => u.roi.x === second.roi.x && u.roi.y === second.roi.y && u.roi.width === second.roi.width && u.roi.height === second.roi.height);
    console.log(`dropped hotspot ${JSON.stringify(reported)}`);
    expect(reported).toEqual({ roi: { ...second.roi }, changedPixels: 0 });
  });

  it('without hotspots the re-tile output is unchanged (pinned to main)', () => {
    const plain = rankCrops(scene.before, scene.after, [], 4);
    expect(plain.some(c => 'hotspot' in c)).toBe(false);
    const { crops, uncovered } = coverReviewChangesWithRemainder(scene.before, scene.after, plain, 4, 'remove-mark');
    const summary = JSON.stringify([crops.map(c => [c.id, c.layerId, c.reason, c.roi, c.normRect]), uncovered]);
    console.log(`plain retile ${summary}`);
    expect(summary).toBe(PLAIN_RETILE_ON_MAIN);
  });
});

describe('the difference crop fits a three-panel strip at 1:1', () => {
  it('a 512 px top crop is cut to its densest changed window and renamed so the JPEG rule skips it', () => {
    const before = flat(800, 600, 200);
    const after = flat(800, 600, 200);
    fillRect(after, { x: 380, y: 200, width: 90, height: 40 }, [190, 200, 205]);
    const hotspot = { box: { x: 100, y: 100, width: 512, height: 300 } };
    const plain = rankCropsWithOptions(before, after, [], 4, { hotspots: [hotspot] });
    const crops = rankCropsWithOptions(before, after, [], 4, { hotspots: [hotspot], amplifiedDifference: true });
    expect(plain[0]!.roi.width).toBe(512);
    const top = crops[0]!;
    console.log(`cut ${plain[0]!.id}@${JSON.stringify(plain[0]!.roi)} -> ${top.id}@${JSON.stringify(top.roi)}`);
    expect(top.id).toBe('crop-1-diff');
    expect(top.roi.width).toBe(GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH);
    expect([top.roi.y, top.roi.height]).toEqual([plain[0]!.roi.y, plain[0]!.roi.height]);
    expect(inside(plain[0]!.roi, top.roi)).toBe(true);
    expect(inside(top.roi, { x: 380, y: 200, width: 90, height: 40 })).toBe(true);
    expect([top.before.width, top.after.width, top.difference!.width]).toEqual([top.roi.width, top.roi.width, top.roi.width]);
    expect(top.difference!.roi).toEqual(top.roi);
    expect(top.normRect).not.toEqual(plain[0]!.normRect);
    expect(crops.slice(1).map(c => [c.id, c.roi])).toEqual(plain.slice(1).map(c => [c.id, c.roi]));
  });

  it('a crop already narrow enough keeps its box and pixels; only the id changes', () => {
    const before = flat(800, 600, 200);
    const after = flat(800, 600, 200);
    fillRect(after, { x: 380, y: 200, width: 90, height: 40 }, [120, 130, 140]);
    const plain = rankCrops(before, after, [], 4);
    const crops = rankCropsWithOptions(before, after, [], 4, { amplifiedDifference: true });
    expect(plain[0]!.roi.width).toBeLessThanOrEqual(GENERAL_IMAGE_REVIEW_DIFFERENCE_MAX_WIDTH);
    expect(crops[0]!.id).toBe(`${plain[0]!.id}-diff`);
    expect(crops[0]!.roi).toEqual(plain[0]!.roi);
    expect(crops[0]!.before.data).toEqual(plain[0]!.before.data);
  });
});

/** Main (c7f927fb5) on the crowded scene without hotspots. */
const PLAIN_RETILE_ON_MAIN = '[[["crop-1","__global__","protected-detail",{"x":274,"y":113,"width":316,"height":313},{"left":2283,"top":1256,"right":4917,"bottom":4733}],["crop-4","__global__","control",{"x":0,"y":576,"width":256,"height":256},{"left":0,"top":6400,"right":2133,"bottom":9244}],["coverage-1","remove-mark","peak-change",{"x":164,"y":55,"width":420,"height":393},{"left":1367,"top":611,"right":4867,"bottom":4978}],["coverage-2","remove-mark","peak-change",{"x":621,"y":45,"width":436,"height":429},{"left":5175,"top":500,"right":8808,"bottom":5267}]],[]]';
