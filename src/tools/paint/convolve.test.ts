import { describe, expect, it } from 'vitest';

import { convolveCenterWeight, convolveRegion, convolveSourceRect, convolveStroke, type ConvolveMode } from './convolve';
import {
  applySmudgeDab,
  beginSmudgeStroke,
  consumeSmudgePendingRegion,
  extendSmudgeStroke,
  materializeSmudgePixels,
  smudgeStrokeDirtyRect,
  smudgeStrokeTouchedTileRects,
} from './smudge';
import { removeRedEyeRegion } from './redEye';
import { clonePreviewSourcePoint, cloneSampleOffset } from './clone';

/** The original per-pixel whole-drawable algorithm, kept here as the byte reference. */
function referenceConvolve(
  source: Uint8Array,
  width: number,
  height: number,
  coverage: Float32Array,
  rect: { x: number; y: number; w: number; h: number },
  mode: ConvolveMode,
  rate: number,
): Uint8Array {
  const output = source.slice();
  const center = convolveCenterWeight(mode, rate);
  const divisor = center + 8;
  for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.h); y += 1) {
    for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.w); x += 1) {
      const amount = Math.min(1, Math.max(0, coverage[y * width + x] ?? 0));
      if (amount <= 0) continue;
      const target = (y * width + x) * 4;
      if (source[target + 3] === 0) continue;
      for (let channel = 0; channel < 3; channel += 1) {
        const original = source[target + channel]!;
        let sum = original * center;
        for (let oy = -1; oy <= 1; oy += 1) {
          const sy = Math.min(height - 1, Math.max(0, y + oy));
          for (let ox = -1; ox <= 1; ox += 1) {
            if (ox === 0 && oy === 0) continue;
            const sx = Math.min(width - 1, Math.max(0, x + ox));
            const tap = (sy * width + sx) * 4;
            // Each neighbour counts as far as it is visible (see the hidden colour cases below).
            sum += original + (source[tap + channel]! - original) * (source[tap + 3]! / 255);
          }
        }
        const filtered = Math.min(255, Math.max(0, sum / divisor));
        output[target + channel] = Math.round(original + (filtered - original) * amount);
      }
    }
  }
  return output;
}

function seededImage(width: number, height: number, seed: number): { pixels: Uint8Array; coverage: Float32Array } {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const pixels = new Uint8Array(width * height * 4);
  for (let index = 0; index < pixels.length; index += 1) pixels[index] = Math.floor(next() * 256);
  const coverage = new Float32Array(width * height);
  for (let index = 0; index < coverage.length; index += 1) {
    const value = next();
    coverage[index] = value < 0.3 ? 0 : value > 0.9 ? 1 : value;
  }
  return { pixels, coverage };
}

function packedWindow(pixels: Uint8Array, width: number, rect: { x: number; y: number; w: number; h: number }) {
  const data = new Uint8Array(rect.w * rect.h * 4);
  for (let row = 0; row < rect.h; row += 1) {
    const start = ((rect.y + row) * width + rect.x) * 4;
    data.set(pixels.subarray(start, start + rect.w * 4), row * rect.w * 4);
  }
  return { x: rect.x, y: rect.y, width: rect.w, height: rect.h, data };
}

function packedCoverage(coverage: Float32Array, width: number, rect: { x: number; y: number; w: number; h: number }): Float32Array {
  const out = new Float32Array(rect.w * rect.h);
  for (let row = 0; row < rect.h; row += 1) {
    const start = (rect.y + row) * width + rect.x;
    out.set(coverage.subarray(start, start + rect.w), row * rect.w);
  }
  return out;
}

