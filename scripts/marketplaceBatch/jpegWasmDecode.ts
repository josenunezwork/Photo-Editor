// Fast JPEG → RGBA8 decode for the CLI/Method source decoder (`decode.ts`). Backends in order: the optional libjpeg-turbo
// add-on (`jpegTurboNative.ts`, built locally by native/jpeg-turbo-node/build.sh, accurate IDCT; same pixels as the WASM
// decoder, about 4x faster), then mozjpeg WASM, then jpeg-js. When the add-on is absent, fails to load or throws on a
// file, that file goes to the WASM path below, unchanged. The add-on throws on any libjpeg warning, on entropy bytes left
// unread (which the WASM decoder reports as extraneous data and refuses) and on coefficients outside the range where its
// SIMD IDCT equals the WASM decoder's, so a corrupt file is either refused there or decoded byte-identically
// (jpegTurboNative.corrupt.test.ts fuzzes it).
// GIMPSHOP_JPEG_DECODER=wasm skips the add-on; =js forces jpeg-js.
//
// The WASM backend is mozjpeg's decoder compiled to WASM
// (`@jsquash/jpeg`, Apache-2.0). It runs libjpeg's accurate integer IDCT and fancy chroma upsampling, so its pixels are
// the reference libjpeg-turbo decode that browsers and Pillow produce (bit-exact with Pillow on the development photos),
// about 4x faster than the vendored jpeg-js. When the WASM does not load, fails on a file, or libjpeg reports any warning
// (a truncated or corrupt file, which libjpeg would otherwise fill with grey and return), decoding falls back to jpeg-js
// (`jpegDecodeRgba.ts`), which then decides exactly as before whether the data is invalid. GIMPSHOP_JPEG_DECODER=js
// forces jpeg-js.
//
// The published libjpeg-turbo Node-API add-on (@julusian/jpeg-turbo) was measured and rejected: it hard-codes
// TJFLAG_FASTDCT, whose inexact IDCT moved 99% of pure-white (255) backdrop pixels to 254 on the same photos. Our own
// add-on turns FASTDCT off.
//
// WASM memory only grows: one 64 MP decode leaves the instance's heap at about 263 MB (the RGBA size) for the rest of
// the process. After a decode above JPEG_WASM_RESET_PIXELS the instance is dropped and the next file instantiates a fresh one
// from the compiled module (scripts/bench/jpegWasmHeap/measure.ts has the numbers); smaller files keep one instance.
// An instance whose decode threw (libjpeg error_exit on a corrupt file) is dropped the same way, whatever the size.
// Pixels do not depend on the instance (libjpeg has no state between files), so they are identical either way.
//
// The glue copies the RGBA out of the WASM heap into a fresh JS Uint8ClampedArray (embind has no caller-buffer API).
// That copy is the one full-size copy: the array is returned as is (a Uint8Array over the same private buffer) at every
// size, so no frame is copied a second time. The no-copy path is taken only when the array is not a view of the
// instance's memory and owns its whole buffer, so it can never alias a reused heap; otherwise the frame is copied.
//
// Neither backend colour-manages or reads EXIF orientation: callers get the stored raster and apply ICC and orientation
// themselves. Only 8-bit 1- and 3-component JPEGs come here (decode.ts refuses the rest first); limits are the caller's.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { decodeJpegRgba, type JpegRgbaImage } from './jpegDecodeRgba';
import { loadJpegTurboAddon } from './jpegTurboNative';

export type JpegDecoderBackend = 'native' | 'wasm' | 'js';

/** The package the decode cache identity in decode.ts names by exact version; jpegWasmDecode.test.ts checks it. */
export const JPEG_WASM_PACKAGE = '@jsquash/jpeg';

/** How many JPEGs each backend decoded in this process, and how many native or WASM failures fell back (never reset). */
export const jpegDecodeBackends = { native: 0, wasm: 0, js: 0, nativeFallbacks: 0, wasmFallbacks: 0 };

interface WasmDecoder { decode(bytes: Uint8Array, preserveOrientation: boolean): { width: number; height: number; data: Uint8ClampedArray } | null }

