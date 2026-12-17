import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { inpaint, inpaintDetailed, type InpaintImage } from './patchMatch';

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1103515245 + 12345) >>> 0;
    return ((s >>> 16) & 0x7fff) / 0x7fff - 0.5;
  };
}

/** Striped, noisy texture with a slow ramp: every seed explores a different search path. */
function textured(width: number, height: number, seed = 7): InpaintImage {
  const rand = lcg(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = 30 * Math.sin(y * 0.7 + 1.5 * Math.sin(x * 0.11)) + 10 * rand() + 0.4 * x;
      data.set([150 + v, 120 + 0.8 * v, 90 + 0.5 * v, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function rect(width: number, height: number, x0: number, y0: number, w: number, h: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) mask[y * width + x] = 1;
  return mask;
}

const sha = (chunks: readonly Uint8ClampedArray[]) => {
  const hash = createHash('sha256');
  for (const chunk of chunks) hash.update(chunk);
  return hash.digest('hex');
};

/** Digests measured on main (8b14e4dd7) before `ignoreExcludedContext` existed. */
const MAIN_60_SEEDS = '39e23a62e08fd18dde17789fddbb5f3429525d417f7ea58df2a88226bbae3e06';
const MAIN_60_SEEDS_EXCLUDED = 'c3a2d4ec1e64a29cb57eddf32e0b840db62cb4a9815e71cb47c1b152d6decf30';

describe('inpaint context mask', () => {
  const width = 48, height = 40;
  const img = textured(width, height);
  const mask = rect(width, height, 18, 14, 9, 8);
  const exclude = rect(width, height, 27, 10, 6, 18);

  it('keeps the default path byte-identical to main over 60 seeds, with and without a source exclusion', () => {
    const plain: Uint8ClampedArray[] = [], excluded: Uint8ClampedArray[] = [], off: Uint8ClampedArray[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const patchSize = 3 + 2 * (seed % 3);
      plain.push(inpaint(img, mask, { seed, patchSize }).data);
      excluded.push(inpaint(img, mask, { seed, patchSize, excludeSourceMask: exclude }).data);
      off.push(inpaint(img, mask, { seed, patchSize, excludeSourceMask: exclude, ignoreExcludedContext: false }).data);
    }
    console.info(`[patchMatch.contextMask] 60 seeds plain=${sha(plain)} excluded=${sha(excluded)}`);
    expect(sha(plain)).toBe(MAIN_60_SEEDS);
    expect(sha(excluded)).toBe(MAIN_60_SEEDS_EXCLUDED);
    expect(sha(off)).toBe(MAIN_60_SEEDS_EXCLUDED);
    // Without a source exclusion the option has nothing to skip.
    for (let seed = 1; seed <= 5; seed++) {
      expect(inpaint(img, mask, { seed, ignoreExcludedContext: true }).data).toEqual(inpaint(img, mask, { seed }).data);
    }
  });

  it('matches a hole beside an excluded block against the texture, not the block', () => {
    // Truth is the texture; a near-black protected block sits right of the hole and is not a source.
    const truth = textured(width, height, 3);
    const scene = new Uint8ClampedArray(truth.data);
    for (let i = 0; i < exclude.length; i++) if (exclude[i]) scene.set([8, 8, 8], i * 4);
    const image = { width, height, data: scene };
    let without = 0, withMask = 0, n = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const a = inpaintDetailed(image, mask, { seed, excludeSourceMask: exclude, patchSize: 5 });
      const b = inpaintDetailed(image, mask, { seed, excludeSourceMask: exclude, patchSize: 5, ignoreExcludedContext: true });
      expect(b.validSources).toBe(a.validSources);
      for (let i = 0; i < mask.length; i++) {
        const nearBlock = mask[i] && i % width >= 24;
        if (!nearBlock) continue;
        for (let c = 0; c < 3; c++) {
          without += Math.abs(a.image.data[i * 4 + c]! - truth.data[i * 4 + c]!);
          withMask += Math.abs(b.image.data[i * 4 + c]! - truth.data[i * 4 + c]!);
          n++;
        }
      }
      // Only hole pixels are written.
      for (let i = 0; i < mask.length; i++) {
        if (mask[i]) continue;
        for (let c = 0; c < 4; c++) expect(b.image.data[i * 4 + c]).toBe(scene[i * 4 + c]);
      }
    }
    console.info(`[patchMatch.contextMask] near-block truth MAE context=${(without / n).toFixed(2)} ignored=${(withMask / n).toFixed(2)}`);
    expect(withMask / n).toBeLessThan(0.8 * (without / n));
  });
});
