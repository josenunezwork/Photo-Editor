// The fast JPEG decode behind decodeSource: mozjpeg's WASM decoder (the default when the libjpeg-turbo add-on is not
// built; jpegTurboNative.test.ts covers the add-on), jpeg-js as the fallback. Synthetic baseline, progressive, 4:4:4 and
// grey JPEGs decode within the IDCT/upsampling delta of jpeg-js; pure white stays 255 (the inexact IDCT of the rejected
// published libjpeg-turbo add-on gives 254); no backend applies EXIF orientation or an embedded ICC profile itself;
// truncated files and a decoder that does not load fall back to jpeg-js, whose pixels and refusals
// are byte-identical to the pre-WASM route.
import { readFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import jpeg from 'jpeg-js';
import encodeJpegWasm, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import { afterEach, beforeAll, describe, expect, it, vi, afterAll, beforeEach } from 'vitest';
import {
  SPACES,
  buildIccProfile,
  GREY_GAMMA_22,
  buildGreyIccProfile,
  linearToSrgb,
  srgbToSpace,
} from '../bench/compat/colour';
import { exifOrientationSegment, iccSegment, insertJpegSegments } from '../bench/compat/writers';
import { JPEG_DECODER_IDENTITY, decodeSource, COLOUR_WASM_SHA256 } from './decode';
import { decodeJpegRgba } from './jpegDecodeRgba';
import { loadJpegTurboAddon } from './jpegTurboNative';
import {
  JPEG_WASM_PACKAGE,
  activeJpegDecoder,
  decodeJpegRgbaFast,
  jpegDecodeBackends,
  type JpegDecoderBackend,
  jpegWasmErrorDrops,
  jpegWasmHeapBytes,
  JPEG_WASM_RESET_PIXELS,
  jpegWasmFrames,
  setJpegWasmLargeFrameView,
  setJpegWasmResetPixels,
} from './jpegWasmDecode';
import { productImage, ssimLuma } from '../bench/jpegEncode/measure';
import { inspectSource } from '../graphicsPack/decode';
import { encodeOutput, jpegEncoderFor, jpegSamplingFactors, redecode } from './exportImage';
import {
  instantiateJpegWasm,
  JPEG_WASM_ENCODER_NAME,
  JPEG_WASM_URL,
  jpegEncoderSetting,
  jpegWasmMode,
  loadJpegWasmEncoder,
} from './jpegWasmEncoder';
import { createHash } from 'node:crypto';
import { COLOUR_WASM_URL, loadColourWasm } from './colourWasm';

const require = createRequire(import.meta.url);
const W = 96, H = 64;
const BACKENDS: readonly JpegDecoderBackend[] = ['wasm', 'js'];

/** Smooth gradients plus hard edges, so both IDCT rounding and chroma upsampling show up in the delta. */
function scene(width = W, height = H): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4, edge = (x >> 4) % 2 === (y >> 4) % 2;
      out[i] = (x * 255 / width) | 0; out[i + 1] = edge ? 220 : 40; out[i + 2] = (y * 255 / height) | 0; out[i + 3] = 255;
    }
  }
  return out;
}

type Encoded = Record<'baseline420' | 'baseline444' | 'progressive' | 'grey' | 'white444' | 'white420', Uint8Array>;
let encoded = null as Encoded | null;
const src = () => encoded!;

beforeAll(async () => {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const encode = async (rgba: Uint8Array, options: Record<string, unknown>) => {
    const image = { width: W, height: H, data: new Uint8ClampedArray(rgba), colorSpace: 'srgb' } as unknown as ImageData;
    return new Uint8Array(await encodeJpegWasm(image, { quality: 90, auto_subsample: false, ...options }));
  };
  const baseline = { progressive: false };
  const white = new Uint8Array(W * H * 4).fill(255);
  encoded = {
    baseline420: await encode(scene(), { ...baseline, chroma_subsample: 2 }),
    baseline444: await encode(scene(), { ...baseline, chroma_subsample: 1 }),
    progressive: await encode(scene(), { progressive: true, chroma_subsample: 2 }),
    grey: await encode(scene(), { ...baseline, color_space: 1 }),
    white444: await encode(white, { ...baseline, chroma_subsample: 1 }),
    white420: await encode(white, { ...baseline, chroma_subsample: 2 }),
  };
});

