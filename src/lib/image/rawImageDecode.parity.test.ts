/**
 * Parity tests for the +simd128 3-row-ring Bayer develop() fast path and tiled orientation transpose
 * in native/raw-wasm/raw_decoder.wasm, checked against a pure-JS f32 reference implementation of the
 * original scalar develop() specification across all 8 EXIF orientations, all 4 Bayer CFAs, odd/even
 * crops, 4-channel black levels, edge/tile dimensions, non-Bayer/X-Trans CFAs, and 3-channel LinearRaw.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RAW_WASM_SOURCE_PATH, RawDecoderUnavailableError, decodeRawImage } from './rawImageDecode';

const repoFile = (path: string) => new URL(`../../../${path}`, import.meta.url);
const wasm = new Uint8Array(readFileSync(repoFile(RAW_WASM_SOURCE_PATH)));
const MAX = 64_000_000;

const SHORT = 3;
const LONG = 4;
const BYTE = 1;
const ASCII = 2;
const RATIONAL = 5;
const SRATIONAL = 10;

const NON_IDENTITY_XYZ_TO_CAM: readonly (readonly [number, number, number])[] = [
  [2.8, -1.2, -0.35],
  [-0.85, 1.75, 0.12],
  [0.08, -0.22, 1.15],
];

const SRGB_TO_XYZ: readonly (readonly [number, number, number])[] = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
];

interface Entry { tag: number; type: number; count: number; value: Uint8Array }

function le(type: number, values: readonly number[]): Uint8Array {
  const size = type === SHORT ? 2 : type === LONG ? 4 : type === RATIONAL || type === SRATIONAL ? 8 : 1;
  const out = new Uint8Array(values.length * size);
  const view = new DataView(out.buffer);
  values.forEach((value, i) => {
    if (type === SHORT) view.setUint16(i * 2, value, true);
    else if (type === LONG) view.setUint32(i * 4, value, true);
    else if (type === RATIONAL || type === SRATIONAL) {
      const denom = 1_000_000;
      const num = Math.round(value * denom);
      if (type === SRATIONAL) view.setInt32(i * 8, num, true);
      else view.setUint32(i * 8, num, true);
      view.setUint32(i * 8 + 4, denom, true);
    } else out[i] = value;
  });
  return out;
}

const tiffEntry = (tag: number, type: number, values: readonly number[]): Entry => ({
  tag, type, count: values.length, value: le(type, values),
});
const asciiEntry = (tag: number, text: string): Entry => {
  const value = new TextEncoder().encode(`${text}\0`);
  return { tag, type: ASCII, count: value.length, value };
};

interface SyntheticRawCase {
  readonly width: number;
  readonly height: number;
  readonly orientation?: number;
  readonly cfaDim?: readonly [number, number];
  readonly cfaPattern?: readonly number[];
  readonly blackLevels?: readonly number[];
  readonly whiteLevel?: number;
  readonly neutral?: readonly [number, number, number];
  readonly xyzToCam?: readonly (readonly [number, number, number])[];
  /** [top, left, bottom, right] in TIFF ActiveArea tag order. */
  readonly activeArea?: readonly [number, number, number, number];
  readonly cpp?: 1 | 3;
}