describe('Convolve paint', () => {
  it('pins the GIMP blur and sharpen matrices', () => {
    expect(convolveCenterWeight('blur', 0)).toBe(64);
    expect(convolveCenterWeight('blur', 100)).toBe(0.25);
    expect(convolveCenterWeight('sharpen', 0)).toBe(-512);
    expect(convolveCenterWeight('sharpen', 100)).toBe(-64);
  });

  it('normalizes the 3x3 kernel, clamps edges, and preserves alpha', () => {
    const source = new Uint8Array([
      0, 0, 0, 10, 90, 90, 90, 255,
      180, 180, 180, 255, 255, 255, 255, 255,
    ]);
    const coverage = new Float32Array([1, 0, 0, 0]);
    const output = convolveStroke(source, 2, 2, coverage, { x: 0, y: 0, w: 1, h: 1 }, 'blur', 100);
    const expected = Math.round((0 * 0.25 + 0 + 0 + 90 + 0 + 90 + 180 + 180 + 255) / 8.25);
    expect(output.slice(0, 4)).toEqual(new Uint8Array([expected, expected, expected, 10]));
    expect(output.slice(4)).toEqual(source.slice(4));
  });

  it('always recomputes from the pristine source and clips by coverage', () => {
    const source = new Uint8Array([
      20, 20, 20, 255, 100, 100, 100, 255, 220, 220, 220, 255,
    ]);
    const coverage = new Float32Array([0, 0.5, 0]);
    const once = convolveStroke(source, 3, 1, coverage, { x: 1, y: 0, w: 1, h: 1 }, 'sharpen', 100);
    const twice = convolveStroke(source, 3, 1, coverage, { x: 1, y: 0, w: 1, h: 1 }, 'sharpen', 100);
    expect(twice).toEqual(once);
    expect(once[0]).toBe(20);
    expect(once[8]).toBe(220);
  });

  it.each([
    ['blur', 50],
    ['blur', 33],
    ['sharpen', 50],
    ['sharpen', 87],
  ] as const)('rounds a region frame to the same bytes as the per-pixel reference (%s, rate %d)', (mode, rate) => {
    const width = 37;
    const height = 29;
    const { pixels, coverage } = seededImage(width, height, rate * 7 + (mode === 'blur' ? 1 : 2));
    const whole = { x: 0, y: 0, w: width, h: height };
    const expected = referenceConvolve(pixels, width, height, coverage, whole, mode, rate);
    expect(convolveStroke(pixels, width, height, coverage, whole, mode, rate)).toEqual(expected);

    // Rects touching every edge and corner, read from windows that hold only the kernel ring.
    for (const rect of [
      { x: 0, y: 0, w: 5, h: 4 },
      { x: width - 6, y: 3, w: 6, h: 7 },
      { x: 9, y: height - 1, w: 11, h: 1 },
      { x: 12, y: 8, w: 13, h: 10 },
      whole,
    ]) {
      const window = packedWindow(pixels, width, convolveSourceRect(rect, width, height));
      const frame = convolveRegion(window, width, height, packedCoverage(coverage, width, rect), rect, mode, rate);
      expect(frame).toEqual(packedWindow(expected, width, rect).data);
    }
  });

  it.each([
    ['blur', 0],
    ['blur', 50],
    ['blur', 100],
    ['sharpen', 0],
    ['sharpen', 50],
    ['sharpen', 100],
  ] as const)('matches the per-pixel reference bit-for-bit on the unrolled opaque fast path (%s, rate %d)', (mode, rate) => {
    const width = 41;
    const height = 31;
    const { pixels, coverage } = seededImage(width, height, rate * 13 + (mode === 'blur' ? 3 : 5));
    // Force every pixel opaque (alpha = 255) to exercise the unrolled 8-tap opaque branch exclusively.
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    const whole = { x: 0, y: 0, w: width, h: height };
    const expected = referenceConvolve(pixels, width, height, coverage, whole, mode, rate);
    expect(convolveStroke(pixels, width, height, coverage, whole, mode, rate)).toEqual(expected);

    for (const rect of [
      { x: 0, y: 0, w: 7, h: 5 },
      { x: width - 5, y: height - 5, w: 5, h: 5 },
      { x: 8, y: 6, w: 19, h: 15 },
    ]) {
      const window = packedWindow(pixels, width, convolveSourceRect(rect, width, height));
      const frame = convolveRegion(window, width, height, packedCoverage(coverage, width, rect), rect, mode, rate);
      expect(frame).toEqual(packedWindow(expected, width, rect).data);
    }
  });

  it('reuses a larger output buffer and returns a view of exactly the rect', () => {
    const width = 8;
    const height = 6;
    const { pixels, coverage } = seededImage(width, height, 11);
    const rect = { x: 2, y: 1, w: 3, h: 2 };
    const scratch = new Uint8Array(4096);
    const frame = convolveRegion(packedWindow(pixels, width, convolveSourceRect(rect, width, height)), width, height, packedCoverage(coverage, width, rect), rect, 'blur', 60, scratch);
    expect(frame.byteLength).toBe(rect.w * rect.h * 4);
    expect(frame.buffer).toBe(scratch.buffer);
  });

  it('refuses a source window that does not reach the kernel ring', () => {
    const width = 8;
    const height = 6;
    const { pixels, coverage } = seededImage(width, height, 5);
    const rect = { x: 2, y: 2, w: 3, h: 2 };
    expect(() => convolveRegion(packedWindow(pixels, width, rect), width, height, packedCoverage(coverage, width, rect), rect, 'sharpen', 50))
      .toThrow('outside its source window');
  });

  it.each(['blur', 'sharpen'] as const)('scales %s strength by opacity and leaves pixels unchanged at opacity 0', (mode) => {
    const width = 17;
    const height = 13;
    const { pixels, coverage } = seededImage(width, height, mode === 'blur' ? 31 : 37);
    const whole = { x: 0, y: 0, w: width, h: height };
    const halfCoverage = Float32Array.from(coverage, (v) => Math.min(1, Math.max(0, v)) * 0.5);

    // opacity = 0.5 matches half-coverage at opacity = 1 bit-for-bit (both convolveStroke and convolveRegion).
    const halfByOpacity = convolveStroke(pixels, width, height, coverage, whole, mode, 80, 0.5);
    const halfByCoverage = convolveStroke(pixels, width, height, halfCoverage, whole, mode, 80, 1);
    expect(halfByOpacity).toEqual(halfByCoverage);

    const rect = { x: 3, y: 2, w: 9, h: 7 };
    const window = packedWindow(pixels, width, convolveSourceRect(rect, width, height));
    const regionHalf = convolveRegion(window, width, height, packedCoverage(coverage, width, rect), rect, mode, 80, undefined, 0.5);
    expect(regionHalf).toEqual(packedWindow(halfByCoverage, width, rect).data);

    // opacity = 0 leaves every pixel byte-identical to source.
    expect(convolveStroke(pixels, width, height, coverage, whole, mode, 80, 0)).toEqual(pixels);
    const regionZero = convolveRegion(window, width, height, packedCoverage(coverage, width, rect), rect, mode, 80, undefined, 0);
    expect(regionZero).toEqual(packedWindow(pixels, width, rect).data);
  });
});

