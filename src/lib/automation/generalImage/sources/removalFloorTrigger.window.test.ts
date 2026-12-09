import { describe, expect, it } from 'vitest';
import type { PixelRect, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  measureRemovalDraftDefects,
  removalDraftDefectsForTest,
  type RemovalDraftDefectInput,
  type RemovalDraftDefectOptions,
} from './removalFloorTrigger';
import { fitSurroundPlane } from './removalWitnessKernel';

/**
 * The witness measures on a window of the matte roi around the mark and core. Every score, kind and hotspot box must
 * equal the whole-roi measurement on the same input, bit for bit, at the default and the advisory reach.
 */

const { measureWholeRoi, witnessWindow, WITNESS_WINDOW_REACH, WITNESS_WINDOW_ADVISORY_REACH } = removalDraftDefectsForTest;

type Rgb = readonly [number, number, number];

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface Blob { readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number }

/** 255 inside, a soft 1-127 rim one pixel wide, 0 outside (so alpha >= 128 and alpha != 0 differ). */
function coverage(blobs: readonly Blob[], x: number, y: number, grow = 0): number {
  let best = 0;
  for (const b of blobs) {
    const d = Math.hypot((x - b.cx) / (b.rx + grow), (y - b.cy) / (b.ry + grow));
    const edge = (1 - d) * Math.min(b.rx + grow, b.ry + grow);
    best = Math.max(best, edge >= 0.5 ? 255 : edge >= -0.5 ? Math.round(64 + 60 * (edge + 0.5)) : 0);
  }
  return best;
}

interface Scene {
  readonly name: string;
  readonly input: RemovalDraftDefectInput;
}

interface SceneSpec {
  readonly name: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly roi?: PixelRect;
  readonly blobs: (r: () => number, roi: PixelRect) => Blob[];
  /** Fill style inside the matte. */
  readonly fill: 'flat' | 'ghost' | 'offset' | 'blotch' | 'texture' | 'specks' | 'half-flat';
  readonly core?: 'none' | 'inner' | 'outside' | 'alpha';
  /** A cast shadow kept in the draft beside the first blob. */
  readonly shadow?: boolean;
  /** A bright halo just outside the matte in the draft. */
  readonly halo?: boolean;
}

function buildScene(spec: SceneSpec): Scene {
  const r = rng(spec.seed);
  const { width, height } = spec;
  const roi = spec.roi ?? { x: 0, y: 0, width, height };
  const blobs = spec.blobs(r, roi);
  const tilt = (r() - 0.5) * 0.4;
  const period = 5 + r() * 9;
  const backdrop = (x: number, y: number, noise: number): Rgb => {
    const t = 110 + tilt * x + 0.15 * y + 18 * Math.sin(x / period) + noise * 14;
    return [t, t * 0.92, t * 0.8];
  };
  const before = new Uint8Array(width * height * 4);
  const draft = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(roi.width * roi.height);
  const core = new Uint8Array(roi.width * roi.height);
  const first = blobs[0]!;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const lx = x - roi.x, ly = y - roi.y;
      const inRoi = lx >= 0 && ly >= 0 && lx < roi.width && ly < roi.height;
      const a = inRoi ? coverage(blobs, lx, ly) : 0;
      const markCov = inRoi ? coverage(blobs, lx, ly, -1) : 0;
      if (inRoi) {
        alpha[ly * roi.width + lx] = a;
        if (spec.core === 'inner') core[ly * roi.width + lx] = coverage(blobs, lx, ly, -3) >= 128 ? 255 : 0;
        if (spec.core === 'outside') core[ly * roi.width + lx] = coverage(blobs.map(b => ({ ...b, cx: b.cx + 4 })), lx, ly, 2);
      }
      const bg = backdrop(x, y, r() - 0.5);
      const mark: Rgb = [200 + 30 * r(), 40, 60];
      const src = markCov >= 128 ? mark : bg;
      let shade = 1;
      if (spec.shadow && inRoi) {
        const d = Math.hypot((lx - first.cx - first.rx * 0.6) / (first.rx + 22), (ly - first.cy) / (first.ry + 10));
        if (d < 1 && a === 0) shade = 0.72;
      }
      before.set([src[0] * shade, src[1] * shade, src[2] * shade, 255].map(v => Math.max(0, Math.min(255, Math.round(v)))), o);
      let out: Rgb = [src[0] * shade, src[1] * shade, src[2] * shade];
      if (a >= 128) {
        const n = r() - 0.5;
        switch (spec.fill) {
          case 'flat': out = [118, 109, 94]; break;
          case 'ghost': out = bg.map((v, c) => 0.5 * v + 0.5 * mark[c]!) as unknown as Rgb; break;
          case 'offset': out = backdrop(x, y, n).map(v => v + 16) as unknown as Rgb; break;
          case 'blotch': {
            const k = Math.max(0, 1 - Math.hypot(lx - first.cx, ly - first.cy) / (0.7 * first.rx));
            out = backdrop(x, y, n).map(v => v - 30 * k) as unknown as Rgb;
            break;
          }
          case 'texture': out = backdrop(x, y, n); break;
          case 'half-flat': out = lx < first.cx ? backdrop(x, y, n) : [118, 109, 94]; break;
          case 'specks': out = r() < 0.5 ? mark : backdrop(x, y, n); break;
        }
      } else if (spec.halo && inRoi && a === 0 && coverage(blobs, lx, ly, 2) > 0) {
        out = [235, 235, 235];
      }
      draft.set([...out.map(v => Math.max(0, Math.min(255, Math.round(v)))), 255], o);
    }
  }
  const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true };
  return {
    name: spec.name,
    input: {
      before: { width, height, data: before },
      draft: { width, height, data: draft },
      matte,
      ...(spec.core && spec.core !== 'none' ? { core: spec.core === 'alpha' ? alpha.slice() : core } : {}),
    },
  };
}

