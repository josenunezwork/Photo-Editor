// The release checker's JPEG re-decode (redecodeForCheck, reached through qualifyOutputOutcome, the function the
// release qualify worker child runs) goes through the fast libjpeg decoder; PNGs, out-of-gate headers and corrupt
// JPEGs decide exactly as `redecode` (jpeg-js) did. `redecode` itself stays jpeg-js byte for byte, because
// presentation marks and the export stages align on its pixels.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import jpeg from 'jpeg-js';
import encodeJpegWasm, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { TIER_THRESHOLDS } from '@/lib/marketplace/qualification';
import { qualifyOutputOutcome, type QualifyOutputJob } from '../catalogue/releaseQualifyWorkerJob';
import { encodeOutput, redecode, redecodeForCheck } from './exportImage';
import { JPEG_WASM_PACKAGE, decodeJpegRgbaFast, jpegDecodeBackends } from './jpegWasmDecode';

const require = createRequire(import.meta.url);

function scene(width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4, edge = (x >> 4) % 2 === (y >> 4) % 2;
    out[i] = (x * 255 / width) | 0; out[i + 1] = edge ? 220 : 40; out[i + 2] = (y * 255 / height) | 0; out[i + 3] = 255;
  }
  return out;
}

let synthetic = {} as Record<string, Uint8Array>;

beforeAll(async () => {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const encode = async (width: number, height: number, options: Record<string, unknown>) => {
    const image = { width, height, data: new Uint8ClampedArray(scene(width, height)), colorSpace: 'srgb' } as unknown as ImageData;
    return new Uint8Array(await encodeJpegWasm(image, { quality: 90, auto_subsample: false, progressive: false, ...options }));
  };
  synthetic = {
    baseline420: await encode(96, 64, { chroma_subsample: 2 }),
    baseline444: await encode(96, 64, { chroma_subsample: 1 }),
    progressive: await encode(96, 64, { progressive: true, chroma_subsample: 2 }),
    grey: await encode(96, 64, { color_space: 1 }),
    odd: await encode(97, 61, { chroma_subsample: 2 }),
  };
});

afterEach(() => { delete process.env.GIMPSHOP_JPEG_DECODER; });

/** main's `redecode` for JPEG, verbatim: the oracle. */
function mainRedecode(bytes: Uint8Array) {
  const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100, maxMemoryUsageInMB: 2048 });
  return { width: decoded.width, height: decoded.height, rgba: decoded.data };
}

const fastCalls = () => jpegDecodeBackends.native + jpegDecodeBackends.wasm;

it('redecode still returns jpeg-js bytes exactly and never touches the fast decoder', () => {
  for (const [name, bytes] of Object.entries(synthetic)) {
    const before = { ...jpegDecodeBackends };
    const got = redecode({ format: 'jpeg', bytes, encoder: { name: 'disk-reopen' } });
    expect(got, name).toEqual(mainRedecode(bytes));
    expect(jpegDecodeBackends, name).toEqual(before);
  }
});

it('redecodeForCheck decodes every synthetic JPEG through the fast decoder at the same size', () => {
  for (const [name, bytes] of Object.entries(synthetic)) {
    const before = fastCalls();
    const got = redecodeForCheck({ format: 'jpeg', bytes, encoder: { name: 'disk-reopen' } });
    const oracle = mainRedecode(bytes);
    expect(fastCalls(), name).toBe(before + 1);
    expect([got.width, got.height], name).toEqual([oracle.width, oracle.height]);
    expect(got.rgba, name).toEqual(decodeJpegRgbaFast(bytes).data);
  }
});

function job(format: 'png' | 'jpeg', bytes?: Uint8Array): QualifyOutputJob {
  const size = 96;
  const rgba = new Uint8Array(size * size * 4).fill(255);
  const canvasAlpha = new Float32Array(size * size);
  for (let y = 24; y < 72; y++) for (let x = 24; x < 72; x++) {
    rgba.set([90, 100, 110, 255], (y * size + x) * 4);
    canvasAlpha[y * size + x] = 1;
  }
  const encoded = encodeOutput(rgba, size, size, format, 95);
  return {
    size: 'square', encodedFormat: encoded.format, marked: null, checksOnly: false,
    input: {
      encodedBytes: bytes ?? encoded.bytes, expectedFormat: format, expectedSize: { width: size, height: size },
      backgroundRgb: [255, 255, 255], targetFill: 0.5, canvasAlpha, shadowFootprint: null,
      segmentationStatus: 'ok', segmentationReason: null, sourceBorderContact: 0,
      sourceSize: { width: size, height: size },
    },
  };
}

