import { describe, expect, it } from 'vitest';

import { crosshatch } from './crosshatch';
import type { RgbaImage } from './rgbaImage';
import { medianCut } from '@/lib/medianCut';
import { floydSteinbergDither } from './floydSteinberg';
import { createHash } from 'node:crypto';
import { halftoneCmyk } from './halftoneCmyk';
import { pixelArt } from './pixelArt';
import { pixelSort } from './pixelSort';
import { stipple } from './stipple';
import { normalMap } from './normalMap';
import { delaunay, LOW_POLY_WORKING_EDGE, lowPoly, type Point } from './lowPoly';
import { slicMosaic } from './slic';
import { xdog } from './xdog';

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

function countInk(img: RgbaImage, x0: number, x1: number): number {
  let n = 0;
  for (let y = 0; y < img.height; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (img.data[(y * img.width + x) * 4] < 128) n += 1;
    }
  }
  return n;
}

describe('crosshatch', () => {
  it('leaves a bright image blank (no hatching)', () => {
    const img = makeImage(40, 40, () => [240, 240, 240, 255]);
    const out = crosshatch(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(255);
    }
  });

  it('hatches a dark image densely', () => {
    const img = makeImage(40, 40, () => [20, 20, 20, 255]);
    const out = crosshatch(img);
    const ink = countInk(out, 0, 40);
    expect(ink).toBeGreaterThan(0);
    // Four overlaid line sets → substantial coverage.
    expect(ink).toBeGreaterThan(40 * 40 * 0.3);
  });

  it('puts more ink in darker regions', () => {
    const img = makeImage(80, 40, (x) => {
      const v = x < 40 ? 40 : 210; // dark left, light right
      return [v, v, v, 255];
    });
    const out = crosshatch(img);
    expect(countInk(out, 0, 40)).toBeGreaterThan(countInk(out, 40, 80));
  });

  it('produces bi-tonal ink-on-paper output', () => {
    const img = makeImage(48, 48, () => [128, 128, 128, 255]);
    const out = crosshatch(img);
    let paper = 0;
    let ink = 0;
    for (let p = 0; p < out.width * out.height; p += 1) {
      const v = out.data[p * 4];
      expect(v === 255 || v === 30).toBe(true);
      expect(out.data[p * 4 + 1]).toBe(v);
      if (v === 255) paper += 1;
      else ink += 1;
    }
    expect(paper).toBeGreaterThan(0);
    expect(ink).toBeGreaterThan(0);
  });

  it('preserves alpha and leaves transparent pixels untouched', () => {
    const img = makeImage(24, 24, (x, y) => {
      if (x === 0 && y === 0) return [7, 9, 11, 0];
      return [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255];
    });
    const out = crosshatch(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
    expect(out.data[0]).toBe(7);
    expect(out.data[1]).toBe(9);
    expect(out.data[2]).toBe(11);
  });

  it('is deterministic', () => {
    const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = crosshatch(build());
    const b = crosshatch(build());
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});

describe('floydSteinberg', () => {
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

  function distinctColors(img: RgbaImage): Set<number> {
    const set = new Set<number>();
    for (let i = 0; i < img.width * img.height; i += 1) {
      set.add((img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2]);
    }
    return set;
  }

  describe('floydSteinbergDither', () => {
    it('outputs only palette colours (≤ requested count)', () => {
      const img = makeImage(48, 48, (x, y) => [(x * 5) % 256, (y * 5) % 256, ((x + y) * 3) % 256, 255]);
      const out = floydSteinbergDither(img, { colors: 8 });
      expect(distinctColors(out).size).toBeLessThanOrEqual(8);
    });

    it('reproduces a gradient as a stipple of two colours (both appear)', () => {
      // A horizontal gray ramp dithered to 2 colours should use both, mixed spatially.
      const img = makeImage(32, 8, (x) => {
        const v = Math.round((x / 31) * 255);
        return [v, v, v, 255];
      });
      const out = floydSteinbergDither(img, { colors: 2 });
      const colors = distinctColors(out);
      expect(colors.size).toBe(2);
      // Error diffusion should mix the two within a single mid-tone row (not a hard split).
      const midRow = 4;
      const rowColors = new Set<number>();
      for (let x = 8; x < 24; x += 1) {
        const i = midRow * 32 + x;
        rowColors.add((out.data[i * 4] << 16) | (out.data[i * 4 + 1] << 8) | out.data[i * 4 + 2]);
      }
      expect(rowColors.size).toBe(2); // both palette colours stippled across the mid-tones
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, 120, x % 2 ? 128 : 255]);
      const out = floydSteinbergDither(img, { colors: 6 });
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('leaves fully-transparent pixels untouched and does not let them affect opaque output', () => {
      // Row: opaque gray, TRANSPARENT (with garbage RGB), opaque gray. The opaque
      // outputs must not depend on the transparent pixel's RGB, and the transparent
      // pixel must keep its original RGB.
      const mk = (transR: number) =>
        makeImage(3, 1, (x) => (x === 1 ? [transR, transR, transR, 0] : [128, 128, 128, 255]));
      const a = floydSteinbergDither(mk(0), { colors: 4 });
      const b = floydSteinbergDither(mk(255), { colors: 4 });
      // Transparent pixel keeps its original RGB in each case.
      expect([a.data[4], a.data[5], a.data[6]]).toEqual([0, 0, 0]);
      expect([b.data[4], b.data[5], b.data[6]]).toEqual([255, 255, 255]);
      // Opaque pixels (0 and 2) are identical regardless of the transparent RGB.
      expect([a.data[0], a.data[1], a.data[2]]).toEqual([b.data[0], b.data[1], b.data[2]]);
      expect([a.data[8], a.data[9], a.data[10]]).toEqual([b.data[8], b.data[9], b.data[10]]);
    });

    it('is deterministic', () => {
      const build = () => makeImage(30, 24, (x, y) => [(x * 7) % 256, (y * 7) % 256, ((x * y) % 200) + 30, 255]);
      const a = floydSteinbergDither(build(), { colors: 8 });
      const b = floydSteinbergDither(build(), { colors: 8 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });

    it('matches brute-force full-image Float32 error diffusion bit-for-bit across large palettes', () => {
      const img = makeImage(64, 48, (x, y) => [
        (x * 13 + y * 7) % 256,
        (x * 5 + y * 19 + 40) % 256,
        ((x ^ y) * 11) % 256,
        (x + y) % 17 === 0 ? 0 : 255,
      ]);
      for (const colors of [8, 32, 128, 256]) {
        const palette = medianCut(img, { colors }).palette;
        const n = img.width * img.height;
        const fr = new Float32Array(n);
        const fg = new Float32Array(n);
        const fb = new Float32Array(n);
        const ref = new Uint8ClampedArray(img.data);
        for (let i = 0; i < n; i += 1) {
          fr[i] = img.data[i * 4];
          fg[i] = img.data[i * 4 + 1];
          fb[i] = img.data[i * 4 + 2];
        }
        for (let y = 0; y < img.height; y += 1) {
          for (let x = 0; x < img.width; x += 1) {
            const i = y * img.width + x;
            if (img.data[i * 4 + 3] === 0) continue;
            let best = 0;
            let bestD = Infinity;
            for (let p = 0; p < palette.length; p += 1) {
              const dr = palette[p][0] - fr[i];
              const dg = palette[p][1] - fg[i];
              const db = palette[p][2] - fb[i];
              const d = dr * dr + dg * dg + db * db;
              if (d < bestD) { bestD = d; best = p; }
            }
            const [pr, pg, pb] = palette[best];
            ref[i * 4] = pr;
            ref[i * 4 + 1] = pg;
            ref[i * 4 + 2] = pb;
            const er = fr[i] - pr;
            const eg = fg[i] - pg;
            const eb = fb[i] - pb;
            const push = (idx: number, w: number) => {
              fr[idx] += (er * w) / 16;
              fg[idx] += (eg * w) / 16;
              fb[idx] += (eb * w) / 16;
            };
            if (x + 1 < img.width) push(i + 1, 7);
            if (y + 1 < img.height) {
              if (x > 0) push(i + img.width - 1, 3);
              push(i + img.width, 5);
              if (x + 1 < img.width) push(i + img.width + 1, 1);
            }
          }
        }
        const actual = floydSteinbergDither(img, { colors });
        expect(Array.from(actual.data)).toEqual(Array.from(ref));
      }
    });
  });
});

describe('halftoneCmyk', () => {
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

  describe('halftoneCmyk', () => {
    it('leaves white paper white (no ink)', () => {
      const img = makeImage(32, 32, () => [255, 255, 255, 255]);
      const out = halftoneCmyk(img);
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4]).toBe(255);
        expect(out.data[p * 4 + 1]).toBe(255);
        expect(out.data[p * 4 + 2]).toBe(255);
      }
    });

    it('renders solid black as (almost) fully inked', () => {
      const img = makeImage(32, 32, () => [0, 0, 0, 255]);
      const out = halftoneCmyk(img);
      let dark = 0;
      for (let p = 0; p < out.width * out.height; p += 1) {
        if (out.data[p * 4] < 40) dark += 1;
      }
      // K screen at full ink covers ~the whole field.
      expect(dark).toBeGreaterThan(out.width * out.height * 0.85);
    });

    it('turns a flat mid-gray into a black-dots-on-white halftone pattern', () => {
      const img = makeImage(48, 48, () => [128, 128, 128, 255]);
      const out = halftoneCmyk(img, { cellSize: 6 });
      let light = 0;
      let dark = 0;
      for (let p = 0; p < out.width * out.height; p += 1) {
        const v = out.data[p * 4];
        if (v > 200) light += 1;
        else if (v < 60) dark += 1;
        // Mid-gray is achromatic → only the K screen → grayscale dots.
        expect(out.data[p * 4]).toBe(out.data[p * 4 + 1]);
        expect(out.data[p * 4 + 1]).toBe(out.data[p * 4 + 2]);
      }
      expect(light).toBeGreaterThan(0);
      expect(dark).toBeGreaterThan(0);
    });

    it('preserves alpha and leaves transparent pixels untouched', () => {
      const img = makeImage(24, 24, (x, y) => {
        if (x === 0 && y === 0) return [7, 9, 11, 0];
        return [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255];
      });
      const out = halftoneCmyk(img);
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
      // Transparent pixel keeps its hidden RGB.
      expect(out.data[0]).toBe(7);
      expect(out.data[1]).toBe(9);
      expect(out.data[2]).toBe(11);
    });

    it('keeps faint highlights mostly white (soft-edge feather capped by dot size)', () => {
      // Near-white input → tiny ink. Dots must stay sparse/faint, not stamp a hard
      // dot in every cell from the antialias feather.
      const img = makeImage(48, 48, () => [253, 253, 253, 255]);
      const out = halftoneCmyk(img, { cellSize: 6 });
      let light = 0;
      for (let p = 0; p < out.width * out.height; p += 1) {
        if (out.data[p * 4] > 200) light += 1;
      }
      expect(light).toBeGreaterThan(out.width * out.height * 0.9);
    });

    it('is deterministic', () => {
      const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
      const a = halftoneCmyk(build());
      const b = halftoneCmyk(build());
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });

    it('stays bit-identical to per-pixel Math.cos/Math.sin evaluation across colour and alpha channels', () => {
      const width = 97;
      const height = 83;
      const img = makeImage(width, height, (x, y) => {
        if ((x * 13 + y * 7) % 19 === 0) return [11, 22, 33, 0];
        return [(x * 11 + y * 3) % 256, (y * 17 + x * 5) % 256, ((x + y) * 9) % 256, 255];
      });
      const out = halftoneCmyk(img, { cellSize: 6 });

      // Reference computation using unhoisted Math.cos / Math.sin inside the pixel loop.
      const angles = [(15 * Math.PI) / 180, (75 * Math.PI) / 180, 0, (45 * Math.PI) / 180];
      const cell = 6;
      const dmax = (cell * Math.SQRT2) / 2;
      const refScreen = (x: number, y: number, ink: number, angle: number) => {
        if (ink <= 0) return 0;
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        const u = x * ca + y * sa;
        const v = -x * sa + y * ca;
        const cu = (u / cell - Math.round(u / cell)) * cell;
        const cv = (v / cell - Math.round(v / cell)) * cell;
        const d = Math.sqrt(cu * cu + cv * cv);
        const radius = dmax * Math.sqrt(ink <= 1 ? ink : 1);
        let cov = radius - d + 0.5;
        if (cov <= 0) return 0;
        const cap = radius * 2;
        if (cov > cap) cov = cap;
        return cov >= 1 ? 1 : cov;
      };
      const expected = new Uint8ClampedArray(img.data);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          if (img.data[i + 3] === 0) continue;
          const r = img.data[i]! / 255;
          const g = img.data[i + 1]! / 255;
          const b = img.data[i + 2]! / 255;
          const k = 1 - Math.max(r, g, b);
          let c = 0;
          let m = 0;
          let yk = 0;
          if (k < 1) {
            const inv = 1 / (1 - k);
            c = (1 - r - k) * inv;
            m = (1 - g - k) * inv;
            yk = (1 - b - k) * inv;
          }
          const covC = refScreen(x, y, c, angles[0]!);
          const covM = refScreen(x, y, m, angles[1]!);
          const covY = refScreen(x, y, yk, angles[2]!);
          const covK = refScreen(x, y, k, angles[3]!);
          expected[i] = Math.round(Math.max(0, (1 - covC) * (1 - covK)) * 255);
          expected[i + 1] = Math.round(Math.max(0, (1 - covM) * (1 - covK)) * 255);
          expected[i + 2] = Math.round(Math.max(0, (1 - covY) * (1 - covK)) * 255);
        }
      }

      expect(createHash('sha256').update(out.data).digest('hex'))
        .toBe(createHash('sha256').update(expected).digest('hex'));
    });
  });
});