function withDecoder<T>(backend: JpegDecoderBackend, run: () => T): T {
  process.env.GIMPSHOP_JPEG_DECODER = backend;
  return run();
}

function delta(a: Uint8Array, b: Uint8Array): { max: number; mean: number; changed: number } {
  let max = 0, sum = 0, changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    let pixel = false;
    for (let c = 0; c < 4; c += 1) { const d = Math.abs(a[i + c]! - b[i + c]!); max = Math.max(max, d); sum += d; if (d) pixel = true; }
    if (pixel) changed += 1;
  }
  return { max, mean: sum / a.length, changed: changed / (a.length / 4) };
}

const previous = process.env.GIMPSHOP_JPEG_DECODER;
afterEach(() => { if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER; else process.env.GIMPSHOP_JPEG_DECODER = previous; });

describe('decodeJpegRgbaFast', () => {
  it('names the installed decoder version in the decode cache identity', () => {
    const version = (JSON.parse(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/package.json'), 'utf8')) as { version: string }).version;
    expect(JPEG_DECODER_IDENTITY).toContain(JPEG_WASM_PACKAGE + '@' + version);
  });

  it('decodes with the WASM decoder by default unless the libjpeg-turbo add-on is built; =wasm and =js force a backend', () => {
    delete process.env.GIMPSHOP_JPEG_DECODER;
    const fallback = loadJpegTurboAddon() ? 'native' : 'wasm';
    expect(activeJpegDecoder()).toBe(fallback);
    for (const backend of BACKENDS) expect(withDecoder(backend, activeJpegDecoder)).toBe(backend);
    expect(withDecoder('turbo' as JpegDecoderBackend, activeJpegDecoder)).toBe(fallback);
  });

  it.each(BACKENDS)('%s decodes 4:2:0, 4:4:4, progressive and grey within the IDCT delta of jpeg-js, alpha 255', backend => {
    for (const name of ['baseline420', 'baseline444', 'progressive', 'grey'] as const) {
      const bytes = src()[name];
      const before = jpegDecodeBackends[backend];
      const got = withDecoder(backend, () => decodeJpegRgbaFast(bytes));
      expect(jpegDecodeBackends[backend], name).toBe(before + 1);
      expect(got.backend).toBe(backend);
      const reference = decodeJpegRgba(bytes);
      expect([got.width, got.height], name).toEqual([W, H]);
      expect(got.data.byteLength).toBe(got.data.buffer.byteLength);
      const d = delta(got.data, reference.data);
      console.log('[jpegWasmDecode delta]', backend, name, JSON.stringify(d));
      // 4:4:4 and grey differ by IDCT rounding only. Subsampled chroma is upsampled with libjpeg's triangle filter where
      // jpeg-js replicates, so colour edges move further.
      const subsampled = name === 'baseline420' || name === 'progressive';
      if (backend === 'js') expect(d.max).toBe(0);
      else if (subsampled) { expect(d.max, name + ' ' + JSON.stringify(d)).toBeLessThanOrEqual(64); expect(d.mean).toBeLessThanOrEqual(6); }
      else expect(d.max, name + ' ' + JSON.stringify(d)).toBeLessThanOrEqual(4);
      for (let i = 3; i < got.data.length; i += 4) if (got.data[i] !== 255) throw new Error(name + ' alpha ' + got.data[i]);
      if (name === 'grey') for (let i = 0; i < got.data.length; i += 4) if (got.data[i] !== got.data[i + 1] || got.data[i] !== got.data[i + 2]) throw new Error('grey not neutral');
    }
  });

  it.each(BACKENDS)('%s keeps a pure-white backdrop at exactly 255 (accurate IDCT, not the fast one)', backend => {
    for (const name of ['white444', 'white420'] as const) {
      const got = withDecoder(backend, () => decodeJpegRgbaFast(src()[name]));
      expect(got.backend).toBe(backend);
      expect(got.data.every(v => v === 255), name).toBe(true);
    }
  });

  it.each(BACKENDS)('%s neither rotates nor colour-manages: EXIF 6 and Adobe RGB tags change nothing', backend => {
    const plain = src().baseline420;
    const tagged = insertJpegSegments(plain, [exifOrientationSegment(6), iccSegment(buildIccProfile(SPACES['adobe-rgb-1998']))]);
    const a = withDecoder(backend, () => decodeJpegRgbaFast(plain));
    const b = withDecoder(backend, () => decodeJpegRgbaFast(tagged));
    expect([b.width, b.height]).toEqual([W, H]);
    expect(Buffer.from(b.data).equals(Buffer.from(a.data))).toBe(true);
  });

  it('throws on invalid data with every backend', () => {
    const broken = src().baseline420.subarray(0, 40);
    for (const backend of BACKENDS) expect(() => withDecoder(backend, () => decodeJpegRgbaFast(broken)), backend).toThrow();
  });

  it('hands a truncated file (which libjpeg would grey-fill) to jpeg-js, so it is refused exactly as before', () => {
    const full = src().baseline444;
    for (const cut of [full.subarray(0, Math.floor(full.length * 0.6)), full.subarray(0, full.length - 2)]) {
      const fallbacks = jpegDecodeBackends.wasmFallbacks;
      process.env.GIMPSHOP_JPEG_DECODER = 'wasm';
      expect(() => decodeJpegRgbaFast(cut)).toThrow();
      expect(jpegDecodeBackends.wasmFallbacks).toBe(fallbacks + 1);
      const reference = withDecoder('js', () => decodeSource(cut));
      for (const backend of [undefined, 'wasm'] as const) {
        if (backend) process.env.GIMPSHOP_JPEG_DECODER = backend; else delete process.env.GIMPSHOP_JPEG_DECODER;
        expect(decodeSource(cut), backend ?? 'default').toEqual(reference);
      }
      expect(reference.ok).toBe(false);
    }
  });
});

describe('decodeSource through the fast decoder', () => {
  it('decodes JPEG sources with the WASM decoder (the default without the add-on), then orients them', () => {
    process.env.GIMPSHOP_JPEG_DECODER = 'wasm';
    const before = jpegDecodeBackends.wasm;
    const result = decodeSource(insertJpegSegments(src().baseline420, [exifOrientationSegment(6)]));
    expect(jpegDecodeBackends.wasm).toBe(before + 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([result.source.width, result.source.height, result.source.orientation]).toEqual([H, W, 6]);
  });

  it.each(BACKENDS)('%s: decodeSource pixels stay within the IDCT delta of the jpeg-js route (Adobe RGB converted after)', backend => {
    const bytes = insertJpegSegments(src().baseline444, [iccSegment(buildIccProfile(SPACES['adobe-rgb-1998']))]);
    const reference = withDecoder('js', () => decodeSource(bytes));
    const got = withDecoder(backend, () => decodeSource(bytes));
    expect(got.ok && reference.ok).toBe(true);
    if (!got.ok || !reference.ok) return;
    expect(got.source.colorProfile).toBe(reference.source.colorProfile);
    const d = delta(got.source.rgba, reference.source.rgba);
    console.log('[jpegWasmDecode delta]', backend, 'adobe-rgb 4:4:4 after ICC', JSON.stringify(d));
    if (backend === 'js') expect(d.max).toBe(0);
    else { expect(d.max).toBeLessThanOrEqual(24); expect(d.mean).toBeLessThanOrEqual(2); }
  });

  it('keeps the precision, size and corrupt-data refusals', () => {
    const sof = (bytes: Uint8Array) => { for (let i = 2; i < bytes.length - 1; i += 1) if (bytes[i] === 0xff && bytes[i + 1] === 0xc0) return i; throw new Error('no SOF0'); };
    const twelveBit = src().baseline420.slice(); twelveBit[sof(twelveBit) + 4] = 12;
    const huge = src().baseline420.slice(); const at = sof(huge);
    huge.set([0x27, 0x10, 0x27, 0x10], at + 5); // 10000 x 10000
    for (const backend of BACKENDS) {
      expect(withDecoder(backend, () => decodeSource(twelveBit))).toEqual({ ok: false, reason: 'jpeg-precision-unsupported: 12-bit samples' });
      expect(withDecoder(backend, () => decodeSource(huge))).toEqual({ ok: false, reason: 'too-large' });
      const truncated = jpeg.encode({ width: W, height: H, data: Buffer.from(scene()) }, 90).data.subarray(0, 200);
      const result = withDecoder(backend, () => decodeSource(new Uint8Array(truncated)));
      expect(result.ok, backend).toBe(false);
    }
  });
});

describe('the WASM decoder does not load', () => {
  it('decodeSource falls back to jpeg-js, byte-identical to the pre-WASM route', async () => {
    // Make require('@jsquash/jpeg/codec/dec/mozjpeg_dec.js') throw (a missing or broken install), then load a fresh copy
    // of the decoder module so its cached instance is empty.
    const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
    const original = loader._load;
    loader._load = function (request: string, ...rest: unknown[]) {
      if (request.startsWith(JPEG_WASM_PACKAGE + '/codec/dec/')) throw Object.assign(new Error('Cannot find module ' + request), { code: 'MODULE_NOT_FOUND' });
      return original.call(this, request, ...rest);
    };
    vi.resetModules();
    try {
      const fresh = await import('./jpegWasmDecode');
      const { decodeSource: freshDecodeSource } = await import('./decode');
      const bytes = insertJpegSegments(src().baseline420, [exifOrientationSegment(6)]);
      process.env.GIMPSHOP_JPEG_DECODER = 'wasm';
      expect(fresh.activeJpegDecoder()).toBe('js');
      const before = { ...fresh.jpegDecodeBackends };
      const got = freshDecodeSource(bytes);
      expect(fresh.jpegDecodeBackends).toEqual({ ...before, js: before.js + 1 });
      const reference = withDecoder('js', () => decodeSource(bytes));
      expect(got.ok && reference.ok).toBe(true);
      if (!got.ok || !reference.ok) return;
      expect([got.source.width, got.source.height, got.source.orientation]).toEqual([H, W, 6]);
      expect(Buffer.from(got.source.rgba).equals(Buffer.from(reference.source.rgba))).toBe(true);
    } finally {
      loader._load = original;
      vi.resetModules();
    }
  });
});

describe('jpegWasmDecode.errorReset', () => {
  // A fatal libjpeg error (error_exit, e.g. a bogus Huffman table) throws out of the mozjpeg WASM glue and leaves that
  // instance's stack/decoder state behind. Kept, the instance degrades: after ~70 such files a valid decode never returned,
  // after 80 in a row valid files silently fell back to jpeg-js with different pixels. The instance is now dropped after
  // any throw. These cases check the refusal is unchanged, valid pixels stay identical, and the heap stays bounded.
  // Synthetic JPEG bytes only (made with the package's own encoder); no photos.

  const require = createRequire(import.meta.url);
  const W = 96, H = 64;
  const previous = process.env.GIMPSHOP_JPEG_DECODER;
  let good = new Uint8Array(0);

  beforeAll(async () => {
    await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < rgba.length; i += 4) { rgba[i] = i % 251; rgba[i + 1] = (i >> 3) % 253; rgba[i + 2] = 128; rgba[i + 3] = 255; }
    good = new Uint8Array(await encodeJpegWasm({ width: W, height: H, data: rgba, colorSpace: 'srgb' } as unknown as ImageData, { quality: 90, progressive: false }));
    // The WASM instance is what is tested, so the libjpeg-turbo add-on is skipped even when built.
    process.env.GIMPSHOP_JPEG_DECODER = 'wasm';
  });

  afterAll(() => {
    if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER;
    else process.env.GIMPSHOP_JPEG_DECODER = previous;
  });

  /** A copy whose first DHT claims more than 256 codes: libjpeg's JERR_BAD_HUFF_TABLE, an error_exit (not a warning). */
  function bogusHuffman(bytes: Uint8Array): Uint8Array {
    const out = bytes.slice();
    for (let at = 2; at < out.length - 1; at++) if (out[at] === 0xff && out[at + 1] === 0xc4) { out.fill(0xff, at + 5, at + 5 + 16); return out; }
    throw new Error('no DHT');
  }

  it('80 error_exit files in a row: each is still refused, then a valid file decodes on WASM with the same pixels and heap', () => {
    const before = decodeJpegRgbaFast(good);
    expect(before.backend).toBe('wasm');
    const heap0 = jpegWasmHeapBytes();
    const bad = bogusHuffman(good);
    const drops0 = jpegWasmErrorDrops.dropped, fallbacks0 = jpegDecodeBackends.wasmFallbacks;
    const N = 80;
    let threw = 0;
    for (let n = 0; n < N; n++) { try { decodeJpegRgbaFast(bad); } catch { threw++; } }
    const after = decodeJpegRgbaFast(good);
    expect(threw).toBe(N);
    expect({ backend: after.backend, samePixels: Buffer.from(after.data).equals(Buffer.from(before.data)) }).toEqual({ backend: 'wasm', samePixels: true });
    expect(jpegDecodeBackends.wasmFallbacks - fallbacks0).toBe(N);
    expect(jpegWasmErrorDrops.dropped - drops0).toBe(N);
    expect(jpegWasmHeapBytes()).toBe(heap0);
  });

  it('100 error_exit files interleaved with valid ones: every valid decode stays on WASM with identical pixels', () => {
    const ref = decodeJpegRgbaFast(good);
    expect(ref.backend).toBe('wasm');
    const bad = bogusHuffman(good);
    const states = new Set<string>();
    for (let n = 1; n <= 100; n++) {
      expect(() => decodeJpegRgbaFast(bad)).toThrow();
      const after = decodeJpegRgbaFast(good);
      states.add(after.backend + (Buffer.from(after.data).equals(Buffer.from(ref.data)) ? ':same' : ':DIFF'));
    }
    expect([...states]).toEqual(['wasm:same']);
  });
});

describe('jpegWasmDecode.into', () => {
// Every WASM decode makes exactly one full-size copy of the pixels: the glue's own copy out of the WASM heap, which is
// returned as the output buffer. No second copy at any size (above or below the instance reset threshold), for baseline,
// progressive and grey files, and the bytes equal the copy-every-frame path (main's behaviour before this change).

const require = createRequire(import.meta.url);
const SIZES = [[48, 32], [96, 64], [160, 120], [257, 131]] as const;

function scene(width: number, height: number, seed: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let s = seed;
  for (let i = 0; i < out.length; i += 4) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const x = (i / 4) % width, y = Math.floor(i / 4 / width);
    out[i] = (x * 255) / width + ((s >>> 28) - 8); out[i + 1] = (x >> 3) % 2 === (y >> 3) % 2 ? 210 : 30; out[i + 2] = (y * 255) / height; out[i + 3] = 255;
  }
  return out;
}

interface Case { name: string; width: number; height: number; bytes: Uint8Array }
let cases = [] as Case[];
const previous = process.env.GIMPSHOP_JPEG_DECODER;

beforeAll(async () => {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const encode = async (width: number, height: number, seed: number, options: Record<string, unknown>) =>
    new Uint8Array(await encodeJpegWasm({ width, height, data: scene(width, height, seed), colorSpace: 'srgb' } as unknown as ImageData, { quality: 88, auto_subsample: false, ...options }));
  cases = [];
  for (const [width, height] of SIZES) cases.push({ name: `baseline ${width}x${height}`, width, height, bytes: await encode(width, height, width, { progressive: false, chroma_subsample: 2 }) });
  cases.push({ name: 'progressive', width: 96, height: 64, bytes: await encode(96, 64, 5, { progressive: true, chroma_subsample: 2 }) });
  cases.push({ name: 'grey', width: 96, height: 64, bytes: await encode(96, 64, 6, { progressive: false, color_space: 1 }) });
  delete process.env.GIMPSHOP_JPEG_DECODER;
});

// The WASM frame path is what is measured, so the libjpeg-turbo add-on (jpegTurboNative.ts) is skipped even when built.
beforeEach(() => { process.env.GIMPSHOP_JPEG_DECODER = 'wasm'; });

afterEach(() => {
  vi.restoreAllMocks();
  setJpegWasmResetPixels(JPEG_WASM_RESET_PIXELS);
  setJpegWasmLargeFrameView(true);
  if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER;
  else process.env.GIMPSHOP_JPEG_DECODER = previous;
});

/** Decodes and counts our own full-size copies: `Uint8Array.prototype.set` calls carrying a whole frame. */
function decodeCounting(c: Case) {
  const frameBytes = c.width * c.height * 4;
  const set = vi.spyOn(Uint8Array.prototype, 'set');
  const before = { ...jpegWasmFrames };
  const out = decodeJpegRgbaFast(c.bytes);
  const fullSizeSets = set.mock.calls.filter(([source]) => (source as ArrayLike<number>).length >= frameBytes).length;
  set.mockRestore();
  expect(out.backend).toBe('wasm');
  return { out, fullSizeSets, copied: jpegWasmFrames.copied - before.copied, views: jpegWasmFrames.views - before.views };
}

describe('one full-size pixel copy per WASM decode', () => {
  it.each([
    ['under the reset threshold (default 24 MP)', JPEG_WASM_RESET_PIXELS],
    ['above the reset threshold', 1],
  ])('%s: the glue copy is the output, never copied again, bytes equal the copy path', (_label, threshold) => {
    for (const c of cases) {
      setJpegWasmResetPixels(threshold);
      setJpegWasmLargeFrameView(false);
      const reference = decodeCounting(c);
      expect(reference.copied, `${c.name} copy path`).toBe(1);
      expect(reference.fullSizeSets, `${c.name} copy path spy`).toBe(1);

      setJpegWasmLargeFrameView(true);
      const got = decodeCounting(c);
      // The glue's copy out of the heap is the one copy; ours would be the second.
      expect(got.fullSizeSets, `${c.name}: full-size copies after the glue's`).toBe(0);
      expect(got.copied, c.name).toBe(0);
      expect(got.views, c.name).toBe(1);

      expect(got.out.width).toBe(c.width);
      expect(got.out.height).toBe(c.height);
      expect(got.out.data).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(got.out.data).equals(Buffer.from(reference.out.data)), c.name).toBe(true);
      // releaseReplacedRaster detaches only whole private ArrayBuffers.
      expect(got.out.data.buffer).toBeInstanceOf(ArrayBuffer);
      expect(got.out.data.byteOffset).toBe(0);
      expect(got.out.data.byteLength).toBe(got.out.data.buffer.byteLength);
    }
  });

  it('frames kept from a reused instance stay intact across later decodes', () => {
    const kept = cases.map((c) => ({ c, out: decodeCounting(c).out }));
    const snapshots = kept.map(({ out }) => Buffer.from(out.data));
    for (const c of [...cases].reverse()) decodeCounting(c);
    kept.forEach(({ c, out }, i) => expect(Buffer.from(out.data).equals(snapshots[i]!), c.name).toBe(true));
    const buffers = new Set(kept.map(({ out }) => out.data.buffer));
    expect(buffers.size).toBe(kept.length);
  });
});
});

