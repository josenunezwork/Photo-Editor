import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  RAW_WASM_SOURCE_PATH,
  RawImageDecodeError,
  decodeRawImage,
  decodeRawImageLinear16F,
} from './rawImageDecode';
import { writeSyntheticDng } from './rawDng.testFixture';

const wasm = new Uint8Array(readFileSync(resolve(process.cwd(), RAW_WASM_SOURCE_PATH)));
const MAX_PIXELS = 16_000_000;

function halfToFloat(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? Number.NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

function linearToSrgbU8(linear: number): number {
  const v = linear <= 0 ? 0 : linear >= 1 ? 1 : linear <= 0.003_130_8 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(v * 255);
}

function linearToSrgbU16(linear: number): number {
  const v = linear <= 0 ? 0 : linear >= 1 ? 1 : linear <= 0.003_130_8 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
  return Math.round(v * 65_535);
}

/** Builds a synthetic 16-bit Bayer DNG whose sensor values come from a callback `fn(x, y, colour)` in [0, 1]. */
function writeCustomSensorDng(options: {
  width: number;
  height: number;
  orientation?: number;
  asShotNeutral?: readonly [number, number, number];
  blackLevel?: number;
  whiteLevel?: number;
  cpp?: 1 | 3;
  sampleAt: (x: number, y: number, colour: number) => number;
}): Uint8Array {
  const { width, height, sampleAt } = options;
  const cpp = options.cpp ?? 1;
  const black = options.blackLevel ?? 0;
  const white = options.whiteLevel ?? 65_535;
  const neutral = options.asShotNeutral ?? [1, 1, 1];
  const pixels = new Uint8Array(width * height * cpp * 2);
  const pixelView = new DataView(pixels.buffer);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (cpp === 3) {
        for (let c = 0; c < 3; c += 1) {
          const v = Math.max(0, Math.min(1, sampleAt(x, y, c)));
          pixelView.setUint16(((y * width + x) * 3 + c) * 2, Math.round(black + v * (white - black)), true);
        }
      } else {
        const c = (y & 1) === 0 ? ((x & 1) === 0 ? 0 : 1) : ((x & 1) === 0 ? 1 : 2);
        const v = Math.max(0, Math.min(1, sampleAt(x, y, c)));
        pixelView.setUint16((y * width + x) * 2, Math.round(black + v * (white - black)), true);
      }
    }
  }
  const XYZ_TO_SRGB = [
    3.2404542, -1.5371385, -0.4985314,
    -0.969266, 1.8760108, 0.041556,
    0.0556434, -0.2040259, 1.0572252,
  ];
  const SHORT = 3, LONG = 4, BYTE = 1, ASCII = 2, RATIONAL = 5, SRATIONAL = 10;
  const le = (type: number, values: readonly number[]) => {
    const size = type === SHORT ? 2 : type === LONG ? 4 : type === RATIONAL || type === SRATIONAL ? 8 : 1;
    const out = new Uint8Array(values.length * size);
    const view = new DataView(out.buffer);
    values.forEach((value, i) => {
      if (type === SHORT) view.setUint16(i * 2, value, true);
      else if (type === LONG) view.setUint32(i * 4, value, true);
      else if (type === RATIONAL || type === SRATIONAL) {
        const d = 1_000_000;
        const n = Math.round(value * d);
        if (type === SRATIONAL) view.setInt32(i * 8, n, true); else view.setUint32(i * 8, n, true);
        view.setUint32(i * 8 + 4, d, true);
      } else out[i] = value;
    });
    return out;
  };
  type Entry = { tag: number; type: number; count: number; value: Uint8Array };
  const entry = (tag: number, type: number, values: readonly number[]): Entry => ({ tag, type, count: values.length, value: le(type, values) });
  const ascii = (tag: number, text: string): Entry => {
    const value = new TextEncoder().encode(text + '\0');
    return { tag, type: ASCII, count: value.length, value };
  };
  const entries: Entry[] = [
    entry(254, LONG, [0]),
    entry(256, LONG, [width]),
    entry(257, LONG, [height]),
    entry(258, SHORT, cpp === 3 ? [16, 16, 16] : [16]),
    entry(259, SHORT, [1]),
    entry(262, SHORT, [cpp === 3 ? 34892 : 32803]),
    ascii(271, 'Synthetic'),
    ascii(272, 'Deep DNG'),
    entry(273, LONG, [0]),
    entry(274, SHORT, [options.orientation ?? 1]),
    entry(277, SHORT, [cpp]),
    entry(278, LONG, [height]),
    entry(279, LONG, [pixels.length]),
    ...(cpp === 1 ? [entry(33421, SHORT, [2, 2]), entry(33422, BYTE, [0, 1, 1, 2])] : []),
    entry(50706, BYTE, [1, 4, 0, 0]),
    ascii(50708, 'Synthetic Deep DNG'),
    entry(50714, LONG, cpp === 3 ? [black, black, black] : [black]),
    entry(50717, LONG, cpp === 3 ? [white, white, white] : [white]),
    entry(50721, SRATIONAL, XYZ_TO_SRGB),
    entry(50728, RATIONAL, [...neutral]),
  ];
  const ifdSize = 2 + entries.length * 12 + 4;
  let extra = 8 + ifdSize;
  const placed = entries.map(item => {
    if (item.value.length <= 4) return { item, at: -1 };
    const at = extra;
    extra += item.value.length + (item.value.length & 1);
    return { item, at };
  });
  const dataAt = extra;
  const out = new Uint8Array(dataAt + pixels.length);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, 8, true);
  view.setUint16(8, entries.length, true);
  placed.forEach(({ item, at }, index) => {
    const base = 10 + index * 12;
    view.setUint16(base, item.tag, true);
    view.setUint16(base + 2, item.type, true);
    view.setUint32(base + 4, item.count, true);
    if (item.tag === 273) view.setUint32(base + 8, dataAt, true);
    else if (at < 0) out.set(item.value, base + 8);
    else { view.setUint32(base + 8, at, true); out.set(item.value, at); }
  });
  out.set(pixels, dataAt);
  return out;
}

