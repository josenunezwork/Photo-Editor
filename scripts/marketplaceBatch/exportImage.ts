// Export and re-decode (MKT1 lane C). The checker always reads the bytes that were written, so
// JPEG ringing at the product edge and any chroma loss show up in the exact-255 metric instead of
// being hidden by checking the in-memory canvas.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

import {
  MOZJPEG_ENCODER_NAME,
  MOZJPEG_WASM_SHA256,
  ensureClosureFreeImageData,
  encodeWithTableGuard,
  type MozjpegMode,
  type MozjpegRawOptions,
} from '@/lib/export/mozjpegEncode';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { MODERN_SUBSAMPLING, avifSpeed as avifSpeedFor, createSyncCodec, type EmscriptenFactory, type ModernCodec, type SyncCodec, type SyncCodecHost } from '@/lib/export/webpAvifEncode';
import { activeJpegDecoder, decodeJpegRgbaFast, JPEG_WASM_PACKAGE } from './jpegWasmDecode';
import { JPEG_WASM_ENCODER_NAME, jpegEncoderSetting, jpegWasmMode, loadJpegWasmEncoder, type JpegWasmEncoder } from './jpegWasmEncoder';

export interface ExportedImage {
  readonly format: 'png' | 'jpeg';
  readonly bytes: Uint8Array;
  /** Encoder facts recorded in the report. */
  readonly encoder: Readonly<{ name: string; quality?: number; subsampling?: '4:4:4' }>;
}

/**
 * Both JPEG encoders write 1×1 sampling factors for Y, Cb and Cr (jpeg-js hard-codes 0x11 in SOF0; the wasm encoder
 * sets `SamplingFactor::F_1_1`), so every JPEG written here is baseline 4:4:4, which is what the profiles ask for.
 * Pinned by tests that read the SOF0 sampling bytes back.
 */
export const JPEG_SUBSAMPLING = '4:4:4' as const;

/**
 * The JPEG encoder for this call: the pinned Rust/WASM jpeg-encoder (standard Huffman tables, so one interleaved
 * baseline scan, the container `inspectSource` accepts) unless
 * `GIMPSHOP_JPEG_ENCODER=js`, or the wasm fails to load (one stderr line), when jpeg-js writes it. `loader` is a test seam.
 */
export function jpegEncoderFor(env: NodeJS.ProcessEnv = process.env, loader: () => JpegWasmEncoder | null = loadJpegWasmEncoder): JpegWasmEncoder | null {
  return jpegEncoderSetting(env) === 'wasm' ? loader() : null;
}

export interface MozjpegCliEncoder {
  encodeRgba8(data: Uint8Array, width: number, height: number, quality: number, mode: MozjpegMode): Uint8Array | null;
}

const requireFromHere = createRequire(import.meta.url);
const MOZJPEG_RETAIN_MEMORY_BYTES = 256 * 1024 * 1024;

let mozjpegModuleCache = undefined as WebAssembly.Module | null | undefined;
let mozjpegFactoryCache = null as ((arg: object) => unknown) | null;
let mozjpegActive = null as { encode: (data: Uint8Array, width: number, height: number, options: MozjpegRawOptions) => Uint8Array; memory: WebAssembly.Memory | null; messages: string[] } | null;
let mozjpegLoadFailed = false;
let mozjpegLoaderOverride = null as (() => MozjpegCliEncoder | null) | null;