describe('pixelArt', () => {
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

  function distinctColors(img: RgbaImage): number {
    const set = new Set<number>();
    for (let p = 0; p < img.width * img.height; p += 1) {
      set.add((img.data[p * 4] << 16) | (img.data[p * 4 + 1] << 8) | img.data[p * 4 + 2]);
    }
    return set.size;
  }

  describe('pixelArt', () => {
    it('leaves a uniform image unchanged', () => {
      const img = makeImage(40, 40, () => [120, 90, 200, 255]);
      const out = pixelArt(img, { targetSize: 16, colors: 16 });
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4]).toBe(120);
        expect(out.data[p * 4 + 1]).toBe(90);
        expect(out.data[p * 4 + 2]).toBe(200);
      }
    });

    it('reduces to at most the requested palette size', () => {
      const img = makeImage(64, 64, (x, y) => [(x * 4) % 256, (y * 4) % 256, ((x + y) * 3) % 256, 255]);
      const out = pixelArt(img, { targetSize: 16, colors: 8 });
      expect(distinctColors(out)).toBeLessThanOrEqual(8);
    });

    it('produces hard-edged blocks (cells of constant colour)', () => {
      // 64px / targetSize 16 → cell = 4. Pixels 0..3 share grid cell 0.
      const img = makeImage(64, 64, (x, y) => [(x * 4) % 256, (y * 4) % 256, 120, 255]);
      const out = pixelArt(img, { targetSize: 16, colors: 16 });
      const at = (x: number, y: number) => out.data[(y * 64 + x) * 4];
      for (let y = 0; y < 4; y += 1) {
        const v = at(0, y);
        expect(at(1, y)).toBe(v);
        expect(at(2, y)).toBe(v);
        expect(at(3, y)).toBe(v);
      }
    });

    it('keeps a fully-opaque image fully opaque and bytes valid', () => {
      const img = makeImage(48, 48, (x, y) => [(x * 9) % 256, (y * 9) % 256, 100, 255]);
      const out = pixelArt(img, { targetSize: 16 });
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(255);
      }
    });

    it('is deterministic', () => {
      const build = () => makeImage(48, 40, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
      const a = pixelArt(build(), { targetSize: 16, colors: 12 });
      const b = pixelArt(build(), { targetSize: 16, colors: 12 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });
  });
});

