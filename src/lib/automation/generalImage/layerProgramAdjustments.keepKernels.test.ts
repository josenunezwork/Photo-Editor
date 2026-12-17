import { describe, expect, it } from 'vitest';
import { hsvToRgb, rgbToHsv } from '@/lib/color/color';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { applyAdjustmentNodeToRaster, srgbResultByteForTest } from './layerProgramAdjustments';
import type { Raster } from './layerProgramTypes';

const { fast, reference } = srgbResultByteForTest;

function nextUp(x: number): number {
  const f = new Float64Array([x]);
  const u = new BigUint64Array(f.buffer);
  u[0] = u[0]! + 1n;
  return f[0]!;
}

function nextDown(x: number): number {
  const f = new Float64Array([x]);
  const u = new BigUint64Array(f.buffer);
  u[0] = u[0]! - 1n;
  return f[0]!;
}

describe('srgbResultByte (table-driven weight-1 encode)', () => {
  it('equals linearToSrgb8Fast(srgb01ToLinear(x)) on a dense sweep and at every byte step', () => {
    for (let i = -10; i <= 1_000_010; i += 1) {
      const x = i / 1_000_000;
      expect(fast(x)).toBe(reference(x));
    }
    // Find each step of the reference by walking 1/65536 cells, then probe its neighbours to the last ulp.
    let probes = 0;
    let last = reference(0);
    for (let i = 1; i <= 65536; i += 1) {
      const x = i / 65536;
      const b = reference(x);
      if (b !== last) {
        let lo = (i - 1) / 65536;
        let hi = x;
        for (let guard = 0; guard < 200 && nextUp(lo) < hi; guard += 1) {
          const mid = lo + (hi - lo) / 2;
          if (reference(mid) === last) lo = mid; else hi = mid;
        }
        for (const p of [nextDown(hi), hi, nextUp(hi), lo]) {
          expect(fast(p)).toBe(reference(p));
          probes += 1;
        }
        last = b;
      }
    }
    expect(probes).toBeGreaterThan(900);
    expect(fast(Number.NaN)).toBe(0);
    expect(fast(2)).toBe(255);
    expect(fast(-1)).toBe(0);
  });
});

function ramp(): Raster {
  // Every grey, plus every byte on each channel against two fixed partners, so each lookup index is exercised.
  const pixels: number[] = [];
  for (let v = 0; v < 256; v += 1) pixels.push(v, v, v);
  for (let v = 0; v < 256; v += 1) pixels.push(v, 200 - (v >> 2), 30 + (v >> 1), 255 - v, v, 17, 90, 255 - v, v);
  const count = pixels.length / 3;
  const data = new Uint8Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    data[i * 4] = pixels[i * 3]!;
    data[i * 4 + 1] = pixels[i * 3 + 1]!;
    data[i * 4 + 2] = pixels[i * 3 + 2]!;
    data[i * 4 + 3] = 255;
  }
  return { width: count, height: 1, data };
}

function expectedByte(srgb: number): number {
  return reference(srgb);
}

function lin(b: number): number {
  return SRGB8_TO_LINEAR[b]!;
}

function enc(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

describe('non-LUT adjustments keep the per-pixel definition', () => {
  const src = ramp();
  const roi = { x: 0, y: 0, width: src.width, height: 1 };

  it('sepia (sRGB domain) matches the written-out definition at full weight', () => {
    const out = applyAdjustmentNodeToRaster(src, roi, null, { type: 'sepia', params: { amount: 0.8 } } as never);
    for (let i = 0; i < src.width; i += 1) {
      const r = enc(lin(src.data[i * 4]!));
      const g = enc(lin(src.data[i * 4 + 1]!));
      const b = enc(lin(src.data[i * 4 + 2]!));
      const c = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
      const want = [
        r + (c(r * 0.393 + g * 0.769 + b * 0.189) - r) * 0.8,
        g + (c(r * 0.349 + g * 0.686 + b * 0.168) - g) * 0.8,
        b + (c(r * 0.272 + g * 0.534 + b * 0.131) - b) * 0.8,
      ];
      expect([out.data[i * 4], out.data[i * 4 + 1], out.data[i * 4 + 2]]).toEqual(want.map(expectedByte));
    }
  });

  it('hue-saturation (inlined HSV) matches rgbToHsv/hsvToRgb at full weight', () => {
    const params = {
      hue: [0.1, 0.2, -0.1, 0, 0.3, -0.2, 0.1],
      saturation: [0.1, 0.3, -0.2, 0, 0.1, 0.2, -0.1],
      lightness: [0.05, 0.1, -0.2, 0.3, 0, 0, 0.1],
    };
    const out = applyAdjustmentNodeToRaster(src, roi, null, { type: 'hue-saturation', params } as never);
    const c = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
    for (let i = 0; i < src.width; i += 1) {
      const hsv = rgbToHsv(enc(lin(src.data[i * 4]!)), enc(lin(src.data[i * 4 + 1]!)), enc(lin(src.data[i * 4 + 2]!)));
      const sector = Math.floor(((hsv.h + 30) % 360) / 60) + 1;
      const dh = (params.hue[0]! + params.hue[sector]!) * 180;
      const ds = params.saturation[0]! + params.saturation[sector]!;
      const dl = params.lightness[0]! + params.lightness[sector]!;
      const rgb = hsvToRgb((hsv.h + dh + 360) % 360, c(hsv.s * (1 + ds)), c(dl >= 0 ? hsv.v + (1 - hsv.v) * dl : hsv.v * (1 + dl)));
      expect([out.data[i * 4], out.data[i * 4 + 1], out.data[i * 4 + 2]]).toEqual([rgb.r, rgb.g, rgb.b].map(expectedByte));
    }
  });

  it('threshold decides like the encoded luma, including on the edge', () => {
    const out = applyAdjustmentNodeToRaster(src, roi, null, { type: 'threshold', params: { low: 0.5, high: 1 } } as never);
    for (let i = 0; i < src.width; i += 1) {
      const y = enc(Math.min(1, Math.max(0, 0.2126 * lin(src.data[i * 4]!) + 0.7152 * lin(src.data[i * 4 + 1]!) + 0.0722 * lin(src.data[i * 4 + 2]!))));
      const bin = y >= 0.5 && y <= 1 ? 255 : 0;
      expect(out.data[i * 4]).toBe(bin);
    }
  });

  it('opacity below one blends in linear light and leaves skipped pixels alone', () => {
    const half = applyAdjustmentNodeToRaster(src, roi, null, { type: 'sepia', params: {}, opacity: 0.5 } as never);
    const full = applyAdjustmentNodeToRaster(src, roi, null, { type: 'sepia', params: {} } as never);
    let between = 0;
    for (let i = 0; i < src.width; i += 1) {
      const lo = Math.min(src.data[i * 4]!, full.data[i * 4]!);
      const hi = Math.max(src.data[i * 4]!, full.data[i * 4]!);
      expect(half.data[i * 4]!).toBeGreaterThanOrEqual(lo);
      expect(half.data[i * 4]!).toBeLessThanOrEqual(hi);
      if (half.data[i * 4] !== src.data[i * 4] && half.data[i * 4] !== full.data[i * 4]) between += 1;
    }
    expect(between).toBeGreaterThan(50);
    const matte = new Uint8Array(src.width);
    const masked = applyAdjustmentNodeToRaster(src, roi, matte, { type: 'sepia', params: {} } as never);
    expect(Array.from(masked.data)).toEqual(Array.from(src.data));
  });
});