function instantiateCliMozjpeg(): typeof mozjpegActive {
  if (mozjpegActive) return mozjpegActive;
  if (mozjpegLoadFailed) return null;
  ensureClosureFreeImageData();
  try {
    if (mozjpegModuleCache === undefined) {
      const wasmPath = requireFromHere.resolve(`${JPEG_WASM_PACKAGE}/codec/enc/mozjpeg_enc.wasm`);
      const wasmBytes = readFileSync(wasmPath);
      const digest = createHash('sha256').update(wasmBytes).digest('hex');
      if (digest !== MOZJPEG_WASM_SHA256) {
        throw new Error(`sha256 ${digest} does not match the pinned ${MOZJPEG_WASM_SHA256}`);
      }
      mozjpegModuleCache = new WebAssembly.Module(wasmBytes);
    }
    if (!mozjpegModuleCache) {
      mozjpegLoadFailed = true;
      return null;
    }
    mozjpegFactoryCache ??= (requireFromHere(`${JPEG_WASM_PACKAGE}/codec/enc/mozjpeg_enc.js`) as { default: (arg: object) => unknown }).default;
    const messages: string[] = [];
    let memory = null as WebAssembly.Memory | null;
    const arg = {
      noInitialRun: true,
      print: (text: string) => { messages.push(String(text)); },
      printErr: (text: string) => { messages.push(String(text)); },
      instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => {
        const instance = new WebAssembly.Instance(mozjpegModuleCache!, imports);
        memory = Object.values(instance.exports).find((value): value is WebAssembly.Memory => value instanceof WebAssembly.Memory) ?? null;
        done(instance);
        return instance.exports;
      },
    } as { encode?: (data: Uint8Array, width: number, height: number, options: MozjpegRawOptions) => Uint8Array };
    const ready = mozjpegFactoryCache(arg) as Promise<unknown> | undefined;
    ready?.catch?.(() => undefined);
    if (typeof arg.encode !== 'function') throw new Error('missing encode export');
    mozjpegActive = { encode: arg.encode, memory, messages };
    return mozjpegActive;
  } catch (error) {
    mozjpegLoadFailed = true;
    mozjpegActive = null;
    console.error(`mozjpeg-wasm: falling back (${error instanceof Error ? error.message : String(error)})`);
    return null;
  }
}

const defaultMozjpegCliEncoder: MozjpegCliEncoder = {
  encodeRgba8(data, width, height, quality, mode) {
    if (!Number.isInteger(quality) || quality < 1 || quality > 100) return null;
    if (width < 1 || height < 1 || width > 0xffff || height > 0xffff || data.length !== width * height * 4) return null;
    const active = instantiateCliMozjpeg();
    if (!active) return null;
    try {
      active.messages.length = 0;
      const encoded = encodeWithTableGuard((options) => active.encode(data, width, height, options), quality, mode);
      if (!encoded || encoded.byteLength < 4 || active.messages.length > 0) {
        mozjpegLoadFailed = true;
        mozjpegActive = null;
        return null;
      }
      const needsCopy = !active.memory || encoded.buffer === active.memory.buffer
        || encoded.byteOffset !== 0 || encoded.byteLength !== encoded.buffer.byteLength;
      return needsCopy ? encoded.slice() : encoded;
    } catch {
      mozjpegLoadFailed = true;
      mozjpegActive = null;
      return null;
    } finally {
      if (mozjpegActive?.memory && mozjpegActive.memory.buffer.byteLength > MOZJPEG_RETAIN_MEMORY_BYTES) {
        mozjpegActive = null;
      }
    }
  },
};

/**
 * Lazily loads the pinned MozJPEG WASM encoder for high-compression CLI exports (verified against
 * `MOZJPEG_WASM_SHA256`), returning null when disabled (`GIMPSHOP_JPEG_ENCODER=js`) or unavailable
 * so callers fall back to Rust `jpeg-encoder-wasm` and then `jpeg-js`.
 */
export function loadMozjpegCliEncoder(env: NodeJS.ProcessEnv = process.env): MozjpegCliEncoder | null {
  if (jpegEncoderSetting(env) === 'js') return null;
  if (mozjpegLoaderOverride) return mozjpegLoaderOverride();
  return instantiateCliMozjpeg() ? defaultMozjpegCliEncoder : null;
}

/** Test seam: force MozJPEG CLI load failure or supply a custom encoder without touching disk. */
export function setMozjpegCliLoaderForTests(loader: (() => MozjpegCliEncoder | null) | null): void {
  mozjpegLoaderOverride = loader;
  mozjpegLoadFailed = false;
  mozjpegActive = null;
}

export interface EncodeOutputOptions {
  readonly optimizeHuffman?: boolean;
  /**
   * Opt-in high-compression MozJPEG WASM mode (`'progressive'` for web-delivery-v4, `'baseline'` for
   * contract-compatible single-scan baseline trellis). Never loads MozJPEG when omitted; falls back
   * to Rust `jpeg-encoder-wasm` (then `jpeg-js`) on any load failure or trap.
   */
  readonly mozjpeg?: MozjpegMode;
}

