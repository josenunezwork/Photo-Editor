import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  coverReviewChangesWithRemainder, criticKernelReductionStats, dilateSquare, generalImageChangeAtlas, generalImageCriticCoverage,
  rankCropsWithOptions, type RankCropsOptions,
} from './criticCoverageKernel';
import type { PixelRect, Raster, ResolvedMatte } from './layerProgramTypes';

// Synthetic scenes only (no photo data). The ranker's shared reductions (one delta pass feeding the ranker and its
// change atlas, one alpha pass per matte, one summed-area table per weight plane however many passes search it) must
// leave every output exactly as it was: each scene's serialised result (crop boxes, scores, reasons, pixel bytes as
// sha256) is pinned to the digest the pre-change kernel produced on the same inputs.

type Matte = Readonly<{ layerId: string; matte: ResolvedMatte }>;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** A textured opaque frame (smooth gradient, grain and a few hard-edged blocks) so rim, ghost and detail paths have edges. */
function textured(width: number, height: number, seed: number, alpha = 255): Raster {
  const next = rng(seed), data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4, base = 120 + Math.round(60 * Math.sin(x / 37) * Math.cos(y / 53));
    data[o] = base + Math.floor(next() * 6); data[o + 1] = base - 10 + Math.floor(next() * 6); data[o + 2] = base + 15 + Math.floor(next() * 6); data[o + 3] = alpha;
  }
  for (let k = 0; k < 6; k++) {
    const bx = Math.floor(next() * (width - 40)), by = Math.floor(next() * (height - 40));
    fill({ width, height, data }, { x: bx, y: by, width: 30, height: 30 }, [20, 20, 20]);
  }
  return { width, height, data };
}

function copy(raster: Raster): Raster { return { width: raster.width, height: raster.height, data: raster.data.slice() }; }

function fill(raster: Raster, rect: PixelRect, rgb: readonly number[], alpha?: number): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    const o = (y * raster.width + x) * 4;
    raster.data[o] = rgb[0]!; raster.data[o + 1] = rgb[1]!; raster.data[o + 2] = rgb[2]!;
    if (alpha !== undefined) raster.data[o + 3] = alpha;
  }
}

/** Adds `amount` to every channel in `rect` (a faint, coherent change). */
function shift(raster: Raster, rect: PixelRect, amount: number): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) {
    const o = (y * raster.width + x) * 4;
    for (let c = 0; c < 3; c++) raster.data[o + c] = Math.max(0, Math.min(255, raster.data[o + c]! + amount));
  }
}

/** An ROI-packed ellipse matte; `band` adds its one-pixel boundary ring, `fullFrame` stores both full-frame. */
function matte(layerId: string, roi: PixelRect, width: number, height: number, opts: { band?: boolean; fullFrame?: boolean } = {}): Matte {
  const alpha = new Uint8Array(roi.width * roi.height), band = new Uint8Array(opts.band ? roi.width * roi.height : 0);
  const cx = roi.width / 2, cy = roi.height / 2;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const r = ((x - cx) / cx) ** 2 + ((y - cy) / cy) ** 2;
    if (r <= 1) alpha[y * roi.width + x] = r > 0.8 ? 100 : 255;
    if (opts.band && r > 0.85 && r <= 1.15) band[y * roi.width + x] = 255;
  }
  if (!opts.fullFrame) return { layerId, matte: { roi, alpha, band, reliable: true } };
  const full = (packed: Uint8Array) => {
    const out = new Uint8Array(width * height);
    if (!packed.length) return new Uint8Array(0);
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const fx = roi.x + x, fy = roi.y + y;
      if (fx >= 0 && fy >= 0 && fx < width && fy < height) out[fy * width + fx] = packed[y * roi.width + x]!;
    }
    return out;
  };
  return { layerId, matte: { roi, alpha: full(alpha), band: full(band), reliable: true } };
}

interface Scene { readonly before: Raster; readonly after: Raster; readonly mattes: readonly Matte[]; readonly k: number; readonly options: RankCropsOptions; readonly slots?: number }

