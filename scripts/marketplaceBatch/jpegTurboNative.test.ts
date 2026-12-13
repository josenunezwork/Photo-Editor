// The libjpeg-turbo add-on behind decodeJpegRgbaFast (jpegTurboNative.ts, native/jpeg-turbo-node). When it is built it
// decodes first, and its RGBA equals the mozjpeg WASM decode byte for byte on every shape it accepts (4:2:0, 4:2:2,
// 4:1:1, 4:4:4, RGB, grey, progressive, restart markers, odd sizes, pure white). Shapes where the two libraries differ
// or where today's decoders refuse the file (4:4:0, arithmetic) and truncated files throw natively and get exactly the
// WASM path's result. A missing or broken add-on means WASM. The add-on is built by build.sh into a temporary directory
// that is removed afterwards (never the checkout's .tmp/native/, which would switch that checkout's CLI to native), or
// taken from GIMPSHOP_JPEG_TURBO_TEST_ADDON when set; without clang plus libjpeg-turbo 3 (CI) the native cases are skipped
// with a logged reason. Corrupt files: jpegTurboNative.corrupt.test.ts. Synthetic pixels only.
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

type Shapes = Record<string, Uint8Array>;
let shapes = {} as Shapes;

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
  if (cjpegPath) {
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
