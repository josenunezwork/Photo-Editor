// Node-only loader for native/colour-wasm/colour.wasm: ICC transforms (moxcms), WebP decode (image-webp) and CMYK JPEG
// decode (zune-jpeg) for the CLI/Method source decode. Never imported by src/: the browser decodes through the editor.
// The caller passes the pinned sha256 (decode.ts holds it, so the decode-cache identity, which hashes decode.ts, moves
// with the binary); a binary that does not match is never instantiated.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const COLOUR_WASM_URL = new URL('../../native/colour-wasm/colour.wasm', import.meta.url);

/** Rendering intents as the wasm numbers them (ICC header order). */
export const COLOUR_INTENT = { perceptual: 0, relative: 1, saturation: 2, absolute: 3 } as const;

interface Exports {
  readonly memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  out_width(): number;
  out_height(): number;
  out_flags(): number;
  release_output(): void;
  transform_rgba8(iccPtr: number, iccLen: number, pxPtr: number, pxLen: number, intent: number): number;
  decode_webp_rgba(ptr: number, len: number): number;
  decode_cmyk_jpeg_to_srgb(ptr: number, len: number, iccPtr: number, iccLen: number, intent: number): number;
}

export interface DecodedRgba {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha RGBA8, a fresh copy owned by the caller. */
  readonly rgba: Uint8Array;
  readonly hasAlpha: boolean;
}

export interface ColourWasm {
  /**
   * Converts straight-alpha RGBA8 in place from `icc` (an RGB or grey profile, matrix/TRC or LUT) to sRGB, alpha
   * untouched. False when the profile is unreadable or not RGB/grey; `rgba` is then unchanged.
   */
  transformRgba8(icc: Uint8Array, rgba: Uint8Array, intent?: number): boolean;
  /** A WebP's first frame as straight-alpha RGBA8, profile not applied; null when the data does not decode. */
  decodeWebp(bytes: Uint8Array): DecodedRgba | null;
  /** A 4-component (CMYK/YCCK) JPEG through its CMYK `icc` to sRGB RGBA8; null when either does not decode. */
  decodeCmykJpeg(bytes: Uint8Array, icc: Uint8Array, intent?: number): DecodedRgba | null;
}

function instantiate(bytes: Uint8Array<ArrayBuffer>): ColourWasm {
  const wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports as unknown as Exports;
  // Each call copies its inputs into the instance and frees them before returning; the output buffer stays in the
  // instance (reused by the next call) and is released once a call has copied it out.
  const withInputs = <T>(inputs: readonly Uint8Array[], call: (ptrs: number[]) => T): T | null => {
    const ptrs: number[] = [];
    try {
      for (const input of inputs) {
        const ptr = wasm.alloc(input.length);
        if (!ptr) return null;
        ptrs.push(ptr);
        new Uint8Array(wasm.memory.buffer, ptr, input.length).set(input);
      }
      return call(ptrs);
    } finally {
      ptrs.forEach((ptr, index) => wasm.free(ptr, inputs[index]!.length));
    }
  };
  const takeOutput = (): DecodedRgba => {
    const width = wasm.out_width(), height = wasm.out_height();
    const rgba = new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()).slice();
    const hasAlpha = (wasm.out_flags() & 1) === 1;
    wasm.release_output();
    return { width, height, rgba, hasAlpha };
  };
  return {
    transformRgba8(icc, rgba, intent = COLOUR_INTENT.perceptual) {
      if (rgba.length === 0 || rgba.length % 4 !== 0) return false;
      return withInputs([icc, rgba], ([iccPtr, pxPtr]) => {
        if (wasm.transform_rgba8(iccPtr!, icc.length, pxPtr!, rgba.length, intent) !== 1) return false;
        rgba.set(new Uint8Array(wasm.memory.buffer, pxPtr!, rgba.length));
        return true;
      }) ?? false;
    },
    decodeWebp(bytes) {
      return withInputs([bytes], ([ptr]) => (wasm.decode_webp_rgba(ptr!, bytes.length) === 1 ? takeOutput() : null));
    },
    decodeCmykJpeg(bytes, icc, intent = COLOUR_INTENT.perceptual) {
      return withInputs([bytes, icc], ([ptr, iccPtr]) =>
        (wasm.decode_cmyk_jpeg_to_srgb(ptr!, bytes.length, iccPtr!, icc.length, intent) === 1 ? takeOutput() : null));
    },
  };
}

const cache = new Map<string, ColourWasm | null>();

/**
 * The process's colour helpers, instantiated once per (location, sha); null if the binary is missing, does not match
 * `expectedSha256`, or fails to instantiate. Each failure prints one stderr line per process and location.
 */
export function loadColourWasm(expectedSha256: string, url: URL = COLOUR_WASM_URL): ColourWasm | null {
  const key = `${url.href}#${expectedSha256}`;
  if (cache.has(key)) return cache.get(key)!;
  let loaded = null as ColourWasm | null;
  try {
    const bytes = new Uint8Array(readFileSync(url));
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== expectedSha256) throw new Error(`sha256 ${digest} does not match the pinned ${expectedSha256}`);
    loaded = instantiate(bytes);
  } catch (error) {
    console.error(`colour-wasm: using the legacy colour decoders (${error instanceof Error ? error.message : String(error)})`);
  }
  cache.set(key, loaded);
  return loaded;
}