const SCENES: Record<string, () => Scene> = {
  oneEdit: () => {
    const before = textured(400, 300, 1), after = copy(before);
    fill(after, { x: 150, y: 100, width: 60, height: 40 }, [200, 40, 40]);
    return { before, after, mattes: [matte('L1', { x: 130, y: 80, width: 100, height: 80 }, 400, 300)], k: 4, options: {} };
  },
  twoDisjointEdits: () => {
    const before = textured(640, 480, 2), after = copy(before);
    fill(after, { x: 40, y: 40, width: 50, height: 50 }, [250, 250, 250]);
    fill(after, { x: 500, y: 380, width: 70, height: 60 }, [10, 90, 200]);
    shift(after, { x: 300, y: 200, width: 48, height: 48 }, 9); // faint ghost, outside both mattes (spill + faint passes)
    return {
      before, after, k: 4, options: { amplifiedDifference: true },
      mattes: [matte('A', { x: 20, y: 20, width: 90, height: 90 }, 640, 480, { band: true }), matte('B', { x: 480, y: 360, width: 110, height: 100 }, 640, 480, { fullFrame: true, band: true })],
    };
  },
  tallRemainder: () => {
    const before = textured(1000, 1000, 3), after = copy(before);
    fill(after, { x: 24, y: 440, width: 460, height: 120 }, [30, 60, 90]);
    fill(after, { x: 24, y: 32, width: 460, height: 8 }, [30, 60, 90]);
    fill(after, { x: 24, y: 976, width: 460, height: 8 }, [30, 60, 90]);
    fill(after, { x: 800, y: 900, width: 20, height: 20 }, [30, 60, 90]);
    return { before, after, mattes: [], k: 4, options: {}, slots: 5 };
  },
  pairMerge: () => {
    const before = textured(1792, 512, 4), after = copy(before);
    fill(after, { x: 440, y: 380, width: 60, height: 60 }, [30, 60, 90]);
    fill(after, { x: 20, y: 20, width: 8, height: 8 }, [30, 60, 90]);
    fill(after, { x: 560, y: 400, width: 20, height: 20 }, [30, 60, 90]);
    for (let tile = 2; tile < 4; tile++) fill(after, { x: tile * 512 + 246, y: 250, width: 20, height: 20 }, [30, 60, 90]);
    return { before, after, mattes: [], k: 4, options: { hotspots: [{ box: { x: 20, y: 20, width: 8, height: 8 } }] }, slots: 4 };
  },
  unchangedTarget: () => {
    const before = textured(500, 400, 5), after = copy(before);
    fill(after, { x: 380, y: 300, width: 40, height: 40 }, [220, 220, 60]);
    return {
      before, after, k: 4, options: {},
      mattes: [matte('skipped', { x: 60, y: 60, width: 150, height: 120 }, 500, 400), matte('done', { x: 360, y: 280, width: 80, height: 80 }, 500, 400)],
    };
  },
  transparentSource: () => {
    const before = textured(300, 300, 6, 0), after = copy(before);
    fill(after, { x: 50, y: 50, width: 200, height: 200 }, [120, 120, 120], 255); // alpha-only and colour change
    for (let y = 0; y < 300; y++) for (let x = 0; x < 40; x++) after.data[(y * 300 + x) * 4 + 3] = 255; // alpha only
    return { before, after, mattes: [matte('cut', { x: 40, y: 40, width: 220, height: 220 }, 300, 300)], k: 4, options: { includeControl: false } };
  },
  tiesBetweenEqualBoxes: () => {
    const before = { width: 600, height: 300, data: new Uint8Array(600 * 300 * 4).fill(180) };
    for (let i = 3; i < before.data.length; i += 4) before.data[i] = 255;
    const after = copy(before);
    fill(after, { x: 100, y: 120, width: 40, height: 40 }, [20, 20, 20]);
    fill(after, { x: 460, y: 120, width: 40, height: 40 }, [20, 20, 20]);
    return { before, after, mattes: [], k: 4, options: {} };
  },
  largeComponentParts: () => {
    const before = textured(1400, 900, 7), after = copy(before);
    fill(after, { x: 100, y: 100, width: 1100, height: 30 }, [250, 10, 10]); // wider than 512: split into atlas parts
    fill(after, { x: 100, y: 700, width: 4, height: 4 }, [250, 10, 10]); // below MIN_COMPONENT
    return { before, after, mattes: [matte('wide', { x: 80, y: 60, width: 1140, height: 110 }, 1400, 900, { band: true })], k: 4, options: {} };
  },
  crossGrid: () => {
    const before = textured(400, 300, 8), after = textured(800, 600, 9);
    return { before, after, mattes: [], k: 4, options: {} };
  },
};

function serial(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) return createHash('sha256').update(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)).digest('hex');
  if (Array.isArray(value)) return value.map(serial);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, serial((value as Record<string, unknown>)[key])]));
  return value;
}