/** Decodes with more pixels than this drop the WASM instance afterwards, so its grown heap can be collected. */
export const JPEG_WASM_RESET_PIXELS = 24_000_000;

/** WASM instances created in this process, and how many were dropped after a large decode (never reset). */
export const jpegWasmInstances = { created: 0, dropped: 0 };

/** WASM instances dropped because a decode threw (libjpeg error_exit), so the next file gets a fresh one (never reset). */
export const jpegWasmErrorDrops = { dropped: 0 };

/** WASM frames returned as a fresh copy, and frames returned over the glue's own buffer without one (never reset). */
export const jpegWasmFrames = { copied: 0, views: 0 };

const require = createRequire(import.meta.url);
let wasm = undefined as WasmDecoder | null | undefined;
/** Compiled once per process; instantiating from it is cheap. */
let wasmModule = null as WebAssembly.Module | null;
let wasmMemory = null as WebAssembly.Memory | null;
let resetPixels = JPEG_WASM_RESET_PIXELS;
let largeFrameView = true;
/** libjpeg's warnings and errors for the decode in progress (emscripten routes its stderr through printErr). */
const wasmMessages: string[] = [];

/**
 * The emscripten glue defines `globalThis.ImageData` itself when Node lacks it, as a class declared inside the factory:
 * that class keeps the factory's whole scope, the first instance's grown memory included, alive for the process. The same
 * three-field class defined here first holds nothing, so a dropped instance can be collected. Pixels never pass through
 * this class's behaviour (decodeJpegRgbaFast reads width, height and data only).
 */
function installImageData(): void {
  const scope = globalThis as { ImageData?: unknown };
  if (scope.ImageData) return;
  scope.ImageData = class ImageData {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    constructor(data: Uint8ClampedArray, width: number, height: number) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };
}

/** Instantiates the mozjpeg decoder synchronously (decodeSource is synchronous); null when it does not load. */
function loadWasm(): WasmDecoder | null {
  if (wasm !== undefined) return wasm;
  installImageData();
  try {
    const factory = (require(JPEG_WASM_PACKAGE + '/codec/dec/mozjpeg_dec.js') as { default: (arg: object) => unknown }).default;
    const module = wasmModule ?? new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/dec/mozjpeg_dec.wasm')));
    wasmModule = module;
    const arg = {
      noInitialRun: true,
      print: (text: string) => { wasmMessages.push(String(text)); },
      printErr: (text: string) => { wasmMessages.push(String(text)); },
      instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => {
        const instance = new WebAssembly.Instance(module, imports);
        wasmMemory = Object.values(instance.exports).find((value): value is WebAssembly.Memory => value instanceof WebAssembly.Memory) ?? null;
        done(instance);
        return instance.exports;
      },
    } as { decode?: WasmDecoder['decode'] };
    const ready = factory(arg) as Promise<unknown> | undefined;
    ready?.catch?.(() => undefined);
    wasm = typeof arg.decode === 'function' ? { decode: arg.decode } : null;
    if (wasm) jpegWasmInstances.created += 1;
  } catch { wasm = null; }
  return wasm;
}

/** Bytes held by the current WASM instance's linear memory (0 when there is none). */
export function jpegWasmHeapBytes(): number {
  return wasm && wasmMemory ? wasmMemory.buffer.byteLength : 0;
}

/** For the bench and tests: the pixel count above which the instance is dropped (Infinity keeps one for the process). */
export function setJpegWasmResetPixels(pixels: number): void {
  resetPixels = pixels;
}

/** For the bench and tests: false copies every frame, as before the no-copy path existed (the name predates all sizes). */
export function setJpegWasmLargeFrameView(enabled: boolean): void {
  largeFrameView = enabled;
}

/**
 * The glue's array returned without a copy, when allowed: an array that owns its whole private buffer, which is not the
 * instance's memory (so a kept instance's next decode cannot overwrite it). Null means copy.
 */
function frameWithoutCopy(data: Uint8ClampedArray): Uint8Array | null {
  if (!largeFrameView) return null;
  const buffer = data.buffer;
  if (!(buffer instanceof ArrayBuffer) || buffer === wasmMemory?.buffer) return null;
  if (data.byteOffset !== 0 || data.byteLength !== buffer.byteLength) return null;
  return new Uint8Array(buffer, 0, data.length);
}