describe('jpegWasmEncoder', () => {
  /** Component ids from the frame header and from every scan header. */
  function componentIds(bytes: Uint8Array): { frame: number[]; scans: number[][] } {
    const frame: number[] = [], scans: number[][] = [];
    for (let offset = 2; offset + 4 < bytes.length;) {
      if (bytes[offset] !== 0xff) { offset++; continue; }
      const marker = bytes[offset + 1]!;
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      if (marker === 0xd9) break;
      const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
      if (marker === 0xc0 || marker === 0xc2) for (let i = 0; i < bytes[offset + 9]!; i++) frame.push(bytes[offset + 10 + i * 3]!);
      if (marker === 0xda) scans.push(Array.from({ length: bytes[offset + 4]! }, (_, i) => bytes[offset + 5 + i * 2]!));
      offset += 2 + length;
    }
    return { frame, scans };
  }

  /** Marker bytes of every frame header (SOFn) in order; 0xc0 is baseline, 0xc2 progressive. */
  function frameMarkers(bytes: Uint8Array): number[] {
    const markers: number[] = [];
    for (let offset = 2; offset + 4 < bytes.length;) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1]!;
      if (marker === 0xda) break;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) markers.push(marker);
      offset += 2 + ((bytes[offset + 2]! << 8) | bytes[offset + 3]!);
    }
    return markers;
  }

  describe('jpeg-wasm encoder', () => {
    const width = 256, height = 192;
    const pixels = productImage(width, height, 7);

    it('loads the committed, sha-pinned wasm and writes baseline 4:4:4 JPEG through encodeOutput', () => {
      const wasm = loadJpegWasmEncoder();
      expect(wasm).not.toBeNull();
      const image = encodeOutput(pixels, width, height, 'jpeg', 95, wasm);
      expect(image.encoder).toEqual({ name: JPEG_WASM_ENCODER_NAME, quality: 95, subsampling: '4:4:4' });
      expect(Array.from(image.bytes.subarray(0, 2))).toEqual([0xff, 0xd8]);
      expect(jpegSamplingFactors(image.bytes)).toEqual([0x11, 0x11, 0x11]);
      expect(frameMarkers(image.bytes)).toEqual([0xc0]);
      // JFIF component ids 1, 2, 3 (jpeg-encoder writes 0, 1, 2; the wasm renumbers), accepted by the repo's inspector.
      // One interleaved baseline scan: the only layout the repo's JPEG inspector accepts (optimised Huffman tables would
      // make jpeg-encoder write one scan per component, which inspectSource refuses as jpeg-invalid-scan).
      expect(componentIds(image.bytes)).toEqual({ frame: [1, 2, 3], scans: [[1, 2, 3]] });
      expect(inspectSource(Buffer.from(image.bytes))).toMatchObject({ format: 'jpeg', width, height });
      const progressive = wasm!.encodeRgba8(pixels, width, height, jpegWasmMode(95, { progressive: true }))!;
      const scans = componentIds(progressive);
      expect(scans.frame).toEqual([1, 2, 3]);
      expect(scans.scans.length).toBeGreaterThan(1);
      expect(scans.scans.flat().every(id => id >= 1 && id <= 3)).toBe(true);
      // Low qualities too: jpeg-encoder defaults to 4:2:0 below q90 unless told otherwise.
      for (const quality of [40, 74, 89]) {
        expect(jpegSamplingFactors(encodeOutput(pixels, width, height, 'jpeg', quality, wasm).bytes)).toEqual([0x11, 0x11, 0x11]);
      }
      const back = redecode(image);
      expect([back.width, back.height]).toEqual([width, height]);
    });

    it('refuses a binary whose sha256 does not match the pin', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(loadJpegWasmEncoder(JPEG_WASM_URL, '0'.repeat(64))).toBeNull();
      expect(error).toHaveBeenCalledWith(expect.stringContaining('does not match the pinned'));
      error.mockRestore();
    });

    it('is deterministic: the same input gives the same bytes twice (fresh instance too)', () => {
      const wasm = loadJpegWasmEncoder()!;
      const first = encodeOutput(pixels, width, height, 'jpeg', 92, wasm).bytes;
      expect(encodeOutput(pixels, width, height, 'jpeg', 92, wasm).bytes).toEqual(first);
      const fresh = instantiateJpegWasm(new Uint8Array(readFileSync(JPEG_WASM_URL)));
      expect(fresh.encodeRgba8(pixels, width, height, jpegWasmMode(92))).toEqual(first);
    });

    it('follows GIMPSHOP_JPEG_ENCODER and falls back to jpeg-js when the wasm does not load', () => {
      expect(jpegEncoderSetting({})).toBe('wasm');
      expect(jpegEncoderSetting({ GIMPSHOP_JPEG_ENCODER: 'wasm' })).toBe('wasm');
      expect(jpegEncoderSetting({ GIMPSHOP_JPEG_ENCODER: 'JS' })).toBe('js');
      expect(jpegEncoderFor({ GIMPSHOP_JPEG_ENCODER: 'js' })).toBeNull();
      expect(jpegEncoderFor({}, () => null)).toBeNull();
      expect(jpegEncoderFor({})).not.toBeNull();
      // Default route (no argument) is the wasm; a null encoder writes jpeg-js, still 4:4:4.
      expect(encodeOutput(pixels, width, height, 'jpeg', 95).encoder.name).toBe(JPEG_WASM_ENCODER_NAME);
      const js = encodeOutput(pixels, width, height, 'jpeg', 95, null);
      expect(js.encoder).toEqual({ name: 'jpeg-js', quality: 95, subsampling: '4:4:4' });
      expect(jpegSamplingFactors(js.bytes)).toEqual([0x11, 0x11, 0x11]);
      // A wasm that fails one encode also falls back for that call.
      const failing = { encodeRgba8: () => null };
      expect(encodeOutput(pixels, width, height, 'jpeg', 95, failing).encoder.name).toBe('jpeg-js');
    });

    it('round-trips at least as faithfully as jpeg-js at the same quality, in about the same bytes', () => {
      const wasm = loadJpegWasmEncoder()!;
      for (const quality of [95, 74]) {
        const viaWasm = encodeOutput(pixels, width, height, 'jpeg', quality, wasm);
        const viaJs = encodeOutput(pixels, width, height, 'jpeg', quality, null);
        const ssimWasm = ssimLuma(pixels, redecode(viaWasm).rgba, width, height);
        const ssimJs = ssimLuma(pixels, redecode(viaJs).rgba, width, height);
        expect(ssimWasm).toBeGreaterThanOrEqual(ssimJs - 1e-4);
        expect(ssimWasm).toBeGreaterThan(quality === 95 ? 0.99 : 0.93);
        expect(viaWasm.bytes.length).toBeLessThan(viaJs.bytes.length * 1.02);
      }
    });

    it('keeps an exact-255 flat background exact after the round trip', () => {
      const white = new Uint8Array(64 * 64 * 4).fill(255);
      const back = redecode(encodeOutput(white, 64, 64, 'jpeg', 95, loadJpegWasmEncoder()));
      expect(back.rgba.every(v => v === 255)).toBe(true);
    });
  });
});