describe('convolve.hiddenColour', () => {
  /** A 3x3 drawable from nine RGBA texels, row-major. */
  function image(texels: ReadonlyArray<readonly [number, number, number, number]>): Uint8Array {
    return Uint8Array.from(texels.flat());
  }

  const RED = [255, 0, 0, 255] as const;
  const CLEAR_BLACK = [0, 0, 0, 0] as const;
  const CLEAR_WHITE = [255, 255, 255, 0] as const;
  const GREY = [128, 128, 128, 255] as const;
  const centre = (pixels: Uint8Array) => [...pixels.slice(16, 20)];
  const whole = { x: 0, y: 0, w: 3, h: 3 };
  const full = new Float32Array(9).fill(1);

  describe('Blur/Sharpen next to transparency', () => {
    it('does not blur the hidden colour of fully transparent neighbours into a visible edge', () => {
      // A red cut-out edge: the left column is erased (alpha 0) and still stores black.
      const source = image([
        CLEAR_BLACK, RED, RED,
        CLEAR_BLACK, RED, RED,
        CLEAR_BLACK, RED, RED,
      ]);
      const blurred = convolveStroke(source, 3, 3, full, whole, 'blur', 100);
      expect(centre(blurred)).toEqual([255, 0, 0, 255]);
    });

    it('does not sharpen a visible edge against hidden colour under alpha 0', () => {
      const source = image([
        CLEAR_WHITE, GREY, GREY,
        CLEAR_WHITE, GREY, GREY,
        CLEAR_WHITE, GREY, GREY,
      ]);
      const sharpened = convolveStroke(source, 3, 3, full, whole, 'sharpen', 100);
      expect(centre(sharpened)).toEqual([128, 128, 128, 255]);
    });

    it('weights a half-transparent neighbour by its alpha', () => {
      const half = [0, 0, 0, 128] as const;
      const opaque = image([RED, RED, RED, [0, 0, 0, 255], RED, RED, RED, RED, RED]);
      const partial = image([RED, RED, RED, half, RED, RED, RED, RED, RED]);
      const opaqueRed = centre(convolveStroke(opaque, 3, 3, full, whole, 'blur', 100))[0]!;
      const partialRed = centre(convolveStroke(partial, 3, 3, full, whole, 'blur', 100))[0]!;
      expect(opaqueRed).toBeLessThan(255);
      expect(partialRed).toBeGreaterThan(opaqueRed);
      expect(partialRed).toBeLessThan(255);
    });

    it('leaves the stored colour of a fully transparent pixel alone', () => {
      const source = image([RED, RED, RED, RED, CLEAR_BLACK, RED, RED, RED, RED]);
      const blurred = convolveStroke(source, 3, 3, full, whole, 'blur', 100);
      expect(centre(blurred)).toEqual([0, 0, 0, 0]);
    });
  });
});