function buildSyntheticRaw(spec: SyntheticRawCase): {
  bytes: Uint8Array;
  sensor: Uint16Array;
} {
  const { width, height } = spec;
  const cpp = spec.cpp ?? 1;
  const cfaDim = spec.cfaDim ?? [2, 2];
  const cfaPattern = spec.cfaPattern ?? [0, 1, 1, 2];
  const blackLevels = spec.blackLevels ?? [256];
  const whiteLevel = spec.whiteLevel ?? 16_383;
  const neutral = spec.neutral ?? [0.5, 1.0, 0.8];
  const xyzToCam = spec.xyzToCam ?? NON_IDENTITY_XYZ_TO_CAM;

  const sensor = new Uint16Array(width * height * cpp);
  const pixelBytes = new Uint8Array(width * height * cpp * 2);
  const pixelView = new DataView(pixelBytes.buffer);

  // Deterministic full-range synthetic pattern (shadows below black, midtones, saturated highlights).
  let state = (0x9e3779b9 ^ (width * 73856093) ^ (height * 19349663)) >>> 0;
  for (let y = 0; y < height; y += 1) {
    const yf = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x += 1) {
      const xf = x / Math.max(1, width - 1);
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const jitter = ((state >>> 20) / 4096 - 0.5) * 0.25;
      for (let ch = 0; ch < cpp; ch += 1) {
        let v = (ch === 0 ? 0.1 + 0.85 * xf : ch === 1 ? 0.15 + 0.4 * xf + 0.4 * yf : 0.1 + 0.85 * yf) + jitter;
        if (x === 0 && y === 0) v = -0.05;
        if (x === width - 1 && y === height - 1) v = 1.15;
        const sample = Math.max(0, Math.min(65535, Math.round(256 + v * (whiteLevel - 256))));
        const idx = (y * width + x) * cpp + ch;
        sensor[idx] = sample;
        pixelView.setUint16(idx * 2, sample, true);
      }
    }
  }

  const entries: Entry[] = [
    tiffEntry(254, LONG, [0]),
    tiffEntry(256, LONG, [width]),
    tiffEntry(257, LONG, [height]),
    tiffEntry(258, SHORT, cpp === 1 ? [16] : [16, 16, 16]),
    tiffEntry(259, SHORT, [1]),
    tiffEntry(262, SHORT, [cpp === 1 ? 32803 : 34892]),
    asciiEntry(271, 'Synthetic'),
    asciiEntry(272, 'Parity DNG'),
    tiffEntry(273, LONG, [0]),
    tiffEntry(274, SHORT, [spec.orientation ?? 1]),
    tiffEntry(277, SHORT, [cpp]),
    tiffEntry(278, LONG, [height]),
    tiffEntry(279, LONG, [pixelBytes.length]),
    ...(cpp === 1 ? [tiffEntry(33421, SHORT, cfaDim), tiffEntry(33422, BYTE, cfaPattern)] : []),
    tiffEntry(50706, BYTE, [1, 4, 0, 0]),
    asciiEntry(50708, 'Synthetic Parity DNG'),
    ...(blackLevels.length === 4
      ? [tiffEntry(50713, SHORT, [2, 2]), tiffEntry(50714, LONG, blackLevels)]
      : [tiffEntry(50714, LONG, blackLevels)]),
    tiffEntry(50717, LONG, [whiteLevel]),
    tiffEntry(50721, SRATIONAL, xyzToCam.flat()),
    tiffEntry(50728, RATIONAL, neutral),
    ...(spec.activeArea ? [tiffEntry(50829, LONG, spec.activeArea)] : []),
  ].sort((a, b) => a.tag - b.tag);

  const ifdSize = 2 + entries.length * 12 + 4;
  let extra = 8 + ifdSize;
  const placed = entries.map(item => {
    if (item.value.length <= 4) return { item, at: -1 };
    const at = extra;
    extra += item.value.length + (item.value.length & 1);
    return { item, at };
  });
  const dataAt = extra;
  const out = new Uint8Array(dataAt + pixelBytes.length);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, 8, true);
  view.setUint16(8, entries.length, true);
  placed.forEach(({ item, at }, idx) => {
    const base = 10 + idx * 12;
    view.setUint16(base, item.tag, true);
    view.setUint16(base + 2, item.type, true);
    view.setUint32(base + 4, item.count, true);
    if (item.tag === 273) view.setUint32(base + 8, dataAt, true);
    else if (at < 0) out.set(item.value, base + 8);
    else {
      view.setUint32(base + 8, at, true);
      out.set(item.value, at);
    }
  });
  out.set(pixelBytes, dataAt);
  return { bytes: out, sensor };
}