describe('colourWasm', () => {
  const to8 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);

  afterEach(() => { vi.restoreAllMocks(); });

  describe('colour WASM loader', () => {
    it('loads the committed binary under its pinned sha256, once per process', () => {
      expect(createHash('sha256').update(readFileSync(COLOUR_WASM_URL)).digest('hex')).toBe(COLOUR_WASM_SHA256);
      const wasm = loadColourWasm(COLOUR_WASM_SHA256);
      expect(wasm).not.toBeNull();
      expect(loadColourWasm(COLOUR_WASM_SHA256)).toBe(wasm);
    });

    it('refuses a binary whose sha256 does not match, and a missing one, with one stderr line each', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(loadColourWasm('0'.repeat(64))).toBeNull();
      expect(loadColourWasm('0'.repeat(64))).toBeNull();
      expect(loadColourWasm(COLOUR_WASM_SHA256, new URL('./missing-colour.wasm', COLOUR_WASM_URL))).toBeNull();
      expect(error).toHaveBeenCalledTimes(2);
      expect(String(error.mock.calls[0]![0])).toMatch(/does not match the pinned 0{64}/);
    });
  });

  describe('colour WASM operations', () => {
    const wasm = loadColourWasm(COLOUR_WASM_SHA256)!;

    it('converts a matrix profile to sRGB in place and leaves straight alpha untouched', () => {
      const colours = [[0.8, 0.2, 0.1], [0.1, 0.7, 0.3], [0.5, 0.5, 0.5], [1, 1, 1]] as const;
      const alphas = [255, 128, 1, 0];
      const rgba = new Uint8Array(colours.flatMap((c, i) => [...srgbToSpace(c, SPACES['adobe-rgb-1998']).map(to8), alphas[i]!]));
      expect(wasm.transformRgba8(buildIccProfile(SPACES['adobe-rgb-1998']), rgba)).toBe(true);
      colours.forEach((c, i) => {
        for (let ch = 0; ch < 3; ch += 1) expect(Math.abs(rgba[i * 4 + ch]! - to8(c[ch]!))).toBeLessThanOrEqual(2);
        expect(rgba[i * 4 + 3]).toBe(alphas[i]);
      });
    });

    it('converts grey pixels through a grey profile to equal sRGB channels', () => {
      const greys = [0, 40, 128, 200, 255];
      const rgba = new Uint8Array(greys.flatMap(g => [g, g, g, 255]));
      expect(wasm.transformRgba8(buildGreyIccProfile(GREY_GAMMA_22, 'Grey 2.2'), rgba)).toBe(true);
      greys.forEach((g, i) => {
        const want = to8(linearToSrgb((g / 255) ** GREY_GAMMA_22));
        expect(Math.abs(rgba[i * 4]! - want)).toBeLessThanOrEqual(1);
        expect([rgba[i * 4 + 1], rgba[i * 4 + 2]]).toEqual([rgba[i * 4], rgba[i * 4]]);
      });
    });

    it('crosses its 65,536-pixel chunk boundary without a seam', () => {
      const pixels = 65_536 * 2 + 17;
      const rgba = new Uint8Array(pixels * 4).fill(180);
      expect(wasm.transformRgba8(buildIccProfile(SPACES['display-p3']), rgba)).toBe(true);
      const first = Array.from(rgba.subarray(0, 4));
      for (const at of [65_535, 65_536, 131_072, pixels - 1]) expect(Array.from(rgba.subarray(at * 4, at * 4 + 4))).toEqual(first);
    });

    it('refuses what it cannot convert and leaves the pixels unchanged', () => {
      const rgba = new Uint8Array([10, 20, 30, 255]);
      expect(wasm.transformRgba8(new Uint8Array(200), rgba)).toBe(false);
      expect(Array.from(rgba)).toEqual([10, 20, 30, 255]);
      expect(wasm.decodeWebp(new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3]))).toBeNull();
      // A CMYK decode needs a CMYK profile.
      expect(wasm.decodeCmykJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), buildIccProfile(SPACES.srgb))).toBeNull();
    });
  });
});