describe('smudge', () => {
  const geometry = {
    offset: { x: 0, y: 0 },
    rotation: 0,
    size: { w: 3, h: 1 },
    sourceSize: { w: 3, h: 1 },
  };

  describe('Smudge paint', () => {
    it('persists the pickup buffer and compounds successive dabs', () => {
      const pixels = new Uint8Array([
        255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 255,
      ]);
      const options = { size: 1, hardness: 100, spacing: 100, rate: 100 };
      const stroke = beginSmudgeStroke(pixels, 3, 1, geometry, { x: 0.5, y: 0.5, pressure: 1 }, options, null);
      applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
      expect(stroke.pixels.slice(4, 8)).toEqual(new Uint8Array([255, 0, 0, 255]));
      applySmudgeDab(stroke, { x: 2.5, y: 0.5, pressure: 1 }, options);
      expect(stroke.pixels.slice(8, 12)).toEqual(new Uint8Array([255, 0, 0, 255]));
    });

    it('rate zero picks up current pixels and a zero selection clips the dab', () => {
      const pixels = new Uint8Array([10, 20, 30, 255, 200, 210, 220, 255, 1, 2, 3, 255]);
      const selection = { id: 'selection', width: 3, height: 1, data: new Float32Array([1, 0, 1]), bounds: { x: 0, y: 0, w: 3, h: 1 }, feather: 0 };
      const options = { size: 1, hardness: 100, spacing: 100, rate: 0 };
      const stroke = beginSmudgeStroke(pixels, 3, 1, geometry, { x: 0.5, y: 0.5, pressure: 1 }, options, selection);
      applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, { ...options, rate: 100 });
      expect(stroke.pixels.slice(4, 8)).toEqual(pixels.slice(4, 8));
    });

    it('clips a perspective-quad layer by the selection where its pixels land, not where its offset says', () => {
      const pixels = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 255, 0, 0, 255, 255]);
      // The quad lands the 3x1 layer at document x 10..13; the selection covers exactly that.
      const quadGeometry = {
        ...geometry,
        quad: { corners: [{ x: 10, y: 0 }, { x: 13, y: 0 }, { x: 13, y: 1 }, { x: 10, y: 1 }] as const },
      };
      const mask = new Float32Array(20);
      mask.fill(1, 10, 13);
      const selection = { id: 'selection', width: 20, height: 1, data: mask, bounds: { x: 10, y: 0, w: 3, h: 1 }, feather: 0 };
      const options = { size: 1, hardness: 100, spacing: 100, rate: 100 };
      const stroke = beginSmudgeStroke(pixels, 3, 1, quadGeometry, { x: 0.5, y: 0.5, pressure: 1 }, options, selection);
      applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
      expect(stroke.pixels.slice(4, 8)).toEqual(new Uint8Array([255, 0, 0, 255]));
    });

    it('produces bit-identical pixels across multi-tile strokes with demand-paged readRegion and incremental pending regions', () => {
      const width = 600;
      const height = 400;
      const base = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const idx = (y * width + x) * 4;
          base[idx] = (x * 13 + y * 7) & 255;
          base[idx + 1] = (x * 5 + y * 19 + 40) & 255;
          base[idx + 2] = (x * 11 + y * 3 + 90) & 255;
          base[idx + 3] = 255;
        }
      }
      const largeGeo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: width, h: height }, sourceSize: { w: width, h: height } };
      const options = { size: 48, hardness: 35, spacing: 25, rate: 65 };
      let regionReads = 0;
      const readRegion = (rect: { x: number; y: number; w: number; h: number }) => {
        regionReads += 1;
        const out = new Uint8Array(rect.w * rect.h * 4);
        const rowBytes = rect.w * 4;
        for (let row = 0; row < rect.h; row += 1) {
          const src = ((rect.y + row) * width + rect.x) * 4;
          out.set(base.subarray(src, src + rowBytes), row * rowBytes);
        }
        return out;
      };

      const flat = beginSmudgeStroke(base, width, height, largeGeo, { x: 220, y: 210, pressure: 0.9 }, options, null);
      const tiled = beginSmudgeStroke(new Uint8Array(0), width, height, largeGeo, { x: 220, y: 210, pressure: 0.9 }, options, null, readRegion);

      const gpuCanvas = base.slice();
      const applyPending = () => {
        const pending = consumeSmudgePendingRegion(tiled);
        if (!pending) return;
        const { rect, pixels: sub } = pending;
        const rowBytes = rect.w * 4;
        for (let row = 0; row < rect.h; row += 1) {
          const dst = ((rect.y + row) * width + rect.x) * 4;
          gpuCanvas.set(sub.subarray(row * rowBytes, (row + 1) * rowBytes), dst);
        }
      };
      applyPending();

      // Cross the (256, 256) four-tile intersection diagonally.
      extendSmudgeStroke(flat, { x: 310, y: 295, pressure: 0.8 }, options);
      extendSmudgeStroke(tiled, { x: 310, y: 295, pressure: 0.8 }, options);
      applyPending();

      expect(regionReads).toBeLessThanOrEqual(4);
      expect(gpuCanvas).toEqual(flat.pixels);
      regionReads = 0;
      expect(materializeSmudgePixels(tiled)).toEqual(flat.pixels);
    });

    it('reports only the history tiles a diagonal stroke wrote, and every changed pixel lies in one', () => {
      const width = 1024;
      const height = 768;
      const base = new Uint8Array(width * height * 4);
      for (let i = 0; i < width * height; i += 1) {
        base[i * 4] = (i * 7) & 255;
        base[i * 4 + 1] = (i * 13 + 50) & 255;
        base[i * 4 + 2] = (i * 3) & 255;
        base[i * 4 + 3] = 255;
      }
      const geo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: width, h: height }, sourceSize: { w: width, h: height } };
      const options = { size: 40, hardness: 50, spacing: 25, rate: 80 };
      for (const tiled of [false, true]) {
        const readRegion = (r: { x: number; y: number; w: number; h: number }) => {
          const out = new Uint8Array(r.w * r.h * 4);
          for (let row = 0; row < r.h; row += 1) {
            const src = ((r.y + row) * width + r.x) * 4;
            out.set(base.subarray(src, src + r.w * 4), row * r.w * 4);
          }
          return out;
        };
        const stroke = tiled
          ? beginSmudgeStroke(new Uint8Array(0), width, height, geo, { x: 20, y: 20, pressure: 1 }, options, null, readRegion)
          : beginSmudgeStroke(base, width, height, geo, { x: 20, y: 20, pressure: 1 }, options, null);
        extendSmudgeStroke(stroke, { x: 1000, y: 750, pressure: 1 }, options);
        const rects = smudgeStrokeTouchedTileRects(stroke)!;
        const dirty = smudgeStrokeDirtyRect(stroke)!;
        const bboxTiles = Math.ceil((dirty.x + dirty.w) / 256) * Math.ceil((dirty.y + dirty.h) / 256);
        // Diagonal: 4x3 bbox grid, fewer tiles touched.
        expect(rects.length).toBeLessThan(bboxTiles);
        expect(rects.length).toBeGreaterThan(0);
        const out = materializeSmudgePixels(stroke);
        let changed = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            if (out[i] === base[i] && out[i + 1] === base[i + 1] && out[i + 2] === base[i + 2] && out[i + 3] === base[i + 3]) continue;
            changed += 1;
            expect(rects.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)).toBe(true);
          }
        }
        expect(changed).toBeGreaterThan(0);
      }
    });

    it('reports no touched tiles for a stroke that wrote nothing', () => {
      const geo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: 8, h: 8 }, sourceSize: { w: 8, h: 8 } };
      const selection = { id: 's', width: 8, height: 8, data: new Float32Array(64), bounds: { x: 0, y: 0, w: 8, h: 8 }, feather: 0 };
      const options = { size: 4, hardness: 100, spacing: 100, rate: 100 };
      const stroke = beginSmudgeStroke(new Uint8Array(8 * 8 * 4).fill(9), 8, 8, geo, { x: 4, y: 4, pressure: 1 }, options, selection);
      expect(smudgeStrokeTouchedTileRects(stroke)).toBeNull();
    });

    it('a click without dragging, or a drag over flat colour, dirties nothing', () => {
      const geo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: 16, h: 16 }, sourceSize: { w: 16, h: 16 } };
      const options = { size: 6, hardness: 50, spacing: 25, rate: 70 };
      const varied = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < varied.length; i += 1) varied[i] = i % 4 === 3 ? (i % 8 === 3 ? 255 : 120) : (i * 37) & 255;
      const click = beginSmudgeStroke(varied.slice(), 16, 16, geo, { x: 8, y: 8, pressure: 1 }, options, null);
      expect(smudgeStrokeDirtyRect(click)).toBeNull();
      expect(smudgeStrokeTouchedTileRects(click)).toBeNull();
      expect(consumeSmudgePendingRegion(click)).toBeNull();
      expect(click.pixels).toEqual(varied);

      const flat = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < flat.length; i += 4) flat.set([90, 140, 200, 255], i);
      const drag = beginSmudgeStroke(flat.slice(), 16, 16, geo, { x: 4, y: 8, pressure: 1 }, options, null);
      extendSmudgeStroke(drag, { x: 12, y: 8, pressure: 1 }, options);
      expect(smudgeStrokeDirtyRect(drag)).toBeNull();
      expect(smudgeStrokeTouchedTileRects(drag)).toBeNull();
      expect(consumeSmudgePendingRegion(drag)).toBeNull();
    });

    it('a drag across a colour boundary still reports every changed pixel', () => {
      const geo = { offset: { x: 0, y: 0 }, rotation: 0, size: { w: 16, h: 16 }, sourceSize: { w: 16, h: 16 } };
      const options = { size: 6, hardness: 50, spacing: 25, rate: 70 };
      const base = new Uint8Array(16 * 16 * 4);
      for (let i = 0; i < 16 * 16; i += 1) base.set((i % 16) < 8 ? [250, 10, 10, 255] : [10, 10, 250, 255], i * 4);
      const stroke = beginSmudgeStroke(base.slice(), 16, 16, geo, { x: 4, y: 8, pressure: 1 }, options, null);
      extendSmudgeStroke(stroke, { x: 12, y: 8, pressure: 1 }, options);
      const dirty = smudgeStrokeDirtyRect(stroke)!;
      let changed = 0;
      for (let y = 0; y < 16; y += 1) {
        for (let x = 0; x < 16; x += 1) {
          const i = (y * 16 + x) * 4;
          if (stroke.pixels.slice(i, i + 4).every((v, k) => v === base[i + k])) continue;
          changed += 1;
          expect(x >= dirty.x && x < dirty.x + dirty.w && y >= dirty.y && y < dirty.y + dirty.h).toBe(true);
        }
      }
      expect(changed).toBeGreaterThan(0);
    });

    describe('a drag at the default Spacing', () => {
      const width = 420;
      const height = 120;
      const wide = { ...geometry, size: { w: width, h: height }, sourceSize: { w: width, h: height } };
      const paint = (dark: (x: number, y: number) => boolean) => {
        const pixels = new Uint8Array(width * height * 4).fill(255);
        for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (dark(x, y)) pixels.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
        return pixels;
      };
      const row = (pixels: Uint8Array, from: number, count: number) => Array.from({ length: count }, (_, i) => pixels[(60 * width + from + i) * 4]!);
      const press = { x: 80, y: 60, pressure: 1 };
      const drag = (pixels: Uint8Array, spacing: number, to: number) => {
        const options = { size: 100, hardness: 100, spacing, rate: 80 };
        const stroke = beginSmudgeStroke(pixels, width, height, wide, press, options, null);
        extendSmudgeStroke(stroke, { x: to, y: 60, pressure: 1 }, options);
        return stroke.pixels;
      };

      it('pulls a speck out as one streak, not a row of beads; a wide Spacing still leaves separate dabs', () => {
        const speck = paint((x, y) => Math.abs(x - 80) < 3 && Math.abs(y - 60) < 3);
        const marks = (values: readonly number[]) => values.filter((value, i) => value < 250 && !(values[i - 1]! < 250)).length;
        const ink = (values: readonly number[]) => values.reduce((sum, value) => sum + 255 - value, 0);
        const streak = row(drag(speck, 10, 200), 90, 160);
        expect(ink(streak)).toBeGreaterThan(200);
        expect(marks(streak)).toBe(1);
        expect(marks(row(drag(speck, 40, 200), 90, 160))).toBeGreaterThan(1);
      });

      it('drags a large shape as far as one dab per pitch did', () => {
        const half = paint((x) => x < 80);
        const options = { size: 100, hardness: 100, spacing: 10, rate: 80 };
        const once = beginSmudgeStroke(half, width, height, wide, press, options, null);
        for (let x = 90; x <= 280; x += 10) applySmudgeDab(once, { x, y: 60, pressure: 1 }, options);
        const ink = (pixels: Uint8Array) => row(pixels, 80, 300).reduce((sum, value) => sum + 255 - value, 0) / 255;
        expect(Math.abs(ink(drag(half, 10, 280)) / ink(once.pixels) - 1)).toBeLessThan(0.1);
      });
    });
  });
});

