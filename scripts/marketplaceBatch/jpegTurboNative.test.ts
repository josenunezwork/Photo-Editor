// The libjpeg-turbo add-on behind decodeJpegRgbaFast (jpegTurboNative.ts, native/jpeg-turbo-node). When it is built it
// decodes first, and its RGBA equals the mozjpeg WASM decode byte for byte on every shape it accepts (4:2:0, 4:2:2,
// 4:1:1, 4:4:4, RGB, grey, progressive, restart markers, odd sizes, pure white). Shapes where the two libraries differ
// or where today's decoders refuse the file (4:4:0, arithmetic) and truncated files throw natively and get exactly the
// WASM path's result. A missing or broken add-on means WASM. The add-on is built by build.sh into a temporary directory
// that is removed afterwards (never the checkout's .tmp/native/, which would switch that checkout's CLI to native), or
// taken from GIMPSHOP_JPEG_TURBO_TEST_ADDON when set; without clang plus libjpeg-turbo 3 (CI) the native cases are skipped
// with a logged reason. Valid high-contrast content (1 px text and checkerboards, saturated colour edges, full-range noise
// at q100), whose blocks exceed the SIMD IDCT's safe range, stays native through the C IDCT with WASM-identical bytes.
// Corrupt files: jpegTurboNative.test.ts. Synthetic pixels only.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import encodeJpegWasm, { init as initEncoder } from '@jsquash/jpeg/encode.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { decodeSource } from './decode';
import {
  jpegTurboAddonLoadError,
  loadJpegTurboAddon,
  progressiveSmoothingRefusal,
  setJpegTurboAddonPath,
} from './jpegTurboNative';
import { JPEG_WASM_PACKAGE, activeJpegDecoder, decodeJpegRgbaFast, jpegDecodeBackends } from './jpegWasmDecode';

const require = createRequire(import.meta.url);
const ADDON_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../native/jpeg-turbo-node');

/** The add-on this file tests: GIMPSHOP_JPEG_TURBO_TEST_ADDON, else a fresh build in a temporary directory (removed in afterAll). */
let addonPath = process.env.GIMPSHOP_JPEG_TURBO_TEST_ADDON ?? '';
const buildDir = addonPath ? null : mkdtempSync(join(tmpdir(), 'jpeg-turbo-test-'));

/** Builds the add-on into the temporary directory when no prebuilt one is given; returns why it is unavailable, or null. */
function ensureAddon(): string | null {
  if (buildDir) {
    addonPath = join(buildDir, 'turbo_decode.node');
    try { execFileSync(join(ADDON_DIR, 'build.sh'), [addonPath], { stdio: 'pipe' }); } catch (error) {
      return 'build.sh failed: ' + String((error as { stderr?: Buffer }).stderr ?? error).trim();
    }
  }
  setJpegTurboAddonPath(addonPath);
  return loadJpegTurboAddon() ? null : 'add-on did not load: ' + jpegTurboAddonLoadError();
}

