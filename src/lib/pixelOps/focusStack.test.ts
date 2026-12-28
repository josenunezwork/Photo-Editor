import { describe, expect, it } from 'vitest';

import {
  FOCUS_DECISION_SIGMA,
  FOCUS_SHARPNESS_SIGMA,
  focusSharpness,
  focusStack,
  focusStackWeights,
} from './focusStack';
import { MergeInputError, gaussianBlurPlane, laplacian3x3, lumaPlane } from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

const WIDTH = 64;
const HEIGHT = 64;

function makeImage(
  fill: (x: number, y: number) => readonly [number, number, number, number],
  width = WIDTH,
  height = HEIGHT,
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

/** A 4px checker — fine detail that a defocus blur destroys. */
function checker(x: number, y: number): number {
  return (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? 40 : 210;
}

/** The same pattern seen through a defocused lens: a soft, low-contrast ramp. */
function defocused(x: number, y: number): number {
  return 125 + 8 * Math.sin(x / 9) * Math.cos(y / 11);
}

// Two frames of one focus bracket: FRONT is sharp on the left, BACK is sharp on the right.
const FRONT = makeImage((x, y) => {
  const value = x < 32 ? checker(x, y) : defocused(x, y);
  return [value, value, value, 255];
});
const BACK = makeImage((x, y) => {
  const value = x < 32 ? defocused(x, y) : checker(x, y);
  return [value, value, value, 255];
});

/** Mean |Laplacian| over a window — a scalar stand-in for "how sharp is this region". */
function regionSharpness(image: RgbaImage, x0: number, x1: number): number {
  const response = laplacian3x3(lumaPlane(image)).data;
  let total = 0;
  let count = 0;

  for (let y = 8; y < image.height - 8; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      total += Math.abs(response[y * image.width + x]);
      count += 1;
    }
  }

  return total / count;
}

describe('focusSharpness', () => {
  it('scores a sharp frame far above its defocused counterpart', () => {
    const sharp = focusSharpness(makeImage((x, y) => {
      const value = checker(x, y);
      return [value, value, value, 255];
    }));
    const soft = focusSharpness(makeImage((x, y) => {
      const value = defocused(x, y);
      return [value, value, value, 255];
    }));

    const mean = (values: Float32Array): number => values.reduce((sum, v) => sum + v, 0) / values.length;

    expect(FOCUS_SHARPNESS_SIGMA).toBe(2);
    expect(mean(sharp)).toBeGreaterThan(mean(soft) * 5);
  });

  it('rejects noise the way a raw Laplacian would not', () => {
    // Single-pixel salt-and-pepper on a flat field: a raw Laplacian lights up on every
    // speck; the sigma-2 pre-blur is what keeps it from beating real structure.
    const noisy = makeImage((x, y) => {
      const value = (x * 7 + y * 13) % 29 === 0 ? 255 : 128;
      return [value, value, value, 255];
    });
    const rawResponse = laplacian3x3(lumaPlane(noisy)).data;
    const logResponse = focusSharpness(noisy);
    const peak = (values: Float32Array): number => values.reduce((max, v) => Math.max(max, Math.abs(v)), 0);

    expect(peak(logResponse)).toBeLessThan(peak(rawResponse) / 4);
  });
});

describe('focusStackWeights', () => {
  const weights = focusStackWeights([FRONT, BACK]);

  it('hands each half to the frame that is in focus there', () => {
    expect(FOCUS_DECISION_SIGMA).toBe(4);

    const at = (k: number, x: number, y: number): number => weights[k][y * WIDTH + x];

    expect(at(0, 12, 32)).toBeGreaterThan(at(1, 12, 32));
    expect(at(1, 52, 32)).toBeGreaterThan(at(0, 52, 32));
    // The decision map is a soft selection after the sigma-4 smoothing, not a hard mask.
    expect(at(0, 12, 32)).toBeLessThanOrEqual(1);
    expect(at(0, 12, 32)).toBeGreaterThan(0.5);
  });

  it('breaks ties toward the lowest image index', () => {
    const identical = focusStackWeights([FRONT, FRONT]);

    expect(identical[0][32 * WIDTH + 12]).toBeGreaterThan(0.9);
    expect(identical[1][32 * WIDTH + 12]).toBeLessThan(0.1);
  });

  it('excludes transparent pixels from the argmax and zeroes their weight', () => {
    const holed: RgbaImage = { width: WIDTH, height: HEIGHT, data: new Uint8ClampedArray(FRONT.data) };
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        holed.data[(y * WIDTH + x) * 4 + 3] = 0;
      }
    }

    const holedWeights = focusStackWeights([holed, BACK]);

    expect(holedWeights[0][32 * WIDTH + 8]).toBe(0);
    // The other frame is the only candidate left there, so it must carry the region.
    expect(holedWeights[1][32 * WIDTH + 8]).toBeGreaterThan(0);
  });

  it('enforces the 2..8 input bound', () => {
    expect(() => focusStackWeights([FRONT])).toThrow(MergeInputError);
    expect(() => focusStackWeights(Array.from({ length: 9 }, () => FRONT))).toThrow(MergeInputError);
  });
});