describe('smudge.hiddenColour', () => {
  const row = (w: number, h = 1) => ({ offset: { x: 0, y: 0 }, rotation: 0, size: { w, h }, sourceSize: { w, h } });

  describe('Smudge next to transparency', () => {
    it('drags colour into a transparent area without mixing in the hidden colour stored there', () => {
      // Opaque red, then an erased texel (alpha 0) that still stores black.
      const pixels = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
      const options = { size: 1, hardness: 100, spacing: 100, rate: 50 };
      const stroke = beginSmudgeStroke(pixels, 3, 1, row(3), { x: 0.5, y: 0.5, pressure: 1 }, options, null);
      applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
      // Half the red arrives: still pure red, at half alpha. It was dark red (128, 0, 0).
      expect([...stroke.pixels.slice(4, 8)]).toEqual([255, 0, 0, 128]);
    });

    it('drags transparency over colour without painting the hidden colour it started on', () => {
      // An erased texel that still stores green, then opaque red.
      const pixels = new Uint8Array([0, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255]);
      const options = { size: 1, hardness: 100, spacing: 100, rate: 50 };
      const stroke = beginSmudgeStroke(pixels, 3, 1, row(3), { x: 0.5, y: 0.5, pressure: 1 }, options, null);
      applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
      // The red thins to half alpha and stays red. It was olive (128, 128, 0).
      expect([...stroke.pixels.slice(4, 8)]).toEqual([255, 0, 0, 128]);
    });

    it('keeps the stored colour when a texel ends fully transparent', () => {
      const pixels = new Uint8Array([9, 8, 7, 0, 40, 50, 60, 0, 0, 0, 0, 0]);
      const options = { size: 1, hardness: 100, spacing: 100, rate: 100 };
      const stroke = beginSmudgeStroke(pixels, 3, 1, row(3), { x: 0.5, y: 0.5, pressure: 1 }, options, null);
      applySmudgeDab(stroke, { x: 1.5, y: 0.5, pressure: 1 }, options);
      expect([...stroke.pixels.slice(4, 8)]).toEqual([40, 50, 60, 0]);
    });
  });

  describe('Smudge spacing under pen pressure', () => {
    it('leaves no untouched gaps along a light-pressure stroke', () => {
      const width = 100;
      const height = 5;
      const pixels = new Uint8Array(width * height * 4);
      for (let index = 0; index < width * height; index += 1) {
        pixels[index * 4] = index % width < 10 ? 255 : 0;
        pixels[index * 4 + 3] = 255;
      }
      // Size 20 at pressure 0.1 is a 2 px dab; spacing is a share of the dab, not of the nominal size.
      const options = { size: 20, hardness: 100, spacing: 100, rate: 100 };
      const stroke = beginSmudgeStroke(pixels, width, height, row(width, height), { x: 5, y: 2.5, pressure: 0.1 }, options, null);
      extendSmudgeStroke(stroke, { x: 90, y: 2.5, pressure: 0.1 }, options);
      const untouched: number[] = [];
      for (let x = 12; x <= 88; x += 1) {
        if (stroke.pixels[(2 * width + x) * 4] !== 255) untouched.push(x);
      }
      expect(untouched).toEqual([]);
    });
  });
});