function turboPrefix(): string | null {
  try { return execFileSync('brew', ['--prefix', 'jpeg-turbo'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}

const unavailable = ensureAddon();
const NATIVE = unavailable === null;
const cjpegPath = (() => { const prefix = turboPrefix(); return prefix && existsSync(prefix + '/bin/cjpeg') ? prefix + '/bin/cjpeg' : null; })();
if (!NATIVE) console.log('[jpegTurboNative] native cases skipped:', unavailable);
if (NATIVE && !cjpegPath) console.log('[jpegTurboNative] cjpeg shapes skipped: no cjpeg beside libjpeg-turbo');

/** Gradients, hard 8 px edges and a little deterministic noise: IDCT rounding and chroma upsampling both show. */
function scene(width: number, height: number, channels: 1 | 3 | 4): Uint8Array {
  const out = new Uint8Array(width * height * channels);
  let seed = 12345;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const i = (y * width + x) * channels, edge = ((x >> 3) + (y >> 3)) % 2 === 1;
      const rgb = [(x * 255 / width) | 0, (edge ? 230 : 30) ^ (seed & 7), (y * 255 / height) | 0];
      if (channels === 1) out[i] = (rgb[0]! + rgb[1]!) >> 1;
      else { out[i] = rgb[0]!; out[i + 1] = rgb[1]!; out[i + 2] = rgb[2]!; if (channels === 4) out[i + 3] = 255; }
    }
  }
  return out;
}

function cjpeg(args: readonly string[], width: number, height: number, grey = false, white = false): Uint8Array {
  const channels = grey ? 1 : 3;
  const pixels = white ? new Uint8Array(width * height * channels).fill(255) : scene(width, height, channels);
  const input = Buffer.concat([Buffer.from((grey ? 'P5' : 'P6') + '\n' + width + ' ' + height + '\n255\n'), Buffer.from(pixels)]);
  return new Uint8Array(execFileSync(cjpegPath!, [...args], { input, maxBuffer: 1 << 28 }));
}

/** High-contrast RGBA: blocks whose coefficients leave the SIMD IDCT's safe range in valid encoder output. */
function highContrast(kind: string, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  let seed = 4242;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      let rgb: readonly [number, number, number];
      if (kind === 'checker 1px') rgb = (x + y) % 2 ? [0, 0, 0] : [255, 255, 255];
      else if (kind === 'diagonal edge') rgb = x > y ? [0, 0, 0] : [255, 255, 255];
      else if (kind === 'colour checker 1px') rgb = (x + y) % 2 ? [255, 0, 0] : [0, 0, 255];
      else if (kind === 'colour checker 2px') rgb = ((x >> 1) + (y >> 1)) % 2 ? [0, 255, 0] : [255, 0, 255];
      else if (kind === 'noise') rgb = [seed & 255, (seed >> 8) & 255, (seed >> 16) & 255];
      else {
        // 'text Npx': strokes N px wide on an 8 px pitch with gaps, black on white, like small print.
        const n = Number(kind.slice(5, 6));
        const stroke = (x % 8) < n && ((y >> 2) % 3) !== 2 || ((y % 8) < n && (x % 16) < 11);
        rgb = stroke ? [0, 0, 0] : [255, 255, 255];
      }
      out.set([rgb[0], rgb[1], rgb[2], 255], (y * width + x) * 4);
    }
  }
  return out;
}

/** The same JPEG with the Al (point transform) of its first AC scan set to 1 and never refined: block smoothing applies. */
function unrefinedAc(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  for (let i = 2; i + 4 < out.length;) {
    if (out[i] !== 0xff) { i += 1; continue; }
    const marker = out[i + 1]!, length = (out[i + 2]! << 8) | out[i + 3]!;
    if (marker === 0xda) {
      const count = out[i + 4]!, at = i + 5 + 2 * count;
      if (out[at]! > 0) { out[at + 2] = (out[at + 2]! & 0xf0) | 1; return out; }
    }
    i += marker === 0xda ? 2 + length + 1 : 2 + length;
    if (marker === 0xda) while (i + 1 < out.length && !(out[i] === 0xff && out[i + 1] !== 0 && (out[i + 1]! < 0xd0 || out[i + 1]! > 0xd7))) i += 1;
  }
  throw new Error('no AC scan');
}

const HIGH_CONTRAST_KINDS = ['text 1px', 'text 2px', 'text 3px', 'diagonal edge', 'checker 1px', 'colour checker 1px', 'colour checker 2px', 'noise'] as const;

type Shapes = Record<string, Uint8Array>;
let shapes = {} as Shapes;
const highContrastSet = {} as Shapes;