const one = (rx: number, ry = rx) => (r: () => number, roi: PixelRect): Blob[] => [{
  cx: roi.width * (0.3 + 0.4 * r()), cy: roi.height * (0.3 + 0.4 * r()), rx, ry,
}];

const SPECS: readonly SceneSpec[] = [
  { name: 'single mark, flat fill, no core', seed: 1, width: 420, height: 320, blobs: one(16), fill: 'flat' },
  { name: 'single mark, ghost outline, distinct inner core', seed: 2, width: 420, height: 320, blobs: one(20, 14), fill: 'ghost', core: 'inner' },
  {
    name: 'scattered small marks, specks left', seed: 3, width: 420, height: 320, fill: 'specks', core: 'alpha',
    blobs: (r, roi) => Array.from({ length: 6 }, () => ({ cx: 20 + r() * (roi.width - 40), cy: 20 + r() * (roi.height - 40), rx: 3 + r() * 5, ry: 3 + r() * 5 })),
  },
  { name: 'mark on the top-left frame edge', seed: 4, width: 400, height: 300, blobs: () => [{ cx: 4, cy: 9, rx: 18, ry: 14 }], fill: 'offset' },
  {
    name: 'mark on the bottom-right frame edge, halo', seed: 5, width: 401, height: 299, halo: true, fill: 'texture',
    blobs: (_, roi) => [{ cx: roi.width - 6, cy: roi.height - 3, rx: 15, ry: 20 }],
  },
  { name: 'core reaching outside the matte, soft values', seed: 6, width: 420, height: 320, blobs: one(14), fill: 'ghost', core: 'outside' },
  { name: 'cast shadow beside the mark, no core', seed: 7, width: 440, height: 330, blobs: one(18), fill: 'texture', shadow: true },
  {
    name: 'matte at an odd offset in a larger frame', seed: 8, width: 480, height: 360, fill: 'offset', core: 'inner',
    roi: { x: 37, y: 23, width: 391, height: 301 }, blobs: one(17, 22),
  },
  {
    name: 'odd offset, mark near the roi edge, shadow', seed: 9, width: 470, height: 350, fill: 'flat', shadow: true,
    roi: { x: 53, y: 41, width: 379, height: 287 }, blobs: (_, roi) => [{ cx: roi.width - 12, cy: 30, rx: 16, ry: 12 }],
  },
  { name: 'large mark with an interior blotch', seed: 10, width: 520, height: 400, blobs: one(46, 40), fill: 'blotch', core: 'alpha' },
  { name: 'large mark, half of the fill flat', seed: 13, width: 520, height: 400, blobs: one(48, 44), fill: 'half-flat' },
  {
    name: 'long thin cable', seed: 11, width: 460, height: 340, fill: 'flat',
    blobs: (r, roi) => [{ cx: roi.width / 2 + (r() - 0.5) * 40, cy: roi.height / 2, rx: 110, ry: 3.2 }],
  },
  {
    name: 'two distant marks, halo, distinct core', seed: 12, width: 520, height: 380, fill: 'offset', halo: true, core: 'inner',
    roi: { x: 11, y: 7, width: 497, height: 361 },
    blobs: (_, roi) => [{ cx: 40, cy: 50, rx: 14, ry: 12 }, { cx: roi.width - 60, cy: roi.height - 45, rx: 12, ry: 16 }],
  },
];

const OPTIONS: readonly RemovalDraftDefectOptions[] = [{}, { advisory: true }];

function windowOf(input: RemovalDraftDefectInput, options: RemovalDraftDefectOptions): PixelRect {
  const { roi, alpha } = input.matte;
  const core = input.core && input.core.length === alpha.length ? input.core : alpha;
  return witnessWindow(alpha, core, roi.width, roi.height,
    options.advisory ? WITNESS_WINDOW_ADVISORY_REACH : WITNESS_WINDOW_REACH);
}