describe('pixelSort', () => {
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

  function rowGray(img: RgbaImage, y: number): number[] {
    const out: number[] = [];
    for (let x = 0; x < img.width; x += 1) out.push(img.data[(y * img.width + x) * 4]);
    return out;
  }

  describe('pixelSort', () => {
    it('sorts a sortable span ascending by luma within a row', () => {
      // One row, all values inside the band [60,200], shuffled.
      const img = makeImage(5, 1, (x) => {
        const v = [120, 80, 200, 60, 160][x];
        return [v, v, v, 255];
      });
      const out = pixelSort(img, { low: 50, high: 210, ascending: true });
      expect(rowGray(out, 0)).toEqual([60, 80, 120, 160, 200]);
    });

    it('keeps out-of-band pixels as fixed anchors', () => {
      // 0 and 255 are outside [60,200]; the middle three sort among themselves.
      const img = makeImage(5, 1, (x) => {
        const v = [0, 160, 80, 120, 255][x];
        return [v, v, v, 255];
      });
      const out = pixelSort(img, { low: 60, high: 200, ascending: true });
      expect(rowGray(out, 0)).toEqual([0, 80, 120, 160, 255]);
    });

    it('sorts descending when asked', () => {
      const img = makeImage(4, 1, (x) => {
        const v = [80, 200, 120, 160][x];
        return [v, v, v, 255];
      });
      const out = pixelSort(img, { low: 50, high: 210, ascending: false });
      expect(rowGray(out, 0)).toEqual([200, 160, 120, 80]);
    });

    it('sorts columns in vertical mode', () => {
      const img = makeImage(1, 4, (_x, y) => {
        const v = [160, 80, 200, 120][y];
        return [v, v, v, 255];
      });
      const out = pixelSort(img, { direction: 'vertical', low: 50, high: 210, ascending: true });
      const col = [out.data[0], out.data[1 * 4], out.data[2 * 4], out.data[3 * 4]];
      expect(col).toEqual([80, 120, 160, 200]);
    });

    it('moves whole pixels (colour + alpha travel together)', () => {
      // Two in-band pixels with distinct colours/alpha; sorting swaps the whole pixel.
      // (150,150,10) luma ≈ 140; (70,70,70) luma = 70 — both inside [50,210].
      const img = makeImage(2, 1, (x) => (x === 0 ? [150, 150, 10, 200] : [70, 70, 70, 100]));
      const out = pixelSort(img, { low: 50, high: 210, ascending: true });
      // Darker (70,70,70,100) should come first.
      expect([out.data[0], out.data[1], out.data[2], out.data[3]]).toEqual([70, 70, 70, 100]);
      expect([out.data[4], out.data[5], out.data[6], out.data[7]]).toEqual([150, 150, 10, 200]);
    });

    it('leaves a uniform image unchanged and is deterministic', () => {
      const img = makeImage(12, 12, () => [130, 130, 130, 255]);
      const out = pixelSort(img, {});
      expect(Array.from(out.data)).toEqual(Array.from(img.data));
      const a = pixelSort(makeImage(10, 10, (x, y) => [(x * 20) % 256, (y * 20) % 256, 100, 255]), {});
      const b = pixelSort(makeImage(10, 10, (x, y) => [(x * 20) % 256, (y * 20) % 256, 100, 255]), {});
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });
  });

  // Reference: the original tuple-array implementation, kept to prove bit parity.
  function referenceSort(img: RgbaImage, direction: 'horizontal' | 'vertical', low: number, high: number, ascending: boolean): Uint8ClampedArray {
    const { width, height } = img;
    const d = new Uint8ClampedArray(img.data);
    const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const lines = direction === 'horizontal' ? height : width;
    const len = direction === 'horizontal' ? width : height;
    for (let l = 0; l < lines; l += 1) {
      const off = (i: number): number => (direction === 'horizontal' ? l * width + i : i * width + l);
      const inBand = (i: number): boolean => {
        const y = luma(d[off(i) * 4], d[off(i) * 4 + 1], d[off(i) * 4 + 2]);
        return y >= low && y <= high;
      };
      let i = 0;
      while (i < len) {
        while (i < len && !inBand(i)) i += 1;
        const start = i;
        while (i < len && inBand(i)) i += 1;
        const n = i - start;
        if (n > 1) {
          const px: Array<[number, number, number, number, number]> = [];
          for (let k = 0; k < n; k += 1) {
            const o = off(start + k) * 4;
            px.push([luma(d[o], d[o + 1], d[o + 2]), d[o], d[o + 1], d[o + 2], d[o + 3]]);
          }
          px.sort((p, q) => (ascending ? p[0] - q[0] : q[0] - p[0]));
          for (let k = 0; k < n; k += 1) {
            const o = off(start + k) * 4;
            d[o] = px[k][1]; d[o + 1] = px[k][2]; d[o + 2] = px[k][3]; d[o + 3] = px[k][4];
          }
        }
      }
    }
    return d;
  }

  describe('pixelSort parity with the reference implementation', () => {
    it('matches byte for byte including ties, long spans and strip edges', () => {
      let seed = 12345;
      const rnd = (): number => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      // 70 wide (not a multiple of the 32-column strip), 300 tall so spans exceed 32 (radix path).
      // Few distinct levels per channel force many equal-luma and equal-key ties.
      const img = makeImage(70, 300, () => [
        Math.floor(rnd() * 6) * 40,
        Math.floor(rnd() * 6) * 40,
        Math.floor(rnd() * 256),
        Math.floor(rnd() * 256),
      ]);
      for (const direction of ['horizontal', 'vertical'] as const) {
        for (const ascending of [true, false]) {
          for (const [low, high] of [[60, 200], [0, 255], [100, 100], [200, 60]]) {
            const got = pixelSort(img, { direction, low, high, ascending }).data;
            const want = referenceSort(img, direction, Math.min(low, high), Math.max(low, high), ascending);
            expect(Buffer.from(got).equals(Buffer.from(want))).toBe(true);
          }
        }
      }
    });

    it('orders pixels whose luma shares an integer key but differs exactly (radix fixup)', () => {
      // (0,0,59) and (18,0,6) land in the same 1/4096 luma bucket yet differ exactly.
      const pair: Array<[number, number, number, number]> = [[18, 0, 6, 255], [0, 0, 59, 255]];
      const other: Array<[number, number, number, number]> = [[13, 3, 3, 255], [0, 0, 71, 255]];
      const img = makeImage(80, 3, (x, y) => (y === 2 ? other : pair)[(x * 7 + y) % 2 === 0 ? 0 : 1]);
      for (const direction of ['horizontal', 'vertical'] as const) {
        for (const ascending of [true, false]) {
          const got = pixelSort(img, { direction, low: 0, high: 255, ascending }).data;
          const want = referenceSort(img, direction, 0, 255, ascending);
          expect(Buffer.from(got).equals(Buffer.from(want))).toBe(true);
        }
      }
    });
  });
});