/** Pure-JS f32 reference implementation matching native/raw-wasm/src/lib.rs's develop() specification. */
function developReference(spec: SyntheticRawCase, sensor: Uint16Array): { width: number; height: number; data: Uint8Array } {
  const f = Math.fround;
  const cpp = spec.cpp ?? 1;
  const [cfaH, cfaW] = spec.cfaDim ?? [2, 2];
  const cfaPattern = spec.cfaPattern ?? [0, 1, 1, 2];
  const whiteLevel = spec.whiteLevel ?? 16_383;
  const neutral = spec.neutral ?? [0.5, 1.0, 0.8];
  const xyzToCam = spec.xyzToCam ?? NON_IDENTITY_XYZ_TO_CAM;
  const orientation = spec.orientation ?? 1;
  const [top, left, bottom, right] = spec.activeArea ?? [0, 0, spec.height, spec.width];
  const w = right - left;
  const h = bottom - top;
  const fullW = spec.width * cpp;

  // One level for every sample, or one per position of the 2x2 repeat (BlackLevelRepeatDim), in row order.
  const rawBlacks = spec.blackLevels ?? [256];
  const blacklevels = [
    rawBlacks[0]!,
    rawBlacks[rawBlacks.length === 4 ? 1 : 0]!,
    rawBlacks[rawBlacks.length === 4 ? 2 : 0]!,
    rawBlacks[rawBlacks.length === 4 ? 3 : 0]!,
  ];

  // rawloader sets wb_coeffs = [1/neutral[0], 1/neutral[1], 1/neutral[2], NaN]; white_balance divides by wb[1].
  const wb0 = f(f(1 / f(neutral[0])) / f(1 / f(neutral[1])));
  const wb1 = f(1);
  const wb2 = f(f(1 / f(neutral[2])) / f(1 / f(neutral[1])));
  const wb = [wb0, wb1, wb2];

  // camera_to_srgb
  const camRgb = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r += 1) {
    let sum = f(0);
    for (let c = 0; c < 3; c += 1) {
      let acc = f(0);
      for (let k = 0; k < 3; k += 1) {
        acc = f(acc + f(f(xyzToCam[r]![k]!) * f(SRGB_TO_XYZ[k]![c]!)));
      }
      camRgb[r]![c] = acc;
      sum = f(sum + acc);
    }
    for (let c = 0; c < 3; c += 1) camRgb[r]![c] = f(camRgb[r]![c]! / sum);
  }
  const [[a, b, c], [d, e, fv], [g, hv, iv]] = camRgb as [[number, number, number], [number, number, number], [number, number, number]];
  const det = f(
    f(f(a * f(f(e * iv) - f(fv * hv))) - f(b * f(f(d * iv) - f(fv * g)))) +
    f(c * f(f(d * hv) - f(e * g))),
  );
  const s = f(1 / det);
  const matrix = [
    [f(f(f(e * iv) - f(fv * hv)) * s), f(f(f(c * hv) - f(b * iv)) * s), f(f(f(b * fv) - f(c * e)) * s)],
    [f(f(f(fv * g) - f(d * iv)) * s), f(f(f(a * iv) - f(c * g)) * s), f(f(f(c * d) - f(a * fv)) * s)],
    [f(f(f(d * hv) - f(e * g)) * s), f(f(f(b * g) - f(a * hv)) * s), f(f(f(a * e) - f(b * d)) * s)],
  ];

  const STEPS = 16384;
  const table = new Uint8Array(STEPS + 1);
  for (let i = 0; i <= STEPS; i += 1) {
    const lin = f(i / STEPS);
    const v = lin <= 0 ? 0 : lin >= 1 ? 1 : lin <= 0.0031308 ? lin * 12.92 : 1.055 * (lin ** (1 / 2.4)) - 0.055;
    table[i] = Math.floor(f(f(v) * 255 + 0.5));
  }
  const encode = (lin: number) => (lin <= 0 ? 0 : lin >= 1 ? 255 : table[Math.floor(f(f(lin * STEPS) + 0.5))]!);

  // The pattern and the black levels both start at the active area's corner (DNG specification, ActiveArea and BlackLevel).
  const colorAt = (row: number, col: number) => cfaPattern[((row - top) % cfaH) * cfaW + ((col - left) % cfaW)]!;
  const norm = (val: number, blackIdx: number) => {
    const blk = f(blacklevels[blackIdx]!);
    const range = Math.max(1, f(f(whiteLevel) - blk));
    return Math.min(1, Math.max(0, f(f(f(val) - blk) / range)));
  };
  const colour = (x: number, y: number) => {
    const cc = colorAt(top + y, left + x);
    return cc > 2 ? 1 : cc;
  };
  const sample = (x: number, y: number) => {
    return f(norm(sensor[(top + y) * fullW + left + x]!, (y % 2) * 2 + (x % 2)) * wb[colour(x, y)]!);
  };
  const cameraAt = (x: number, y: number): [number, number, number] => {
    if (cpp === 3) {
      const at = (top + y) * fullW + (left + x) * 3;
      return [
        f(norm(sensor[at]!, 0) * wb[0]!),
        f(norm(sensor[at + 1]!, 1) * wb[1]!),
        f(norm(sensor[at + 2]!, 2) * wb[2]!),
      ];
    }
    const sum = [f(0), f(0), f(0)];
    const count = [0, 0, 0];
    const own = colour(x, y);
    for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny += 1) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx += 1) {
        const cc = colour(nx, ny);
        if (cc === own && (nx !== x || ny !== y)) continue;
        sum[cc] = f(sum[cc]! + sample(nx, ny));
        count[cc] = count[cc]! + 1;
      }
    }
    return [
      count[0]! > 0 ? f(sum[0]! / count[0]!) : 0,
      count[1]! > 0 ? f(sum[1]! / count[1]!) : 0,
      count[2]! > 0 ? f(sum[2]! / count[2]!) : 0,
    ];
  };

  const swap = orientation >= 5 && orientation <= 8;
  const ow = swap ? h : w;
  const oh = swap ? w : h;
  const rgba = new Uint8Array(ow * oh * 4);
  for (let y = 0; y < oh; y += 1) {
    for (let x = 0; x < ow; x += 1) {
      let sx = x;
      let sy = y;
      if (orientation === 2) { sx = w - 1 - x; sy = y; }
      else if (orientation === 3) { sx = w - 1 - x; sy = h - 1 - y; }
      else if (orientation === 4) { sx = x; sy = h - 1 - y; }
      else if (orientation === 5) { sx = y; sy = x; }
      else if (orientation === 6) { sx = y; sy = h - 1 - x; }
      else if (orientation === 7) { sx = w - 1 - y; sy = h - 1 - x; }
      else if (orientation === 8) { sx = w - 1 - y; sy = x; }
      const cam = cameraAt(sx, sy);
      const o = (y * ow + x) * 4;
      for (let ch = 0; ch < 3; ch += 1) {
        const lin = f(f(f(matrix[ch]![0]! * cam[0]) + f(matrix[ch]![1]! * cam[1])) + f(matrix[ch]![2]! * cam[2]));
        rgba[o + ch] = encode(lin);
      }
      rgba[o + 3] = 255;
    }
  }
  return { width: ow, height: oh, data: rgba };
}

