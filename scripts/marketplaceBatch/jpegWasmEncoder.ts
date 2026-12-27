// Node-only loader for native/jpeg-wasm/jpeg_encoder.wasm (jpeg-encoder 0.7.1, MIT OR Apache-2.0, IJG tables), the
// CLI JPEG exports' encoder. Never imported by src/: the browser keeps its own encoders. The binary's sha256 is pinned
// below; a binary that does not match is never instantiated and the caller falls back to jpeg-js.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** sha256 of native/jpeg-wasm/jpeg_encoder.wasm as built by native/jpeg-wasm/build.sh. */
export const JPEG_WASM_SHA256 = 'c742174b1856f0d983de9e021c8a3531fbecf6a2e95b176a71ca5480dec2fb3b';
export const JPEG_WASM_URL = new URL('../../native/jpeg-wasm/jpeg_encoder.wasm', import.meta.url);
/** Recorded as `encoder.name` in reports; the crate version is part of the name. */
export const JPEG_WASM_ENCODER_NAME = 'jpeg-encoder-wasm@0.7.1';

/** Mode bits: low byte quality (1-100), bit 8 optimised Huffman tables, bit 9 progressive. Sampling is always 4:4:4. Bit 10 is the browser's smaller JPEG (`small.rs`), not used here. */
export const jpegWasmMode = (quality: number, options: { optimizeHuffman?: boolean; progressive?: boolean } = {}) =>
  (quality & 0xff) | (options.optimizeHuffman ? 0x100 : 0) | (options.progressive ? 0x200 : 0);

interface Exports {
  readonly memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  encode_rgba8(ptr: number, len: number, width: number, height: number, mode: number): number;
}

export interface JpegWasmEncoder {
  /** Baseline 4:4:4 JPEG bytes for RGBA8 pixels (alpha ignored), or null if the encoder failed. */
  encodeRgba8(data: Uint8Array, width: number, height: number, mode: number): Uint8Array | null;
}

export function instantiateJpegWasm(bytes: Uint8Array<ArrayBuffer>): JpegWasmEncoder {
  const wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports as unknown as Exports;
  // One input allocation per process, grown on demand and reused across images.
  let inPtr = 0, inCap = 0;
  return {
    encodeRgba8(data, width, height, mode) {
      if (data.length !== width * height * 4) return null;
      if (data.length > inCap) {
        if (inPtr) wasm.free(inPtr, inCap);
        inPtr = wasm.alloc(data.length); inCap = inPtr ? data.length : 0;
        if (!inPtr) return null;
      }
      new Uint8Array(wasm.memory.buffer, inPtr, data.length).set(data);
      if (wasm.encode_rgba8(inPtr, data.length, width, height, mode) !== 1) return null;
      // Copy out: the next call reuses (and may move) the output buffer.
      return new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()).slice();
    },
  };
}

const cache = new Map<string, JpegWasmEncoder | null>();

/**
 * The process's encoder, instantiated once; null if the binary is missing, does not match the pinned sha256, or
 * fails to instantiate. Each failure prints one stderr line per process and location.
 */
export function loadJpegWasmEncoder(url: URL = JPEG_WASM_URL, expectedSha256 = JPEG_WASM_SHA256): JpegWasmEncoder | null {
  const key = `${url.href}#${expectedSha256}`;
  if (cache.has(key)) return cache.get(key)!;
  let encoder = null as JpegWasmEncoder | null;
  try {
    const bytes = new Uint8Array(readFileSync(url));
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== expectedSha256) throw new Error(`sha256 ${digest} does not match the pinned ${expectedSha256}`);
    encoder = instantiateJpegWasm(bytes);
  } catch (error) {
    console.error(`jpeg-wasm: using jpeg-js (${error instanceof Error ? error.message : String(error)})`);
  }
  cache.set(key, encoder);
  return encoder;
}

/** `GIMPSHOP_JPEG_ENCODER`: `js` forces jpeg-js; unset or `wasm` uses the wasm encoder when it loads. */
export function jpegEncoderSetting(env: NodeJS.ProcessEnv = process.env): 'wasm' | 'js' {
  const value = env.GIMPSHOP_JPEG_ENCODER?.trim().toLowerCase();
  return value === 'js' ? 'js' : 'wasm';
}
