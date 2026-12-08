import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { guidedPatchFill } from './guidedPatchFill';

const width = 160, height = 120;
const roi = { x: 0, y: 0, width, height };

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return ((s >>> 16) & 0x7fff) / 0x7fff - 0.5;
  };
}

/** Grained wood around RGB 160 with a slow shading ramp. */
function wood(seed = 11): Raster {
  const rand = lcg(seed);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = 20 * Math.sin(y * 0.6 + 2.2 * Math.sin(x * 0.05)) + 6 * rand() + 0.12 * x - 8;
      const rgb = [166 + v, 158 + 0.9 * v, 146 + 0.7 * v];
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = Math.max(0, Math.min(255, Math.round(rgb[c]!)));
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, data };
}

function blurRgb(raster: Raster, sigma: number): Uint8Array {
  const radius = Math.ceil(3 * sigma);
  const k = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const tmp = new Float32Array(width * height * 3);
  const out = new Uint8Array(raster.data);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let j = -radius; j <= radius; j++) acc += k[j + radius]! * raster.data[(y * width + Math.min(width - 1, Math.max(0, x + j))) * 4 + c]!;
        tmp[(y * width + x) * 3 + c] = acc / sum;
      }
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let j = -radius; j <= radius; j++) acc += k[j + radius]! * tmp[(Math.min(height - 1, Math.max(0, y + j)) * width + x) * 3 + c]!;
        out[(y * width + x) * 4 + c] = Math.round(acc / sum);
      }
    }
  }
  return out;
}

/** A 28x28 hole whose right edge touches a protected strap (x >= 96) of the given colour. */
const HOLE = { x0: 68, y0: 46, size: 28 };
const STRAP_X = HOLE.x0 + HOLE.size;

function strapScene(strapRgb: readonly [number, number, number]) {
  const truth = wood();
  const woodLow = blurRgb(truth, 4);
  const strap = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = STRAP_X; x < STRAP_X + 18; x++) {
      strap[y * width + x] = 1;
      truth.data.set(strapRgb, (y * width + x) * 4);
    }
  }
  const hole = new Uint8Array(width * height);
  for (let y = HOLE.y0; y < HOLE.y0 + HOLE.size; y++) for (let x = HOLE.x0; x < HOLE.x0 + HOLE.size; x++) hole[y * width + x] = 255;
  // The mark: a dark plug over the wood. The guide is a LaMa stand-in that respected the protection: the right shading
  // of the wood (smoothed wood truth, never the strap) with its grain gone.
  const base = { width, height, data: truth.data.slice() };
  const guide = { width, height, data: truth.data.slice() };
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    base.data.set([40, 36, 42], i * 4);
    guide.data.set(woodLow.subarray(i * 4, i * 4 + 3), i * 4);
  }
  const excludedFrame = new Uint8Array(width * height);
  for (let i = 0; i < hole.length; i++) excludedFrame[i] = hole[i] || strap[i] ? 1 : 0;
  return { truth, base, guide, hole, strap, excludedFrame };
}

function errors(truth: Raster, result: Uint8Array, hole: Uint8Array) {
  const truthLow = blurRgb(truth, 4), resultLow = blurRgb({ width, height, data: result }, 4);
  const acc = { total: 0, hi: 0, near: 0, border: 0, n: 0, nNear: 0, nBorder: 0 };
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    const near = x >= STRAP_X - 6;
    const border = x < HOLE.x0 + 3 || y < HOLE.y0 + 3 || y >= HOLE.y0 + HOLE.size - 3 || x >= STRAP_X - 3;
    for (let c = 0; c < 3; c++) {
      const t = truth.data[i * 4 + c]!, r = result[i * 4 + c]!;
      const e = Math.abs(t - r);
      acc.total += e;
      acc.hi += Math.abs((t - truthLow[i * 4 + c]!) - (r - resultLow[i * 4 + c]!));
      acc.n++;
      if (near) { acc.near += e; acc.nNear++; }
      if (border) { acc.border += e; acc.nBorder++; }
    }
  }
  return { total: acc.total / acc.n, hi: acc.hi / acc.n, near: acc.near / acc.nNear, border: acc.border / acc.nBorder };
}

