import { describe, expect, it, afterEach } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { anisotropicDiffusion } from './anisotropic';
import type { RgbaImage } from './rgbaImage';
import { bilateral } from './bilateral';
import { medianFilter } from './median';
import { nonLocalMeans, type NlmOptions } from './nlm';
import { readFile } from 'node:fs/promises';
import { filtersWasmCallCount, loadFiltersWasm, resetFiltersWasmForTests, setFiltersWasmEnabled } from './filtersWasm';
import { createHash } from 'node:crypto';
import { totalVariationDenoise } from './totalVariation';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return { width, height, data };
}

describe('anisotropicDiffusion', () => {
  it('leaves a uniform image unchanged', () => {
    const img = makeImage(24, 24, () => [100, 150, 60, 255]);
    const out = anisotropicDiffusion(img, { iterations: 10 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(100);
      expect(out.data[p * 4 + 1]).toBe(150);
      expect(out.data[p * 4 + 2]).toBe(60);
    }
  });

  it('reduces noise on a flat region', () => {
    const rnd = mulberry32(7);
    const base = 128;
    const noisy = makeImage(40, 40, () => {
      const noise = () => Math.round((rnd() - 0.5) * 70);
      return [base + noise(), base + noise(), base + noise(), 255];
    });
    const variance = (im: RgbaImage) => {
      let acc = 0;
      for (let p = 0; p < im.width * im.height; p += 1) acc += (im.data[p * 4] - base) ** 2;
      return acc / (im.width * im.height);
    };
    const before = variance(noisy);
    const out = anisotropicDiffusion(noisy, { iterations: 15, kappa: 24 });
    expect(variance(out)).toBeLessThan(before * 0.6);
  });

  it('preserves a strong edge while smoothing each side', () => {
    const rnd = mulberry32(42);
    const left = 60;
    const right = 190;
    const noisy = makeImage(48, 24, (x) => {
      const v = x < 24 ? left : right;
      const noise = () => Math.round((rnd() - 0.5) * 24);
      return [v + noise(), v + noise(), v + noise(), 255];
    });
    const out = anisotropicDiffusion(noisy, { iterations: 18, kappa: 18 });
    const at = (x: number, y: number) => out.data[(y * out.width + x) * 4];
    let leftMean = 0;
    let rightMean = 0;
    for (let y = 4; y < 20; y += 1) {
      leftMean += at(8, y);
      rightMean += at(40, y);
    }
    leftMean /= 16;
    rightMean /= 16;
    expect(Math.abs(leftMean - left)).toBeLessThan(12);
    expect(Math.abs(rightMean - right)).toBeLessThan(12);
    // The high-contrast edge survives (not blurred to a mid-gray average).
    expect(rightMean - leftMean).toBeGreaterThan(110);
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(20, 20, (x, y) => [(x * 12) % 256, (y * 12) % 256, 80, x % 2 ? 128 : 255]);
    const out = anisotropicDiffusion(img, { iterations: 8 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic', () => {
    const build = () => makeImage(32, 24, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
    const a = anisotropicDiffusion(build(), { iterations: 10 });
    const b = anisotropicDiffusion(build(), { iterations: 10 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});

describe('anisotropicDiffusion hidden RGB under alpha 0', () => {
  // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
  const build = (hidden: number): RgbaImage =>
    makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden, hidden, hidden, 0]));

  it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
    const run = (i: RgbaImage) => anisotropicDiffusion(i, { iterations: 8, kappa: 150 });
    const a = run(build(110));
    const b = run(build(130));
    for (let p = 0; p < 32 * 16; p += 1) {
      const i = p * 4;
      if (a.data[i + 3] === 0) {
        expect([a.data[i], a.data[i + 1], a.data[i + 2]]).toEqual([110, 110, 110]);
        expect([b.data[i], b.data[i + 1], b.data[i + 2]]).toEqual([130, 130, 130]);
      } else {
        expect(Array.from(a.data.slice(i, i + 4))).toEqual(Array.from(b.data.slice(i, i + 4)));
      }
    }
  });
});

describe('bilateral', () => {
  function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [r, g, b, a] = fill(x, y);
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
    }
    return { width, height, data };
  }

  describe('bilateral', () => {
    it('leaves a uniform image unchanged', () => {
      const img = makeImage(16, 16, () => [120, 130, 140, 255]);
      const out = bilateral(img, { radius: 3 });
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4]).toBe(120);
        expect(out.data[p * 4 + 1]).toBe(130);
        expect(out.data[p * 4 + 2]).toBe(140);
      }
    });

    it('preserves a hard edge (unlike a plain blur)', () => {
      // Left half 20, right half 230. A pixel on the dark side next to the edge
      // should stay dark because the bright side is rejected by the range weight.
      const W = 20;
      const H = 8;
      const img = makeImage(W, H, (x) => {
        const v = x < W / 2 ? 20 : 230;
        return [v, v, v, 255];
      });
      const out = bilateral(img, { radius: 4, rangeSigma: 20 });
      const darkEdge = out.data[(4 * W + (W / 2 - 1)) * 4]; // last dark column
      const brightEdge = out.data[(4 * W + W / 2) * 4]; // first bright column
      expect(darkEdge).toBeLessThan(70); // stayed dark, not averaged to mid-gray
      expect(brightEdge).toBeGreaterThan(180); // stayed bright
    });

    it('reduces variance in a noisy flat region', () => {
      let seed = 12345;
      const rand = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
      };
      const base = 128;
      const img = makeImage(40, 40, () => {
        const n = base + Math.round((rand() - 0.5) * 60);
        return [n, n, n, 255];
      });
      const variance = (im: RgbaImage) => {
        const n = im.width * im.height;
        let s = 0;
        for (let i = 0; i < n; i += 1) s += im.data[i * 4];
        const m = s / n;
        let v = 0;
        for (let i = 0; i < n; i += 1) v += (im.data[i * 4] - m) ** 2;
        return v / n;
      };
      const out = bilateral(img, { radius: 4, rangeSigma: 40 });
      expect(variance(out)).toBeLessThan(variance(img));
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, 150, x % 2 ? 128 : 255]);
      const out = bilateral(img, { radius: 3 });
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('does not bleed a fully-transparent neighbour’s hidden RGB into opaque pixels', () => {
      // A small opaque patch ringed by alpha-0 pixels that still carry a loud hidden
      // colour — exactly what an eraser (which keeps dst.rgb) or a decoded PNG cutout
      // leaves behind. Every visible pixel is the same grey, so an alpha-aware filter
      // must return that grey byte-for-byte; an alpha-blind one averages in magenta.
      const W = 9;
      const H = 9;
      const img = makeImage(W, H, (x, y) => (
        x >= 3 && x <= 5 && y >= 3 && y <= 5 ? [128, 128, 128, 255] : [255, 0, 255, 0]
      ));
      const out = bilateral(img, { radius: 4, rangeSigma: 90 });
      for (let y = 3; y <= 5; y += 1) {
        for (let x = 3; x <= 5; x += 1) {
          const i = (y * W + x) * 4;
          expect([out.data[i], out.data[i + 1], out.data[i + 2]], `visible pixel ${x},${y}`)
            .toEqual([128, 128, 128]);
        }
      }
    });

    it('leaves a fully-transparent pixel’s hidden RGB untouched', () => {
      // Matches median/kuwahara/crosshatch: invisible pixels are not processed, so a
      // later un-erase or alpha edit recovers the colour that was actually there.
      const W = 7;
      const H = 7;
      const img = makeImage(W, H, (x, y) => (
        x === 3 && y === 3 ? [10, 200, 30, 0] : [240, 240, 240, 255]
      ));
      const out = bilateral(img, { radius: 3, rangeSigma: 120 });
      const i = (3 * W + 3) * 4;
      expect([out.data[i], out.data[i + 1], out.data[i + 2], out.data[i + 3]]).toEqual([10, 200, 30, 0]);
    });

    it('still averages partially-transparent neighbours', () => {
      // 0 < alpha < 255 stores the genuine colour shown at that coverage, so excluding
      // it would be a different bug. This pins the guard to alpha === 0 only.
      const W = 9;
      const H = 9;
      const img = makeImage(W, H, (x, y) => (
        x === 4 && y === 4 ? [100, 100, 100, 255] : [200, 200, 200, 128]
      ));
      const out = bilateral(img, { radius: 4, rangeSigma: 120 });
      const i = (4 * W + 4) * 4;
      expect(out.data[i]).toBeGreaterThan(150);
      expect(out.data[i + 3]).toBe(255);
    });

    it('is byte-identical on a fully-opaque layer (alpha guards never fire)', () => {
      // Golden captured from the pre-alpha-guard implementation. The guards are pure
      // additions on the transparent path; an opaque layer must produce the same bytes
      // it always did, so this pin is what proves the fix changed no visible output.
      const W = 37;
      const H = 29;
      let seed = 987654321;
      const rnd = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return (seed >>> 15) & 0xff;
      };
      const img = makeImage(W, H, () => [rnd(), rnd(), rnd(), 255]);
      const out = bilateral(img, { radius: 4, rangeSigma: 45 });
      let hash = 2166136261 >>> 0;
      let sum = 0;
      for (let i = 0; i < out.data.length; i += 1) {
        hash ^= out.data[i];
        hash = Math.imul(hash, 16777619) >>> 0;
        sum += out.data[i];
      }
      expect(hash).toBe(2619615116);
      expect(sum).toBe(683311);
      expect(Array.from(out.data.slice(0, 12))).toEqual([251, 13, 52, 255, 196, 195, 114, 255, 54, 52, 53, 255]);
      expect(Array.from(out.data.slice(-12))).toEqual([176, 202, 193, 255, 104, 183, 196, 255, 102, 164, 149, 255]);
    });

    it('is deterministic', () => {
      const build = () => makeImage(28, 20, (x, y) => [(x * 7) % 256, (y * 11) % 256, ((x + y) * 5) % 256, 255]);
      const a = bilateral(build(), { radius: 3 });
      const b = bilateral(build(), { radius: 3 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });
  });
});

