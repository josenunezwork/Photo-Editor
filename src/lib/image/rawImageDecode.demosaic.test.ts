/**
 * Tests for the RCD (Ratio-Corrected Demosaicing) mode in native/raw-wasm/raw_decoder.wasm:
 * - Default decode path stays byte-identical to the baseline bilinear decoder.
 * - RCD dramatically improves PSNR, colour-fringing error, and zipper error on synthetic
 *   high-resolution patterns (zone plate, fine diagonal lines, colour edges, saturated highlights).
 * - Exact Bayer phase across RGGB/BGGR/GRBG/GBRG, all 8 EXIF orientations, odd/even ActiveArea
 *   crops, 4-channel black levels, tile-seam invariance across 128px boundaries, and safe fallbacks.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { writeSyntheticDng } from './rawDng.testFixture';
import { RAW_WASM_SOURCE_PATH, decodeRawImage } from './rawImageDecode';

const repoFile = (path: string) => new URL(`../../../${path}`, import.meta.url);
const wasm = new Uint8Array(readFileSync(repoFile(RAW_WASM_SOURCE_PATH)));
const MAX = 64_000_000;

const SHORT = 3;
const LONG = 4;
const BYTE = 1;
const ASCII = 2;
const RATIONAL = 5;
const SRATIONAL = 10;

const XYZ_TO_SRGB: readonly (readonly [number, number, number])[] = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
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

function linearToSrgb8(linear: number): number {
  const v = linear <= 0
    ? 0
    : linear >= 1
      ? 1
      : linear <= 0.0031308
        ? linear * 12.92
        : 1.055 * (linear ** (1 / 2.4)) - 0.055;
  return Math.floor(v * 255 + 0.5);
}

interface PatternDngOptions {
  readonly width: number;
  readonly height: number;
  readonly evalLinearRgb: (x: number, y: number, w: number, h: number) => readonly [number, number, number];
  readonly cfaDim?: readonly [number, number];
  readonly cfaPattern?: readonly number[];
  readonly orientation?: number;
  readonly blackLevels?: readonly number[];
  readonly whiteLevel?: number;
  readonly asShotNeutral?: readonly [number, number, number];
  readonly activeArea?: readonly [number, number, number, number];
  readonly cpp?: 1 | 3;
}

function buildPatternDng(opts: PatternDngOptions): { bytes: Uint8Array; gtSrgb: Uint8Array } {
  const { width, height, evalLinearRgb } = opts;
  const cpp = opts.cpp ?? 1;
  const cfaDim = opts.cfaDim ?? [2, 2];
  const cfaPattern = opts.cfaPattern ?? [0, 1, 1, 2];
  const blackLevels = opts.blackLevels ?? [256];
  const whiteLevel = opts.whiteLevel ?? 16_383;
  const neutral = opts.asShotNeutral ?? [0.5, 1.0, 0.8];
  const orientation = opts.orientation ?? 1;
  const [cfaH, cfaW] = cfaDim;
  // The CFA pattern and the black-level repeat start at the active area's corner (DNG specification).
  const [top, left] = opts.activeArea ?? [0, 0];
  const phase = (at: number, start: number, size: number) => (((at - start) % size) + size) % size;

  const pixelBytes = new Uint8Array(width * height * cpp * 2);
  const pixelView = new DataView(pixelBytes.buffer);
  const gtSrgb = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = evalLinearRgb(x, y, width, height);
      const o = (y * width + x) * 4;
      gtSrgb[o] = linearToSrgb8(r);
      gtSrgb[o + 1] = linearToSrgb8(g);
      gtSrgb[o + 2] = linearToSrgb8(b);
      gtSrgb[o + 3] = 255;

      if (cpp === 3) {
        const vals = [r, g, b];
        for (let ch = 0; ch < 3; ch += 1) {
          const blk = blackLevels[ch] ?? blackLevels[0]!;
          const cam = Math.max(0, Math.min(1, vals[ch]! * neutral[ch]!));
          pixelView.setUint16(((y * width + x) * 3 + ch) * 2, Math.round(blk + cam * (whiteLevel - blk)), true);
        }
      } else {
        const rc = cfaPattern[phase(y, top, cfaH) * cfaW + phase(x, left, cfaW)]!;
        const rgb = rc > 2 ? 1 : rc;
        const blk = blackLevels.length === 4 ? blackLevels[phase(y, top, 2) * 2 + phase(x, left, 2)]! : blackLevels[0]!;
        const val = rgb === 0 ? r : rgb === 1 ? g : b;
        const cam = Math.max(0, Math.min(1, val * neutral[rgb]!));
        pixelView.setUint16((y * width + x) * 2, Math.round(blk + cam * (whiteLevel - blk)), true);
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
    asciiEntry(272, 'Demosaic DNG'),
    tiffEntry(273, LONG, [0]),
    tiffEntry(274, SHORT, [orientation]),
    tiffEntry(277, SHORT, [cpp]),
    tiffEntry(278, LONG, [height]),
    tiffEntry(279, LONG, [pixelBytes.length]),
    ...(cpp === 1 ? [tiffEntry(33421, SHORT, cfaDim), tiffEntry(33422, BYTE, cfaPattern)] : []),
    tiffEntry(50706, BYTE, [1, 4, 0, 0]),
    asciiEntry(50708, 'Synthetic Demosaic DNG'),
    ...(blackLevels.length === 4
      ? [tiffEntry(50713, SHORT, [2, 2]), tiffEntry(50714, LONG, blackLevels)]
      : [tiffEntry(50714, LONG, blackLevels)]),
    tiffEntry(50717, LONG, [whiteLevel]),
    tiffEntry(50721, SRATIONAL, XYZ_TO_SRGB.flat()),
    tiffEntry(50728, RATIONAL, neutral),
    ...(opts.activeArea ? [tiffEntry(50829, LONG, opts.activeArea)] : []),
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
  return { bytes: out, gtSrgb };
}

interface QualityMetrics {
  readonly psnr: number;
  readonly meanChromaErr: number;
  readonly maxChromaErr: number;
  readonly zipperErr: number;
}

function measureQuality(got: Uint8Array, gt: Uint8Array, w: number, h: number, margin = 8): QualityMetrics {
  let sse = 0;
  let chromaErrSum = 0;
  let maxChromaErr = 0;
  let count = 0;
  const lumaErr = new Float32Array(w * h);

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const o = (y * w + x) * 4;
      const dr = got[o]! - gt[o]!;
      const dg = got[o + 1]! - gt[o + 1]!;
      const db = got[o + 2]! - gt[o + 2]!;
      lumaErr[y * w + x] = 0.2126 * dr + 0.7152 * dg + 0.0722 * db;
      if (y >= margin && y < h - margin && x >= margin && x < w - margin) {
        sse += dr * dr + dg * dg + db * db;
        const cRg = Math.abs((got[o]! - got[o + 1]!) - (gt[o]! - gt[o + 1]!));
        const cBg = Math.abs((got[o + 2]! - got[o + 1]!) - (gt[o + 2]! - gt[o + 1]!));
        const ce = 0.5 * (cRg + cBg);
        chromaErrSum += ce;
        if (ce > maxChromaErr) maxChromaErr = ce;
        count += 1;
      }
    }
  }

  // Zipper metric: high-frequency checkerboard residual in luminance error.
  let zipperSum = 0;
  for (let y = margin; y < h - margin; y += 1) {
    for (let x = margin; x < w - margin; x += 1) {
      const i = y * w + x;
      const lap = lumaErr[i]! - 0.25 * (lumaErr[i - 1]! + lumaErr[i + 1]! + lumaErr[i - w]! + lumaErr[i + w]!);
      zipperSum += Math.abs(lap);
    }
  }

  const mse = sse / (count * 3);
  const psnr = mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
  return {
    psnr,
    meanChromaErr: chromaErrSum / count,
    maxChromaErr,
    zipperErr: zipperSum / count,
  };
}

function sha256Prefix(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').slice(0, 16);
}

function deltaE(a: readonly number[], b: readonly number[]): number {
  const lab = (rgb: readonly number[]) => {
    const [r, g, bCh] = rgb.map(v => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * bCh) / 0.95047;
    const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * bCh;
    const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * bCh) / 1.08883;
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  };
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.hypot(l1! - l2!, a1! - a2!, b1! - b2!);
}

const zonePlate = (x: number, y: number, w: number, h: number): readonly [number, number, number] => {
  const dx = (x - w / 2) / (w / 2);
  const dy = (y - h / 2) / (h / 2);
  const r2 = dx * dx + dy * dy;
  const v = 0.45 + 0.40 * Math.cos(Math.PI * 0.36 * (w / 2) * r2);
  return [v, v, v];
};

const fineDiagonals = (x: number, y: number): readonly [number, number, number] => {
  const s1 = Math.sin((x + y) * 0.95);
  const s2 = Math.sin((x - y) * 0.85);
  const s3 = Math.sin((2 * x + y) * 0.55);
  const quad = y < 256 ? (x < 256 ? s1 : s2) : (x < 256 ? s3 : Math.sin((x - 2 * y) * 0.6));
  const sharp = quad > 0.35 ? 0.85 : 0.08;
  return [sharp, sharp, sharp];
};

const colourEdges = (x: number, y: number): readonly [number, number, number] => {
  const bx = Math.floor(x / 64);
  const by = Math.floor(y / 64);
  const diag = ((x + y) >> 5) & 1;
  const palette: readonly (readonly [number, number, number])[] = [
    [0.85, 0.05, 0.05],
    [0.05, 0.78, 0.10],
    [0.06, 0.12, 0.88],
    [0.88, 0.82, 0.04],
    [0.05, 0.78, 0.82],
    [0.85, 0.06, 0.78],
    [0.90, 0.90, 0.90],
    [0.04, 0.04, 0.04],
  ];
  const idx = y < 256 ? ((bx + by * 3) & 7) : ((bx * 2 + diag + by) & 7);
  return palette[idx]!;
};

const saturatedHighlights = (x: number, y: number): readonly [number, number, number] => {
  const cx1 = x - 128, cy1 = y - 128;
  const cx2 = x - 384, cy2 = y - 128;
  const cx3 = x - 128, cy3 = y - 384;
  const cx4 = x - 384, cy4 = y - 384;
  if (cx1 * cx1 + cy1 * cy1 < 70 * 70) return [1.6, 1.6, 1.6];
  if (cx2 * cx2 + cy2 * cy2 < 70 * 70) return [1.8, 0.35, 0.05];
  if (cx3 * cx3 + cy3 * cy3 < 70 * 70) return [0.15, 1.4, 1.4];
  if (Math.abs(cx4 + cy4) < 6 && Math.abs(cx4 - cy4) < 120) return [1.5, 1.5, 1.5];
  if (Math.abs(cx4 - cy4) < 6 && Math.abs(cx4 + cy4) < 120) return [1.5, 1.2, 0.2];
  const bg = 0.03 + 0.12 * (x / 512);
  return [bg, bg * 0.9, bg * 0.8];
};

describe('rawImageDecode demosaic modes (bilinear default vs RCD)', () => {
  it('keeps the default output byte-identical to the pre-change bilinear baseline', async () => {
    const pinned: readonly [string, (x: number, y: number, w: number, h: number) => readonly [number, number, number], string][] = [
      ['zone_plate', zonePlate, '6ff6fd1ac506e3e2'],
      ['fine_diagonals', fineDiagonals, 'c46f2983e00d5d81'],
      ['colour_edges', colourEdges, '933df58fdaf416f2'],
      ['saturated_highlights', saturatedHighlights, '0d3064fcc6c8bfbe'],
    ];
    for (const [name, evalLinearRgb, expectedPrefix] of pinned) {
      const { bytes } = buildPatternDng({ width: 512, height: 512, evalLinearRgb });
      const def = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm });
      const explicit = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'bilinear' });
      expect(sha256Prefix(def.data), `${name} default bilinear sha`).toBe(expectedPrefix);
      expect(explicit.data, `${name} explicit bilinear == default`).toEqual(def.data);
    }
  });

  it('beats bilinear substantially in PSNR, colour-fringing, and zipper error across all 4 synthetic test patterns', async () => {
    const cases: readonly {
      name: string;
      fn: (x: number, y: number, w: number, h: number) => readonly [number, number, number];
      minPsnrGainDb: number;
      maxChromaRatio: number;
      maxZipperRatio: number;
    }[] = [
      { name: 'zone_plate', fn: zonePlate, minPsnrGainDb: 8.0, maxChromaRatio: 0.30, maxZipperRatio: 0.35 },
      { name: 'fine_diagonals', fn: fineDiagonals, minPsnrGainDb: 6.0, maxChromaRatio: 0.35, maxZipperRatio: 0.50 },
      { name: 'colour_edges', fn: colourEdges, minPsnrGainDb: 3.0, maxChromaRatio: 0.70, maxZipperRatio: 0.70 },
      { name: 'saturated_highlights', fn: saturatedHighlights, minPsnrGainDb: 2.0, maxChromaRatio: 0.75, maxZipperRatio: 0.75 },
    ];

    for (const testCase of cases) {
      const { bytes, gtSrgb } = buildPatternDng({ width: 512, height: 512, evalLinearRgb: testCase.fn });
      const bil = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'bilinear' });
      const rcd = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
      expect(rcd.data, `${testCase.name} RCD must differ from bilinear`).not.toEqual(bil.data);

      const mBil = measureQuality(bil.data, gtSrgb, 512, 512);
      const mRcd = measureQuality(rcd.data, gtSrgb, 512, 512);

      expect(
        mRcd.psnr - mBil.psnr,
        `${testCase.name} PSNR gain (${mBil.psnr.toFixed(2)} -> ${mRcd.psnr.toFixed(2)} dB)`,
      ).toBeGreaterThanOrEqual(testCase.minPsnrGainDb);
      expect(
        mRcd.meanChromaErr,
        `${testCase.name} mean chroma error (${mBil.meanChromaErr.toFixed(2)} -> ${mRcd.meanChromaErr.toFixed(2)})`,
      ).toBeLessThanOrEqual(mBil.meanChromaErr * testCase.maxChromaRatio);
      expect(
        mRcd.zipperErr,
        `${testCase.name} zipper error (${mBil.zipperErr.toFixed(2)} -> ${mRcd.zipperErr.toFixed(2)})`,
      ).toBeLessThanOrEqual(mBil.zipperErr * testCase.maxZipperRatio);
    }
  });

  it('preserves exact Bayer phase and colour fidelity across all 4 CFAs, odd ActiveArea crops, and 4-channel black levels in RCD', async () => {
    const patches: readonly (readonly [number, number, number])[] = [
      [200, 60, 40], [60, 160, 80], [50, 80, 190],
      [128, 128, 128], [230, 210, 160], [90, 50, 120],
    ];
    const patterns: readonly [string, readonly number[]][] = [
      ['RGGB', [0, 1, 1, 2]],
      ['BGGR', [2, 1, 1, 0]],
      ['GRBG', [1, 0, 2, 1]],
      ['GBRG', [1, 2, 0, 1]],
    ];
    for (const [name, cfaPattern] of patterns) {
      const { bytes, gtSrgb } = buildPatternDng({
        width: 144,
        height: 144,
        cfaPattern,
        evalLinearRgb: zonePlate,
      });
      const bil = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'bilinear' });
      const rcd = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
      const mBil = measureQuality(bil.data, gtSrgb, 144, 144);
      const mRcd = measureQuality(rcd.data, gtSrgb, 144, 144);
      expect(mRcd.psnr, `${name} RCD PSNR (${mRcd.psnr.toFixed(2)} vs bil ${mBil.psnr.toFixed(2)})`).toBeGreaterThan(mBil.psnr + 6);
    }

    // Odd ActiveArea crop + 4-channel black levels + colour patches
    const { bytes: patchDng } = writeSyntheticDng({ patches, columns: 3, patchSize: 16 });
    const patchRcd = await decodeRawImage(patchDng, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
    patches.forEach((expected, index) => {
      const px = (index % 3) * 16 + 8;
      const py = Math.floor(index / 3) * 16 + 8;
      const o = (py * patchRcd.width + px) * 4;
      const got = [patchRcd.data[o]!, patchRcd.data[o + 1]!, patchRcd.data[o + 2]!];
      expect(patchRcd.data[o + 3]).toBe(255);
      expect(deltaE(got, expected), `RCD patch ${String(index)}`).toBeLessThan(3);
    });

    // Odd ActiveArea crop on zone plate must still beat bilinear cleanly (no phase inversion)
    const oddCrop = buildPatternDng({
      width: 160,
      height: 160,
      activeArea: [3, 5, 155, 157],
      blackLevels: [200, 300, 350, 250],
      evalLinearRgb: zonePlate,
    });
    const bilCrop = await decodeRawImage(oddCrop.bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'bilinear' });
    const rcdCrop = await decodeRawImage(oddCrop.bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
    // Extract cropped ground truth [top=3..155, left=5..157]
    const cw = 152, ch = 152;
    const gtCropped = new Uint8Array(cw * ch * 4);
    for (let y = 0; y < ch; y += 1) {
      gtCropped.set(oddCrop.gtSrgb.subarray(((y + 3) * 160 + 5) * 4, ((y + 3) * 160 + 5 + cw) * 4), y * cw * 4);
    }
    const mBilCrop = measureQuality(bilCrop.data, gtCropped, cw, ch);
    const mRcdCrop = measureQuality(rcdCrop.data, gtCropped, cw, ch);
    expect(mRcdCrop.psnr, `odd crop RCD PSNR (${mRcdCrop.psnr.toFixed(2)} vs bil ${mBilCrop.psnr.toFixed(2)})`).toBeGreaterThan(mBilCrop.psnr + 6);
  });

  it('produces exact geometric permutations across all 8 EXIF orientations in RCD', async () => {
    const w = 139, h = 133; // non-tile-aligned asymmetric dimensions crossing 128px tile boundary
    const baseDng = buildPatternDng({ width: w, height: h, orientation: 1, evalLinearRgb: fineDiagonals });
    const base = await decodeRawImage(baseDng.bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });

    for (let orientation = 2; orientation <= 8; orientation += 1) {
      const { bytes } = buildPatternDng({ width: w, height: h, orientation, evalLinearRgb: fineDiagonals });
      const got = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
      const swap = orientation >= 5 && orientation <= 8;
      expect([got.width, got.height], `orientation ${String(orientation)} dims`).toEqual(swap ? [h, w] : [w, h]);
      for (let oy = 0; oy < got.height; oy += 1) {
        for (let ox = 0; ox < got.width; ox += 1) {
          let sx = ox, sy = oy;
          if (orientation === 2) { sx = w - 1 - ox; sy = oy; }
          else if (orientation === 3) { sx = w - 1 - ox; sy = h - 1 - oy; }
          else if (orientation === 4) { sx = ox; sy = h - 1 - oy; }
          else if (orientation === 5) { sx = oy; sy = ox; }
          else if (orientation === 6) { sx = oy; sy = h - 1 - ox; }
          else if (orientation === 7) { sx = w - 1 - oy; sy = h - 1 - ox; }
          else if (orientation === 8) { sx = w - 1 - oy; sy = ox; }
          const go = (oy * got.width + ox) * 4;
          const bo = (sy * w + sx) * 4;
          if (
            got.data[go] !== base.data[bo]
            || got.data[go + 1] !== base.data[bo + 1]
            || got.data[go + 2] !== base.data[bo + 2]
            || got.data[go + 3] !== base.data[bo + 3]
          ) {
            throw new Error(`orientation ${String(orientation)} mismatch at (${String(ox)},${String(oy)})`);
          }
        }
      }
    }
  });

  it('has zero tile-seam discontinuity across 128px tile boundaries', async () => {
    // Image A has tile boundaries at x=128 and y=128.
    // Image B renders the exact same mathematical scene shifted by (64, 64) (even -> identical Bayer phase),
    // so the region corresponding to A's [80..180, 80..180] sits at B's [16..116, 16..116] — completely inside tile (0,0).
    const scene = (x: number, y: number): readonly [number, number, number] => {
      const v = 0.45 + 0.35 * Math.cos(0.012 * ((x - 128) * (x - 128) + (y - 128) * (y - 128)));
      const tint = 0.15 * Math.sin((x + 2 * y) * 0.17);
      return [Math.max(0, v + tint), v, Math.max(0, v - tint)];
    };
    const imgA = buildPatternDng({ width: 260, height: 260, evalLinearRgb: (x, y) => scene(x, y) });
    const imgB = buildPatternDng({ width: 160, height: 160, evalLinearRgb: (x, y) => scene(x + 64, y + 64) });
    const decA = await decodeRawImage(imgA.bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
    const decB = await decodeRawImage(imgB.bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });

    let maxDiff = 0;
    for (let ay = 84; ay < 176; ay += 1) {
      const by = ay - 64;
      for (let ax = 84; ax < 176; ax += 1) {
        const bx = ax - 64;
        const ao = (ay * 260 + ax) * 4;
        const bo = (by * 160 + bx) * 4;
        for (let c = 0; c < 4; c += 1) {
          const d = Math.abs(decA.data[ao + c]! - decB.data[bo + c]!);
          if (d > maxDiff) maxDiff = d;
        }
      }
    }
    expect(maxDiff).toBe(0);
  });

  it('handles tiny dimensions, extreme black/white flats, non-Bayer CFAs, X-Trans, and LinearRaw safely', async () => {
    // Extreme flats: pure black and saturated white
    for (const [label, rgb, expected] of [
      ['all-black', [0, 0, 0] as const, 0],
      ['all-white', [2.5, 2.5, 2.5] as const, 255],
    ] as const) {
      const { bytes } = buildPatternDng({ width: 64, height: 64, evalLinearRgb: () => rgb });
      const res = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
      for (let i = 0; i < res.data.length; i += 4) {
        expect([res.data[i], res.data[i + 1], res.data[i + 2], res.data[i + 3]], `${label} @${String(i)}`).toEqual([expected, expected, expected, 255]);
      }
    }

    // Tiny dimensions (< 3x3 falls back to bilinear; >= 3x3 runs RCD cleanly without OOB)
    for (const [width, height] of [[1, 1], [2, 2], [3, 3], [4, 4], [5, 7], [15, 17]] as const) {
      const { bytes } = buildPatternDng({ width, height, evalLinearRgb: colourEdges });
      const res = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
      expect([res.width, res.height]).toEqual([width, height]);
      for (let i = 3; i < res.data.length; i += 4) expect(res.data[i]).toBe(255);
    }

    // Non-Bayer 2x2, 6x6 X-Trans, and 3-channel LinearRaw fall back identically to bilinear
    const xtrans = [
      1, 2, 0, 1, 0, 2,
      0, 1, 1, 2, 1, 1,
      2, 1, 1, 0, 1, 1,
      1, 0, 2, 1, 2, 0,
      2, 1, 1, 0, 1, 1,
      0, 1, 1, 2, 1, 1,
    ];
    for (const spec of [
      { width: 32, height: 32, cfaDim: [2, 2] as const, cfaPattern: [0, 0, 1, 2] as const, evalLinearRgb: colourEdges },
      { width: 36, height: 36, cfaDim: [6, 6] as const, cfaPattern: xtrans, evalLinearRgb: colourEdges },
      { width: 48, height: 32, cpp: 3 as const, evalLinearRgb: colourEdges },
    ]) {
      const { bytes } = buildPatternDng(spec);
      const bil = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'bilinear' });
      const rcd = await decodeRawImage(bytes, { rendering: 'plain', maxPixels: MAX, wasm, demosaic: 'rcd' });
      expect(rcd.data).toEqual(bil.data);
    }

    // Unknown WASM demosaic mode fails closed with status 0.
    const { instance } = await WebAssembly.instantiate(wasm as Uint8Array<ArrayBuffer>, {});
    const ex = instance.exports as unknown as {
      memory: WebAssembly.Memory;
      alloc(n: number): number;
      free(p: number, n: number): void;
      decode_raw_with_demosaic(p: number, n: number, max: number, mode: number): number;
      out_len(): number;
    };
    const { bytes: sampleDng } = buildPatternDng({ width: 16, height: 16, evalLinearRgb: colourEdges });
    const ptr = ex.alloc(sampleDng.length);
    try {
      new Uint8Array(ex.memory.buffer, ptr, sampleDng.length).set(sampleDng);
      expect(ex.decode_raw_with_demosaic(ptr, sampleDng.length, MAX, 99)).toBe(0);
      expect(ex.out_len()).toBe(0);
    } finally {
      ex.free(ptr, sampleDng.length);
    }
  });
});
