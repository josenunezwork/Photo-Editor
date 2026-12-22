// The release checker's JPEG re-decode (redecodeForCheck, reached through qualifyOutputOutcome, the function the
// release qualify worker child runs) goes through the fast libjpeg decoder; PNGs, out-of-gate headers and corrupt
// JPEGs decide exactly as `redecode` (jpeg-js) did. `redecode` itself stays jpeg-js byte for byte, because
// presentation marks and the export stages align on its pixels.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import jpeg from 'jpeg-js';
import encodeJpegWasm, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import { afterEach, beforeAll, expect, it, describe, vi } from 'vitest';
import { TIER_THRESHOLDS } from '@/lib/marketplace/qualification';
import { qualifyOutputOutcome, type QualifyOutputJob } from '../catalogue/releaseQualifyWorkerJob';
import {
  encodeOutput,
  redecode,
  redecodeForCheck,
  jpegSamplingFactors,
  setMozjpegCliLoaderForTests,
} from './exportImage';
import { JPEG_WASM_PACKAGE, decodeJpegRgbaFast, jpegDecodeBackends } from './jpegWasmDecode';
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { MOZJPEG_ENCODER_NAME } from '@/lib/export/mozjpegEncode';
import { inspectSource, decodeSource } from '../graphicsPack/decode';
import {
  POLICY,
  allowsProgressiveJpeg,
  json,
  mozjpegModeFor,
  optimizesHuffman,
  parsePolicy,
  policyFor,
  sha256,
  type Row,
} from '../webDelivery/contract';
import { runRow, sampling444 } from '../webDelivery/row';
import { JPEG_WASM_ENCODER_NAME, loadJpegWasmEncoder } from './jpegWasmEncoder';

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

describe('exportImage.mozjpeg', () => {
// pf-mozjpeg: CLI MozJPEG high-compression encoding, web-delivery-v4 (progressive) and
// web-delivery-v4-baseline (single-scan baseline trellis) contract versions, progressive
// inspectSource admission + rejection guards, and Rust/JS fallback proof. Synthetic pixels only.


const roots: string[] = [];

afterEach(async () => {
  setMozjpegCliLoaderForTests(null);
  delete process.env.GIMPSHOP_JPEG_ENCODER;
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

type SyntheticClass = 'noise' | 'backdrop' | 'gradient';

function syntheticPixels(kind: SyntheticClass, size: number): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  let seed = 42;
  const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 0xffffffff;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const p = (y * size + x) * 4;
      let r = 255, g = 255, b = 255;
      if (kind === 'noise') {
        const n = (rand() - 0.5) * 40;
        const dx = x - size / 2, dy = y - size / 2;
        const inside = dx * dx + dy * dy < (size / 4) ** 2;
        r = (x / size) * 230 + 10 + n;
        g = (y / size) * 230 + 10 + n;
        b = (inside ? 200 : 80) + n;
      } else if (kind === 'backdrop') {
        const inBox = x > size * 0.25 && x < size * 0.75 && y > size * 0.2 && y < size * 0.8;
        const inCircle = (x - size * 0.5) ** 2 + (y - size * 0.5) ** 2 < (size * 0.18) ** 2;
        if (inCircle) { r = 210 - (x % 32); g = 45 + (y % 24); b = 55; }
        else if (inBox) { r = 60 + ((x - size * 0.25) / (size * 0.5)) * 90; g = 110 + ((y - size * 0.2) / (size * 0.6)) * 70; b = 155; }
      } else {
        r = (x / (size - 1)) * 255;
        g = (y / (size - 1)) * 255;
        b = ((x + y) / (2 * size - 2)) * 220 + 20;
      }
      data[p] = Math.max(0, Math.min(255, Math.round(r)));
      data[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[p + 3] = 255;
    }
  }
  return data;
}

function scanLayout(bytes: Uint8Array) {
  const buf = Buffer.from(bytes);
  const frames: number[] = [];
  const scans: { offset: number; length: number; ids: number[]; ss: number; se: number; ah: number; al: number }[] = [];
  for (let p = 2; p + 4 <= buf.length;) {
    const marker = buf[p + 1]!, length = buf.readUInt16BE(p + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) frames.push(marker);
    if (marker === 0xda) {
      const ns = buf[p + 4]!;
      const ids = Array.from({ length: ns }, (_, i) => buf[p + 5 + i * 2]!);
      const ss = buf[p + 5 + ns * 2]!, se = buf[p + 6 + ns * 2]!, approx = buf[p + 7 + ns * 2]!;
      scans.push({ offset: p, length, ids, ss, se, ah: approx >> 4, al: approx & 15 });
      p += length + 2;
      while (p + 1 < buf.length && !(buf[p] === 0xff && buf[p + 1] !== 0 && !(buf[p + 1]! >= 0xd0 && buf[p + 1]! <= 0xd7))) p += 1;
    } else {
      p += length + 2;
    }
  }
  return { frames, scans };
}

async function prepareWithPolicy(policy: ReturnType<typeof policyFor>, pixels: Uint8Array, size: number) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'mozjpeg-wd-'));
  roots.push(root);
  const png = encodeRgba8Png({ width: size, height: size, data: pixels });
  const path = join(root, 'photo.png');
  await writeFile(path, png);
  const folder = join(root, 'out');
  await mkdir(folder);
  const row: Row = { id: 'photo', name: 'photo', path, sha256: sha256(png), colorSpace: 'srgb', role: 'photo', maxBytes: 1000, rois: [] };
  const result = await runRow(row, folder, 'prepare', policy);
  const files = Object.fromEntries(
    await Promise.all(
      result.trials
        .filter((t) => t.quality !== null)
        .map(async (t) => [t.quality!, await readFile(join(folder, t.file))] as const),
    ),
  );
  return { result, files };
}

