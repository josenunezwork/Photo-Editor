import { describe, expect, it, vi } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { inpaintDetailed } from '@/lib/patchMatch';
import { GUIDED_PATCH_FILL, cleanSourcePatches, guidedPatchFill } from './guidedPatchFill';

const searches = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/patchMatch', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/patchMatch')>();
  return {
    ...original,
    inpaintDetailed: (...args: Parameters<typeof original.inpaintDetailed>) => {
      searches.count++;
      return original.inpaintDetailed(...args);
    },
  };
});

const width = 160, height = 120;
const roi = { x: 0, y: 0, width, height };
const SEALED = 'A protected part runs along a whole side of the hole; grain without a phase anchor there would err more than the guide.';
const NO_SOURCE = 'No clean textured source patch is near the hole.';

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return ((s >>> 16) & 0x7fff) / 0x7fff - 0.5;
  };
}

/** The wood of `guidedPatchFill.shadingMask.test.ts`. */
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

/**
 * A 28x28 hole whose right side touches an 18 px protected strap over `rows` (the whole frame height seals that side).
 * The guide is the hole flattened to its mean, `offset` levels off: a LaMa stand-in with the grain gone.
 */
function strapScene(strapRgb: readonly number[], rows: readonly [number, number], offset = 0) {
  const truth = wood();
  const hole = new Uint8Array(width * height);
  const excludedFrame = new Uint8Array(width * height);
  for (let y = 46; y < 74; y++) for (let x = 68; x < 96; x++) hole[y * width + x] = 255;
  for (let y = rows[0]; y < rows[1]; y++) {
    for (let x = 96; x < 114; x++) {
      excludedFrame[y * width + x] = 1;
      truth.data.set(strapRgb, (y * width + x) * 4);
    }
  }
  const base = { width, height, data: truth.data.slice() };
  const guide = { width, height, data: truth.data.slice() };
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    excludedFrame[i] = 1;
    base.data.set([40, 36, 42], i * 4);
    guide.data.set([150 + offset, 143 + offset, 133 + offset], i * 4);
  }
  return { base, guide, hole, excludedFrame };
}

const FULL = [0, height] as const;
const VARIANTS = [
  ['dark gated', [15, 15, 15], 0, {}],
  ['bright gated', [245, 245, 245], 0, {}],
  ['dark ungated, guide 7 dark', [15, 15, 15], -7, { ungated: true }],
  ['bright ungated, guide 7 dark', [245, 245, 245], -7, { ungated: true }],
  ['dark ungated at a 2x native grid', [15, 15, 15], 0, { ungated: true, scale: 2 }],
] as const;

describe('guidedPatchFill decides a sealed side before the texture search', () => {
  it.each(VARIANTS)('declines beside a %s strap with main\'s object and no PatchMatch pass', (_, rgb, offset, options) => {
    const { base, guide, hole, excludedFrame } = strapScene(rgb, FULL, offset);
    searches.count = 0;
    const outcome = guidedPatchFill(base, guide, roi, hole, { excludedFrame, ...options });
    // Main (7cd5ee3c1) returned this same object after one full `inpaintDetailed` pass.
    expect(outcome).toStrictEqual({ ok: false, declined: SEALED });
    expect(searches.count).toBe(0);
  });

  it('still runs the search beside a strap that seals no side', () => {
    const { base, guide, hole, excludedFrame } = strapScene([15, 15, 15], [54, 66]);
    searches.count = 0;
    const outcome = guidedPatchFill(base, guide, roi, hole, { excludedFrame, ungated: true });
    expect(searches.count).toBe(1);
    expect(outcome.ok).toBe(true);
  });

  it.each([['gated', {}], ['ungated', { ungated: true }]] as const)(
    'keeps main\'s reason when a sealed hole also has no clean source patch (%s)', (_, options) => {
      // Only isolated surround pixels are clean: at least 64 of them, yet no 7x7 patch is free of exclusion.
      const { base, guide, hole, excludedFrame } = strapScene([15, 15, 15], FULL);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) if (!hole[y * width + x] && (x % 4 || y % 4)) excludedFrame[y * width + x] = 1;
      }
      searches.count = 0;
      const outcome = guidedPatchFill(base, guide, roi, hole, { excludedFrame, ...options });
      // Main (7cd5ee3c1): the search ran and found no source, so its reason preceded the sealed one.
      expect(outcome).toStrictEqual({ ok: false, declined: NO_SOURCE });
      expect(searches.count).toBe(0);
    });
});

describe('cleanSourcePatches', () => {
  it('counts exactly the source patches inpaintDetailed accepts', () => {
    const rand = lcg(5);
    let checked = 0;
    for (const [w, h] of [[40, 30], [9, 9], [6, 20], [70, 71]] as const) {
      for (const patchSize of [3, 5, 7, 8, 11, 13]) {
        for (const density of [0, 0.002, 0.02, 0.2]) {
          const count = w * h;
          const hole = new Uint8Array(count), exclusion = new Uint8Array(count);
          for (let y = Math.floor(h / 3); y < Math.floor(h / 2); y++) for (let x = Math.floor(w / 3); x < Math.floor(w / 2); x++) hole[y * w + x] = 1;
          for (let i = 0; i < count; i++) if (rand() + 0.5 < density) exclusion[i] = 1;
          const data = new Uint8ClampedArray(count * 4).map(() => 128 + Math.round(40 * rand()));
          const expected = inpaintDetailed({ width: w, height: h, data }, hole, {
            patchSize, iterations: 1, excludeSourceMask: exclusion,
          }).validSources;
          expect(cleanSourcePatches(hole, exclusion, w, h, patchSize)).toBe(expected);
          checked++;
        }
      }
    }
    expect(checked).toBe(96);
    expect(GUIDED_PATCH_FILL.minSourcePatches).toBe(64);
  });

  it('is zero for an empty or full hole, as inpaintDetailed is', () => {
    expect(cleanSourcePatches(new Uint8Array(100), new Uint8Array(100), 10, 10, 5)).toBe(0);
    expect(cleanSourcePatches(new Uint8Array(100).fill(1), new Uint8Array(100), 10, 10, 5)).toBe(0);
  });
});
