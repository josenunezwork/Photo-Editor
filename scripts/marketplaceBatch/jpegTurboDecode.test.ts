// The fast JPEG decode behind decodeSource: every backend picked by GIMPSHOP_JPEG_DECODER decodes synthetic baseline,
// progressive, 4:4:4 and grey JPEGs within the IDCT delta of jpeg-js, never applies EXIF orientation or an embedded
// ICC profile itself, and decodeSource keeps its refusals, orientation and colour handling around it.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import jpeg from 'jpeg-js';
import encodeProgressive, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import Module from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SPACES, buildIccProfile } from '../bench/compat/colour';
import { exifOrientationSegment, iccSegment, insertJpegSegments } from '../bench/compat/writers';
import { JPEG_DECODER_IDENTITY, decodeSource } from './decode';
import { decodeJpegRgba } from './jpegDecodeRgba';
import { JPEG_TURBO_PACKAGE, JPEG_WASM_PACKAGE, activeJpegDecoder, decodeJpegRgbaFast, jpegDecodeBackends, type JpegDecoderBackend } from './jpegTurboDecode';

const require = createRequire(import.meta.url);
const turbo = require('@julusian/jpeg-turbo') as {
  FORMAT_RGBA: number; FORMAT_GRAY: number; SAMP_444: number; SAMP_420: number; SAMP_GRAY: number;
  compressSync(raw: Buffer, options: { format: number; width: number; height: number; quality: number; subsampling: number }): Buffer;
};

const W = 96, H = 64;
const BACKENDS: readonly JpegDecoderBackend[] = ['turbo', 'wasm', 'js'];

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

const baseline420 = () => new Uint8Array(turbo.compressSync(Buffer.from(scene()), { format: turbo.FORMAT_RGBA, width: W, height: H, quality: 90, subsampling: turbo.SAMP_420 }));
const baseline444 = () => new Uint8Array(turbo.compressSync(Buffer.from(scene()), { format: turbo.FORMAT_RGBA, width: W, height: H, quality: 90, subsampling: turbo.SAMP_444 }));
function grey(): Uint8Array {
  const rgba = scene(), g = Buffer.alloc(W * H);
  for (let p = 0; p < W * H; p += 1) g[p] = rgba[p * 4]!;
  return new Uint8Array(turbo.compressSync(g, { format: turbo.FORMAT_GRAY, width: W, height: H, quality: 90, subsampling: turbo.SAMP_GRAY }));
}
async function progressive(): Promise<Uint8Array> {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const image = { width: W, height: H, data: new Uint8ClampedArray(scene()), colorSpace: 'srgb' } as unknown as ImageData;
  return new Uint8Array(await encodeProgressive(image, { quality: 90, progressive: true }));
}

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
  it('names the installed decoder versions in the decode cache identity', () => {
    for (const name of [JPEG_TURBO_PACKAGE, JPEG_WASM_PACKAGE]) {
      const version = (JSON.parse(readFileSync(require.resolve(name + '/package.json'), 'utf8')) as { version: string }).version;
      expect(JPEG_DECODER_IDENTITY).toContain(name + '@' + version);
    }
  });

  it('the setting picks each backend, and an unknown value means turbo', () => {
    for (const backend of BACKENDS) expect(withDecoder(backend, activeJpegDecoder)).toBe(backend);
    expect(withDecoder('nonsense' as JpegDecoderBackend, activeJpegDecoder)).toBe('turbo');
  });

  it.each(BACKENDS)('%s decodes 4:2:0, 4:4:4, progressive and grey within the IDCT delta of jpeg-js, alpha 255', async backend => {
    const sources = { baseline420: baseline420(), baseline444: baseline444(), progressive: await progressive(), grey: grey() };
    for (const [name, bytes] of Object.entries(sources)) {
      const before = jpegDecodeBackends[backend];
      const got = withDecoder(backend, () => decodeJpegRgbaFast(bytes));
      expect(jpegDecodeBackends[backend], name).toBe(before + 1);
      expect(got.backend).toBe(backend);
      const reference = decodeJpegRgba(bytes);
      expect([got.width, got.height], name).toEqual([W, H]);
      expect(got.data.byteLength).toBe(got.data.buffer.byteLength);
      const d = delta(got.data, reference.data);
      console.log('[jpegTurboDecode delta]', backend, name, JSON.stringify(d));
      // 4:4:4 and grey differ by IDCT rounding only. Subsampled chroma (4:2:0, and mozjpeg's progressive default) is
      // upsampled with libjpeg's triangle filter where jpeg-js replicates, so colour edges move by up to ~45 levels.
      const subsampled = name === 'baseline420' || name === 'progressive';
      if (backend === 'js') expect(d.max).toBe(0);
      else if (subsampled) { expect(d.max, name + ' ' + JSON.stringify(d)).toBeLessThanOrEqual(64); expect(d.mean).toBeLessThanOrEqual(6); }
      else expect(d.max, name + ' ' + JSON.stringify(d)).toBeLessThanOrEqual(4);
      for (let i = 3; i < got.data.length; i += 4) if (got.data[i] !== 255) throw new Error(name + ' alpha ' + got.data[i]);
      if (name === 'grey') for (let i = 0; i < got.data.length; i += 4) if (got.data[i] !== got.data[i + 1] || got.data[i] !== got.data[i + 2]) throw new Error('grey not neutral');
    }
  });

  it.each(BACKENDS)('%s neither rotates nor colour-manages: EXIF 6 and Adobe RGB tags change nothing', backend => {
    const plain = baseline420();
    const tagged = insertJpegSegments(plain, [exifOrientationSegment(6), iccSegment(buildIccProfile(SPACES['adobe-rgb-1998']))]);
    const a = withDecoder(backend, () => decodeJpegRgbaFast(plain));
    const b = withDecoder(backend, () => decodeJpegRgbaFast(tagged));
    expect([b.width, b.height]).toEqual([W, H]);
    expect(Buffer.from(b.data).equals(Buffer.from(a.data))).toBe(true);
  });

  it('throws on invalid data with every backend', () => {
    const broken = baseline420().subarray(0, 40);
    for (const backend of BACKENDS) expect(() => withDecoder(backend, () => decodeJpegRgbaFast(broken)), backend).toThrow();
  });
});