describe('decodeRawImageLinear16F (linear RGBA16F output mode)', () => {
  it('matches the 8-bit sRGB decode when sRGB-encoded for both bilinear and RCD', async () => {
    const patches: readonly (readonly [number, number, number])[] = [
      [220, 40, 40], [30, 190, 60], [50, 80, 230], [200, 170, 50],
      [180, 180, 180], [25, 25, 25], [240, 120, 180], [60, 190, 210],
    ];
    const { bytes } = writeSyntheticDng({ patches, columns: 4, patchSize: 12 });

    for (const demosaic of ['bilinear', 'rcd'] as const) {
      const srgb8 = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX_PIXELS, wasm, demosaic });
      const lin16f = await decodeRawImageLinear16F(bytes, { maxPixels: MAX_PIXELS, wasm, demosaic });
      expect(lin16f.format).toBe('rgba16f-linear');
      expect(lin16f.width).toBe(srgb8.width);
      expect(lin16f.height).toBe(srgb8.height);
      expect(lin16f.data.length).toBe(srgb8.width * srgb8.height * 4);

      let maxDiff = 0;
      for (let i = 0; i < srgb8.width * srgb8.height; i += 1) {
        const at = i * 4;
        expect(lin16f.data[at + 3]).toBe(0x3c00); // exact binary16 1.0 alpha
        for (let c = 0; c < 3; c += 1) {
          const f = halfToFloat(lin16f.data[at + c]!);
          expect(Number.isFinite(f) && f >= 0).toBe(true);
          const diff = Math.abs(linearToSrgbU8(f) - srgb8.data[at + c]!);
          if (diff > maxDiff) maxDiff = diff;
        }
      }
      expect(maxDiff).toBeLessThanOrEqual(1);
    }
  });

  it('preserves > 1.0 linear highlight headroom when white balance amplifies bright channels', async () => {
    // AsShotNeutral [0.5, 1.0, 0.8] -> wb multipliers [2.0, 1.0, 1.25].
    // Full-well sensor value (1.0) on red gives linear R = 2.0 (> 1.0).
    const bytes = writeCustomSensorDng({
      width: 16,
      height: 16,
      asShotNeutral: [0.5, 1.0, 0.8],
      sampleAt: (_x, _y, c) => (c === 0 ? 0.9 : 0.4),
    });
    for (const demosaic of ['bilinear', 'rcd'] as const) {
      const lin16f = await decodeRawImageLinear16F(bytes, { maxPixels: MAX_PIXELS, wasm, demosaic });
      const center = (8 * 16 + 8) * 4;
      const r = halfToFloat(lin16f.data[center]!);
      const g = halfToFloat(lin16f.data[center + 1]!);
      // 0.9 * 2.0 = 1.8 linear red preserved above 1.0 (8-bit would clip at 1.0 = 255).
      expect(r).toBeGreaterThan(1.7);
      expect(r).toBeLessThan(1.9);
      expect(g).toBeCloseTo(0.4, 2);
    }
  });

  it('handles all 8 EXIF orientations identically to the 8-bit orientation transform for bilinear and RCD', async () => {
    const patches: readonly (readonly [number, number, number])[] = [
      [230, 30, 30], [30, 220, 30], [30, 30, 230],
      [220, 210, 30], [200, 40, 210], [40, 200, 210],
    ];
    for (const demosaic of ['bilinear', 'rcd'] as const) {
      for (let orientation = 1; orientation <= 8; orientation += 1) {
        const { bytes } = writeSyntheticDng({ patches, columns: 3, patchSize: 10, orientation });
        const srgb8 = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX_PIXELS, wasm, demosaic });
        const lin16f = await decodeRawImageLinear16F(bytes, { maxPixels: MAX_PIXELS, wasm, demosaic });
        expect(lin16f.width).toBe(srgb8.width);
        expect(lin16f.height).toBe(srgb8.height);
        for (let i = 0; i < srgb8.width * srgb8.height; i += 1) {
          const at = i * 4;
          for (let c = 0; c < 3; c += 1) {
            expect(Math.abs(linearToSrgbU8(halfToFloat(lin16f.data[at + c]!)) - srgb8.data[at + c]!)).toBeLessThanOrEqual(1);
          }
          expect(lin16f.data[at + 3]).toBe(0x3c00);
        }
      }
    }
  });

  it('supports generic fallback (3-channel linear DNG and tiny < 3x3 Bayer)', async () => {
    const linearDng = writeCustomSensorDng({
      width: 8,
      height: 6,
      cpp: 3,
      orientation: 6,
      sampleAt: (x, y, c) => (c === 0 ? x / 7 : c === 1 ? y / 5 : 0.25),
    });
    const decoded = await decodeRawImageLinear16F(linearDng, { maxPixels: MAX_PIXELS, wasm });
    expect(decoded.width).toBe(6);
    expect(decoded.height).toBe(8);
    expect(decoded.data.length).toBe(6 * 8 * 4);

    const tinyDng = writeCustomSensorDng({
      width: 2,
      height: 2,
      sampleAt: () => 0.5,
    });
    const tiny = await decodeRawImageLinear16F(tinyDng, { maxPixels: MAX_PIXELS, wasm });
    expect(tiny.width).toBe(2);
    expect(tiny.height).toBe(2);
    expect(halfToFloat(tiny.data[0]!)).toBeCloseTo(0.5, 2);
  });

  it('eliminates 8-bit banding on a smooth synthetic 16-bit DNG ramp', async () => {
    const width = 1024;
    const height = 8;
    // Neutral ramp from linear 0.05 to 0.55 (sRGB ~0.25..0.77) across 1024 pixels.
    const bytes = writeCustomSensorDng({
      width,
      height,
      sampleAt: (x) => 0.05 + (x / (width - 1)) * 0.5,
    });
    const srgb8 = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX_PIXELS, wasm });
    const lin16f = await decodeRawImageLinear16F(bytes, { maxPixels: MAX_PIXELS, wasm });

    const row = 4;
    const levels8 = new Set<number>();
    const levels16 = new Set<number>();
    let maxStep8 = 0;
    let maxStep16 = 0;
    let prev8 = -1;
    let prev16 = -1;
    for (let x = 2; x < width - 2; x += 1) {
      const idx = (row * width + x) * 4;
      const v8 = Math.round((srgb8.data[idx]! * 65_535) / 255);
      const v16 = linearToSrgbU16(halfToFloat(lin16f.data[idx]!));
      levels8.add(v8);
      levels16.add(v16);
      if (prev8 >= 0) maxStep8 = Math.max(maxStep8, Math.abs(v8 - prev8));
      if (prev16 >= 0) maxStep16 = Math.max(maxStep16, Math.abs(v16 - prev16));
      prev8 = v8;
      prev16 = v16;
    }
    expect(levels8.size).toBeLessThan(150);
    expect(maxStep8).toBeGreaterThanOrEqual(256);
    expect(levels16.size).toBeGreaterThan(800);
    expect(maxStep16).toBeLessThan(100);
  });

  it('enforces maxPixels and container refusal on decodeRawImageLinear16F', async () => {
    const { bytes } = writeSyntheticDng({ patches: [[128, 128, 128]], columns: 1, patchSize: 16 });
    await expect(decodeRawImageLinear16F(bytes, { maxPixels: 16 * 16 - 1, wasm })).rejects.toThrow(/larger than 255 pixels/u);
    await expect(decodeRawImageLinear16F(new Uint8Array([0, 1, 2, 3]), { maxPixels: MAX_PIXELS, wasm })).rejects.toBeInstanceOf(RawImageDecodeError);
  });
});