/** Drops the instance after a large decode; the next decode instantiates a fresh one from the compiled module. */
function dropWasmAfter(pixels: number): void {
  if (pixels <= resetPixels || !wasm) return;
  wasm = undefined;
  wasmMemory = null;
  jpegWasmInstances.dropped += 1;
}

/** Drops the instance after a decode threw; no frame from it is held, so nothing can alias its memory. */
function dropWasmAfterError(): void {
  if (!wasm) return;
  wasm = undefined;
  wasmMemory = null;
  jpegWasmErrorDrops.dropped += 1;
}

/** The backend GIMPSHOP_JPEG_DECODER asks for: `js` forces jpeg-js, `wasm` skips the add-on, anything else the add-on. */
export function requestedJpegDecoder(): JpegDecoderBackend {
  const value = process.env.GIMPSHOP_JPEG_DECODER;
  return value === 'js' ? 'js' : value === 'wasm' ? 'wasm' : 'native';
}

/** The backend that will try the next file first: the requested one if it loads, else the next in add-on → WASM → jpeg-js. */
export function activeJpegDecoder(): JpegDecoderBackend {
  const requested = requestedJpegDecoder();
  if (requested === 'native' && loadJpegTurboAddon()) return 'native';
  return requested !== 'js' && loadWasm() ? 'wasm' : 'js';
}

export interface FastJpegOptions {
  /** Passed to jpeg-js when it is the backend. */
  readonly maxResolutionInMP?: number;
  readonly maxMemoryUsageInMB?: number;
}

/**
 * Decodes an 8-bit grey or YCbCr/RGB JPEG to straight RGBA8 (alpha 255), unrotated and not colour-managed. The returned
 * `data` owns its whole ArrayBuffer, so `releaseReplacedRaster` can detach it. Throws on invalid data.
 */
export function decodeJpegRgbaFast(bytes: Uint8Array, options: FastJpegOptions = {}): JpegRgbaImage & { readonly backend: JpegDecoderBackend } {
  let backend = activeJpegDecoder();
  if (backend === 'native') {
    try {
      const result = loadJpegTurboAddon()!.decode(bytes);
      const { width, height, data } = result;
      if (width > 0 && height > 0 && data instanceof Uint8Array && data.length === width * height * 4) {
        jpegDecodeBackends.native += 1;
        return { width, height, data, backend: 'native' };
      }
    } catch { /* falls to WASM below */ }
    jpegDecodeBackends.nativeFallbacks += 1;
    backend = loadWasm() ? 'wasm' : 'js';
  }
  if (backend === 'wasm') {
    let result = null as ReturnType<WasmDecoder['decode']>;
    wasmMessages.length = 0;
    try { result = wasm!.decode(bytes, false); } catch {
      // libjpeg's error_exit throws out of the WASM stack and leaves that instance's decoder state behind; kept, it
      // degrades (after ~70 such files a valid decode hung, after 80 in a row valid files fell to jpeg-js). Drop it so
      // the next file instantiates a fresh one; this file still goes to jpeg-js below, which refuses it as before.
      result = null;
      dropWasmAfterError();
    }
    // The frame is settled before the drop: result.data could be a view of the instance's memory.
    const pixels = result ? result.width * result.height : 0;
    if (result && wasmMessages.length === 0 && result.width > 0 && result.height > 0 && result.data.length === result.width * result.height * 4) {
      let data = frameWithoutCopy(result.data);
      if (data) jpegWasmFrames.views += 1;
      else {
        data = new Uint8Array(result.data.length);
        data.set(result.data);
        jpegWasmFrames.copied += 1;
      }
      dropWasmAfter(pixels);
      jpegDecodeBackends.wasm += 1;
      return { width: result.width, height: result.height, data, backend: 'wasm' };
    }
    dropWasmAfter(pixels);
    jpegDecodeBackends.wasmFallbacks += 1;
  }
  const decoded = decodeJpegRgba(bytes, options);
  jpegDecodeBackends.js += 1;
  return { ...decoded, backend: 'js' };
}
