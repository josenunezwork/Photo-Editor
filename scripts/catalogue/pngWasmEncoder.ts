// Node-only loader for native/png-wasm/png_encoder.wasm, the CLI Method save's PNG encoder. Never imported by src/:
// the browser Method keeps the JS encoders. The binary's sha256 is pinned below, so the saved-Look digest of this
// file covers the bytes it runs; a binary that does not match is never instantiated.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Rgba8Pixels } from '@/lib/export/pngWriter';
import type { LocalMethodPngEncoders } from '@/lib/automation/generalImage/methodOutputs';

/** sha256 of native/png-wasm/png_encoder.wasm as built by native/png-wasm/build.sh. */
export const PNG_WASM_SHA256 = 'c112456c7f57acb76c1a9fcbe68659028c93eca34688a959963fbc997c152089';
export const PNG_WASM_URL = new URL('../../native/png-wasm/png_encoder.wasm', import.meta.url);

/** Low byte: row filter (0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth, 5 Adaptive, 6 MinEntropy); next byte: 0 fdeflate, 1-9 zlib level. */
export const pngWasmMode = (filter: number, deflate: number) => (deflate << 8) | filter;
// Chosen by scripts/bench/pngWasm/measure.ts on 12 MP photo-like pixels (fdeflate was about twice the JS size).
/** Hidden original layer: adaptive filter, zlib level 2 (no larger than the JS level 1, about 2.4x faster). */
export const PNG_WASM_FAST = pngWasmMode(5, 2);
/** Hidden mask: the Up filter (all zero where a mask row repeats the one above), zlib level 1. */
export const PNG_WASM_MASK = pngWasmMode(2, 1);
/** result.png and the result layer, the delivered file: adaptive filter, zlib level 3 (about +8% over JS level 6, 2.3x faster). */
export const PNG_WASM_RESULT = pngWasmMode(5, 3);

interface PngWasmExports {
  readonly memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  encode_rgba8(ptr: number, len: number, width: number, height: number, mode: number): number;
  encode_mask(ptr: number, len: number, width: number, height: number, mode: number): number;
}

export interface PngWasmEncoder {
  /** PNG bytes for straight-alpha RGBA8 pixels, or null if the encoder failed (the caller then uses JS). */
  encodeRgba8(pixels: Rgba8Pixels, mode: number): Uint8Array | null;
  /** The mask as an RGBA8 PNG (R=G=B=value, A=255), or null on failure. */
  encodeMask(mask: Uint8Array, width: number, height: number, mode?: number): Uint8Array | null;
}

/**
 * An encoder over instances from `newInstance`. Anything the wasm throws (a trap such as `unreachable` after an
 * allocation failure under panic=abort, or a JS RangeError while copying) is caught: that call returns null, so the
 * caller falls back to JS, and the instance is dropped, because a trapped instance's allocator and output buffer may be
 * half-updated. The next call starts a fresh instance.
 */
function pngWasmEncoderFrom(newInstance: () => PngWasmExports): PngWasmEncoder {
  let wasm = null as PngWasmExports | null;
  // One input allocation per instance, grown on demand and reused across photos.
  let inPtr = 0, inCap = 0;
  const run = (data: Uint8Array, call: (wasm: PngWasmExports, ptr: number) => number): Uint8Array | null => {
    try {
      if (!wasm) { wasm = newInstance(); inPtr = 0; inCap = 0; }
      if (data.length > inCap) {
        if (inPtr) wasm.free(inPtr, inCap);
        inPtr = wasm.alloc(data.length); inCap = inPtr ? data.length : 0;
        if (!inPtr) return null;
      }
      new Uint8Array(wasm.memory.buffer, inPtr, data.length).set(data);
      if (call(wasm, inPtr) !== 1) return null;
      // Copy out: the next call reuses (and may move) the output buffer.
      return new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()).slice();
    } catch (error) {
      wasm = null;
      if (!trapLogged) console.error(`png-wasm: the encoder trapped (${error instanceof Error ? error.message : String(error)}); starting a fresh instance`);
      trapLogged = true;
      return null;
    }
  };
  return {
    encodeRgba8: (pixels, mode) => run(pixels.data, (wasm, ptr) => wasm.encode_rgba8(ptr, pixels.data.length, pixels.width, pixels.height, mode)),
    encodeMask: (mask, width, height, mode = PNG_WASM_MASK) => run(mask, (wasm, ptr) => wasm.encode_mask(ptr, mask.length, width, height, mode)),
  };
}
let trapLogged = false;

function instantiate(bytes: Uint8Array<ArrayBuffer>): PngWasmEncoder {
  const module = new WebAssembly.Module(bytes);
  // The first instance is made here so a binary that cannot instantiate is reported by the loader, not per photo.
  let first: PngWasmExports | null = new WebAssembly.Instance(module, {}).exports as unknown as PngWasmExports;
  return pngWasmEncoderFrom(() => {
    const next = first ?? new WebAssembly.Instance(module, {}).exports as unknown as PngWasmExports;
    first = null;
    return next;
  });
}

const cache = new Map<string, PngWasmEncoder | null>();

/**
 * The process's encoder, instantiated once; null if the binary is missing, does not match `PNG_WASM_SHA256`, or
 * fails to instantiate. Each failure prints one stderr line per process and location.
 */
export function loadPngWasmEncoder(url: URL = PNG_WASM_URL, expectedSha256 = PNG_WASM_SHA256): PngWasmEncoder | null {
  const key = `${url.href}#${expectedSha256}`;
  if (cache.has(key)) return cache.get(key)!;
  let encoder = null as PngWasmEncoder | null;
  try {
    const bytes = new Uint8Array(readFileSync(url));
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== expectedSha256) throw new Error(`sha256 ${digest} does not match the pinned ${expectedSha256}`);
    encoder = instantiate(bytes);
  } catch (error) {
    console.error(`png-wasm: using the JS PNG encoder (${error instanceof Error ? error.message : String(error)})`);
  }
  cache.set(key, encoder);
  return encoder;
}

/** Thrown by `wasmLocalMethodPngEncoders` when the wasm cannot encode an entry; the caller re-saves the photo with JS. */
export class PngWasmEncodeError extends Error {}

/** The Method save's encoders on the wasm route; any failed entry throws `PngWasmEncodeError`. */
export function wasmLocalMethodPngEncoders(encoder: PngWasmEncoder): LocalMethodPngEncoders {
  const must = (bytes: Uint8Array | null, entry: string) => {
    if (!bytes) throw new PngWasmEncodeError(`png-wasm: ${entry} failed to encode`);
    return bytes;
  };
  return {
    result: pixels => must(encoder.encodeRgba8(pixels, PNG_WASM_RESULT), 'result'),
    hidden: pixels => must(encoder.encodeRgba8(pixels, PNG_WASM_FAST), 'hidden layer'),
    mask: (mask, width, height) => must(encoder.encodeMask(mask, width, height, PNG_WASM_MASK), 'mask'),
  };
}
