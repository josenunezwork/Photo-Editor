import { describe, expect, it } from 'vitest';
import { coverReviewChanges, GENERAL_IMAGE_REVIEW_DIFFERENCE_GAIN, rankCrops, rankCropsWithOptions, renderAmplifiedDifference } from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster, ResolvedMatte } from './layerProgramTypes';

// Synthetic scenes only (no photo data). Pins are fingerprints of main's output (4aedd7ccf) on these inputs, so
// any change to crop count, order, rectangles, reasons, scores or pixels on the no-hotspot path fails here.

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function textured(width: number, height: number, seed: number, base = 180, spread = 30): Raster {
  const rand = lcg(seed);
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const v = Math.round(base + (rand() - 0.5) * spread);
    data[i * 4] = v; data[i * 4 + 1] = Math.max(0, v - 10); data[i * 4 + 2] = Math.max(0, v - 20); data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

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

function copyRect(from: Raster, into: Raster, rect: PixelRect): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    const o = (y * from.width + rect.x) * 4;
    into.data.set(from.data.subarray(o, o + rect.width * 4), o);
  }
}

function matteOf(width: number, height: number, rects: readonly PixelRect[]): ResolvedMatte {
  const alpha = new Uint8Array(width * height);
  for (const r of rects) for (let y = r.y; y < r.y + r.height; y++) alpha.fill(255, y * width + r.x, y * width + r.x + r.width);
  return { roi: { x: 0, y: 0, width, height }, alpha, band: new Uint8Array(width * height), reliable: true };
}

function fnv(hash: number, value: number): number {
  return Math.imul(hash ^ (value & 0xff), 16777619) >>> 0;
}
function fingerprint(crops: readonly CropPair[]): string {
  let h = 2166136261;
  const text = JSON.stringify(crops.map(c => [c.id, c.layerId, c.roi, c.normRect, c.reason, c.score, c.before.roi, c.after.roi]));
  for (let i = 0; i < text.length; i++) h = fnv(h, text.charCodeAt(i));
  for (const c of crops) {
    for (const byte of c.before.data) h = fnv(h, byte);
    for (const byte of c.after.data) h = fnv(h, byte);
  }
  return `${crops.length}:${h.toString(16)}`;
}

/** A removal: one mark erased, a second matte component left untouched (skipped target). */
function removalScene() {
  const before = textured(900, 700, 7);
  fillRect(before, { x: 200, y: 180, width: 120, height: 60 }, [20, 20, 30]);
  fillRect(before, { x: 640, y: 420, width: 50, height: 40 }, [30, 25, 20]);
  const after: Raster = { ...before, data: before.data.slice() };
  copyRect(textured(900, 700, 99), after, { x: 196, y: 176, width: 128, height: 68 });
  const mattes = [{ layerId: 'remove-mark', matte: matteOf(900, 700, [{ x: 196, y: 176, width: 128, height: 68 }, { x: 636, y: 416, width: 58, height: 48 }]) }];
  return { before, after, mattes };
}

/** Scattered crumbs removed over a white table, no mattes. */
function scatteredScene() {
  const before = flat(1200, 900);
  const rand = lcg(3);
  for (let n = 0; n < 40; n++) fillRect(before, { x: 20 + Math.floor(rand() * 1150), y: 20 + Math.floor(rand() * 850), width: 5, height: 4 }, [150, 120, 90]);
  const after = flat(1200, 900);
  return { before, after };
}

/** A faint ghost: the mark is only partly faded inside its matte. */
function ghostScene() {
  const before = textured(640, 480, 11, 200, 12);
  for (let y = 150; y < 260; y++) for (let x = 180; x < 420; x++) if ((x + y) % 9 < 3) fillRect(before, { x, y, width: 1, height: 1 }, [40, 40, 40]);
  const after: Raster = { ...before, data: before.data.slice() };
  for (let i = 0; i < after.data.length; i += 4) {
    const p = i / 4, x = p % 640, y = Math.floor(p / 640);
    if (x >= 180 && x < 420 && y >= 150 && y < 260) for (let c = 0; c < 3; c++) after.data[i + c] = Math.round(after.data[i + c]! * 0.6 + 200 * 0.4);
  }
  return { before, after, mattes: [{ layerId: 'remove-ghost', matte: matteOf(640, 480, [{ x: 176, y: 146, width: 248, height: 118 }]) }] };
}