/** The outcome main produced: GIMPSHOP_JPEG_DECODER=js sends redecodeForCheck straight to `redecode`. */
function mainOutcome(input: QualifyOutputJob) {
  process.env.GIMPSHOP_JPEG_DECODER = 'js';
  try { return qualifyOutputOutcome(input); } finally { delete process.env.GIMPSHOP_JPEG_DECODER; }
}

it('the release qualify job decodes a written JPEG through the fast decoder, with the same verdicts', () => {
  const input = job('jpeg');
  const before = fastCalls();
  const outcome = qualifyOutputOutcome(input);
  expect(fastCalls()).toBe(before + 1);
  expect('ok' in outcome && outcome.ok?.checks.length).toBeGreaterThan(0);
  expect(outcome).toEqual(mainOutcome(input));
});

it('the release qualify job decodes a PNG exactly as main, without the fast decoder', () => {
  const input = job('png');
  const before = { ...jpegDecodeBackends };
  const outcome = qualifyOutputOutcome(input);
  expect(jpegDecodeBackends).toEqual(before);
  expect(outcome).toEqual(mainOutcome(input));
});

it('a marked JPEG keeps the jpeg-js decode its mark reference was checked against', () => {
  const base = job('jpeg');
  for (const input of [
    { ...base, marked: { width: 96, height: 96, pixelSha256: 'unused-for-jpeg' } },
    { ...base, input: { ...base.input, markReference: null } },
  ]) {
    const before = { ...jpegDecodeBackends };
    const outcome = qualifyOutputOutcome(input);
    expect(jpegDecodeBackends).toEqual(before);
    expect(outcome).toEqual(mainOutcome(input));
  }
});

it('a corrupt JPEG falls back to jpeg-js and fails exactly as main', () => {
  const good = job('jpeg').input.encodedBytes;
  const truncated = good.slice(0, Math.floor(good.length / 2));
  const input = job('jpeg', truncated);
  const fallbacks = jpegDecodeBackends.nativeFallbacks + jpegDecodeBackends.wasmFallbacks;
  const outcome = qualifyOutputOutcome(input);
  expect(jpegDecodeBackends.nativeFallbacks + jpegDecodeBackends.wasmFallbacks).toBeGreaterThan(fallbacks);
  expect(outcome).toEqual(mainOutcome(input));
});

it('a header outside the gate (12-bit precision) skips the fast decoder and decides as main', () => {
  const bytes = job('jpeg').input.encodedBytes.slice();
  let sof = -1;
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset + 1]! >= 0xc0 && bytes[offset + 1]! <= 0xc2) { sof = offset; break; }
    offset += 2 + ((bytes[offset + 2]! << 8) | bytes[offset + 3]!);
  }
  expect(sof).toBeGreaterThan(0);
  bytes[sof + 4] = 12;
  const input = job('jpeg', bytes);
  const before = { ...jpegDecodeBackends };
  const outcome = qualifyOutputOutcome(input);
  expect(jpegDecodeBackends).toEqual(before);
  expect(outcome).toEqual(mainOutcome(input));
});

/**
 * A 160 px product card whose clear ring (4-20 px outside the product) is a textured grey `drop` levels below the white
 * backdrop: outerHaloP95Luma climbs about 0.4 per level, so the cells walk the halo check across its 3.5 limit.
 * The ring carries +-3 level noise per channel, so libjpeg and jpeg-js decode it a little differently.
 */
function haloCell(drop: number): QualifyOutputJob {
  const size = 160, lo = 56, hi = 104;
  const rgba = new Uint8Array(size * size * 4).fill(255);
  const canvasAlpha = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, d = Math.max(lo - x, x - (hi - 1), lo - y, y - (hi - 1));
    if (d <= 0) { rgba.set([70 + (x & 31), 90, 120 + (y & 15), 255], i * 4); canvasAlpha[i] = 1; }
    else if (d >= 4 && d <= 20) {
      const n = (c: number) => (((x * 73856093) ^ (y * 19349663) ^ (c * 83492791)) >>> 0) % 7 - 3;
      rgba.set([0, 1, 2].map((c) => Math.max(0, Math.min(255, 255 - drop + n(c)))).concat(255), i * 4);
    }
  }
  const encoded = encodeOutput(rgba, size, size, 'jpeg', 95);
  return {
    size: 'square', encodedFormat: encoded.format, marked: null, checksOnly: false,
    input: {
      encodedBytes: encoded.bytes, expectedFormat: 'jpeg', expectedSize: { width: size, height: size },
      backgroundRgb: [255, 255, 255], targetFill: 0.3, canvasAlpha, shadowFootprint: null,
      segmentationStatus: 'ok', segmentationReason: null, sourceBorderContact: 0,
      sourceSize: { width: size, height: size },
    },
  };
}