const fmt = (e: ReturnType<typeof errors>) => `near=${e.near.toFixed(2)} total=${e.total.toFixed(2)} hi=${e.hi.toFixed(2)} border=${e.border.toFixed(2)}`;

/**
 * Main (8b14e4dd7) declines both scenes: the strap leaks into its shading and grain, so its drift is 6.30 (dark) and
 * 4.59 (bright) against the 4-level ceiling and the touch-up returns nothing. With that ceiling lifted, its fill errs
 * by these truth MAEs: within 6 px of the strap / whole hole / high frequency / 3 px border strip.
 */
const MAIN = {
  dark: { near: 41.41, total: 19.62, hi: 16.11, border: 23.86 },
  bright: { near: 25.77, total: 15.80, hi: 13.71, border: 15.32 },
} as const;
const fills = new Map<string, Uint8Array>();

describe('guidedPatchFill beside a protected neighbour', () => {
  it.each([
    ['dark', [15, 15, 15]],
    ['bright', [245, 245, 245]],
  ] as const)('keeps a %s protected strap out of the fill shading', (name, rgb) => {
    const { truth, base, guide, hole, strap, excludedFrame } = strapScene(rgb);
    const started = performance.now();
    // Ungated, as the post-paid touch-up calls it: the gated guide-collapse measure still reads the strap edge as grain.
    const outcome = guidedPatchFill(base, guide, roi, hole, { excludedFrame, ungated: true });
    const ms = performance.now() - started;
    if (!outcome.ok) throw new Error(outcome.declined);
    const { result } = outcome;
    const fill = errors(truth, result.crop.data, hole);
    const guideError = errors(truth, guide.data, hole);
    console.info(`[guidedPatchFill.shadingMask] ${name} guide ${fmt(guideError)} | fill ${fmt(fill)}`
      + ` | drift=${result.shadingDrift.toFixed(2)} seam=${result.seamBlended} texture=${result.fillTextureRatio.toFixed(2)} ${ms.toFixed(0)}ms`);
    const main = MAIN[name];
    expect(result.contextMasked).toBe(true);
    expect(result.seamAligned).toBe(true);
    expect(result.shadingDrift).toBeLessThan(4);
    expect(fill.near).toBeLessThan(main.near);
    expect(fill.total).toBeLessThan(main.total);
    expect(fill.border).toBeLessThan(main.border);
    expect(fill.hi).toBeLessThan(main.hi);
    fills.set(name, result.crop.data);
    // Zero writes on the protected strap and outside the hole: the crop is the guide there, byte for byte.
    let writes = 0;
    for (let i = 0; i < hole.length; i++) {
      if (hole[i]) continue;
      if ([0, 1, 2, 3].some(c => result.crop.data[i * 4 + c] !== guide.data[i * 4 + c])) writes++;
    }
    expect(writes).toBe(0);
    expect(strap.some((s, i) => s && hole[i])).toBe(false);
  });

  it('fills the same pixels whatever the protected neighbour colour', () => {
    // Runs after both scenes: the strap no longer shapes the shading, the search context or the seam.
    expect(fills.size).toBe(2);
    expect(Buffer.from(fills.get('dark')!).equals(Buffer.from(fills.get('bright')!))).toBe(false);
    const { hole } = strapScene([15, 15, 15]);
    let differ = 0;
    for (let i = 0; i < hole.length; i++) {
      if (hole[i] && [0, 1, 2].some(c => fills.get('dark')![i * 4 + c] !== fills.get('bright')![i * 4 + c])) differ++;
    }
    expect(differ).toBe(0);
  });
});