describe('stipple', () => {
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

  function countInk(img: RgbaImage, x0: number, x1: number): number {
    let n = 0;
    for (let y = 0; y < img.height; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        if (img.data[(y * img.width + x) * 4] < 128) n += 1;
      }
    }
    return n;
  }

  describe('stipple', () => {
    it('leaves a pure white image blank (no dots)', () => {
      const img = makeImage(48, 32, () => [255, 255, 255, 255]);
      const out = stipple(img);
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4]).toBe(255);
        expect(out.data[p * 4 + 1]).toBe(255);
        expect(out.data[p * 4 + 2]).toBe(255);
      }
    });

    it('places more ink in darker regions', () => {
      const img = makeImage(96, 48, (x) => {
        const v = x < 48 ? 40 : 220; // dark left, light right
        return [v, v, v, 255];
      });
      const out = stipple(img, { seed: 3 });
      const leftInk = countInk(out, 0, 48);
      const rightInk = countInk(out, 48, 96);
      expect(leftInk).toBeGreaterThan(rightInk * 2);
      expect(leftInk).toBeGreaterThan(0);
    });

    it('renders dark-on-white stipple art (ink dots over a white paper)', () => {
      const img = makeImage(64, 48, () => [90, 90, 90, 255]);
      const out = stipple(img, { seed: 5 });
      let white = 0;
      let ink = 0;
      for (let p = 0; p < out.width * out.height; p += 1) {
        const v = out.data[p * 4];
        if (v === 255) white += 1;
        else if (v < 128) ink += 1;
      }
      expect(ink).toBeGreaterThan(0); // some dots
      expect(white).toBeGreaterThan(ink); // paper background dominates
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(40, 40, (x, y) => [(x * 6) % 256, (y * 6) % 256, 120, x % 2 ? 128 : 255]);
      const out = stipple(img, { seed: 9 });
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('does not seed dots in fully-transparent regions (even if dark)', () => {
      // Fully transparent but with dark hidden RGB — would previously read as max density.
      const img = makeImage(48, 32, () => [0, 0, 0, 0]);
      const out = stipple(img, { seed: 2 });
      let ink = 0;
      for (let p = 0; p < out.width * out.height; p += 1) {
        if (out.data[p * 4] < 128) ink += 1;
      }
      expect(ink).toBe(0);
    });

    it('is deterministic for a fixed seed', () => {
      const build = () => makeImage(56, 40, (x, y) => [(x * 5) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
      const a = stipple(build(), { seed: 11 });
      const b = stipple(build(), { seed: 11 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });
  });

  describe('stipple.strayDots', () => {
    /** 360×360 white layer with a black 10×10 square at (10..19, 10..19). */
    function whiteWithSquare(): RgbaImage {
      const width = 360;
      const height = 360;
      const data = new Uint8ClampedArray(width * height * 4).fill(255);
      for (let y = 10; y <= 19; y += 1) {
        for (let x = 10; x <= 19; x += 1) {
          const i = (y * width + x) * 4;
          data[i] = 0;
          data[i + 1] = 0;
          data[i + 2] = 0;
        }
      }
      return { width, height, data };
    }

    /** Count pixels darker than 250 that lie more than `margin` px outside the square. */
    function strayDarkPixels(img: RgbaImage, margin: number): number {
      let n = 0;
      for (let y = 0; y < img.height; y += 1) {
        for (let x = 0; x < img.width; x += 1) {
          const outside = x < 10 - margin || x > 19 + margin || y < 10 - margin || y > 19 + margin;
          if (outside && img.data[(y * img.width + x) * 4] < 250) n += 1;
        }
      }
      return n;
    }

    describe('stipple stray dots on mostly white artwork', () => {
      for (const seed of [1, 7, 42]) {
        it(`draws no dots on blank paper away from the ink (seed ${seed})`, () => {
          const out = stipple(whiteWithSquare(), { seed });
          expect(strayDarkPixels(out, 5)).toBe(0);
        });
      }

      it('still draws dots on the square itself', () => {
        const out = stipple(whiteWithSquare(), { seed: 1 });
        let ink = 0;
        for (let y = 5; y <= 24; y += 1) {
          for (let x = 5; x <= 24; x += 1) {
            if (out.data[(y * out.width + x) * 4] < 250) ink += 1;
          }
        }
        expect(ink).toBeGreaterThan(0);
      });
    });
  });
});

describe('normalMap', () => {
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

  describe('normalMap', () => {
    it('maps a flat image to the neutral up-normal (128,128,255)', () => {
      const img = makeImage(16, 16, () => [120, 120, 120, 255]);
      const out = normalMap(img);
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4]).toBe(128);
        expect(out.data[p * 4 + 1]).toBe(128);
        expect(out.data[p * 4 + 2]).toBe(255);
      }
    });

    it('encodes a horizontal height ramp as a consistent X tilt', () => {
      // Brightness increases with x → surface slopes in x → nx deviates from 128.
      const img = makeImage(16, 16, (x) => {
        const v = Math.round((x / 15) * 255);
        return [v, v, v, 255];
      });
      const out = normalMap(img, { strength: 2 });
      // Interior column (avoid the clamped border) all tilts the same way.
      const sample = out.data[(8 * 16 + 8) * 4];
      expect(sample).not.toBe(128);
      // The whole interior tilts in one consistent direction.
      for (let y = 2; y < 14; y += 1) {
        const v = out.data[(y * 16 + 8) * 4];
        expect(v < 128).toBe(sample < 128);
      }
    });

    it('keeps nz positive (B >= 128 — normals point outward)', () => {
      const img = makeImage(20, 20, (x, y) => [(x * 17) % 256, (y * 13) % 256, ((x + y) * 7) % 256, 255]);
      const out = normalMap(img, { strength: 5 });
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 2]).toBeGreaterThanOrEqual(128);
      }
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(18, 18, (x, y) => [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255]);
      const out = normalMap(img);
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('inverts the tilt direction when invert is set', () => {
      const img = makeImage(16, 16, (x) => {
        const v = Math.round((x / 15) * 255);
        return [v, v, v, 255];
      });
      const a = normalMap(img, { strength: 2, invert: false });
      const b = normalMap(img, { strength: 2, invert: true });
      const va = a.data[(8 * 16 + 8) * 4];
      const vb = b.data[(8 * 16 + 8) * 4];
      expect(va < 128).not.toBe(vb < 128); // opposite X tilt
    });

    it('is deterministic', () => {
      const build = () => makeImage(24, 20, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
      const a = normalMap(build());
      const b = normalMap(build());
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });
  });

  describe('normalMap hidden RGB under alpha 0', () => {
    // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
    const build = (hidden: number): RgbaImage =>
      makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden, hidden, hidden, 0]));

    it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
      const a = normalMap(build(255));
      const b = normalMap(build(0));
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
      const sha = createHash('sha256').update(normalMap(img).data).digest('hex').slice(0, 16);
      expect(sha).toBe('0a6181b93f50cc79');
    });
  });
});