function crossGridScene() {
  const before = textured(800, 600, 5);
  fillRect(before, { x: 300, y: 200, width: 200, height: 200 }, [10, 10, 10]);
  const after = textured(1100, 800, 6);
  fillRect(after, { x: 400, y: 250, width: 300, height: 300 }, [10, 10, 10]);
  return { before, after };
}

const PINNED = {
  removal: '3:2c35a76a',
  removalNoControl: '2:80313d31',
  scattered: '4:da010094',
  ghost: '2:36681a2',
  crossGrid: '3:da7d7b5',
  untouched: '0:741638a5',
  coverRemoval: '3:2c35a76a',
  coverSmall: '1:7f413302',
} as const;

describe('rankCrops and coverReviewChanges output pinned to main when no hotspot is supplied', () => {
  const removal = removalScene();
  const scattered = scatteredScene();
  const ghost = ghostScene();
  const cross = crossGridScene();

  const runs: Record<keyof typeof PINNED, () => readonly CropPair[]> = {
    removal: () => rankCrops(removal.before, removal.after, removal.mattes, 4),
    removalNoControl: () => rankCropsWithOptions(removal.before, removal.after, removal.mattes, 3, { includeControl: false }),
    scattered: () => rankCrops(scattered.before, scattered.after, [], 4),
    ghost: () => rankCrops(ghost.before, ghost.after, ghost.mattes, 4),
    crossGrid: () => rankCrops(cross.before, cross.after, [], 4),
    untouched: () => rankCrops(removal.before, removal.before, [], 4),
    coverRemoval: () => coverReviewChanges(removal.before, removal.after, rankCrops(removal.before, removal.after, removal.mattes, 4), 6, 'remove-mark'),
    coverSmall: () => {
      const before = flat(256, 256);
      const after = flat(256, 256);
      fillRect(after, { x: 10, y: 10, width: 8, height: 8 }, [0, 0, 0]);
      fillRect(after, { x: 200, y: 200, width: 8, height: 8 }, [0, 0, 0]);
      return coverReviewChanges(before, after, [], 2, 'edit');
    },
  };

  for (const name of Object.keys(PINNED) as (keyof typeof PINNED)[]) {
    it(`${name}: every crop is at most 512 px a side and the output matches main`, () => {
      const crops = runs[name]();
      for (const c of crops) {
        expect(c.roi.width).toBeLessThanOrEqual(512);
        expect(c.roi.height).toBeLessThanOrEqual(512);
      }
      console.log(`pin ${name} ${fingerprint(crops)}`);
      expect(fingerprint(crops)).toBe(PINNED[name]);
    });
  }

  it('an empty hotspot list and no amplified view leave the output unchanged', () => {
    const plain = rankCrops(removal.before, removal.after, removal.mattes, 4);
    const withEmpty = rankCropsWithOptions(removal.before, removal.after, removal.mattes, 4, { hotspots: [], amplifiedDifference: false });
    expect(fingerprint(withEmpty)).toBe(fingerprint(plain));
    expect(withEmpty.some(c => 'difference' in c)).toBe(false);
  });
});

const covers = (crop: CropPair, x: number, y: number) =>
  x >= crop.roi.x && y >= crop.roi.y && x < crop.roi.x + crop.roi.width && y < crop.roi.y + crop.roi.height;