describe('measureRemovalDraftDefects on the mark window equals the whole-roi measure', () => {
  const scenes = SPECS.map(buildScene);
  let cropped = 0;
  let fired = 0;
  let hotspots = 0;
  for (const scene of scenes) {
    for (const options of OPTIONS) {
      it(`${scene.name}${options.advisory ? ' (advisory)' : ''}`, () => {
        const reference = measureWholeRoi(scene.input, options);
        const windowed = measureRemovalDraftDefects(scene.input, options);
        expect(windowed).toStrictEqual(reference);
        const area = windowOf(scene.input, options);
        if (area.width * area.height < scene.input.matte.roi.width * scene.input.matte.roi.height) cropped += 1;
        if (reference.kinds.length) fired += 1;
        hotspots += reference.localHotspots?.length ?? 0;
      });
    }
  }
  it('measured on a smaller window in most cases and exercised the defect reads', () => {
    // The guard is only meaningful if the window really cut the roi and the reads produced kinds and hotspot boxes.
    console.info(`[witness window] cropped ${cropped}/${scenes.length * OPTIONS.length}, fired ${fired}, hotspots ${hotspots}`);
    expect(cropped).toBeGreaterThanOrEqual(20);
    expect(fired).toBeGreaterThanOrEqual(12);
    expect(hotspots).toBeGreaterThanOrEqual(3);
  });
});

describe('measureRemovalDraftDefects on a full-frame matte', () => {
  it('a 120 px mark in a 1536x1024 roi: identical, and faster than the whole roi', () => {
    const scene = buildScene({ name: 'full frame', seed: 99, width: 1536, height: 1024, blobs: () => [{ cx: 700, cy: 500, rx: 60, ry: 60 }], fill: 'flat' });
    // Arms alternate which runs first each round, so warm-up and load drift fall on both; each reports its median.
    const timeArms = (a: () => unknown, b: () => unknown): [number, number] => {
      const times: [number[], number[]] = [[], []];
      const arms = [a, b];
      for (let k = 0; k < 6; k += 1) {
        for (const arm of k % 2 ? [1, 0] : [0, 1]) {
          const t0 = performance.now();
          arms[arm]!();
          times[arm]!.push(performance.now() - t0);
        }
      }
      const median = (list: number[]) => { const sorted = [...list].sort((x, y) => x - y); return (sorted[2]! + sorted[3]!) / 2; };
      return [median(times[0]), median(times[1])];
    };
    for (const options of OPTIONS) {
      const reference = measureWholeRoi(scene.input, options);
      expect(measureRemovalDraftDefects(scene.input, options)).toStrictEqual(reference);
      const [whole, windowed] = timeArms(() => measureWholeRoi(scene.input, options),
        () => measureRemovalDraftDefects(scene.input, options));
      console.info(`[witness window] full frame${options.advisory ? ' advisory' : ''}: whole ${whole.toFixed(1)} ms, `
        + `window ${windowed.toFixed(1)} ms, ratio ${(whole / windowed).toFixed(1)}x; kinds ${reference.kinds.join(',')}`);
      expect(windowed).toBeLessThan(whole);
    }
  });
});

describe('fitSurroundPlane on a window placed at its origin', () => {
  it('fits the whole-grid plane bit for bit; window coordinates alone do not', () => {
    const r = rng(5);
    const w = 300, h = 220;
    const values = new Float32Array(w * h).map((_, i) => 40 + 0.137 * (i % w) - 0.071 * Math.floor(i / w) + 6 * (r() - 0.5));
    const ring = (x: number, y: number) => {
      const d = Math.hypot(x - 170, y - 120);
      return d >= 30 && d <= 52;
    };
    const all = Int32Array.from({ length: w * h }, (_, i) => i).filter(i => ring(i % w, Math.floor(i / w)));
    const whole = fitSurroundPlane(values, i => ring(i % w, Math.floor(i / w)), w, h, all)!;
    const area = { x: 96, y: 48, width: 192, height: 144 };
    const local = new Float32Array(area.width * area.height);
    const picked: number[] = [];
    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        local[y * area.width + x] = values[(y + area.y) * w + x + area.x]!;
        if (ring(x + area.x, y + area.y)) picked.push(y * area.width + x);
      }
    }
    const select = (i: number) => ring((i % area.width) + area.x, Math.floor(i / area.width) + area.y);
    const placed = fitSurroundPlane(local, select, area.width, area.height, Int32Array.from(picked), 48, area)!;
    const unplaced = fitSurroundPlane(local, select, area.width, area.height, Int32Array.from(picked))!;
    let differs = 0;
    for (let y = 0; y < area.height; y += 1) {
      for (let x = 0; x < area.width; x += 1) {
        expect(placed.at(x + area.x, y + area.y)).toBe(whole.at(x + area.x, y + area.y));
        if (unplaced.at(x, y) !== whole.at(x + area.x, y + area.y)) differs += 1;
      }
    }
    expect(placed.spread).toBe(whole.spread);
    // Without the origin the same fit drifts in the last bits: the reason the window passes it.
    expect(differs).toBeGreaterThan(0);
  });
});