describe('lowPoly', () => {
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

  describe('delaunay', () => {
    it('triangulates a square into two triangles covering its four corners', () => {
      const pts: Point[] = [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ];
      const tris = delaunay(pts);
      expect(tris.length).toBe(2);
      // Every triangle references only the 4 input points (no super-triangle leak).
      for (const t of tris) {
        for (const idx of t) {
          expect(idx).toBeGreaterThanOrEqual(0);
          expect(idx).toBeLessThan(4);
        }
      }
      // All four corner indices are used across the two triangles.
      const used = new Set(tris.flat());
      expect(used.size).toBe(4);
    });

    it('produces ≈ 2N triangles for a random cloud with no out-of-range indices', () => {
      const pts: Point[] = [];
      let s = 7;
      const rnd = () => {
        s = (s * 1103515245 + 12345) & 0x7fffffff;
        return s / 0x7fffffff;
      };
      const N = 30;
      for (let i = 0; i < N; i += 1) pts.push({ x: rnd() * 100, y: rnd() * 100 });
      const tris = delaunay(pts);
      expect(tris.length).toBeGreaterThan(N / 2);
      expect(tris.length).toBeLessThan(2 * N + 2);
      for (const t of tris) {
        for (const idx of t) {
          expect(idx).toBeGreaterThanOrEqual(0);
          expect(idx).toBeLessThan(N);
        }
      }
    });

    it('returns no triangles for fewer than 3 points', () => {
      expect(delaunay([])).toEqual([]);
      expect(delaunay([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toEqual([]);
    });

    it('satisfies the empty-circumcircle Delaunay property on random point clouds', () => {
      const pts: Point[] = [];
      let s = 42;
      const rnd = () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 4294967296;
      };
      const N = 80;
      for (let i = 0; i < N; i += 1) {
        pts.push({ x: rnd() * 500, y: rnd() * 400 });
      }
      const tris = delaunay(pts);
      expect(tris.length).toBeGreaterThan(N);
      for (const [ia, ib, ic] of tris) {
        const a = pts[ia];
        const b = pts[ib];
        const c = pts[ic];
        const bx = b.x - a.x;
        const by = b.y - a.y;
        const cx = c.x - a.x;
        const cy = c.y - a.y;
        const d = 2 * (bx * cy - by * cx);
        const b2 = bx * bx + by * by;
        const c2 = cx * cx + cy * cy;
        const ux = a.x + (cy * b2 - by * c2) / d;
        const uy = a.y + (bx * c2 - cx * b2) / d;
        const r2 = (a.x - ux) ** 2 + (a.y - uy) ** 2;
        for (let ip = 0; ip < N; ip += 1) {
          if (ip === ia || ip === ib || ip === ic) continue;
          const dist2 = (pts[ip].x - ux) ** 2 + (pts[ip].y - uy) ** 2;
          expect(dist2).toBeGreaterThanOrEqual(r2 - 1e-6);
        }
      }
    });
  });

  describe('lowPoly', () => {
    it('leaves a uniform image essentially unchanged', () => {
      const img = makeImage(64, 64, () => [110, 150, 190, 255]);
      const out = lowPoly(img, { cellSize: 16 });
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4]).toBe(110);
        expect(out.data[p * 4 + 1]).toBe(150);
        expect(out.data[p * 4 + 2]).toBe(190);
      }
    });

    it('covers every pixel (no un-rendered holes) on a non-trivial image', () => {
      // Every input pixel is unique, and a facet takes the colour of one pixel (its centroid), so a pixel the
      // renderer covered differs from its input except at that centroid. A hole keeps its input colour.
      const img = makeImage(80, 80, (x, y) => [x * 3, y * 3, 100, 255]);
      const out = lowPoly(img, { cellSize: 20, seed: 3 });
      let kept = 0;
      for (let i = 0; i < out.width * out.height; i += 1) {
        if (out.data[i * 4] === img.data[i * 4] && out.data[i * 4 + 1] === img.data[i * 4 + 1]) kept += 1;
      }
      expect(kept).toBeLessThan(out.width * out.height * 0.05);
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(48, 48, (x, y) => [(x * 8) % 256, (y * 8) % 256, 90, x % 2 ? 128 : 255]);
      const out = lowPoly(img, { cellSize: 12 });
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('is deterministic for a fixed seed', () => {
      const build = () => makeImage(60, 50, (x, y) => [(x * 6) % 256, (y * 6) % 256, ((x + y) * 4) % 256, 255]);
      const a = lowPoly(build(), { cellSize: 16, seed: 9 });
      const b = lowPoly(build(), { cellSize: 16, seed: 9 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });

    it('keeps images at or below LOW_POLY_WORKING_EDGE bit-identical to pre-cap output', () => {
      expect(LOW_POLY_WORKING_EDGE).toBe(1600);
      const width = 1600;
      const height = 1067;
      const data = new Uint8ClampedArray(width * height * 4);
      let s = 202 >>> 0;
      for (let i = 0; i < data.length; i += 4) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        data[i] = (s >>> 24) & 0xff;
        data[i + 1] = (s >>> 16) & 0xff;
        data[i + 2] = (s >>> 8) & 0xff;
        data[i + 3] = (s & 15) === 0 ? 0 : 255;
      }
      const out = lowPoly({ width, height, data }, { cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 1 });
      const sha = createHash('sha256').update(out.data).digest('hex');
      expect(sha).toBe('dea1766e0adf7c2a6bc3e2786631192998154aced367958ff7129818af4b99f7');
    });

    it('bounds triangulation above LOW_POLY_WORKING_EDGE while rendering sharp full-res facets on 3200x2400', () => {
      const width = 3200;
      const height = 2400;
      // Unique RGB per pixel block on a smooth gradient + crisp step so raw/unpainted pixels are detectable
      // and unique flat-facet colours reflect the bounded triangle count.
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        const gy = (y * 255) / (height - 1);
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          data[i] = Math.round((x * 255) / (width - 1));
          data[i + 1] = Math.round(gy);
          data[i + 2] = x < width / 2 ? 40 : 210;
          data[i + 3] = (x === 0 && y === 0) ? 0 : 255;
        }
      }
      const out = lowPoly({ width, height, data }, { cellSize: 80, jitter: 0.5, edgePoints: 1, seed: 5 });
      expect(out.width).toBe(width);
      expect(out.height).toBe(height);
      // Transparent corner stays untouched.
      expect(out.data[3]).toBe(0);

      // Count distinct facet colours across the full 3200x2400 frame.
      // On a 1600x1200 working grid at cellSize=80, grid cells = 20x15 = 300 (~600 points, ~1200 triangles),
      // far below the ~4800 triangles an uncapped 3200x2400 mesh would produce.
      const colours = new Set<number>();
      for (let p = 1; p < width * height; p += 1) {
        const i = p * 4;
        colours.add((out.data[i]! << 16) | (out.data[i + 1]! << 8) | out.data[i + 2]!);
      }
      expect(colours.size).toBeGreaterThan(100);
      expect(colours.size).toBeLessThan(1800);

      // Full-resolution hull coverage: last row and last column are painted by flat facets (matching a neighbour).
      const key = (x: number, y: number) => {
        const i = (y * width + x) * 4;
        return (out.data[i]! << 16) | (out.data[i + 1]! << 8) | out.data[i + 2]!;
      };
      let edgeFlat = 0;
      for (let x = 1; x < width; x += 1) {
        if (key(x, height - 1) === key(x - 1, height - 1) || key(x, height - 1) === key(x, height - 2)) {
          edgeFlat += 1;
        }
      }
      expect(edgeFlat).toBeGreaterThan(width * 0.95);
    });
  });

  describe('lowPoly.edges', () => {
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

    const rgbKey = (d: Uint8ClampedArray, p: number): number => (d[p * 4] << 16) | (d[p * 4 + 1] << 8) | d[p * 4 + 2];

    describe('lowPoly frame edges', () => {
      it('paints the last column and row with flat facets (no raw pixels)', () => {
        // Every input pixel has a unique colour, so a raw (unpainted) pixel is detectable.
        const img = makeImage(80, 80, (x, y) => [x * 3, y * 3, 100, 255]);
        const out = lowPoly(img, { cellSize: 40, seed: 1 });
        const w = out.width;
        const h = out.height;
        for (let i = 0; i < w; i += 1) {
          const pRow = (h - 1) * w + i;
          expect(rgbKey(out.data, pRow), `row ${h - 1} col ${i}`).not.toBe(rgbKey(img.data, pRow));
          const pCol = i * w + (w - 1);
          expect(rgbKey(out.data, pCol), `col ${w - 1} row ${i}`).not.toBe(rgbKey(img.data, pCol));
        }
        // Flat facets: every pixel matches its left or top neighbour, or its colour
        // is a facet colour shared by other pixels.
        const counts = new Map<number, number>();
        for (let p = 0; p < w * h; p += 1) counts.set(rgbKey(out.data, p), (counts.get(rgbKey(out.data, p)) ?? 0) + 1);
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const p = y * w + x;
            const k = rgbKey(out.data, p);
            const left = x > 0 && rgbKey(out.data, p - 1) === k;
            const top = y > 0 && rgbKey(out.data, p - w) === k;
            expect(left || top || (counts.get(k) ?? 0) > 1, `pixel ${x},${y} is raw`).toBe(true);
          }
        }
        expect(counts.size).toBeLessThan(80);
      });

      it('never paints hidden RGB into opaque pixels, and leaves alpha-0 RGB alone', () => {
        const img = makeImage(100, 100, (x) => (x < 50 ? [0, 0, 0, 0] : [255, 0, 0, 255]));
        const out = lowPoly(img, { cellSize: 40, seed: 1 });
        let dark = 0;
        for (let p = 0; p < 100 * 100; p += 1) {
          const a = out.data[p * 4 + 3];
          expect(a).toBe(img.data[p * 4 + 3]);
          if (a === 255 && out.data[p * 4] < 200) dark += 1;
          if (a === 0) {
            expect(out.data[p * 4]).toBe(0);
            expect(out.data[p * 4 + 1]).toBe(0);
            expect(out.data[p * 4 + 2]).toBe(0);
          }
        }
        expect(dark).toBe(0);
      });

      it.each([
        [2, 2],
        [1, 9],
        [9, 1],
        [1, 60],
        [3, 2],
      ])('paints every opaque pixel of a %ix%i layer without throwing', (w, h) => {
        const fill = (x: number, y: number): [number, number, number, number] => [10 + x * 20, 10 + y * 4, 77, 255];
        // Default options (edge points on) must not throw.
        expect(() => lowPoly(makeImage(w, h, fill), { seed: 2 })).not.toThrow();
        // With edgePoints 0 the facet geometry ignores colour, so a probe can tell
        // painted from raw: recolour one input pixel q. If q is painted by a facet
        // sampled elsewhere its output does not move; if q is its facet's own sample
        // the whole facet moves with it. A raw (unpainted) q moves alone; so does a
        // one-pixel sliver facet that samples itself, which output alone cannot tell
        // apart, so allow a few. Before the pixel-edge hull, at least half were raw.
        const opts = { cellSize: 6, seed: 2, edgePoints: 0, jitter: 0 };
        const base = lowPoly(makeImage(w, h, fill), opts);
        const raw: number[] = [];
        for (let q = 0; q < w * h; q += 1) {
          const probe = makeImage(w, h, fill);
          probe.data[q * 4 + 2] = 222;
          const out = lowPoly(probe, opts);
          let moved = 0;
          for (let p = 0; p < w * h; p += 1) if (rgbKey(out.data, p) !== rgbKey(base.data, p)) moved += 1;
          const qMoved = rgbKey(out.data, q) !== rgbKey(base.data, q);
          if (qMoved && moved === 1 && w * h > 1) raw.push(q);
        }
        expect(raw.length).toBeLessThanOrEqual(Math.floor((w * h) / 4));
      });
    });
  });
});