describe('median', () => {
  function makeImage(
    width: number,
    height: number,
    fill: (x: number, y: number) => [number, number, number, number],
  ): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [r, g, b, a] = fill(x, y);
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
    }
    return { width, height, data };
  }

  describe('medianFilter', () => {
    it('leaves a uniform image unchanged', () => {
      const img = makeImage(20, 20, () => [100, 150, 60, 255]);
      const out = medianFilter(img);
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4]).toBe(100);
        expect(out.data[p * 4 + 1]).toBe(150);
        expect(out.data[p * 4 + 2]).toBe(60);
      }
    });

    it('removes salt-and-pepper impulse noise', () => {
      const rnd = mulberry32(17);
      const base = 128;
      const img = makeImage(40, 40, () => {
        const roll = rnd();
        let v = base;
        if (roll < 0.1) v = 0; // pepper
        else if (roll > 0.9) v = 255; // salt
        return [v, v, v, 255];
      });
      let impulsesBefore = 0;
      for (let p = 0; p < img.width * img.height; p += 1) {
        const v = img.data[p * 4];
        if (v === 0 || v === 255) impulsesBefore += 1;
      }
      expect(impulsesBefore).toBeGreaterThan(0);
      const out = medianFilter(img, { radius: 1 });
      // Most pixels return to the background; isolated impulses are deleted.
      let restored = 0;
      for (let p = 0; p < out.width * out.height; p += 1) {
        if (Math.abs(out.data[p * 4] - base) <= 2) restored += 1;
      }
      expect(restored).toBeGreaterThan(out.width * out.height * 0.9);
    });

    it('preserves a step edge (no blurring across it)', () => {
      const img = makeImage(20, 12, (x) => {
        const v = x < 10 ? 60 : 200;
        return [v, v, v, 255];
      });
      const out = medianFilter(img, { radius: 1 });
      for (let y = 1; y < 11; y += 1) {
        // Interiors keep their exact region value (median of a same-region window).
        expect(out.data[(y * 20 + 4) * 4]).toBe(60);
        expect(out.data[(y * 20 + 15) * 4]).toBe(200);
      }
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(18, 18, (x, y) => [(x * 12) % 256, (y * 12) % 256, 90, x % 2 ? 128 : 255]);
      const out = medianFilter(img);
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('does not pull colour across a transparency boundary (alpha-aware)', () => {
      // Opaque red pixel amid transparent-blue (hidden RGB) neighbours.
      const W = 9;
      const H = 9;
      const img = makeImage(W, H, (x, y) => (x === 4 && y === 4 ? [255, 0, 0, 255] : [0, 0, 255, 0]));
      const out = medianFilter(img, { radius: 1 });
      const c = (4 * W + 4) * 4;
      expect(out.data[c]).toBe(255); // red preserved, not bled to blue
      expect(out.data[c + 1]).toBe(0);
      expect(out.data[c + 2]).toBe(0);
      // Transparent pixel keeps its hidden RGB untouched.
      expect(out.data[0]).toBe(0);
      expect(out.data[2]).toBe(255);
      expect(out.data[3]).toBe(0);
    });

    it('is deterministic', () => {
      const build = () => makeImage(24, 20, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
      const a = medianFilter(build(), { radius: 2 });
      const b = medianFilter(build(), { radius: 2 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });

    it('matches direct neighbourhood sorting bit-for-bit on mixed opaque and transparent pixels', () => {
      const rnd = mulberry32(99);
      const img = makeImage(31, 23, () => [
        Math.floor(rnd() * 256),
        Math.floor(rnd() * 256),
        Math.floor(rnd() * 256),
        rnd() < 0.25 ? 0 : Math.floor(rnd() * 255) + 1,
      ]);
      for (const radius of [1, 2, 4]) {
        const actual = medianFilter(img, { radius });
        const expected = new Uint8ClampedArray(img.data);
        for (let y = 0; y < img.height; y += 1) {
          for (let x = 0; x < img.width; x += 1) {
            const o = (y * img.width + x) * 4;
            if (img.data[o + 3] === 0) continue;
            const rs: number[] = [];
            const gs: number[] = [];
            const bs: number[] = [];
            for (let dy = -radius; dy <= radius; dy += 1) {
              const sy = Math.max(0, Math.min(img.height - 1, y + dy));
              for (let dx = -radius; dx <= radius; dx += 1) {
                const sx = Math.max(0, Math.min(img.width - 1, x + dx));
                const i = (sy * img.width + sx) * 4;
                if (img.data[i + 3] === 0) continue;
                rs.push(img.data[i]);
                gs.push(img.data[i + 1]);
                bs.push(img.data[i + 2]);
              }
            }
            rs.sort((a, b) => a - b);
            gs.sort((a, b) => a - b);
            bs.sort((a, b) => a - b);
            expected[o] = rs[rs.length >> 1];
            expected[o + 1] = gs[gs.length >> 1];
            expected[o + 2] = bs[bs.length >> 1];
          }
        }
        expect(Array.from(actual.data)).toEqual(Array.from(expected));
      }
    });
  });
});

describe('nlm', () => {
  function makeImage(
    width: number,
    height: number,
    fill: (x: number, y: number) => [number, number, number, number],
  ): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [r, g, b, a] = fill(x, y);
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
    }
    return { width, height, data };
  }

  function mseFrom(img: RgbaImage, truth: (x: number, y: number) => [number, number, number]): number {
    let acc = 0;
    for (let y = 0; y < img.height; y += 1) {
      for (let x = 0; x < img.width; x += 1) {
        const [tr, tg, tb] = truth(x, y);
        const i = (y * img.width + x) * 4;
        acc += (img.data[i] - tr) ** 2 + (img.data[i + 1] - tg) ** 2 + (img.data[i + 2] - tb) ** 2;
      }
    }
    return acc / (img.width * img.height * 3);
  }

  describe('nonLocalMeans', () => {
    it('leaves a uniform image essentially unchanged', () => {
      const img = makeImage(24, 24, () => [130, 90, 200, 255]);
      const out = nonLocalMeans(img, { searchRadius: 4 });
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(Math.abs(out.data[p * 4] - 130)).toBeLessThanOrEqual(1);
        expect(Math.abs(out.data[p * 4 + 1] - 90)).toBeLessThanOrEqual(1);
        expect(Math.abs(out.data[p * 4 + 2] - 200)).toBeLessThanOrEqual(1);
      }
    });

    it('is exact on a flat opaque field despite Float32 accumulators', () => {
      // Every neighbour weight is exactly 1 here, so the accumulated sums are small
      // integers that Float32 represents exactly. This pins the narrowing: if an
      // accumulator ever drifted on the trivial case, the whole precision argument
      // (bounded terms, ≤1 LSB of rounding on hard pixels) would be wrong.
      const img = makeImage(24, 24, () => [130, 90, 200, 255]);
      const out = nonLocalMeans(img, { searchRadius: 4 });
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4]).toBe(130);
        expect(out.data[p * 4 + 1]).toBe(90);
        expect(out.data[p * 4 + 2]).toBe(200);
      }
    });

    it('reduces additive noise on a flat region', () => {
      const rnd = mulberry32(12345);
      const base = 128;
      const noisy = makeImage(48, 48, () => {
        const noise = () => Math.round((rnd() - 0.5) * 80); // ±40
        return [base + noise(), base + noise(), base + noise(), 255];
      });
      const truth = () => [base, base, base] as [number, number, number];
      const before = mseFrom(noisy, truth);
      const out = nonLocalMeans(noisy, { patchRadius: 2, searchRadius: 6, h: 32 });
      const after = mseFrom(out, truth);
      // NLM averages many self-similar patches → large noise-variance drop.
      expect(after).toBeLessThan(before * 0.5);
    });

    it('preserves a strong edge while denoising each side', () => {
      const rnd = mulberry32(999);
      const left = 70;
      const right = 190;
      const noisy = makeImage(48, 32, (x) => {
        const v = x < 24 ? left : right;
        const noise = () => Math.round((rnd() - 0.5) * 40);
        return [v + noise(), v + noise(), v + noise(), 255];
      });
      const out = nonLocalMeans(noisy, { patchRadius: 2, searchRadius: 5, h: 28 });
      // Sample interiors well away from the boundary.
      const at = (x: number, y: number) => out.data[(y * out.width + x) * 4];
      let leftMean = 0;
      let rightMean = 0;
      for (let y = 6; y < 26; y += 1) {
        leftMean += at(6, y);
        rightMean += at(42, y);
      }
      leftMean /= 20;
      rightMean /= 20;
      expect(Math.abs(leftMean - left)).toBeLessThan(12);
      expect(Math.abs(rightMean - right)).toBeLessThan(12);
      // The two regions stay clearly separated (not averaged across the edge).
      expect(rightMean - leftMean).toBeGreaterThan(90);
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(20, 20, (x, y) => [(x * 11) % 256, (y * 11) % 256, 100, x % 2 ? 128 : 255]);
      const out = nonLocalMeans(img, { searchRadius: 3 });
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('does not pull colour from fully-transparent neighbours (alpha-aware)', () => {
      // Transparent-blue field (hidden RGB) with one opaque red pixel at the centre.
      const W = 11;
      const H = 11;
      const img = makeImage(W, H, (x, y) => (x === 5 && y === 5 ? [255, 0, 0, 255] : [0, 0, 255, 0]));
      const out = nonLocalMeans(img, { patchRadius: 2, searchRadius: 5, h: 32 });
      const c = (5 * W + 5) * 4;
      expect(out.data[c]).toBe(255); // red preserved, not bled to blue
      expect(out.data[c + 1]).toBe(0);
      expect(out.data[c + 2]).toBe(0);
      expect(out.data[c + 3]).toBe(255);
    });

    it('is deterministic', () => {
      const build = () => makeImage(28, 24, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
      const a = nonLocalMeans(build(), { searchRadius: 4 });
      const b = nonLocalMeans(build(), { searchRadius: 4 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });
  });

  describe('nlm.wasm', () => {
    /**
     * Non-Local Means (Image > Denoise) through native/filters-wasm `nlm_rgba`, against the JS reference.
     * Synthetic pixels only: smooth gradients, a hard edge, noise, fully transparent and partial-alpha holes.
     */

    function synthetic(width: number, height: number, seed: number): RgbaImage {
      const data = new Uint8ClampedArray(width * height * 4);
      let s = seed >>> 0;
      const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
      for (let p = 0; p < width * height; p += 1) {
        const x = p % width, y = Math.floor(p / width), i = p * 4;
        data[i] = ((x * 255) / Math.max(1, width - 1) + (next() & 31)) & 255;
        data[i + 1] = x > width / 2 ? 230 - (next() & 15) : 20 + (next() & 15);
        data[i + 2] = (y * 7 + next()) & 255;
        const pick = next();
        data[i + 3] = pick < 26 ? 0 : pick < 64 ? next() : 255;
      }
      return { width, height, data };
    }

    /** Uniform RGB noise: drives most weights into exp underflow at small h (the JS keeps the original there). */
    function noise(width: number, height: number, seed: number): RgbaImage {
      const data = new Uint8ClampedArray(width * height * 4);
      let s = seed >>> 0;
      for (let i = 0; i < data.length; i += 1) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
      for (let i = 3; i < data.length; i += 4) if (data[i]! < 20) data[i] = 0;
      return { width, height, data };
    }

    function jsOnly<T>(run: () => T): T {
      setFiltersWasmEnabled(false);
      try { return run(); } finally { setFiltersWasmEnabled(true); }
    }

    function fnv(bytes: ArrayLike<number>): string {
      let h = 0x811c9dc5;
      for (let i = 0; i < bytes.length; i += 1) h = Math.imul(h ^ bytes[i]!, 0x01000193) >>> 0;
      return h.toString(16).padStart(8, '0');
    }

    const totals = { bytes: 0, absDiff: 0, differing: 0, cells: 0 };

    /** One cell: JS, then WASM (which must run: rule 12), alpha exact and every byte within 1. */
    function compareCell(img: RgbaImage, opts: NlmOptions): void {
      const js = jsOnly(() => nonLocalMeans(img, opts));
      const before = filtersWasmCallCount();
      const wasm = nonLocalMeans(img, opts);
      const label = `${img.width}x${img.height} ${JSON.stringify(opts)}`;
      expect(filtersWasmCallCount(), `WASM path not reached for ${label}`).toBe(before + 1);
      let max = 0;
      for (let i = 0; i < js.data.length; i += 1) {
        const d = Math.abs(js.data[i]! - wasm.data[i]!);
        if (i % 4 === 3) expect(d, `alpha changed at ${i} for ${label}`).toBe(0);
        if (d > max) max = d;
        totals.absDiff += d;
        if (d) totals.differing += 1;
      }
      totals.bytes += js.data.length;
      totals.cells += 1;
      expect(max, `max diff for ${label}`).toBeLessThanOrEqual(1);
    }

    afterEach(() => {
      resetFiltersWasmForTests();
    });

    describe('nonLocalMeans WASM path', () => {
      it('stays within 1/255 of JS across sizes, radii, strengths and alpha holes', { timeout: 240_000 }, async () => {
        resetFiltersWasmForTests();
        expect(await loadFiltersWasm()).toBe(true);
        for (const [w, h] of [[2, 2], [3, 7], [7, 3], [64, 48]] as const) {
          for (const patchRadius of [1, 2, 3]) {
            for (const searchRadius of [1, 2, 4, 7]) {
              for (const hh of [4, 8, 10, 12, 16, 32, 64]) {
                // At small h, strong edges and noise put some pixels' total weight in the f32 subnormal regime,
                // which nlm_rgba recomputes the JS way (nlm_pixel_js).
                compareCell(synthetic(w, h, w * 31 + h + patchRadius), { patchRadius, searchRadius, h: hh });
                compareCell(noise(w, h, w + h * 17 + searchRadius), { patchRadius, searchRadius, h: hh });
              }
            }
          }
        }
        for (const [patchRadius, searchRadius, hh] of [[1, 3, 8], [2, 5, 32], [3, 7, 64], [2, 6, 12], [1, 1, 4]] as const) {
          compareCell(synthetic(300, 200, patchRadius * 7 + searchRadius), { patchRadius, searchRadius, h: hh });
        }
        compareCell(noise(300, 200, 5), { patchRadius: 2, searchRadius: 5, h: 24 });
        compareCell(noise(300, 200, 6), { patchRadius: 2, searchRadius: 5, h: 10 });
        compareCell(synthetic(1024, 683, 3), { patchRadius: 2, searchRadius: 5, h: 32 });
        // Mean absolute difference per byte in 1/255 units, over every cell. The 1-level differences are almost
        // all exact .5 ties: at small h one neighbour dominates and it also sets the centre weight, so the result is
        // (centre + neighbour) / 2 and f32 rounding noise decides the side, differently in each path.
        expect(totals.absDiff / 255 / totals.bytes).toBeLessThan(1e-4);
        console.info(`nlm parity: ${totals.cells} cells in WASM, ${totals.differing} of ${totals.bytes} bytes differ by 1`);
      });

      it('runs JS, byte-identical to main, when the module is unavailable or disabled', async () => {
        const cases: Array<[RgbaImage, NlmOptions]> = [
          [synthetic(64, 48, 1), { patchRadius: 2, searchRadius: 5, h: 32 }],
          [synthetic(37, 29, 2), { patchRadius: 1, searchRadius: 3, h: 12 }],
          [noise(40, 30, 3), { patchRadius: 3, searchRadius: 2, h: 64 }],
        ];
        // FNV-1a of main's (pre-WASM) nonLocalMeans output on these inputs.
        const mainDigests = ['d2796a5a', '6c39f993', '6d84e52d'];
        resetFiltersWasmForTests(async () => { throw new Error('offline'); });
        expect(await loadFiltersWasm()).toBe(false);
        expect(cases.map(([img, o]) => fnv(nonLocalMeans(img, o).data))).toEqual(mainDigests);
        expect(filtersWasmCallCount()).toBe(0);
        resetFiltersWasmForTests();
        expect(cases.map(([img, o]) => fnv(jsOnly(() => nonLocalMeans(img, o)).data))).toEqual(mainDigests);
      });

      it('latches its path at the first call of the session', async () => {
        const browserLike = async () => new Uint8Array(await readFile(new URL('../../../native/filters-wasm/filters.wasm', import.meta.url)));
        resetFiltersWasmForTests(browserLike);
        const img = synthetic(32, 24, 9);
        const first = nonLocalMeans(img, { patchRadius: 2, searchRadius: 3, h: 32 });
        expect(await loadFiltersWasm()).toBe(true);
        const second = nonLocalMeans(img, { patchRadius: 2, searchRadius: 3, h: 32 });
        expect(filtersWasmCallCount()).toBe(0);
        expect(fnv(second.data)).toBe(fnv(first.data));
        // A session that loaded first runs WASM from its first call.
        resetFiltersWasmForTests(browserLike);
        expect(await loadFiltersWasm()).toBe(true);
        nonLocalMeans(img, { patchRadius: 2, searchRadius: 3, h: 32 });
        expect(filtersWasmCallCount()).toBe(1);
      });

      it('sends patch radii past the exact f32 range and non-finite strength to JS', async () => {
        resetFiltersWasmForTests();
        expect(await loadFiltersWasm()).toBe(true);
        const img = synthetic(20, 16, 4);
        nonLocalMeans(img, { patchRadius: 5, searchRadius: 2, h: 32 });
        nonLocalMeans(img, { patchRadius: 2, searchRadius: 2, h: Number.POSITIVE_INFINITY });
        expect(filtersWasmCallCount()).toBe(0);
        nonLocalMeans(img, { patchRadius: 4, searchRadius: 2, h: 32 });
        expect(filtersWasmCallCount()).toBe(1);
      });
    });
  });
});

describe('totalVariation', () => {
  function makeImage(
    width: number,
    height: number,
    fill: (x: number, y: number) => [number, number, number, number],
  ): RgbaImage {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [r, g, b, a] = fill(x, y);
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
      }
    }
    return { width, height, data };
  }

  // Total variation of channel 0 (forward differences).
  function tv(img: RgbaImage): number {
    let acc = 0;
    for (let y = 0; y < img.height; y += 1) {
      for (let x = 0; x < img.width; x += 1) {
        const p = (y * img.width + x) * 4;
        const gx = x < img.width - 1 ? img.data[p + 4] - img.data[p] : 0;
        const gy = y < img.height - 1 ? img.data[p + img.width * 4] - img.data[p] : 0;
        acc += Math.sqrt(gx * gx + gy * gy);
      }
    }
    return acc;
  }

  describe('totalVariationDenoise', () => {
    it('leaves a uniform image unchanged', () => {
      const img = makeImage(24, 24, () => [120, 80, 200, 255]);
      const out = totalVariationDenoise(img, { iterations: 20 });
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(Math.abs(out.data[p * 4] - 120)).toBeLessThanOrEqual(1);
        expect(Math.abs(out.data[p * 4 + 1] - 80)).toBeLessThanOrEqual(1);
        expect(Math.abs(out.data[p * 4 + 2] - 200)).toBeLessThanOrEqual(1);
      }
    });

    it('reduces total variation and noise on a noisy image', () => {
      const rnd = mulberry32(31);
      const base = 130;
      const noisy = makeImage(48, 48, () => {
        const n = () => Math.round((rnd() - 0.5) * 70);
        return [base + n(), base + n(), base + n(), 255];
      });
      const beforeTV = tv(noisy);
      let beforeVar = 0;
      for (let p = 0; p < noisy.width * noisy.height; p += 1) beforeVar += (noisy.data[p * 4] - base) ** 2;
      const out = totalVariationDenoise(noisy, { lambda: 18, iterations: 50 });
      const afterTV = tv(out);
      let afterVar = 0;
      for (let p = 0; p < out.width * out.height; p += 1) afterVar += (out.data[p * 4] - base) ** 2;
      expect(afterTV).toBeLessThan(beforeTV * 0.5); // TV minimised
      expect(afterVar).toBeLessThan(beforeVar * 0.5); // noise reduced
    });

    it('preserves a strong edge while smoothing each side', () => {
      const rnd = mulberry32(8);
      const left = 60;
      const right = 190;
      const noisy = makeImage(48, 32, (x) => {
        const v = x < 24 ? left : right;
        const n = () => Math.round((rnd() - 0.5) * 24);
        return [v + n(), v + n(), v + n(), 255];
      });
      const out = totalVariationDenoise(noisy, { lambda: 12, iterations: 40 });
      const at = (x: number, y: number) => out.data[(y * out.width + x) * 4];
      let leftMean = 0;
      let rightMean = 0;
      for (let y = 6; y < 26; y += 1) {
        leftMean += at(6, y);
        rightMean += at(42, y);
      }
      leftMean /= 20;
      rightMean /= 20;
      expect(Math.abs(leftMean - left)).toBeLessThan(14);
      expect(Math.abs(rightMean - right)).toBeLessThan(14);
      expect(rightMean - leftMean).toBeGreaterThan(100); // edge contrast preserved
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(20, 20, (x, y) => [(x * 12) % 256, (y * 12) % 256, 90, x % 2 ? 128 : 255]);
      const out = totalVariationDenoise(img, { iterations: 15 });
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('is deterministic', () => {
      const build = () => makeImage(32, 24, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
      const a = totalVariationDenoise(build(), { iterations: 20 });
      const b = totalVariationDenoise(build(), { iterations: 20 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });
  });

  describe('totalVariation hidden RGB under alpha 0', () => {
    // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
    const build = (hidden: number): RgbaImage =>
      makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden, hidden, hidden, 0]));

    it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
      const a = totalVariationDenoise(build(255));
      const b = totalVariationDenoise(build(0));
      for (let p = 0; p < 32 * 16; p += 1) {
        const i = p * 4;
        if (a.data[i + 3] === 0) {
          expect([a.data[i], a.data[i + 1], a.data[i + 2]]).toEqual([255, 255, 255]);
          expect([b.data[i], b.data[i + 1], b.data[i + 2]]).toEqual([0, 0, 0]);
        } else {
          expect(Array.from(a.data.slice(i, i + 4))).toEqual(Array.from(b.data.slice(i, i + 4)));
        }
      }
    });

    it('keeps a fully opaque layer byte-identical to the pre-fix output (sha-256 prefix)', () => {
      const img = makeImage(32, 16, (x, y) => [(40 + x * 8 + y) % 256, (60 + x * 6) % 256, (90 + y * 4 + x * x) % 256, 255]);
      const sha = createHash('sha256').update(totalVariationDenoise(img).data).digest('hex').slice(0, 16);
      expect(sha).toBe('e5a16259b168f9a6');
    });
  });
});