function maxAbsDiff(a: Uint8Array, b: Uint8Array): number {
  let max = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > max) max = d;
  }
  return max;
}

describe('raw_decoder.wasm SIMD develop() parity', () => {
  it('matches the reference develop() across all 8 EXIF orientations on asymmetric non-tile-aligned dimensions', async () => {
    for (let orientation = 1; orientation <= 8; orientation += 1) {
      const spec: SyntheticRawCase = { width: 131, height: 97, orientation };
      const { bytes, sensor } = buildSyntheticRaw(spec);
      const got = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm });
      const ref = developReference(spec, sensor);
      expect([got.width, got.height]).toEqual([ref.width, ref.height]);
      // Tolerate at most 1/255 for JS Math.pow vs Rust f32 powf in sRGB LUT construction
      expect(maxAbsDiff(got.data, ref.data), `orientation ${String(orientation)}`).toBeLessThanOrEqual(1);
    }
  });

  it('matches across all 4 Bayer CFA patterns (RGGB, BGGR, GRBG, GBRG) in landscape and portrait', async () => {
    const patterns: readonly [string, readonly number[]][] = [
      ['RGGB', [0, 1, 1, 2]],
      ['BGGR', [2, 1, 1, 0]],
      ['GRBG', [1, 0, 2, 1]],
      ['GBRG', [1, 2, 0, 1]],
    ];
    for (const [name, cfaPattern] of patterns) {
      for (const orientation of [1, 6]) {
        const spec: SyntheticRawCase = { width: 73, height: 67, orientation, cfaPattern };
        const { bytes, sensor } = buildSyntheticRaw(spec);
        const got = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm });
        const ref = developReference(spec, sensor);
        expect([got.width, got.height]).toEqual([ref.width, ref.height]);
        expect(maxAbsDiff(got.data, ref.data), `${name} orient=${String(orientation)}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('preserves exact phase under odd and even ActiveArea crop offsets and 4-channel BlackLevel', async () => {
    const cases: readonly [string, SyntheticRawCase][] = [
      ['odd crop', { width: 80, height: 70, activeArea: [3, 5, 67, 75] }],
      ['even crop orient=8', { width: 80, height: 70, activeArea: [2, 4, 68, 76], orientation: 8 }],
      ['4-channel black levels', { width: 68, height: 66, blackLevels: [200, 300, 350, 250] }],
    ];
    for (const [label, spec] of cases) {
      const { bytes, sensor } = buildSyntheticRaw(spec);
      const got = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm });
      const ref = developReference(spec, sensor);
      expect([got.width, got.height]).toEqual([ref.width, ref.height]);
      expect(maxAbsDiff(got.data, ref.data), label).toBeLessThanOrEqual(1);
    }
  });

  it('handles tiny, odd, and transpose-tile boundary dimensions without OOB or border drift', async () => {
    const dims: readonly [number, number][] = [
      [1, 1], [2, 2], [3, 3], [4, 4], [5, 7], [63, 65], [64, 64], [65, 67],
    ];
    for (const [width, height] of dims) {
      for (const orientation of [1, 6]) {
        const spec: SyntheticRawCase = { width, height, orientation };
        const { bytes, sensor } = buildSyntheticRaw(spec);
        const got = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm });
        const ref = developReference(spec, sensor);
        expect([got.width, got.height]).toEqual([ref.width, ref.height]);
        expect(maxAbsDiff(got.data, ref.data), `${String(width)}x${String(height)} orient=${String(orientation)}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('falls back cleanly for non-Bayer 2x2 CFAs, 6x6 X-Trans CFAs, and 3-channel LinearRaw DNGs', async () => {
    const xtrans = [
      1, 2, 0, 1, 0, 2,
      0, 1, 1, 2, 1, 1,
      2, 1, 1, 0, 1, 1,
      1, 0, 2, 1, 2, 0,
      2, 1, 1, 0, 1, 1,
      0, 1, 1, 2, 1, 1,
    ];
    const cases: readonly [string, SyntheticRawCase][] = [
      ['non-Bayer 2x2', { width: 37, height: 29, cfaDim: [2, 2], cfaPattern: [0, 0, 1, 2], orientation: 1 }],
      ['non-Bayer 2x2 orient=6', { width: 37, height: 29, cfaDim: [2, 2], cfaPattern: [0, 0, 1, 2], orientation: 6 }],
      ['6x6 X-Trans', { width: 42, height: 36, cfaDim: [6, 6], cfaPattern: xtrans, orientation: 1 }],
      ['6x6 X-Trans orient=6', { width: 42, height: 36, cfaDim: [6, 6], cfaPattern: xtrans, orientation: 6 }],
      ['LinearRaw cpp=3', { width: 71, height: 53, cpp: 3, orientation: 1 }],
      ['LinearRaw cpp=3 orient=6', { width: 71, height: 53, cpp: 3, orientation: 6 }],
    ];
    for (const [label, spec] of cases) {
      const { bytes, sensor } = buildSyntheticRaw(spec);
      const got = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm });
      const ref = developReference(spec, sensor);
      expect([got.width, got.height]).toEqual([ref.width, ref.height]);
      expect(maxAbsDiff(got.data, ref.data), label).toBeLessThanOrEqual(1);
    }
  });

  it('surfaces WebAssembly instantiation failures as RawDecoderUnavailableError', async () => {
    const { bytes } = buildSyntheticRaw({ width: 8, height: 8 });
    const badWasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x99, 0x00, 0x00, 0x00]);
    const badSha = createHash('sha256').update(badWasm).digest('hex');
    await expect(decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm: badWasm, expectedSha256: badSha }))
      .rejects.toBeInstanceOf(RawDecoderUnavailableError);
  });
});