describe('slic', () => {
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

  function distinctColors(img: RgbaImage): number {
    const set = new Set<number>();
    for (let i = 0; i < img.width * img.height; i += 1) {
      set.add((img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2]);
    }
    return set.size;
  }

  describe('slicMosaic', () => {
    it('leaves a uniform image essentially unchanged', () => {
      const img = makeImage(40, 40, () => [100, 140, 180, 255]);
      const out = slicMosaic(img, { regionSize: 10 });
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(Math.abs(out.data[p * 4] - 100)).toBeLessThanOrEqual(1);
        expect(Math.abs(out.data[p * 4 + 1] - 140)).toBeLessThanOrEqual(1);
        expect(Math.abs(out.data[p * 4 + 2] - 180)).toBeLessThanOrEqual(1);
      }
    });

    it('flattens a smooth gradient into far fewer colours (superpixel regions)', () => {
      const img = makeImage(64, 64, (x, y) => [(x * 4) % 256, (y * 4) % 256, 120, 255]);
      const before = distinctColors(img);
      const out = slicMosaic(img, { regionSize: 16, iterations: 8 });
      expect(distinctColors(out)).toBeLessThan(before);
      expect(distinctColors(out)).toBeLessThanOrEqual(64); // ~ (64/16)² regions, allowing slack
    });

    it('keeps two colour regions on their own side', () => {
      const img = makeImage(48, 24, (x) => (x < 24 ? [210, 40, 40, 255] : [40, 40, 210, 255]));
      const out = slicMosaic(img, { regionSize: 10, compactness: 20, iterations: 10 });
      const left = [out.data[(12 * 48 + 6) * 4], out.data[(12 * 48 + 6) * 4 + 2]];
      const right = [out.data[(12 * 48 + 42) * 4], out.data[(12 * 48 + 42) * 4 + 2]];
      expect(left[0]).toBeGreaterThan(left[1]); // reddish
      expect(right[1]).toBeGreaterThan(right[0]); // bluish
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(32, 32, (x, y) => [(x * 8) % 256, (y * 8) % 256, 90, x % 2 ? 128 : 255]);
      const out = slicMosaic(img, { regionSize: 8 });
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('is deterministic', () => {
      const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 6) % 256, ((x + y) * 4) % 256, 255]);
      const a = slicMosaic(build(), { regionSize: 12 });
      const b = slicMosaic(build(), { regionSize: 12 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });

    it('averages colours on small icons and narrow strips when regionSize exceeds the dimension', () => {
      const icon = makeImage(12, 12, (x, y) => ((x + y) % 2 === 0 ? [20, 40, 60, 255] : [220, 200, 180, 255]));
      const outIcon = slicMosaic(icon, { regionSize: 28, compactness: 12, iterations: 10 });
      expect(outIcon.data).not.toEqual(icon.data);
      // All 144 pixels average to [120, 120, 120, 255].
      for (let p = 0; p < 12 * 12; p += 1) {
        expect([outIcon.data[p * 4], outIcon.data[p * 4 + 1], outIcon.data[p * 4 + 2], outIcon.data[p * 4 + 3]]).toEqual([
          120, 120, 120, 255,
        ]);
      }

      const strip = makeImage(12, 120, (x, y) => (y < 60 ? [200, 40 + x * 4, 40, 255] : [40, 40 + x * 4, 200, 255]));
      const outStrip = slicMosaic(strip, { regionSize: 28, compactness: 12, iterations: 10 });
      expect(outStrip.data).not.toEqual(strip.data);
      expect(distinctColors(outStrip)).toBeLessThan(distinctColors(strip));
    });
  });

  describe('slicMosaic hidden RGB under alpha 0', () => {
    // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
    const build = (hidden: number): RgbaImage =>
      makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden + x, hidden + y, hidden, 0]));

    it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
      const run = (i: RgbaImage) => slicMosaic(i, { regionSize: 8 });
      const a = run(build(100));
      const b = run(build(140));
      for (let p = 0; p < 32 * 16; p += 1) {
        const i = p * 4;
        if (a.data[i + 3] === 0) {
          expect([a.data[i], a.data[i + 1], a.data[i + 2]]).toEqual([100 + (p % 32), 100 + Math.floor(p / 32), 100]);
          expect([b.data[i], b.data[i + 1], b.data[i + 2]]).toEqual([140 + (p % 32), 140 + Math.floor(p / 32), 140]);
        } else {
          expect(Array.from(a.data.slice(i, i + 4))).toEqual(Array.from(b.data.slice(i, i + 4)));
        }
      }
    });
  });
});