describe('focusStack', () => {
  const stacked = focusStack([FRONT, BACK]);

  it('is sharp on both halves, where neither input was', () => {
    const leftStacked = regionSharpness(stacked, 8, 28);
    const rightStacked = regionSharpness(stacked, 36, 56);

    // Each input is soft in exactly the half the other resolves.
    expect(leftStacked).toBeGreaterThan(regionSharpness(BACK, 8, 28) * 5);
    expect(rightStacked).toBeGreaterThan(regionSharpness(FRONT, 36, 56) * 5);

    // And the recovered detail is comparable to the in-focus source, not a washed average.
    expect(leftStacked).toBeGreaterThan(regionSharpness(FRONT, 8, 28) * 0.5);
    expect(rightStacked).toBeGreaterThan(regionSharpness(BACK, 36, 56) * 0.5);
  });

  it('keeps opaque inputs opaque and preserves a shared transparent hole', () => {
    expect(stacked.data[3]).toBe(255);

    const hole = (base: RgbaImage): RgbaImage => {
      const copy: RgbaImage = { width: base.width, height: base.height, data: new Uint8ClampedArray(base.data) };
      for (let y = 0; y < 8; y += 1) {
        for (let x = 0; x < 8; x += 1) {
          copy.data[(y * copy.width + x) * 4 + 3] = 0;
        }
      }
      return copy;
    };

    const holed = focusStack([hole(FRONT), hole(BACK)]);
    expect(Array.from(holed.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(holed.data[(32 * WIDTH + 32) * 4 + 3]).toBe(255);
  });

  it('is deterministic', () => {
    const again = focusStack([FRONT, BACK]);
    expect(Array.from(again.data)).toEqual(Array.from(stacked.data));
  });

  it('returns identical frames unchanged (within 2/255 rounding)', () => {
    // Two identical frames must come back as themselves, not as a softened copy.
    const same = focusStack([FRONT, FRONT]);

    for (let p = 0; p < 12; p += 1) {
      const i = (32 * WIDTH + 20 + p) * 4;
      expect(Math.abs(same.data[i] - FRONT.data[i])).toBeLessThanOrEqual(2);
    }
  });

  it('enforces the 2..8 input bound', () => {
    expect(() => focusStack([FRONT])).toThrow(MergeInputError);
    expect(() => focusStack(Array.from({ length: 9 }, () => FRONT))).toThrow(MergeInputError);
  });

  it('suppresses wide bokeh rims along a high-contrast depth occlusion edge', () => {
    const w = 240;
    const h = 240;
    const n = w * h;
    // Textured dark background occluded by a bright foreground disk with natural 1 px optical PSF.
    const bgR = new Float32Array(n);
    const bgG = new Float32Array(n);
    const bgB = new Float32Array(n);
    const fgRawR = new Float32Array(n);
    const fgRawG = new Float32Array(n);
    const fgRawB = new Float32Array(n);
    const fgRawA = new Float32Array(n);
    const cx = w * 0.5;
    const cy = h * 0.5;
    const radius = 56;

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const p = y * w + x;
        const grain = 0.012 * Math.sin(x * 0.9 + y * 0.4) * Math.cos(y * 0.8 - x * 0.3);
        const base = 0.045 + grain;
        bgR[p] = base;
        bgG[p] = base * 1.15;
        bgB[p] = base * 1.3;
        if (Math.hypot(x - cx, y - cy) <= radius) {
          const fTex = 0.72 + 0.06 * Math.sin(x * 0.7) * Math.cos(y * 0.7);
          fgRawR[p] = fTex;
          fgRawG[p] = fTex * 0.96;
          fgRawB[p] = fTex * 0.90;
          fgRawA[p] = 1;
        }
      }
    }
    const fgR = gaussianBlurPlane({ width: w, height: h, data: fgRawR }, 0.8).data;
    const fgG = gaussianBlurPlane({ width: w, height: h, data: fgRawG }, 0.8).data;
    const fgB = gaussianBlurPlane({ width: w, height: h, data: fgRawB }, 0.8).data;
    const fgA = gaussianBlurPlane({ width: w, height: h, data: fgRawA }, 0.8).data;

    const toSrgb = (v: number) => Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2) * 255)));
    const renderSlice = (bgSigma: number, fgSigma: number): RgbaImage => {
      const br = bgSigma > 0 ? gaussianBlurPlane({ width: w, height: h, data: bgR }, bgSigma).data : bgR;
      const bg = bgSigma > 0 ? gaussianBlurPlane({ width: w, height: h, data: bgG }, bgSigma).data : bgG;
      const bb = bgSigma > 0 ? gaussianBlurPlane({ width: w, height: h, data: bgB }, bgSigma).data : bgB;
      const fr = fgSigma > 0 ? gaussianBlurPlane({ width: w, height: h, data: fgR }, fgSigma).data : fgR;
      const fg = fgSigma > 0 ? gaussianBlurPlane({ width: w, height: h, data: fgG }, fgSigma).data : fgG;
      const fb = fgSigma > 0 ? gaussianBlurPlane({ width: w, height: h, data: fgB }, fgSigma).data : fgB;
      const fa = fgSigma > 0 ? gaussianBlurPlane({ width: w, height: h, data: fgA }, fgSigma).data : fgA;
      const data = new Uint8ClampedArray(n * 4);
      for (let p = 0, i = 0; p < n; p += 1, i += 4) {
        const inv = 1 - fa[p]!;
        data[i] = toSrgb(br[p]! * inv + fr[p]!);
        data[i + 1] = toSrgb(bg[p]! * inv + fg[p]!);
        data[i + 2] = toSrgb(bb[p]! * inv + fb[p]!);
        data[i + 3] = 255;
      }
      return { width: w, height: h, data };
    };

    const truth = renderSlice(0, 0);
    // Two-plane focus stack: background sharp (foreground blurred sigma=6) and foreground sharp.
    const frames = [renderSlice(0, 6), renderSlice(6, 0)];
    const out = focusStack(frames);

    // Measure 95th-percentile wide rim overshoot 5..16 px outside the foreground silhouette.
    const rimErrors: number[] = [];
    const rawErrors: number[] = [];
    for (let y = 24; y < h - 24; y += 1) {
      for (let x = 24; x < w - 24; x += 1) {
        const dist = Math.hypot(x - cx, y - cy) - radius;
        if (dist < 5 || dist > 16) continue;
        const i = (y * w + x) * 4;
        const errOut = Math.max(
          Math.abs(out.data[i]! - truth.data[i]!),
          Math.abs(out.data[i + 1]! - truth.data[i + 1]!),
          Math.abs(out.data[i + 2]! - truth.data[i + 2]!),
        );
        const errRaw = Math.max(
          Math.abs(frames[0]!.data[i]! - truth.data[i]!),
          Math.abs(frames[0]!.data[i + 1]! - truth.data[i + 1]!),
          Math.abs(frames[0]!.data[i + 2]! - truth.data[i + 2]!),
        );
        rimErrors.push(errOut);
        rawErrors.push(errRaw);
      }
    }
    rimErrors.sort((a, b) => a - b);
    rawErrors.sort((a, b) => a - b);
    const p95Out = rimErrors[Math.floor(rimErrors.length * 0.95)]!;
    const p95Raw = rawErrors[Math.floor(rawErrors.length * 0.95)]!;
    // The raw background shot carries a heavy bokeh rim (> 35 steps); focusStack peels it cleanly.
    expect(p95Raw).toBeGreaterThan(35);
    expect(p95Out).toBeLessThan(8);

    // Layer-order symmetry: reversing [bg, fg] to [fg, bg] must produce the same result.
    const rev = focusStack([frames[1]!, frames[0]!]);
    let maxOrderDiff = 0;
    for (let i = 0; i < out.data.length; i += 4) {
      for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(out.data[i + c]! - rev.data[i + c]!);
        if (d > maxOrderDiff) maxOrderDiff = d;
      }
    }
    expect(maxOrderDiff).toBeLessThanOrEqual(2);
  });

  it('does not distort contested colors beside an alignment hole border', () => {
    const w = 48;
    const h = 48;
    // Frame 0 is sharp on the right with warm gray, frame 1 is sharp on the left with cool gray,
    // and frame 2 is a slightly warmer gray with an alignment hole at x < 12.
    const f0 = makeImage((x, y) => {
      const v = x >= 12 ? (checker(x, y) > 120 ? 155 : 120) : 130;
      return [v, v - 5, v - 5, 255];
    }, w, h);
    const f1 = makeImage((x, y) => {
      const v = x < 12 ? (checker(x, y) > 120 ? 155 : 120) : 130;
      return [v - 5, v, v, 255];
    }, w, h);
    const f2Full = makeImage((x, y) => {
      const v = x >= 24 ? (checker(x, y) > 120 ? 160 : 125) : 132;
      return [v, v, v - 8, 255];
    }, w, h);
    const f2Holed: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(f2Full.data) };
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < 12; x += 1) {
        f2Holed.data[(y * w + x) * 4 + 3] = 0;
      }
    }
    const f0Holed: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(f0.data) };
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < 12; x += 1) {
        f0Holed.data[(y * w + x) * 4 + 3] = 0;
      }
    }
    const clean = focusStack([f0, f1, f2Full]);
    const holed = focusStack([f0Holed, f1, f2Holed]);
    // At x = 12..15 (immediately beside the forced single-frame hole at x < 12), contested colors must not blow up.
    let maxBorderShift = 0;
    for (let y = 8; y < h - 8; y += 1) {
      const i = (y * w + 12) * 4;
      for (let c = 0; c < 3; c += 1) {
        maxBorderShift = Math.max(maxBorderShift, Math.abs(holed.data[i + c]! - clean.data[i + c]!));
      }
    }
    expect(maxBorderShift).toBeLessThanOrEqual(12);
  });
});

describe('gaussianBlurPlane sanity for the focus pipeline', () => {
  it('the sigma-2 pre-blur measurably softens the checker the sharpness metric keys on', () => {
    const luma = lumaPlane(makeImage((x, y) => {
      const value = checker(x, y);
      return [value, value, value, 255];
    }));
    const blurred = gaussianBlurPlane(luma, FOCUS_SHARPNESS_SIGMA);
    const spread = (plane: Float32Array): number => Math.max(...plane) - Math.min(...plane);

    expect(spread(blurred.data)).toBeLessThan(spread(luma.data));
    expect(spread(blurred.data)).toBeGreaterThan(0);
  });
});
