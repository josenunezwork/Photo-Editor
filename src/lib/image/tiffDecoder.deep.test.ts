import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { encodeTiff16 } from '@/lib/export/tiff16';
import { encodeTiff } from '@/lib/export/tiff';
import { decodeTiff, decodeTiffDeep, isDeepTiff } from './tiffDecoder';
import { buildTestIccProfile, curvGamma } from './tiffIcc.testing';

function halfToFloat(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? Number.NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

/** Minimal classic little-endian TIFF builder for custom 16-bit/float/ICC/orientation cases. */
function buildCustomTiff(options: {
  width: number;
  height: number;
  bitsPerSample: number;
  samplesPerPixel: number;
  photometric: number;
  sampleFormat?: number;
  extraSamples?: number;
  compression?: number;
  predictor?: number;
  planar?: boolean;
  orientation?: number;
  iccProfile?: Uint8Array;
  payload: Uint8Array;
}): Uint8Array {
  const { width, height, bitsPerSample, samplesPerPixel, photometric } = options;
  const compression = options.compression ?? 1;
  const predictor = options.predictor ?? 1;
  const stripData = compression === 8 ? zlibSync(options.payload) : options.payload;
  const SHORT = 3, LONG = 4, BYTE = 1;
  type Entry = { tag: number; type: number; count: number; data: Uint8Array };
  const u16Arr = (vals: number[]) => {
    const b = new Uint8Array(vals.length * 2);
    const v = new DataView(b.buffer);
    vals.forEach((n, i) => v.setUint16(i * 2, n, true));
    return b;
  };
  const u32Arr = (vals: number[]) => {
    const b = new Uint8Array(vals.length * 4);
    const v = new DataView(b.buffer);
    vals.forEach((n, i) => v.setUint32(i * 4, n, true));
    return b;
  };
  const entries: Entry[] = [
    { tag: 256, type: LONG, count: 1, data: u32Arr([width]) },
    { tag: 257, type: LONG, count: 1, data: u32Arr([height]) },
    { tag: 258, type: SHORT, count: samplesPerPixel, data: u16Arr(Array(samplesPerPixel).fill(bitsPerSample)) },
    { tag: 259, type: SHORT, count: 1, data: u16Arr([compression]) },
    { tag: 262, type: SHORT, count: 1, data: u16Arr([photometric]) },
    { tag: 273, type: LONG, count: 1, data: u32Arr([0]) },
    { tag: 274, type: SHORT, count: 1, data: u16Arr([options.orientation ?? 1]) },
    { tag: 277, type: SHORT, count: 1, data: u16Arr([samplesPerPixel]) },
    { tag: 278, type: LONG, count: 1, data: u32Arr([height]) },
    { tag: 279, type: LONG, count: 1, data: u32Arr([stripData.length]) },
    { tag: 284, type: SHORT, count: 1, data: u16Arr([options.planar ? 2 : 1]) },
    ...(predictor !== 1 ? [{ tag: 317, type: SHORT, count: 1, data: u16Arr([predictor]) }] : []),
    ...(options.extraSamples !== undefined ? [{ tag: 338, type: SHORT, count: 1, data: u16Arr([options.extraSamples]) }] : []),
    ...(options.sampleFormat !== undefined ? [{ tag: 339, type: SHORT, count: samplesPerPixel, data: u16Arr(Array(samplesPerPixel).fill(options.sampleFormat)) }] : []),
    ...(options.iccProfile ? [{ tag: 34675, type: BYTE, count: options.iccProfile.length, data: options.iccProfile }] : []),
  ].sort((a, b) => a.tag - b.tag);

  let offset = 8 + 2 + entries.length * 12 + 4;
  const placed = entries.map(e => {
    if (e.data.length <= 4) return { e, at: -1 };
    const at = offset;
    offset += e.data.length + (e.data.length & 1);
    return { e, at };
  });
  const stripAt = offset;
  const out = new Uint8Array(stripAt + stripData.length);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, 8, true);
  view.setUint16(8, entries.length, true);
  placed.forEach(({ e, at }, index) => {
    const base = 10 + index * 12;
    view.setUint16(base, e.tag, true);
    view.setUint16(base + 2, e.type, true);
    view.setUint32(base + 4, e.count, true);
    if (e.tag === 273) view.setUint32(base + 8, stripAt, true);
    else if (at < 0) out.set(e.data, base + 8);
    else { view.setUint32(base + 8, at, true); out.set(e.data, at); }
  });
  out.set(stripData, stripAt);
  return out;
}