describe('redEye', () => {
  describe('removeRedEyeRegion', () => {
    it('neutralizes only red-dominant selected pixels and preserves alpha', () => {
      const image = { width: 3, height: 1, data: new Uint8ClampedArray([
        240, 40, 35, 190,
        120, 100, 90, 255,
        220, 30, 25, 128,
      ]) };
      const output = Array.from(removeRedEyeRegion(image, new Uint8Array([1, 1, 0])));
      expect(output.slice(0, 4)).toEqual([33, 33, 33, 190]);
      expect(output.slice(4, 8)).toEqual(Array.from(image.data.slice(4, 8)));
      expect(output.slice(8, 12)).toEqual(Array.from(image.data.slice(8, 12)));
    });
  });

  it('blends feathered coverage exactly in its bounded region', () => {
    const image = { width: 1, height: 1, data: Uint8Array.from([200, 40, 20, 77]) };
    expect(Array.from(removeRedEyeRegion(image, Float32Array.of(0.5)))).toEqual([113, 33, 23, 77]);
  });

  it('leaves warm skin tones and fully transparent pixels in the selection byte-identical', () => {
    const data = Uint8Array.from([
      210, 150, 125, 255,
      165, 115, 95, 255,
      130, 85, 65, 255,
      240, 20, 20, 0,
    ]);
    const output = removeRedEyeRegion({ width: 4, height: 1, data }, Float32Array.of(1, 1, 1, 1));
    expect(Array.from(output)).toEqual(Array.from(data));
  });

  it('corrects a borderline pupil edge partially rather than all at once', () => {
    const data = Uint8Array.from([190, 100, 95, 255]);
    const [r, g, b, a] = Array.from(removeRedEyeRegion({ width: 1, height: 1, data }, Float32Array.of(1)));
    const neutral = Math.round((100 + 95) * 0.5 * 0.88);
    expect(a).toBe(255);
    expect(r).toBeLessThan(190);
    expect(r).toBeGreaterThan(neutral);
    expect(g).toBeLessThanOrEqual(100);
    expect(b).toBeLessThanOrEqual(95);
  });
});