function digest(scene: Scene): string {
  const { before, after, mattes, k, options } = scene;
  const ranked = rankCropsWithOptions(before, after, mattes, k, options);
  const sameGrid = before.width === after.width && before.height === after.height;
  const covered = sameGrid ? coverReviewChangesWithRemainder(before, after, ranked, scene.slots ?? k, mattes[0]?.layerId ?? 'L') : null;
  const atlas = sameGrid ? generalImageChangeAtlas({ source: before.data, candidate: after.data, width: before.width, height: before.height, views: [] }) : null;
  const coverage = sameGrid ? generalImageCriticCoverage({
    source: before.data, candidate: after.data, width: before.width, height: before.height, subject: null, maxPairs: 6,
    views: [{ x: 0, y: 0, width: Math.floor(before.width / 3), height: before.height }],
  }) : null;
  return createHash('sha256').update(JSON.stringify(serial({ ranked, covered, atlas, coverage }))).digest('hex');
}

// Recorded on the pre-change kernel (main at 65b10a91c3) with the same scenes.
const MAIN_DIGESTS: Record<string, string> = {
  oneEdit: 'f07be6bc05fe8c885982e733ce1ebdeb90c851888d55ac6e6d2402fe649f6cca',
  twoDisjointEdits: '5cd19d9ad66a0ec09575ac60406a4d8da6e2b8c02d573ed91f7723897dafce65',
  tallRemainder: 'e689a684c4ad76fcb4f2ab6fc911ce0003c4dbec0d69b6622635066ff6302bb1',
  pairMerge: '59d37c21c7a21bc66bfc53d02e6d9390f875a26d89c28d40f1ce8bb234e29d5e',
  unchangedTarget: 'a09eb27429a7974cde0b69a5f9d4a60f9e91a5c33c7db65d508121f66a783e7c',
  transparentSource: 'a18824f74ff5b7afb51c44c876fa9f808966b4990a9fe4c95a1e210399f70b5f',
  tiesBetweenEqualBoxes: '691dbe828d03aa17cc31d52d99175f2a6e91e8143dd09648f7d2da805bb5de45',
  largeComponentParts: 'b4f98442bb07b27165e9a8cd21964f0fae819eab946520ee876701185d9a2ac4',
  crossGrid: '67188aca140970e5a9643cfd62216170f481fc8e057973d10be7405c0e55c79d',
};

describe('criticCoverageKernel shared reductions', () => {
  beforeEach(() => {
    // Guarded so the digest cases still run against a kernel without the counters (how the digests were recorded).
    const stats = criticKernelReductionStats as typeof criticKernelReductionStats | undefined;
    if (stats) { stats.deltaPasses = 0; stats.peakIntegrals = 0; stats.matteAlphaPasses = 0; }
  });

  it('runs one delta pass, one alpha pass per matte and one summed-area table per weight plane per ranking', () => {
    const scene = SCENES.twoDisjointEdits!();
    const crops = rankCropsWithOptions(scene.before, scene.after, scene.mattes, scene.k, scene.options);
    expect(crops.length).toBeGreaterThan(0);
    expect(criticKernelReductionStats.deltaPasses).toBe(1);
    expect(criticKernelReductionStats.matteAlphaPasses).toBe(scene.mattes.length);
    // Spill, ghost, faint, seam, interior and detail planes at most: their two-pass searches share one table each.
    expect(criticKernelReductionStats.peakIntegrals).toBeGreaterThanOrEqual(4);
    expect(criticKernelReductionStats.peakIntegrals).toBeLessThanOrEqual(6);
  });

  it('cross-grid detail search builds one table for its three passes', () => {
    const scene = SCENES.crossGrid!();
    const crops = rankCropsWithOptions(scene.before, scene.after, scene.mattes, scene.k, scene.options);
    expect(crops.length).toBe(3);
    expect(criticKernelReductionStats.peakIntegrals).toBe(1);
  });

  it.each(Object.keys(SCENES))('%s: ranking, coverage and atlas equal the pre-change kernel', name => {
    const value = digest(SCENES[name]!());
    if (process.env.CRITIC_KERNEL_PRINT_DIGESTS) console.log(`DIGEST ${name} ${value}`);
    expect(value).toBe(MAIN_DIGESTS[name]);
  });

  it('dilateSquare matches a direct (2r+1)-square dilation', () => {
    const next = rng(11);
    for (const [width, height, radius] of [[37, 23, 0], [37, 23, 1], [64, 9, 15], [9, 64, 15], [120, 80, 12], [1, 50, 3], [50, 1, 3]] as const) {
      const mask = new Uint8Array(width * height);
      for (let i = 0; i < mask.length; i++) mask[i] = next() < 0.02 ? (next() < 0.5 ? 1 : 7) : 0;
      const expected = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        let hit = 0;
        for (let dy = -radius; dy <= radius && !hit; dy++) for (let dx = -radius; dx <= radius && !hit; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[ny * width + nx]) hit = 1;
        }
        expected[y * width + x] = hit;
      }
      expect(Array.from(dilateSquare(mask, width, height, radius))).toEqual(Array.from(expected));
    }
  });
});
