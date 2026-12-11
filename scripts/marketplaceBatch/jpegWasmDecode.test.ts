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
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SPACES, buildIccProfile } from '../bench/compat/colour';
import { exifOrientationSegment, iccSegment, insertJpegSegments } from '../bench/compat/writers';
import { JPEG_DECODER_IDENTITY, decodeSource } from './decode';
import { decodeJpegRgba } from './jpegDecodeRgba';
import { loadJpegTurboAddon } from './jpegTurboNative';
import { JPEG_WASM_PACKAGE, activeJpegDecoder, decodeJpegRgbaFast, jpegDecodeBackends, type JpegDecoderBackend } from './jpegWasmDecode';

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
