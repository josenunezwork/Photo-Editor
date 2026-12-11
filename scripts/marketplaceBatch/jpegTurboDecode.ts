// Fast JPEG → RGBA8 decode for the CLI/Method source decoder (`decode.ts`): libjpeg-turbo through a Node-API add-on
// (`@julusian/jpeg-turbo`, prebuilt for darwin/linux/win, Apache-2.0 binding over IJG/BSD libjpeg-turbo). When the
// add-on does not load, decoding falls back silently to the vendored jpeg-js (`jpegDecodeRgba.ts`), so a machine without
// it gets exactly the pre-turbo pixels rather than a third decoder's. GIMPSHOP_JPEG_DECODER=turbo|wasm|js picks the
// backend (default turbo); `wasm` (mozjpeg's decoder, `@jsquash/jpeg`, a devDependency) is opt-in for benches only and
// also falls back to jpeg-js.
//
// None of the backends colour-manages or reads EXIF orientation: callers get the stored raster, exactly as jpeg-js gives
// it, and apply ICC and orientation themselves. Only 8-bit 1- and 3-component JPEGs come here (decode.ts refuses the
// rest first); limits are the caller's.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { decodeJpegRgba, type JpegRgbaImage } from './jpegDecodeRgba';

export type JpegDecoderBackend = 'turbo' | 'wasm' | 'js';

/** Exact installed versions the decode cache identity in decode.ts names; jpegTurboDecode.test.ts checks they match. */
export const JPEG_TURBO_PACKAGE = '@julusian/jpeg-turbo';
export const JPEG_WASM_PACKAGE = '@jsquash/jpeg';

/** How many JPEGs each backend decoded in this process (tests and receipts read it; never reset). */
export const jpegDecodeBackends: Record<JpegDecoderBackend, number> = { turbo: 0, wasm: 0, js: 0 };

interface TurboResult { readonly data: Buffer; readonly width: number; readonly height: number; readonly size: number }
interface TurboBinding {
  readonly FORMAT_RGBA: number;
  decompressSync(image: Buffer, out: Buffer, options: { format: number }): TurboResult;
  decompressSync(image: Buffer, options: { format: number }): TurboResult;
}
interface WasmDecoder { decode(bytes: Uint8Array, preserveOrientation: boolean): { width: number; height: number; data: Uint8ClampedArray } | null }

const require = createRequire(import.meta.url);
let turbo = undefined as TurboBinding | null | undefined;
let wasm = undefined as WasmDecoder | null | undefined;

function loadTurbo(): TurboBinding | null {
  if (turbo !== undefined) return turbo;
  try { turbo = require(JPEG_TURBO_PACKAGE) as TurboBinding; }
  catch { turbo = null; }
  return turbo;
}

/** Instantiates the mozjpeg decoder synchronously (decodeSource is synchronous); null when it does not load. */
function loadWasm(): WasmDecoder | null {
  if (wasm !== undefined) return wasm;
  try {
    const factory = (require(JPEG_WASM_PACKAGE + '/codec/dec/mozjpeg_dec.js') as { default: (arg: object) => unknown }).default;
    const module = new WebAssembly.Module(readFileSync(require.resolve(JPEG_WASM_PACKAGE + '/codec/dec/mozjpeg_dec.wasm')));
    const arg = {
      noInitialRun: true,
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

/** The backend GIMPSHOP_JPEG_DECODER asks for (default turbo); unknown values mean the default. */
export function requestedJpegDecoder(): JpegDecoderBackend {
  const value = process.env.GIMPSHOP_JPEG_DECODER;
  return value === 'wasm' || value === 'js' ? value : 'turbo';
}

/** The backend that will actually decode: the requested one when it loads, else jpeg-js. */
export function activeJpegDecoder(): JpegDecoderBackend {
  const requested = requestedJpegDecoder();
  if (requested === 'turbo') return loadTurbo() ? 'turbo' : 'js';
  if (requested === 'wasm') return loadWasm() ? 'wasm' : 'js';
  return 'js';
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
  const backend = activeJpegDecoder();
  if (backend === 'turbo') {
    const binding = turbo!;
    const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size = jpegFrameSize(bytes);
    if (size !== null) {
      const data = new Uint8Array(size.width * size.height * 4);
      const out = binding.decompressSync(input, Buffer.from(data.buffer, 0, data.byteLength), { format: binding.FORMAT_RGBA });
      if (out.width === size.width && out.height === size.height && out.size === data.byteLength) {
        jpegDecodeBackends.turbo += 1;
        return { width: out.width, height: out.height, data, backend };
      }
    }
    const out = binding.decompressSync(input, { format: binding.FORMAT_RGBA });
    const data = new Uint8Array(out.size);
    data.set(out.data.subarray(0, out.size));
    jpegDecodeBackends.turbo += 1;
    return { width: out.width, height: out.height, data, backend };
  }
  if (backend === 'wasm') {
    const result = wasm!.decode(bytes, false);
    if (!result) throw new Error('jpeg-wasm-decode-failed');
    const data = new Uint8Array(result.data.length);
    data.set(result.data);
    jpegDecodeBackends.wasm += 1;
    return { width: result.width, height: result.height, data, backend };
  }
  const decoded = decodeJpegRgba(bytes, options);
  jpegDecodeBackends.js += 1;
  return { ...decoded, backend };
}

/** Width and height from the first SOF marker, or null when none is found before the scan. */
function jpegFrameSize(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { offset += 2; continue; }
    if (marker === 0xda || marker === 0xd9) return null;
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += 2 + length;
  }
  return null;
}