describe('xdog', () => {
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

  describe('xdog', () => {
    it('renders a uniform image as a single flat grayscale value', () => {
      const img = makeImage(32, 32, () => [120, 160, 200, 255]);
      const out = xdog(img);
      const first = out.data[0];
      for (let p = 0; p < out.width * out.height; p += 1) {
        // Grayscale: R == G == B.
        expect(out.data[p * 4]).toBe(out.data[p * 4 + 1]);
        expect(out.data[p * 4 + 1]).toBe(out.data[p * 4 + 2]);
        // Flat: no spurious ink lines in a textureless region.
        expect(out.data[p * 4]).toBe(first);
      }
    });

    it('leaves a smooth bright gradient white (DoG ignores smooth ramps)', () => {
      // Luminance stays well above epsilon everywhere, so a plain threshold would
      // also be white — but the key XDoG property is that the *smooth ramp itself*
      // produces no dark ink, since the difference of Gaussians is ~0 on a ramp.
      const img = makeImage(64, 16, (x) => {
        const v = 200 + Math.round((x / 63) * 50); // 200..250
        return [v, v, v, 255];
      });
      const out = xdog(img);
      // Inspect the interior (avoid the very edge columns where clamp borders bite).
      for (let y = 0; y < out.height; y += 1) {
        for (let x = 3; x < out.width - 3; x += 1) {
          expect(out.data[(y * out.width + x) * 4]).toBeGreaterThanOrEqual(200);
        }
      }
    });

    it('draws a dark ink line where a thin feature breaks a bright field', () => {
      const lineX = 32;
      const img = makeImage(64, 24, (x) => {
        const v = x === lineX ? 60 : 220; // a single dark column on a bright field
        return [v, v, v, 255];
      });
      const out = xdog(img);
      const bg = out.data[(12 * 64 + 5) * 4]; // far-from-line background
      const lineCenter = out.data[(12 * 64 + lineX) * 4];
      expect(bg).toBeGreaterThan(180); // background reads as paper
      expect(lineCenter).toBeLessThan(bg - 40); // the line is inked darker
    });

    it('preserves alpha and produces valid bytes', () => {
      const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, 90, x % 2 ? 128 : 255]);
      const out = xdog(img);
      for (let i = 0; i < out.data.length; i += 1) {
        expect(out.data[i]).toBeGreaterThanOrEqual(0);
        expect(out.data[i]).toBeLessThanOrEqual(255);
      }
      for (let p = 0; p < out.width * out.height; p += 1) {
        expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
      }
    });

    it('is deterministic', () => {
      const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 5) % 256, 255]);
      const a = xdog(build(), { sigma: 1.4, sharpen: 20 });
      const b = xdog(build(), { sigma: 1.4, sharpen: 20 });
      expect(Array.from(a.data)).toEqual(Array.from(b.data));
    });
  });

  describe('xdog hidden RGB under alpha 0', () => {
    // Left half: opaque ramp. Right half: alpha 0 carrying arbitrary hidden RGB.
    const build = (hidden: number): RgbaImage =>
      makeImage(32, 16, (x, y) => (x < 16 ? [40 + x * 8 + y, 60 + x * 6, 90 + y * 4, 255] : [hidden, hidden, hidden, 0]));

    it('does not let the hidden colour change visible pixels, and leaves it untouched', () => {
      const a = xdog(build(255));
      const b = xdog(build(0));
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
      const sha = createHash('sha256').update(xdog(img).data).digest('hex').slice(0, 16);
      expect(sha).toBe('7c33b201073d7d48');
    });
  });
});
