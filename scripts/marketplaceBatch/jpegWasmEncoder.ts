import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const JPEG_WASM_SHA256 = '604027375dc7514c5089276ff5828a1693595eb28055183b230d69a7680e54ed';
export const JPEG_WASM_URL = new URL('../../native/jpeg-wasm/jpeg_encoder.wasm', import.meta.url);
export const JPEG_WASM_ENCODER_NAME = 'jpeg-encoder-wasm@0.7.1';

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
  encodeRgba8(data: Uint8Array, width: number, height: number, mode: number): Uint8Array | null;
}

export function instantiateJpegWasm(bytes: Uint8Array<ArrayBuffer>): JpegWasmEncoder {
  const wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports as unknown as Exports;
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
      // Copy out with .slice(): the next WASM encode reuses and may move the output buffer.
      return new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()).slice();
    },
  };
}

const cache = new Map<string, JpegWasmEncoder | null>();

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

export function jpegEncoderSetting(env: NodeJS.ProcessEnv = process.env): 'wasm' | 'js' {
  const value = env.GIMPSHOP_JPEG_ENCODER?.trim().toLowerCase();
  return value === 'js' ? 'js' : 'wasm';
}