describe('clone', () => {
  describe('cloneSampleOffset', () => {
    it('restarts fixed-source strokes from the sampled point', () => {
      expect(cloneSampleOffset({ x: 10, y: 20 }, { x: 2, y: 5 }, { x: 100, y: 100 }, false)).toEqual({
        offset: { x: 8, y: 15 },
        nextAlignedOffset: null,
      });
    });

    it('captures the first aligned offset and reuses it for later strokes', () => {
      const first = cloneSampleOffset({ x: 10, y: 20 }, { x: 2, y: 5 }, null, true);

      expect(first).toEqual({
        offset: { x: 8, y: 15 },
        nextAlignedOffset: { x: 8, y: 15 },
      });

      expect(cloneSampleOffset({ x: 10, y: 20 }, { x: 30, y: 40 }, first.nextAlignedOffset, true)).toEqual({
        offset: { x: 8, y: 15 },
        nextAlignedOffset: { x: 8, y: 15 },
      });
    });
  });

  describe('clonePreviewSourcePoint', () => {
    it('shows the fixed source point for fixed clone previews', () => {
      expect(clonePreviewSourcePoint(
        { x: 40, y: 50 },
        { x: 90, y: 80 },
        { aligned: false, alignedOffset: null, sampleMerged: true, targetOffset: { x: 0, y: 0 } },
      )).toEqual({ x: 40, y: 50 });
    });

    it('moves the preview source with the brush after aligned offset is captured', () => {
      expect(clonePreviewSourcePoint(
        { x: 40, y: 50 },
        { x: 90, y: 80 },
        { aligned: true, alignedOffset: { x: 8, y: 15 }, sampleMerged: true, targetOffset: { x: 0, y: 0 } },
      )).toEqual({ x: 98, y: 95 });
    });

    it('converts layer-source previews back to document coordinates', () => {
      expect(clonePreviewSourcePoint(
        { x: 30, y: 35 },
        { x: 70, y: 75 },
        { aligned: true, alignedOffset: { x: 4, y: 6 }, sampleMerged: false, targetOffset: { x: 10, y: 20 } },
      )).toEqual({ x: 74, y: 81 });
    });

    it('follows the point a stroke in progress samples from, even in Fixed mode', () => {
      const during = (brushPoint: { x: number; y: number }) => clonePreviewSourcePoint(
        { x: 150, y: 100 },
        brushPoint,
        { aligned: false, alignedOffset: null, sampleMerged: true, targetOffset: { x: 0, y: 0 }, activeStrokeOffset: { x: -100, y: 0 } },
      );
      expect(during({ x: 250, y: 100 })).toEqual({ x: 150, y: 100 });
      expect(during({ x: 300, y: 140 })).toEqual({ x: 200, y: 140 });
    });

    it('reads a layer offset in the pixels of a resized layer', () => {
      const layer = { sampleMerged: false, targetOffset: { x: 20, y: 30 }, targetSize: { w: 100, h: 100 }, targetSourceSize: { w: 400, h: 400 } };
      expect(clonePreviewSourcePoint({ x: 0, y: 0 }, { x: 70, y: 80 }, { ...layer, aligned: true, alignedOffset: { x: -40, y: 0 } }))
        .toEqual({ x: 60, y: 80 });
      expect(clonePreviewSourcePoint({ x: 0, y: 0 }, { x: 70, y: 80 }, { ...layer, aligned: false, alignedOffset: null, activeStrokeOffset: { x: 0, y: -80 } }))
        .toEqual({ x: 70, y: 60 });
      expect(clonePreviewSourcePoint({ x: 45, y: 55 }, { x: 70, y: 80 }, { ...layer, aligned: false, alignedOffset: null }))
        .toEqual({ x: 45, y: 55 });
    });
  });
});