/**
 * `options.optimizeHuffman` (web-delivery-v3 only) writes per-image Huffman tables: the same quantised coefficients, so
 * the decoded pixels are identical and the file is smaller; still one interleaved baseline scan. It has no effect on
 * the jpeg-js fallback, which has fixed tables, and defaults off so every other caller's bytes are unchanged.
 * `options.mozjpeg` (opt-in) routes through the lazy MozJPEG WASM encoder (`'progressive'` or `'baseline'`, 4:4:4,
 * trellis + optimised Huffman) and falls back cleanly to Rust WASM -> `jpeg-js` if unavailable.
 */
export function encodeOutput(rgba: Uint8Array, width: number, height: number, format: 'png' | 'jpeg', quality: number,
  wasm: JpegWasmEncoder | null = jpegEncoderFor(), options: EncodeOutputOptions = {}): ExportedImage {
  if (format === 'png') return { format, bytes: encodeRgba8Png({ width, height, data: rgba }), encoder: { name: 'encodeRgba8Png' } };
  if (options.mozjpeg && Number.isInteger(quality) && quality >= 1 && quality <= 100) {
    const moz = loadMozjpegCliEncoder();
    const bytes = moz?.encodeRgba8(rgba, width, height, quality, options.mozjpeg) ?? null;
    if (bytes) {
      return { format, bytes, encoder: { name: `${MOZJPEG_ENCODER_NAME}-${options.mozjpeg}`, quality, subsampling: JPEG_SUBSAMPLING } };
    }
  }
  if (wasm && Number.isInteger(quality) && quality >= 1 && quality <= 100) {
    const bytes = wasm.encodeRgba8(rgba, width, height, jpegWasmMode(quality, { optimizeHuffman: options.optimizeHuffman === true }));
    if (bytes) return { format, bytes, encoder: { name: JPEG_WASM_ENCODER_NAME, quality, subsampling: JPEG_SUBSAMPLING } };
  }
  const encoded = jpeg.encode({ width, height, data: rgba }, quality);
  return { format, bytes: new Uint8Array(encoded.data.buffer, encoded.data.byteOffset, encoded.data.byteLength), encoder: { name: 'jpeg-js', quality, subsampling: JPEG_SUBSAMPLING } };
}

export interface ModernExportedImage {
  readonly format: ModernCodec;
  readonly bytes: Uint8Array;
  readonly encoder: Readonly<{ name: string; quality: number; subsampling: '4:2:0' | '4:4:4'; speed?: number }>;
}

/** The CLI's host for the lazy WebP/AVIF codecs: package files resolved from here, read and required synchronously. */
const modernCodecHost: SyncCodecHost = {
  readWasm: (specifier) => readFileSync(requireFromHere.resolve(specifier)),
  requireFactory: (specifier) => (requireFromHere(specifier) as { default: EmscriptenFactory }).default,
  sha256Hex: (bytes) => createHash('sha256').update(bytes).digest('hex'),
  warn: (line) => { console.error(line); },
};

const modernCodecs = new Map<ModernCodec, SyncCodec | null>();

/** The process's WebP or AVIF codec (nothing is read until its first encode); null only when a test disabled it. */
function modernCodec(codec: ModernCodec): SyncCodec | null {
  if (!modernCodecs.has(codec)) modernCodecs.set(codec, createSyncCodec(codec, modernCodecHost));
  return modernCodecs.get(codec)!;
}

/** Test seam: replace (or with null, disable) a codec; `undefined` restores the default lazy one. */
export function setModernCodecForTests(codec: ModernCodec, value: SyncCodec | null | undefined): void {
  if (value === undefined) modernCodecs.delete(codec);
  else modernCodecs.set(codec, value);
}

/**
 * Lossy WebP (libwebp, method 4, always 4:2:0) or AVIF (libavif + aom, 8-bit 4:4:4, speed 6 or faster) from RGBA8, opt-in
 * and separate from `encodeOutput`, whose PNG/JPEG bytes and `ExportedImage` shape stay as they are. Returns null when
 * the codec is unavailable (pinned digest mismatch, load failure, trap): the caller keeps PNG/JPEG, never a mislabelled
 * file. `quality` is 0-100; `speed` applies to AVIF only.
 */