beforeAll(async () => {
  await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
  const encode = async (width: number, height: number, options: Record<string, unknown>, white = false) => {
    const data = white ? new Uint8ClampedArray(width * height * 4).fill(255) : new Uint8ClampedArray(scene(width, height, 4));
    const image = { width, height, data, colorSpace: 'srgb' } as unknown as ImageData;
    return new Uint8Array(await encodeJpegWasm(image, { quality: 90, auto_subsample: false, progressive: false, ...options }));
  };
  shapes = {
    'moz 4:2:0': await encode(96, 64, { chroma_subsample: 2 }),
    'moz 4:4:4': await encode(96, 64, { chroma_subsample: 1 }),
    'moz progressive 4:2:0': await encode(96, 64, { progressive: true, chroma_subsample: 2 }),
    'moz grey': await encode(96, 64, { color_space: 1 }),
    'moz white 4:4:4': await encode(96, 64, { chroma_subsample: 1 }, true),
    'moz white 4:2:0': await encode(96, 64, { chroma_subsample: 2 }, true),
    'moz odd 4:2:0': await encode(97, 61, { chroma_subsample: 2 }),
  };
  for (const kind of HIGH_CONTRAST_KINDS) {
    for (const quality of [75, 90, 100]) {
      for (const chroma_subsample of [1, 2]) {
        const image = { width: 64, height: 48, data: new Uint8ClampedArray(highContrast(kind, 64, 48)), colorSpace: 'srgb' } as unknown as ImageData;
        highContrastSet[kind + ' q' + quality + ' ' + (chroma_subsample === 1 ? '4:4:4' : '4:2:0')] = new Uint8Array(
          await encodeJpegWasm(image, { quality, auto_subsample: false, progressive: false, chroma_subsample }));
      }
    }
  }
  if (cjpegPath) {
    for (const kind of HIGH_CONTRAST_KINDS) {
      const rgba = highContrast(kind, 64, 48), rgb = new Uint8Array(64 * 48 * 3);
      for (let i = 0; i < 64 * 48; i += 1) rgb.set(rgba.subarray(i * 4, i * 4 + 3), i * 3);
      const input = Buffer.concat([Buffer.from('P6\n64 48\n255\n'), Buffer.from(rgb)]);
      for (const args of [['-quality', '100', '-sample', '1x1'], ['-quality', '95', '-progressive']]) {
        highContrastSet['cjpeg ' + kind + ' ' + args.join(' ')] = new Uint8Array(execFileSync(cjpegPath, args, { input }));
      }
    }
    Object.assign(shapes, {
      'cjpeg 4:2:2': cjpeg(['-sample', '2x1'], 97, 61),
      'cjpeg 4:1:1': cjpeg(['-sample', '4x1'], 97, 61),
      'cjpeg RGB': cjpeg(['-rgb'], 40, 30),
      'cjpeg grey from grey': cjpeg([], 50, 33, true),
      'cjpeg progressive 4:2:2': cjpeg(['-progressive', '-sample', '2x1'], 97, 61),
      'cjpeg progressive 4:4:4': cjpeg(['-progressive', '-sample', '1x1'], 97, 61),
      'cjpeg progressive grey': cjpeg(['-progressive', '-grayscale'], 97, 61),
      'cjpeg restart every block': cjpeg(['-restart', '1B'], 97, 61),
      'cjpeg restart 4:2:2 every 3 blocks': cjpeg(['-restart', '3B', '-sample', '2x1'], 97, 61),
      'cjpeg progressive restart rows': cjpeg(['-progressive', '-restart', '1'], 97, 61),
      'cjpeg 1x1': cjpeg([], 1, 1),
      'cjpeg 1x7 4:2:0': cjpeg(['-sample', '2x2'], 1, 7),
      'cjpeg white 4:2:2': cjpeg(['-sample', '2x1'], 64, 48, false, true),
    });
  }
});

afterAll(() => {
  setJpegTurboAddonPath(null);
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
});

const previous = process.env.GIMPSHOP_JPEG_DECODER;
afterEach(() => {
  setJpegTurboAddonPath(addonPath || null);
  if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER; else process.env.GIMPSHOP_JPEG_DECODER = previous;
});

function decodeWith(env: 'default' | 'wasm' | 'js', bytes: Uint8Array) {
  if (env === 'default') delete process.env.GIMPSHOP_JPEG_DECODER; else process.env.GIMPSHOP_JPEG_DECODER = env;
  return decodeJpegRgbaFast(bytes);
}