describe('web-delivery-v4 / v4-baseline contracts and CLI MozJPEG export', () => {
  it('keeps v1, v2, and default v3 unchanged while admitting exact v4-baseline and v4 policies', () => {
    const defaultPolicy = policyFor('first-passing');
    expect(defaultPolicy.version).toBe('web-delivery-v3');
    expect(mozjpegModeFor(defaultPolicy)).toBeUndefined();
    expect(allowsProgressiveJpeg(defaultPolicy)).toBe(false);

    const v2 = policyFor('all', 'web-delivery-v2');
    const v3 = policyFor('all', 'web-delivery-v3');
    const v4Base = policyFor('all', 'web-delivery-v4-baseline');
    const v4Prog = policyFor('all', 'web-delivery-v4');

    expect(v4Base.codec).toBe('@jsquash/jpeg@1.6.0-mozjpeg-baseline-trellis');
    expect(v4Prog.codec).toBe('@jsquash/jpeg@1.6.0-mozjpeg-progressive-trellis');
    expect(optimizesHuffman(v3)).toBe(true);
    expect(optimizesHuffman(v4Base)).toBe(false);
    expect(optimizesHuffman(v4Prog)).toBe(false);
    expect(mozjpegModeFor(v2)).toBeUndefined();
    expect(mozjpegModeFor(v3)).toBeUndefined();
    expect(mozjpegModeFor(v4Base)).toBe('baseline');
    expect(mozjpegModeFor(v4Prog)).toBe('progressive');
    expect(allowsProgressiveJpeg(v4Base)).toBe(false);
    expect(allowsProgressiveJpeg(v4Prog)).toBe(true);

    for (const p of [
      POLICY,
      v2,
      policyFor('first-passing', 'web-delivery-v2'),
      v3,
      defaultPolicy,
      v4Base,
      policyFor('first-passing', 'web-delivery-v4-baseline'),
      v4Prog,
      policyFor('first-passing', 'web-delivery-v4'),
    ]) {
      expect(parsePolicy(JSON.parse(json(p)))).toEqual(p);
    }

    // Mutated / mixed codec+version or weakened floor must still be refused.
    expect(() => parsePolicy({ ...v3, version: 'web-delivery-v4' })).toThrow('unsupported');
    expect(() => parsePolicy({ ...v4Prog, scan: 'baseline' })).toThrow('unsupported');
    expect(() => parsePolicy({ ...v4Base, whole: 37 })).toThrow('unsupported');
    expect(() => parsePolicy({ ...v4Prog, version: 'web-delivery-v5' })).toThrow('unsupported');
  });

  it('runs web-delivery-v4-baseline (SOF0) and web-delivery-v4 (SOF2) end-to-end, beating v3 bytes with independent decoder parity', async () => {
    const size = 256;
    for (const kind of ['noise', 'backdrop', 'gradient'] as const) {
      const pixels = syntheticPixels(kind, size);
      const v3 = await prepareWithPolicy(policyFor('all', 'web-delivery-v3'), pixels, size);
      const v4Base = await prepareWithPolicy(policyFor('all', 'web-delivery-v4-baseline'), pixels, size);
      const v4Prog = await prepareWithPolicy(policyFor('all', 'web-delivery-v4'), pixels, size);

      for (const quality of POLICY.qualities) {
        const b3 = v3.files[quality]!;
        const b4Base = v4Base.files[quality]!;
        const b4Prog = v4Prog.files[quality]!;

        // v4-baseline stays strict-baseline-compatible (SOF0, single interleaved scan, 4:4:4).
        expect(inspectSource(b4Base).format).toBe('jpeg');
        expect(sampling444(b4Base)).toBe('4:4:4');
        expect(jpegSamplingFactors(b4Base)).toEqual([0x11, 0x11, 0x11]);
        expect(scanLayout(b4Base).frames).toEqual([0xc0]);
        expect(scanLayout(b4Base).scans).toHaveLength(1);
        expect(scanLayout(b4Base).scans[0]!.ids).toEqual([1, 2, 3]);

        // v4 progressive writes SOF2 4:4:4, refused by default inspectSource and admitted only with allowProgressive.
        expect(() => inspectSource(b4Prog)).toThrow('jpeg-unsupported-marker');
        expect(inspectSource(b4Prog, { allowProgressive: true })).toEqual({ format: 'jpeg', width: size, height: size });
        expect(sampling444(b4Prog, { allowProgressive: true })).toBe('4:4:4');
        expect(jpegSamplingFactors(b4Prog)).toEqual([0x11, 0x11, 0x11]);
        expect(scanLayout(b4Prog).frames).toEqual([0xc2]);
        expect(scanLayout(b4Prog).scans.length).toBeGreaterThan(1);

        // Byte savings: progressive <= baseline < v3 optimized Huffman (on every class and quality).
        expect(b4Base.length, `${kind} q${quality} v4-base < v3`).toBeLessThan(b3.length);
        expect(b4Prog.length, `${kind} q${quality} v4-prog <= v4-base`).toBeLessThanOrEqual(b4Base.length);

        // Two independent decoders (strict jpeg-js + fast libjpeg WASM/native).
        for (const buf of [b4Base, b4Prog]) {
          const dec1 = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, tolerantDecoding: false });
          const dec2 = decodeJpegRgbaFast(buf);
          expect([dec1.width, dec1.height]).toEqual([size, size]);
          expect([dec2.width, dec2.height]).toEqual([size, size]);
        }
      }
    }
  });

  it('falls back to Rust jpeg-encoder-wasm and then jpeg-js when CLI MozJPEG fails to load or traps', () => {
    const size = 96;
    const pixels = syntheticPixels('backdrop', size);
    const wasm = loadJpegWasmEncoder();
    expect(wasm).not.toBeNull();

    const normal = encodeOutput(pixels, size, size, 'jpeg', 92, wasm, { mozjpeg: 'progressive' });
    expect(normal.encoder.name).toBe(`${MOZJPEG_ENCODER_NAME}-progressive`);

    const rustRef = encodeOutput(pixels, size, size, 'jpeg', 92, wasm);
    const jsRef = encodeOutput(pixels, size, size, 'jpeg', 92, null);

    // Forced load failure -> Rust WASM fallback.
    setMozjpegCliLoaderForTests(() => null);
    const fallbackRust = encodeOutput(pixels, size, size, 'jpeg', 92, wasm, { mozjpeg: 'progressive' });
    expect(fallbackRust.encoder.name).toBe(JPEG_WASM_ENCODER_NAME);
    expect(Buffer.from(fallbackRust.bytes).equals(Buffer.from(rustRef.bytes))).toBe(true);

    // Forced load failure + no Rust WASM -> jpeg-js fallback.
    const fallbackJs = encodeOutput(pixels, size, size, 'jpeg', 92, null, { mozjpeg: 'progressive' });
    expect(fallbackJs.encoder.name).toBe('jpeg-js');
    expect(Buffer.from(fallbackJs.bytes).equals(Buffer.from(jsRef.bytes))).toBe(true);

    // Forced runtime failure inside MozJPEG -> Rust WASM fallback.
    setMozjpegCliLoaderForTests(() => ({ encodeRgba8: () => null }));
    const fallbackTrap = encodeOutput(pixels, size, size, 'jpeg', 92, wasm, { mozjpeg: 'baseline' });
    expect(fallbackTrap.encoder.name).toBe(JPEG_WASM_ENCODER_NAME);
    expect(Buffer.from(fallbackTrap.bytes).equals(Buffer.from(rustRef.bytes))).toBe(true);

    // GIMPSHOP_JPEG_ENCODER=js forces jpeg-js fallback.
    setMozjpegCliLoaderForTests(null);
    process.env.GIMPSHOP_JPEG_ENCODER = 'js';
    const envJs = encodeOutput(pixels, size, size, 'jpeg', 92, undefined, { mozjpeg: 'progressive' });
    expect(envJs.encoder.name).toBe('jpeg-js');
    expect(Buffer.from(envJs.bytes).equals(Buffer.from(jsRef.bytes))).toBe(true);
  });

  describe('inspectSource progressive admission guards', () => {
    const realProgressive = () => Buffer.from(
      encodeOutput(syntheticPixels('noise', 64), 64, 64, 'jpeg', 92, undefined, { mozjpeg: 'progressive' }).bytes,
    );

    it('accepts valid progressive SOF2 only when allowProgressive is true and decodes cleanly', async () => {
      const bytes = realProgressive();
      expect(() => inspectSource(bytes)).toThrow('jpeg-unsupported-marker');
      expect(inspectSource(bytes, { allowProgressive: true })).toEqual({ format: 'jpeg', width: 64, height: 64 });
      const raster = await decodeSource(bytes, { allowProgressive: true });
      expect([raster.width, raster.height]).toEqual([64, 64]);
    });

    it('refuses a progressive stream with a multi-component AC scan (violates ITU T.81 Table B.3)', () => {
      const bytes = realProgressive();
      const acScan = scanLayout(bytes).scans.find((s) => s.ss >= 1)!;
      expect(acScan).toBeDefined();
      // Rewrite AC scan header from 1 component (length 8) to 2 components (length 10).
      const before = bytes.subarray(0, acScan.offset);
      const after = bytes.subarray(acScan.offset + 2 + acScan.length);
      const badScan = Buffer.from([0xff, 0xda, 0x00, 0x0a, 0x02, 0x01, 0x00, 0x02, 0x00, acScan.ss, acScan.se, (acScan.ah << 4) | acScan.al]);
      expect(() => inspectSource(Buffer.concat([before, badScan, after]), { allowProgressive: true })).toThrow('jpeg-invalid-scan');
    });

    it('refuses invalid spectral range (Ss=0 with Se=63) inside a progressive SOF2 frame', () => {
      const bytes = realProgressive();
      const dcScan = scanLayout(bytes).scans[0]!;
      const mutated = Buffer.from(bytes);
      mutated[dcScan.offset + 5 + dcScan.ids.length * 2 + 1] = 63; // Se=63 with Ss=0 is invalid in progressive
      expect(() => inspectSource(mutated, { allowProgressive: true })).toThrow('jpeg-invalid-scan');
    });

    it('refuses invalid successive approximation jump (Ah=2, Al=0)', () => {
      const bytes = realProgressive();
      const acScan = scanLayout(bytes).scans.find((s) => s.ss >= 1)!;
      const mutated = Buffer.from(bytes);
      mutated[acScan.offset + 5 + acScan.ids.length * 2 + 2] = 0x20; // Ah=2, Al=0 (must be Ah=Al+1)
      expect(() => inspectSource(mutated, { allowProgressive: true })).toThrow('jpeg-invalid-scan');
    });

    it('refuses truncated progressive stream missing final DC/AC refinement down to Al=0', () => {
      const bytes = realProgressive();
      const scans = scanLayout(bytes).scans;
      // Truncate immediately before the first scan and append EOI -> no DC scan covered.
      const noScans = Buffer.concat([bytes.subarray(0, scans[0]!.offset), Buffer.from([0xff, 0xd9])]);
      expect(() => inspectSource(noScans, { allowProgressive: true })).toThrow('jpeg-trailing-or-empty');
      // Mutate DC scan Al from 0 to 1 (unrefined DC at EOI).
      const dcScan = scans[0]!;
      const unrefinedDc = Buffer.from(bytes);
      unrefinedDc[dcScan.offset + 5 + dcScan.ids.length * 2 + 2] = 0x01;
      expect(() => inspectSource(unrefinedDc, { allowProgressive: true })).toThrow('jpeg-invalid-scan-component');
    });

    it('refuses DQT after the first scan even in progressive mode', () => {
      const bytes = realProgressive();
      const dqtAt = bytes.indexOf(Buffer.from([0xff, 0xdb]));
      const dqtLen = bytes.readUInt16BE(dqtAt + 2);
      const dqtSeg = bytes.subarray(dqtAt, dqtAt + 2 + dqtLen);
      const secondScan = scanLayout(bytes).scans[1]!.offset;
      const mutated = Buffer.concat([bytes.subarray(0, secondScan), dqtSeg, bytes.subarray(secondScan)]);
      expect(() => inspectSource(mutated, { allowProgressive: true })).toThrow('jpeg-table-after-scan');
    });

    it('refuses non-JFIF metadata and trailing bytes in progressive mode', () => {
      const bytes = realProgressive();
      const app1 = Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
      const withExif = Buffer.concat([bytes.subarray(0, 2), app1, bytes.subarray(2)]);
      expect(() => inspectSource(withExif, { allowProgressive: true })).toThrow('jpeg-metadata-unsupported');
      expect(() => inspectSource(Buffer.concat([bytes, Buffer.of(0)]), { allowProgressive: true })).toThrow('jpeg-trailing-or-empty');
    });

    it('refuses non-4:4:4 sampling in sampling444 even with allowProgressive', () => {
      const bytes = realProgressive();
      const sof2 = bytes.indexOf(Buffer.from([0xff, 0xc2]));
      expect(sof2).toBeGreaterThan(0);
      const subsampled = Buffer.from(bytes);
      subsampled[sof2 + 11] = 0x22; // 4:2:0 Y sampling factor
      expect(() => sampling444(subsampled, { allowProgressive: true })).toThrow('jpeg-sampling-not-444');
    });
  });
});
});