export function encodeModernOutput(rgba: Uint8Array, width: number, height: number, format: ModernCodec, quality: number,
  options: { readonly speed?: number } = {}): ModernExportedImage | null {
  const codec = modernCodec(format);
  const bytes = codec?.encode(rgba, width, height, quality, options.speed) ?? null;
  if (!codec || !bytes) return null;
  const speed = format === 'avif' ? avifSpeedFor(options.speed) : undefined;
  return { format, bytes, encoder: { name: codec.name, quality, subsampling: MODERN_SUBSAMPLING[format], ...(speed === undefined ? {} : { speed }) } };
}

/** Decodes the written bytes back to RGBA8 (the checker's input). */
export function redecode(image: ExportedImage): { width: number; height: number; rgba: Uint8Array } {
  if (image.format === 'png') {
    const png = PNG.sync.read(Buffer.from(image.bytes.buffer, image.bytes.byteOffset, image.bytes.byteLength));
    return { width: png.width, height: png.height, rgba: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength).slice() };
  }
  const decoded = jpeg.decode(image.bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100, maxMemoryUsageInMB: 2048 });
  return { width: decoded.width, height: decoded.height, rgba: decoded.data };
}

/** `redecode`'s jpeg-js resolution limit, which the checker's fast path keeps. */
const REDECODE_MAX_PIXELS = 100 * 1000 * 1000;

/**
 * The release checker's decode of written bytes: the fast libjpeg decoder (add-on, else WASM) for an 8-bit baseline,
 * extended or progressive grey/YCbCr JPEG within `redecode`'s 100 MP limit, else `redecode` itself. Any fast-path throw
 * or warning (a corrupt file) also goes to `redecode`, which then accepts or fails exactly as before. libjpeg's pixels can
 * differ from jpeg-js by a few levels, so only the checker uses this: `redecode` stays jpeg-js for every caller whose
 * pixels feed output (presentation marks, the export stages). jpeg-js truncates its YCbCr->RGB conversion where libjpeg
 * rounds, so halo and residual metrics read slightly lower here (about 0.1 median, under 0.8 at most on the release
 * photos); a check sitting that close to its limit can pass where jpeg-js held it.
 */
export function redecodeForCheck(image: ExportedImage): { width: number; height: number; rgba: Uint8Array } {
  if (image.format !== 'jpeg' || activeJpegDecoder() === 'js') return redecode(image);
  const frame = jpegFrameHeader(image.bytes);
  if (frame && frame.precision === 8 && (frame.components === 1 || frame.components === 3) && frame.width * frame.height <= REDECODE_MAX_PIXELS) {
    try {
      const fast = decodeJpegRgbaFast(image.bytes);
      if (fast.backend !== 'js' && fast.width === frame.width && fast.height === frame.height) return { width: fast.width, height: fast.height, rgba: fast.data };
    } catch { /* redecode below decides */ }
  }
  return redecode(image);
}

/** The first SOF0/SOF1/SOF2 header (the frames jpeg-js decodes), or null when there is none before another frame type or the scan. */
function jpegFrameHeader(bytes: Uint8Array): { precision: number; width: number; height: number; components: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let offset = 2; offset + 9 < bytes.length;) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) { offset += 1; continue; }
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { precision: bytes[offset + 4]!, height: (bytes[offset + 5]! << 8) | bytes[offset + 6]!,
        width: (bytes[offset + 7]! << 8) | bytes[offset + 8]!, components: bytes[offset + 9]! };
    }
    if ((marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) || marker === 0xda || marker === 0xd9) return null;
    offset += 2 + ((bytes[offset + 2]! << 8) | bytes[offset + 3]!);
  }
  return null;
}

/** Reads the luma and chroma sampling factors from the first SOF segment (test and report aid). */
export function jpegSamplingFactors(bytes: Uint8Array): number[] | null {
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (marker >= 0xc0 && marker <= 0xc2) {
      const components = bytes[offset + 9]!;
      return Array.from({ length: components }, (_, index) => bytes[offset + 11 + index * 3]!);
    }
    offset += 2 + length;
  }
  return null;
}