function sourceWith(env: 'default' | 'wasm', bytes: Uint8Array) {
  if (env === 'default') delete process.env.GIMPSHOP_JPEG_DECODER; else process.env.GIMPSHOP_JPEG_DECODER = env;
  return decodeSource(bytes);
}

describe.skipIf(!NATIVE)('decodeJpegRgbaFast with the libjpeg-turbo add-on built', () => {
  it('chooses the native backend by default; GIMPSHOP_JPEG_DECODER=wasm and =js force the others', () => {
    delete process.env.GIMPSHOP_JPEG_DECODER;
    expect(activeJpegDecoder()).toBe('native');
    const before = jpegDecodeBackends.native;
    expect(decodeWith('default', shapes['moz 4:2:0']!).backend).toBe('native');
    expect(jpegDecodeBackends.native).toBe(before + 1);
    expect(decodeWith('wasm', shapes['moz 4:2:0']!).backend).toBe('wasm');
    expect(decodeWith('js', shapes['moz 4:2:0']!).backend).toBe('js');
  });

  it('gives RGBA byte-identical to the WASM decoder on every accepted shape, alpha 255, owning a detachable buffer', () => {
    const names = Object.keys(shapes);
    expect(names.length).toBeGreaterThanOrEqual(cjpegPath ? 20 : 7);
    for (const name of names) {
      const bytes = shapes[name]!;
      const wasm = decodeWith('wasm', bytes);
      const native = decodeWith('default', bytes);
      expect(native.backend, name).toBe('native');
      expect([native.width, native.height], name).toEqual([wasm.width, wasm.height]);
      expect(Buffer.from(native.data).equals(Buffer.from(wasm.data)), name).toBe(true);
      expect(native.data.byteOffset === 0 && native.data.byteLength === native.data.buffer.byteLength, name).toBe(true);
      if (name.includes('white')) expect(native.data.every(v => v === 255), name).toBe(true);
      // Both corrupt-data guards ran on this file (the add-on throws when either hook saw nothing).
      const direct = loadJpegTurboAddon()!.decode(bytes) as { guardedBlocks?: number; scans?: number };
      expect(direct.guardedBlocks! >= Math.ceil(wasm.width / 8) * Math.ceil(wasm.height / 8), name).toBe(true);
      expect(direct.scans! >= 1, name).toBe(true);
    }
    const { data } = decodeWith('default', shapes['moz 4:4:4']!);
    const moved = structuredClone(data.buffer, { transfer: [data.buffer] });
    expect([data.buffer.byteLength, moved.byteLength]).toEqual([0, 96 * 64 * 4]);
    console.log('[jpegTurboNative] byte-identical shapes:', names.length);
  });

  it('keeps valid high-contrast JPEGs native: blocks beyond the SIMD range take the C IDCT, bytes equal WASM', () => {
    const names = Object.keys(highContrastSet);
    expect(names.length).toBeGreaterThanOrEqual(HIGH_CONTRAST_KINDS.length * 6);
    let cBlocks = 0, filesWithCBlocks = 0;
    const notNative: string[] = [];
    for (const name of names) {
      const bytes = highContrastSet[name]!;
      const wasm = decodeWith('wasm', bytes);
      const native = decodeWith('default', bytes);
      expect(Buffer.from(native.data).equals(Buffer.from(wasm.data)), name).toBe(true);
      if (native.backend !== 'native') { notNative.push(name); continue; }
      const direct = loadJpegTurboAddon()!.decode(bytes) as { cIdctBlocks?: number };
      cBlocks += direct.cIdctBlocks ?? 0;
      if ((direct.cIdctBlocks ?? 0) > 0) filesWithCBlocks += 1;
    }
    console.log('[jpegTurboNative] high-contrast files native (all byte-identical):', names.length - notNative.length, 'of', names.length,
      '; files using the C IDCT:', filesWithCBlocks, '; C IDCT blocks:', cBlocks);
    expect(notNative).toEqual([]);
    // The C IDCT really ran (these are the files the SIMD-only guard used to refuse).
    expect(filesWithCBlocks).toBeGreaterThanOrEqual(HIGH_CONTRAST_KINDS.length);
  });

  it('hands progressive JPEGs with unrefined low coefficients to WASM (block smoothing differs between the libraries)', () => {
    const files: Array<[string, Uint8Array]> = [['moz progressive, AC left at Al=1', unrefinedAc(shapes['moz progressive 4:2:0']!)]];
    if (cjpegPath) {
      const dir = mkdtempSync(join(tmpdir(), 'jpeg-turbo-scans-'));
      try {
        const script = join(dir, 'scans.txt');
        writeFileSync(script, '0,1,2: 0-0, 0, 1;\n0: 1-5, 0, 2;\n2: 1-63, 0, 1;\n1: 1-63, 0, 1;\n0: 6-63, 0, 2;\n0: 1-63, 2, 1;\n0,1,2: 0-0, 1, 0;\n');
        files.push(['cjpeg scan script stopping at Al=1', cjpeg(['-scans', script], 96, 64)]);
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
    let rawDiffers = 0;
    for (const [name, bytes] of files) {
      expect(progressiveSmoothingRefusal(bytes), name).toMatch(/unrefined/);
      expect(() => loadJpegTurboAddon()!.decode(bytes), name).toThrow(/unrefined/);
      const wasm = decodeWith('wasm', bytes);
      const native = decodeWith('default', bytes);
      expect(native.backend, name).toBe('wasm');
      expect(Buffer.from(native.data).equals(Buffer.from(wasm.data)), name).toBe(true);
      // Why the refusal exists: the add-on itself, unguarded, decodes these with different pixels.
      const raw = (require(addonPath) as { decode(b: Uint8Array): { data: Uint8Array } }).decode(bytes);
      if (!Buffer.from(raw.data).equals(Buffer.from(wasm.data))) rawDiffers += 1;
    }
    console.log('[jpegTurboNative] unrefined progressive files refused:', files.length, '; unguarded add-on differs on', rawDiffers);
    expect(rawDiffers).toBeGreaterThan(0);
  });

  it('throws natively on a truncated file, and decodeJpegRgbaFast / decodeSource give exactly the WASM path result', () => {
    const full = shapes['moz 4:4:4']!;
    for (const cut of [full.subarray(0, Math.floor(full.length * 0.6)), full.subarray(0, full.length - 2), full.subarray(0, 40)]) {
      expect(() => loadJpegTurboAddon()!.decode(cut)).toThrow();
      const fallbacks = jpegDecodeBackends.nativeFallbacks;
      let wasmError = null as string | null;
      try { decodeWith('wasm', cut); } catch (error) { wasmError = String(error); }
      let nativeError = null as string | null;
      try { decodeWith('default', cut); } catch (error) { nativeError = String(error); }
      expect(nativeError).toBe(wasmError);
      expect(jpegDecodeBackends.nativeFallbacks).toBe(fallbacks + 1);
      expect(sourceWith('default', cut)).toEqual(sourceWith('wasm', cut));
    }
  });

  it.skipIf(!cjpegPath)('hands 4:4:0, 4:4:1, arithmetic and lossless JPEGs to the WASM path unchanged', () => {
    for (const [name, args] of [['4:4:0', ['-sample', '1x2']], ['4:4:1', ['-sample', '1x4']], ['arithmetic', ['-arithmetic']], ['lossless', ['-lossless', '1']]] as const) {
      const bytes = cjpeg(args, 97, 61);
      expect(() => loadJpegTurboAddon()!.decode(bytes), name).toThrow(/not handled natively/);
      const fallbacks = jpegDecodeBackends.nativeFallbacks;
      expect(sourceWith('default', bytes), name).toEqual(sourceWith('wasm', bytes));
      expect(jpegDecodeBackends.nativeFallbacks, name).toBe(fallbacks + 1);
    }
  });
});

describe('progressiveSmoothingRefusal', () => {
  it('passes every complete JPEG (baseline and fully refined progressive) and refuses an unrefined scan', () => {
    for (const [name, bytes] of Object.entries(shapes)) expect(progressiveSmoothingRefusal(bytes), name).toBeNull();
    for (const [name, bytes] of Object.entries(highContrastSet)) expect(progressiveSmoothingRefusal(bytes), name).toBeNull();
    expect(progressiveSmoothingRefusal(unrefinedAc(shapes['moz progressive 4:2:0']!))).toMatch(/unrefined/);
    expect(progressiveSmoothingRefusal(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});

describe('decodeJpegRgbaFast without the add-on', () => {
  it('uses the WASM decoder when the add-on file is missing', () => {
    setJpegTurboAddonPath(join(tmpdir(), 'no-such-dir-w-turbo3', 'turbo_decode.node'));
    expect(loadJpegTurboAddon()).toBeNull();
    expect(jpegTurboAddonLoadError()).toMatch(/^missing /);
    delete process.env.GIMPSHOP_JPEG_DECODER;
    expect(activeJpegDecoder()).toBe('wasm');
    const before = jpegDecodeBackends.wasm;
    expect(decodeWith('default', shapes['moz 4:2:0']!).backend).toBe('wasm');
    expect(jpegDecodeBackends.wasm).toBe(before + 1);
  });

  it('uses the WASM decoder when the add-on file is not a loadable module', () => {
    const bogus = join(mkdtempSync(join(tmpdir(), 'w-turbo3-')), 'turbo_decode.node');
    writeFileSync(bogus, 'not a shared library');
    setJpegTurboAddonPath(bogus);
    expect(loadJpegTurboAddon()).toBeNull();
    expect(jpegTurboAddonLoadError()).not.toBeNull();
    expect(decodeWith('default', shapes['moz 4:2:0']!).backend).toBe('wasm');
  });
});

describe('jpegTurboNative.corrupt', () => {
  // Corrupt JPEGs through decodeJpegRgbaFast with the libjpeg-turbo add-on (native/jpeg-turbo-node) built: every mutation
  // (truncations, byte flips, single-bit flips in the scan, shifted bytes, trailing junk) must give exactly what
  // GIMPSHOP_JPEG_DECODER=wasm gives (main's decoder): the add-on either refuses the file, which hands it to the WASM path, or
  // decodes the same pixels. Before its guards it differed on 29 of 1,022 such mutations: native pixels where WASM warned
  // ("extraneous bytes before marker", so main used jpeg-js or refused the photo) and silent pixel differences from
  // out-of-range coefficients in the SIMD IDCT (those blocks now take the C IDCT up to its own limit). The add-on is built into a temporary directory that is removed afterwards
  // (or taken from GIMPSHOP_JPEG_TURBO_TEST_ADDON); without clang plus libjpeg-turbo 3 (CI) it is skipped with a logged
  // reason. Generated bytes only.

  const require = createRequire(import.meta.url);
  const ADDON_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../native/jpeg-turbo-node');

  let addonPath = process.env.GIMPSHOP_JPEG_TURBO_TEST_ADDON ?? '';
  const buildDir = addonPath ? null : mkdtempSync(join(tmpdir(), 'jpeg-turbo-corrupt-'));

  function ensureAddon(): string | null {
    if (buildDir) {
      addonPath = join(buildDir, 'turbo_decode.node');
      try { execFileSync(join(ADDON_DIR, 'build.sh'), [addonPath], { stdio: 'pipe' }); } catch (error) {
        return 'build.sh failed: ' + String((error as { stderr?: Buffer }).stderr ?? error).trim();
      }
    }
    setJpegTurboAddonPath(addonPath);
    return loadJpegTurboAddon() ? null : 'add-on did not load: ' + jpegTurboAddonLoadError();
  }

  const unavailable = ensureAddon();
  if (unavailable) console.log('[jpegTurboNative.corrupt] skipped:', unavailable);
  const cjpegPath = (() => {
    try {
      const prefix = execFileSync('brew', ['--prefix', 'jpeg-turbo'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return existsSync(prefix + '/bin/cjpeg') ? prefix + '/bin/cjpeg' : null;
    } catch { return null; }
  })();

  /** Ramps plus deterministic noise, as interleaved RGB or grey samples. */
  function samples(width: number, height: number, channels: 1 | 3 | 4): Uint8Array {
    const out = new Uint8Array(width * height * channels);
    let seed = 7;
    for (let i = 0; i < out.length; i += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      out[i] = channels === 4 && i % 4 === 3 ? 255 : ((i % (width * channels)) * 3 + (seed & 31)) & 255;
    }
    return out;
  }

  function cjpeg(args: readonly string[], width: number, height: number): Uint8Array {
    const input = Buffer.concat([Buffer.from('P6\n' + width + ' ' + height + '\n255\n'), Buffer.from(samples(width, height, 3))]);
    return new Uint8Array(execFileSync(cjpegPath!, [...args], { input }));
  }

  let bases = {} as Record<string, Uint8Array>;

  beforeAll(async () => {
    if (unavailable) return;
    await initEncoder(new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/enc/mozjpeg_enc.wasm'))));
    const encode = async (width: number, height: number, options: Record<string, unknown>) => {
      const image = { width, height, data: new Uint8ClampedArray(samples(width, height, 4)), colorSpace: 'srgb' } as unknown as ImageData;
      return new Uint8Array(await encodeJpegWasm(image, { quality: 90, auto_subsample: false, progressive: false, ...options }));
    };
    bases = {
      'moz 4:2:0': await encode(67, 45, { chroma_subsample: 2 }),
      'moz progressive 4:4:4': await encode(50, 33, { progressive: true, chroma_subsample: 1 }),
      'moz grey': await encode(41, 29, { color_space: 1 }),
    };
    if (cjpegPath) {
      Object.assign(bases, {
        'cjpeg 4:2:0': cjpeg(['-quality', '90'], 67, 45),
        'cjpeg progressive 4:2:2': cjpeg(['-progressive', '-sample', '2x1', '-quality', '85'], 50, 33),
        'cjpeg grey': cjpeg(['-grayscale'], 41, 29),
        'cjpeg 4:4:4 restart every MCU': cjpeg(['-sample', '1x1', '-restart', '1B'], 40, 24),
        'cjpeg RGB': cjpeg(['-rgb'], 23, 17),
      });
    }
  });

  const previous = process.env.GIMPSHOP_JPEG_DECODER;
  afterEach(() => {
    if (previous === undefined) delete process.env.GIMPSHOP_JPEG_DECODER; else process.env.GIMPSHOP_JPEG_DECODER = previous;
  });
  afterAll(() => {
    setJpegTurboAddonPath(null);
    if (buildDir) rmSync(buildDir, { recursive: true, force: true });
  });

  function withDecoder<T>(mode: 'default' | 'wasm', run: () => T): T {
    if (mode === 'default') delete process.env.GIMPSHOP_JPEG_DECODER; else process.env.GIMPSHOP_JPEG_DECODER = mode;
    return run();
  }

  /** The outcome as one comparable string: backend-independent pixels hash, or the thrown message. */
  function outcome(bytes: Uint8Array, mode: 'default' | 'wasm'): { key: string; backend: string } {
    try {
      const image = withDecoder(mode, () => decodeJpegRgbaFast(bytes));
      let hash = 0x811c9dc5;
      for (let i = 0; i < image.data.length; i += 1) hash = Math.imul(hash ^ image.data[i]!, 16777619);
      return { key: image.width + 'x' + image.height + ':' + (hash >>> 0).toString(16), backend: image.backend };
    } catch (error) {
      return { key: 'throw ' + String(error), backend: 'throw' };
    }
  }

  /** Deterministic mutations of one file: truncations, random byte values, shifted runs, single-bit scan flips, trailing junk. */
  function mutations(base: Uint8Array): Uint8Array[] {
    const out: Uint8Array[] = [];
    let seed = 99;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
    for (let cut = 2; cut < base.length; cut += Math.max(1, Math.floor(base.length / 60))) out.push(base.slice(0, cut));
    for (let k = 0; k < 120; k += 1) { const m = base.slice(); m[2 + rnd(m.length - 2)] = rnd(256); out.push(m); }
    for (let k = 0; k < 20; k += 1) { const m = base.slice(); const at = 2 + rnd(m.length - 4); m.copyWithin(at, at + 1 + rnd(3)); out.push(m); }
    let scan = 2;
    while (scan + 4 <= base.length && !(base[scan] === 0xff && base[scan + 1] === 0xda)) scan += 2 + ((base[scan + 2]! << 8) | base[scan + 3]!);
    for (let at = scan + 14; at < base.length - 2; at += 2) {
      for (const bit of [0x01, 0x10]) {
        if (base[at] === 0xff || (base[at]! ^ bit) === 0xff) continue;
        const m = base.slice(); m[at] ^= bit; out.push(m);
      }
    }
    out.push(new Uint8Array([...base, 0, 1, 2, 3]));
    return out;
  }

  describe.skipIf(unavailable !== null)('the libjpeg-turbo add-on on corrupt JPEGs', () => {
    it('gives exactly the WASM path result on every mutation: refused or byte-identical', () => {
      const started = performance.now();
      const differences: string[] = [];
      const refusals = new Map<string, number>();
      let total = 0, nativeDecoded = 0, cIdctBlocks = 0, cIdctFiles = 0;
      for (const [name, base] of Object.entries(bases)) {
        mutations(base).forEach((bytes, index) => {
          total += 1;
          const native = outcome(bytes, 'default'), wasm = outcome(bytes, 'wasm');
          if (native.backend === 'native') {
            nativeDecoded += 1;
            const blocks = (loadJpegTurboAddon()!.decode(bytes) as { cIdctBlocks?: number }).cIdctBlocks!;
            cIdctBlocks += blocks;
            if (blocks > 0) cIdctFiles += 1;
          }
          if (native.key !== wasm.key) differences.push(name + ' #' + index + ': default ' + native.backend + ', wasm-forced ' + wasm.backend);
          if (native.backend !== 'native') {
            let message = '';
            try { loadJpegTurboAddon()!.decode(bytes); } catch (error) { message = String(error); }
            const kind = /coefficients outside/.test(message) ? 'coefficients' : /after the entropy data/.test(message) ? 'extraneous'
              : /unrefined/.test(message) ? 'smoothing' : 'other';
            refusals.set(kind, (refusals.get(kind) ?? 0) + 1);
          }
        });
      }
      const seconds = (performance.now() - started) / 1000;
      console.log('[jpegTurboNative.corrupt] mutations', total, 'native decoded', nativeDecoded, 'via the C IDCT', cIdctFiles,
        'files /', cIdctBlocks, 'blocks; differences', differences.length,
        'refusals', JSON.stringify(Object.fromEntries(refusals)), seconds.toFixed(1) + ' s');
      expect(differences).toEqual([]);
      expect(nativeDecoded).toBeGreaterThan(total / 40);
      // Corrupt coefficients between the SIMD and C limits decode natively through the C IDCT and still equal WASM.
      expect(cIdctFiles).toBeGreaterThan(0);
      // Both new guards are exercised here, not just the warnings libjpeg already raised.
      expect(refusals.get('coefficients') ?? 0).toBeGreaterThan(0);
      if (cjpegPath) expect(refusals.get('extraneous') ?? 0).toBeGreaterThan(0);
    }, 60_000);

    it.skipIf(!cjpegPath)('keeps a photo held that main held: decodeSource agrees with the WASM path on refused mutations', () => {
      const base = bases['cjpeg 4:4:4 restart every MCU']!;
      let compared = 0;
      for (const bytes of mutations(base)) {
        if (outcome(bytes, 'wasm').backend !== 'throw') continue;
        compared += 1;
        expect(withDecoder('default', () => decodeSource(bytes))).toEqual(withDecoder('wasm', () => decodeSource(bytes)));
      }
      console.log('[jpegTurboNative.corrupt] decodeSource refusals compared', compared);
      expect(compared).toBeGreaterThan(0);
    }, 60_000);
  });
});
