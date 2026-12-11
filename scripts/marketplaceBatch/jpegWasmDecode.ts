// Fast JPEG → RGBA8 decode for the CLI/Method source decoder (`decode.ts`): mozjpeg's decoder compiled to WASM
// (`@jsquash/jpeg`, Apache-2.0). It runs libjpeg's accurate integer IDCT and fancy chroma upsampling, so its pixels are
// the reference libjpeg-turbo decode that browsers and Pillow produce (bit-exact with Pillow on the development photos),
// about 4x faster than the vendored jpeg-js. When the WASM does not load, fails on a file, or libjpeg reports any warning
// (a truncated or corrupt file, which libjpeg would otherwise fill with grey and return), decoding falls back to jpeg-js
// (`jpegDecodeRgba.ts`), which then decides exactly as before whether the data is invalid. GIMPSHOP_JPEG_DECODER=js
// forces jpeg-js.
//
// The libjpeg-turbo Node-API add-on (@julusian/jpeg-turbo) was measured and rejected: it hard-codes TJFLAG_FASTDCT, whose
// inexact IDCT moved 99% of pure-white (255) backdrop pixels to 254 on the same photos.
//
// Neither backend colour-manages or reads EXIF orientation: callers get the stored raster and apply ICC and orientation
// themselves. Only 8-bit 1- and 3-component JPEGs come here (decode.ts refuses the rest first); limits are the caller's.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { decodeJpegRgba, type JpegRgbaImage } from './jpegDecodeRgba';

export type JpegDecoderBackend = 'wasm' | 'js';

/** The package the decode cache identity in decode.ts names by exact version; jpegWasmDecode.test.ts checks it. */
export const JPEG_WASM_PACKAGE = '@jsquash/jpeg';

/** How many JPEGs each backend decoded in this process, and how many WASM failures fell back (never reset). */
export const jpegDecodeBackends = { wasm: 0, js: 0, wasmFallbacks: 0 };

interface WasmDecoder { decode(bytes: Uint8Array, preserveOrientation: boolean): { width: number; height: number; data: Uint8ClampedArray } | null }

const require = createRequire(import.meta.url);
let wasm = undefined as WasmDecoder | null | undefined;
/** libjpeg's warnings and errors for the decode in progress (emscripten routes its stderr through printErr). */
const wasmMessages: string[] = [];

/** Instantiates the mozjpeg decoder synchronously (decodeSource is synchronous); null when it does not load. */
function loadWasm(): WasmDecoder | null {
  if (wasm !== undefined) return wasm;
  try {
    const factory = (require(JPEG_WASM_PACKAGE + '/codec/dec/mozjpeg_dec.js') as { default: (arg: object) => unknown }).default;
    const module = new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/dec/mozjpeg_dec.wasm')));
    const arg = {
      noInitialRun: true,
      print: (text: string) => { wasmMessages.push(String(text)); },
      printErr: (text: string) => { wasmMessages.push(String(text)); },
      instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => {
        const instance = new WebAssembly.Instance(module, imports);
        done(instance);
        return instance.exports;
      },
    } as { decode?: WasmDecoder['decode'] };
    const ready = factory(arg) as Promise<unknown> | undefined;
    ready?.catch?.(() => undefined);
    wasm = typeof arg.decode === 'function' ? { decode: arg.decode } : null;
  } catch { wasm = null; }
  return wasm;
}

/** The backend GIMPSHOP_JPEG_DECODER asks for: `js` forces jpeg-js, anything else means the WASM decoder. */
export function requestedJpegDecoder(): JpegDecoderBackend {
  return process.env.GIMPSHOP_JPEG_DECODER === 'js' ? 'js' : 'wasm';
}

/** The backend that will decode the next file: the WASM decoder when requested and loaded, else jpeg-js. */
export function activeJpegDecoder(): JpegDecoderBackend {
  return requestedJpegDecoder() === 'wasm' && loadWasm() ? 'wasm' : 'js';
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
  if (activeJpegDecoder() === 'wasm') {
    let result = null as ReturnType<WasmDecoder['decode']>;
    wasmMessages.length = 0;
    try { result = wasm!.decode(bytes, false); } catch { result = null; }
    if (result && wasmMessages.length === 0 && result.width > 0 && result.height > 0 && result.data.length === result.width * result.height * 4) {
      const data = new Uint8Array(result.data.length);
      data.set(result.data);
      jpegDecodeBackends.wasm += 1;
      return { width: result.width, height: result.height, data, backend: 'wasm' };
    }
    jpegDecodeBackends.wasmFallbacks += 1;
  }
  const decoded = decodeJpegRgba(bytes, options);
  jpegDecodeBackends.js += 1;
  return { ...decoded, backend: 'js' };
}