describe('externally supplied hotspot boxes', () => {
  // An unmasked crumb the edit skipped: identical in before and after, outside every matte, so delta is 0 there.
  const removal = removalScene();
  const crumb: PixelRect = { x: 60, y: 600, width: 14, height: 10 };
  fillRect(removal.before, crumb, [90, 60, 40]);
  fillRect(removal.after, crumb, [90, 60, 40]);

  it('the ranker alone never crops an unmasked skipped target', () => {
    const plain = rankCrops(removal.before, removal.after, removal.mattes, 4);
    expect(plain.some(c => covers(c, 66, 604))).toBe(false);
  });

  it('a hotspot gets the first native crop and the ranker keeps its own crops in order after it', () => {
    const plain = rankCrops(removal.before, removal.after, removal.mattes, 4);
    const seeded = rankCropsWithOptions(removal.before, removal.after, removal.mattes, 4, {
      hotspots: [{ box: crumb, reason: 'unchanged-target', layerId: 'remove-mark', score: 3 }],
    });
    console.log(`hotspot crops ${seeded.map(c => `${c.id}:${c.reason}@${c.roi.x},${c.roi.y},${c.roi.width}x${c.roi.height}`).join(' ')}`);
    expect(seeded[0]!.reason).toBe('unchanged-target');
    expect(seeded[0]!.layerId).toBe('remove-mark');
    expect(covers(seeded[0]!, 66, 604)).toBe(true);
    expect(seeded[0]!.roi.width).toBeLessThanOrEqual(512);
    expect(seeded[0]!.before.width).toBe(seeded[0]!.roi.width);
    // The plain ranking (two anomalies and a control) follows unchanged; ids renumber.
    expect(seeded.slice(1).map(c => [c.reason, c.roi])).toEqual(plain.map(c => [c.reason, c.roi]));
    expect(seeded.map(c => c.id)).toEqual(['crop-1', 'crop-2', 'crop-3', 'crop-4']);
  });

  it('hotspots leave one anomaly slot to the ranker, sort by score, drop invalid boxes and dedupe overlaps', () => {
    const plain = rankCrops(removal.before, removal.after, removal.mattes, 4);
    const seeded = rankCropsWithOptions(removal.before, removal.after, removal.mattes, 4, {
      hotspots: [
        { box: { x: 800, y: 40, width: 20, height: 20 }, score: 1 },
        { box: { x: Number.NaN, y: 0, width: 10, height: 10 }, score: 99 },
        { box: { x: 2000, y: 2000, width: 10, height: 10 }, score: 98 },
        { box: crumb, score: 5 },
        { box: { x: 61, y: 601, width: 12, height: 8 }, score: 4 },
        { box: { x: 400, y: 600, width: 20, height: 20 }, score: 2 },
      ],
    });
    expect(seeded).toHaveLength(4);
    expect(covers(seeded[0]!, 66, 604)).toBe(true);
    expect(covers(seeded[1]!, 410, 610)).toBe(true);
    expect(seeded[2]!.roi).toEqual(plain[0]!.roi);
    expect(seeded[3]!.reason).toBe('control');
  });

  it('a hotspot on an otherwise untouched photo is still cropped', () => {
    const plain = rankCrops(removal.before, removal.before, [], 4);
    expect(plain).toHaveLength(0);
    const seeded = rankCropsWithOptions(removal.before, removal.before, [], 4, { hotspots: [{ box: crumb }] });
    expect(seeded.length).toBeGreaterThan(0);
    expect(covers(seeded[0]!, 66, 604)).toBe(true);
    expect(seeded[0]!.layerId).toBe('__global__');
  });
});

describe('amplified difference view for the top crop', () => {
  const removal = removalScene();

  it('attaches a 4x |after - before| rendering of the same native region to the first non-control crop only', () => {
    const crops = rankCropsWithOptions(removal.before, removal.after, removal.mattes, 4, { amplifiedDifference: true });
    const plain = rankCrops(removal.before, removal.after, removal.mattes, 4);
    expect(crops.map(c => c.roi)).toEqual(plain.map(c => c.roi));
    const top = crops[0]!;
    expect(top.reason).not.toBe('control');
    const difference = top.difference!;
    expect(difference.width).toBe(top.after.width);
    expect(difference.height).toBe(top.after.height);
    expect(difference.roi).toEqual(top.roi);
    let checked = 0;
    for (let o = 0; o < difference.data.length; o += 4) {
      for (let c = 0; c < 3; c++) {
        expect(difference.data[o + c]).toBe(Math.min(255, GENERAL_IMAGE_REVIEW_DIFFERENCE_GAIN * Math.abs(top.after.data[o + c]! - top.before.data[o + c]!)));
        checked++;
      }
      expect(difference.data[o + 3]).toBe(255);
    }
    console.log(`difference values checked ${checked}`);
    expect(crops.slice(1).every(c => c.difference === undefined)).toBe(true);
  });

  it('weights a colour change by shared opacity and counts an alpha change in full', () => {
    const roi = { x: 0, y: 0, width: 2, height: 1 };
    const before = { width: 2, height: 1, roi, data: new Uint8Array([10, 10, 10, 255, 10, 10, 10, 255]) };
    const after = { width: 2, height: 1, roi, data: new Uint8Array([13, 10, 100, 255, 10, 10, 10, 200]) };
    expect([...renderAmplifiedDifference(before, after).data]).toEqual([12, 0, 255, 255, 220, 220, 220, 255]);
  });
});