describe('decodeSource through the fast decoder', () => {
  it('decodes JPEG sources with the turbo backend by default, then orients them', () => {
    delete process.env.GIMPSHOP_JPEG_DECODER;
    const before = jpegDecodeBackends.turbo;
    const result = decodeSource(insertJpegSegments(baseline420(), [exifOrientationSegment(6)]));
    expect(jpegDecodeBackends.turbo).toBe(before + 1);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect([result.source.width, result.source.height, result.source.orientation]).toEqual([H, W, 6]);
  });

  it.each(BACKENDS)('%s: decodeSource pixels stay within the IDCT delta of the jpeg-js route (Adobe RGB converted after)', backend => {
    const bytes = insertJpegSegments(baseline444(), [iccSegment(buildIccProfile(SPACES['adobe-rgb-1998']))]);
    const reference = withDecoder('js', () => decodeSource(bytes));
    const got = withDecoder(backend, () => decodeSource(bytes));
    expect(got.ok && reference.ok).toBe(true);
    if (!got.ok || !reference.ok) return;
    expect(got.source.colorProfile).toBe(reference.source.colorProfile);
    const d = delta(got.source.rgba, reference.source.rgba);
    console.log('[jpegTurboDecode delta]', backend, 'adobe-rgb 4:4:4 after ICC', JSON.stringify(d));
    if (backend === 'js') expect(d.max).toBe(0);
    else { expect(d.max).toBeLessThanOrEqual(24); expect(d.mean).toBeLessThanOrEqual(2); }
  });

  it('keeps the precision, size and corrupt-data refusals', () => {
    const sof = (bytes: Uint8Array) => { for (let i = 2; i < bytes.length - 1; i += 1) if (bytes[i] === 0xff && bytes[i + 1] === 0xc0) return i; throw new Error('no SOF0'); };
    const twelveBit = baseline420(); twelveBit[sof(twelveBit) + 4] = 12;
    const huge = baseline420(); const at = sof(huge);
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

describe('the add-on does not load', () => {
  it('decodeSource falls back to jpeg-js, byte-identical to the pre-turbo route, for the default and for wasm-less runs', async () => {
    // Make require('@julusian/jpeg-turbo') throw (as on a platform without a prebuild, or a stale node_modules), then
    // load a fresh copy of the decoder so its cached binding is empty.
    const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
    const original = loader._load;
    loader._load = function (request: string, ...rest: unknown[]) {
      if (request === JPEG_TURBO_PACKAGE) throw Object.assign(new Error('Cannot find module ' + request), { code: 'MODULE_NOT_FOUND' });
      return original.call(this, request, ...rest);
    };
    vi.resetModules();
    try {
      const fresh = await import('./jpegTurboDecode');
      const { decodeSource: freshDecodeSource } = await import('./decode');
      const bytes = insertJpegSegments(baseline420(), [exifOrientationSegment(6)]);
      delete process.env.GIMPSHOP_JPEG_DECODER;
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