/** Every halo limit of both tiers (outer luma, outer chroma, edge residual). */
const HALO_LIMITS = [
  ['outerHaloP95Luma', [TIER_THRESHOLDS.marketplaceCard.outerHaloP95Luma, TIER_THRESHOLDS.strictNative.outerHaloP95Luma]],
  ['outerHaloP95Chroma', [TIER_THRESHOLDS.marketplaceCard.outerHaloP95Chroma, TIER_THRESHOLDS.strictNative.outerHaloP95Chroma]],
  ['edgeResidualP95', [TIER_THRESHOLDS.marketplaceCard.edgeResidualP95, TIER_THRESHOLDS.strictNative.edgeResidualP95]],
] as const;
/** jpeg-js truncates its YCbCr->RGB conversion, libjpeg rounds: near white the fast decode reads up to ~0.2 lighter. */
const DECODER_BAND = 0.3;
const RANK = { pass: 0, held: 1 } as Record<string, number>;

it('verdicts, holds and every check outcome match main on cells across the halo threshold edge, outside the decoder band', () => {
  const halo = [] as boolean[];
  let fastDecodes = 0, shifted = 0, outside = 0, maxShift = 0;
  for (let drop = 0; drop <= 16; drop += 1) {
    const input = haloCell(drop);
    const before = fastCalls();
    const fast = qualifyOutputOutcome(input);
    fastDecodes += fastCalls() - before;
    const main = mainOutcome(input);
    if (!('ok' in fast && fast.ok) || !('ok' in main && main.ok)) throw new Error(`cell ${drop} did not qualify`);
    const [f, m] = [fast.ok, main.ok];
    for (const [key] of HALO_LIMITS) maxShift = Math.max(maxShift, Math.abs(f.metrics[key] - m.metrics[key]));
    if (f.metrics.outerHaloP95Luma !== m.metrics.outerHaloP95Luma) shifted += 1;
    const margin = Math.min(...HALO_LIMITS.flatMap(([key, limits]) => limits.map((limit) => Math.abs(m.metrics[key] - limit))));
    if (margin >= DECODER_BAND) {
      outside += 1;
      expect(f.verdict, `drop ${drop}`).toBe(m.verdict);
      expect(f.tierVerdicts, `drop ${drop}`).toEqual(m.tierVerdicts);
      expect(f.feasibilityStatus, `drop ${drop}`).toBe(m.feasibilityStatus);
      expect(f.checks.map((c) => [c.check, c.passed]), `drop ${drop}`).toEqual(m.checks.map((c) => [c.check, c.passed]));
    } else {
      // Inside the band a tier may only move from held to pass (the fast read is lighter), never the other way.
      for (const tier of ['marketplaceCard', 'strictNative'] as const) {
        expect(RANK[f.tierVerdicts[tier]]!, `drop ${drop} ${tier}`).toBeLessThanOrEqual(RANK[m.tierVerdicts[tier]]!);
      }
    }
    halo.push(m.checks.find((c) => c.check === 'halo')!.passed);
  }
  expect(fastDecodes).toBe(17);
  expect(maxShift).toBeLessThan(DECODER_BAND);
  // The fast decoder's pixels really differ from jpeg-js here (a few levels), so the equalities above are not vacuous.
  expect(shifted).toBeGreaterThan(0);
  expect(outside).toBeGreaterThanOrEqual(10);
  // The walk crosses the edge: the halo check passes on the light cells and fails on the dark ones.
  expect(halo[0]).toBe(true);
  expect(halo[16]).toBe(false);
  console.info(`halo edge cells: ${outside} of 17 outside the band; luma moved on ${shifted}; max halo metric shift ${maxShift.toFixed(3)}`);
});