describe('decodeTiffDeep and isDeepTiff', () => {
  it('distinguishes 8-bit TIFF from 16-bit and float TIFF in header check', () => {
    const tiff8 = encodeTiff({ width: 4, height: 2, data: new Uint8Array(4 * 2 * 4).fill(128) });
    const tiff16 = encodeTiff16({ width: 4, height: 2, data: new Uint16Array(4 * 2 * 4).fill(32_768) });
    const floatPayload = new Uint8Array(new Float32Array([0.5, 0.25, 0.75]).buffer);
    const tiff32f = buildCustomTiff({
      width: 1, height: 1, bitsPerSample: 32, samplesPerPixel: 3, photometric: 2, sampleFormat: 3, payload: floatPayload,
    });
    expect(isDeepTiff(tiff8)).toBe(false);
    expect(isDeepTiff(tiff16)).toBe(true);
    expect(isDeepTiff(tiff32f)).toBe(true);
    expect(isDeepTiff(new Uint8Array([0, 1, 2]))).toBe(false);
  });

  it('preserves exact 16-bit RGBA samples through encodeTiff16 -> decodeTiffDeep while default decodeTiff stays 8-bit', () => {
    const width = 512;
    const height = 2;
    const src = new Uint16Array(width * height * 4);
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) {
        const at = (y * width + x) * 4;
        src[at] = 16_000 + x * 32;
        src[at + 1] = 20_000 + x * 17;
        src[at + 2] = 65_535 - x * 64;
        src[at + 3] = y === 0 ? 65_535 : 32_768;
      }
    }
    const bytes = encodeTiff16({ width, height, data: src });
    const deep = decodeTiffDeep(bytes);
    expect(deep.format).toBe('rgba16-srgb');
    expect(deep.sourceBitsPerSample).toBe(16);
    expect(deep.data).toEqual(src);

    // Default 8-bit path still quantizes to 8 bits as before.
    const flat = decodeTiff(bytes);
    expect(flat.data.length).toBe(width * height * 4);
    expect(flat.data[0]).toBe(Math.round((16_000 * 255) / 65_535));
  });

  it('supports Deflate + horizontal predictor, associated alpha un-premultiplication, and Orientation at full 16-bit depth', () => {
    // 2x2 RGBA16 associated alpha: pixel (0,0) has straight R=40000, A=32768 -> premul R=20000.
    const raw = new Uint16Array([
      20_000, 10_000, 5_000, 32_768, 60_000, 40_000, 20_000, 65_535,
      1_234, 2_345, 3_456, 65_535, 11_111, 22_222, 33_333, 65_535,
    ]);
    // Apply horizontal differencing predictor (stride 4) per row.
    const pred = raw.slice();
    for (let y = 0; y < 2; y += 1) {
      const rowStart = y * 2 * 4;
      for (let i = 7; i >= 4; i -= 1) {
        pred[rowStart + i] = (pred[rowStart + i]! - pred[rowStart + i - 4]!) & 0xffff;
      }
    }
    const payload = new Uint8Array(pred.length * 2);
    const dv = new DataView(payload.buffer);
    pred.forEach((v, i) => dv.setUint16(i * 2, v, true));

    const bytes = buildCustomTiff({
      width: 2, height: 2, bitsPerSample: 16, samplesPerPixel: 4, photometric: 2,
      extraSamples: 1, compression: 8, predictor: 2, orientation: 6, payload,
    });
    const deep = decodeTiffDeep(bytes);
    expect(deep.format).toBe('rgba16-srgb');
    expect(deep.width).toBe(2);
    expect(deep.height).toBe(2);
    // Orientation 6 maps source (0, 0) to (height - 1 - 0, 0) = (1, 0).
    const dst = (0 * 2 + 1) * 4;
    expect(deep.data[dst]).toBe(Math.round((20_000 * 65_535) / 32_768));
    expect(deep.data[dst + 3]).toBe(32_768);
  });

  it('applies an embedded linear-gamma ICC profile at full 16-bit precision without 8-bit stepping', () => {
    const width = 256;
    const height = 1;
    const payload = new Uint8Array(width * 3 * 2);
    const dv = new DataView(payload.buffer);
    for (let x = 0; x < width; x += 1) {
      const sample = 8_000 + x * 16; // narrow linear ramp
      dv.setUint16((x * 3) * 2, sample, true);
      dv.setUint16((x * 3 + 1) * 2, sample, true);
      dv.setUint16((x * 3 + 2) * 2, sample, true);
    }
    const linearProfile = buildTestIccProfile({ curve: curvGamma(1.0) });
    const bytes = buildCustomTiff({
      width, height, bitsPerSample: 16, samplesPerPixel: 3, photometric: 2, iccProfile: linearProfile, payload,
    });
    const deep = decodeTiffDeep(bytes);
    expect(deep.colourProfile).toBe('applied');
    const unique16 = new Set<number>();
    for (let x = 0; x < width; x += 1) unique16.add(deep.data[x * 4]!);
    expect(unique16.size).toBeGreaterThan(200);
  });

  it('decodes 32-bit float TIFF into linear RGBA16F preserving > 1.0 highlights', () => {
    const floats = new Float32Array([
      0.0, 0.25, 2.5, 1.0,
      -0.2, 0.5, 10.0, 0.5,
    ]);
    const bytes = buildCustomTiff({
      width: 2, height: 1, bitsPerSample: 32, samplesPerPixel: 4, photometric: 2,
      sampleFormat: 3, extraSamples: 2, payload: new Uint8Array(floats.buffer),
    });
    const deep = decodeTiffDeep(bytes);
    expect(deep.format).toBe('rgba16f-linear');
    expect(halfToFloat(deep.data[0]!)).toBe(0);
    expect(halfToFloat(deep.data[1]!)).toBeCloseTo(0.25, 3);
    expect(halfToFloat(deep.data[2]!)).toBeCloseTo(2.5, 2);
    expect(halfToFloat(deep.data[3]!)).toBe(1);
    // Negative linear clamped to 0, highlight 10.0 preserved, alpha 0.5 preserved.
    expect(halfToFloat(deep.data[4]!)).toBe(0);
    expect(halfToFloat(deep.data[6]!)).toBeCloseTo(10.0, 1);
    expect(halfToFloat(deep.data[7]!)).toBeCloseTo(0.5, 3);
  });
});
