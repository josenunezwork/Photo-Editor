/**
 * Browser (and Node) loader for native/jpeg-wasm/jpeg_encoder.wasm (jpeg-encoder 0.7.1, MIT OR Apache-2.0), the
 * full-quality JPEG export's encoder: always 4:4:4, standard Annex K tables scaled by quality, as in jpeg-js.
 *
 * Reached only from the lazily imported q >= 0.90 JPEG export branch, never from boot (ADR 0011, 2026-12-11 rule).
 * The bytes are checked against the pinned sha256 before compiling, the same pin as the CLI's Node loader
 * (scripts/marketplaceBatch/jpegWasmEncoder.ts). Every failure (fetch, digest, compile, instantiate, encoder
 * refusal, trap) resolves to null and the caller writes the file with jpeg-js instead.
 */

/** sha256 of native/jpeg-wasm/jpeg_encoder.wasm; equal to the CLI loader's `JPEG_WASM_SHA256` (pinned by a test). */
export const JPEG_WASM_SHA256 = 'd78521c684a19c9f0279e43a4c5a79e3309af255eecdcfee5f66fa6d4819c6e5';

/**
 * Mode bits for a quality (1-100): baseline, standard Huffman tables, not progressive. This is what the CLI's
 * `encodeOutput` passes (`jpegWasmMode(quality)` with no options), so both write the same scan for the same pixels.
 */
export const jpegWasmExportMode = (quality: number): number => quality & 0xff;

/** After a call leaves linear memory above this, the instance is dropped (memory cannot shrink) and rebuilt. */
const RETAIN_MEMORY_BYTES = 256 * 1024 * 1024;

interface JpegExports {
  readonly memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  encode_rgba8(ptr: number, len: number, width: number, height: number, mode: number): number;
}
const REQUIRED_EXPORTS = ['memory', 'alloc', 'free', 'out_ptr', 'out_len', 'encode_rgba8'] as const;

type ModuleSource = () => Promise<BufferSource>;

const moduleUrl = () => new URL('../../../native/jpeg-wasm/jpeg_encoder.wasm', import.meta.url);

async function defaultSource(): Promise<BufferSource> {
  const url = moduleUrl();
  if (url.protocol === 'file:') {
    // Node (vitest, CLI): read from disk. The specifier is a variable so browser builds never resolve node:fs.
    const fsName = 'node:fs/promises', urlName = 'node:url';
    const fs = await import(/* @vite-ignore */ fsName) as { readFile(path: string): Promise<Uint8Array> };
    const nodeUrl = await import(/* @vite-ignore */ urlName) as { fileURLToPath(url: URL): string };
    return new Uint8Array(await fs.readFile(nodeUrl.fileURLToPath(url)));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`jpeg_encoder.wasm: HTTP ${response.status}`);
  return response.arrayBuffer();
}

let sourceOverride = null as ModuleSource | null;
let expectedSha256 = JPEG_WASM_SHA256;
let compiled = null as Promise<WebAssembly.Module | null> | null;
let instance = null as JpegExports | null;
let encodeCalls = 0;

const toHex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

async function compile(): Promise<WebAssembly.Module | null> {
  try {
    if (typeof WebAssembly !== 'object' || !globalThis.crypto?.subtle) return null;
    const bytes = await (sourceOverride ?? defaultSource)();
    const digest = toHex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
    if (digest !== expectedSha256) throw new Error(`sha256 ${digest} does not match the pinned ${expectedSha256}`);
    return await WebAssembly.compile(bytes);
  } catch (error) {
    console.warn(`jpeg-wasm: using jpeg-js (${error instanceof Error ? error.message : String(error)})`);
    return null;
  }
}

async function readyInstance(): Promise<JpegExports | null> {
  if (instance) return instance;
  compiled ??= compile();
  const module = await compiled;
  if (!module) return null;
  try {
    const exports = (await WebAssembly.instantiate(module, {})).exports;
    for (const name of REQUIRED_EXPORTS) {
      if (!(name in exports)) throw new Error(`missing export ${name}`);
    }
    instance = exports as unknown as JpegExports;
    return instance;
  } catch (error) {
    console.warn(`jpeg-wasm: using jpeg-js (${error instanceof Error ? error.message : String(error)})`);
    return null;
  }
}

/**
 * Baseline 4:4:4 JPEG bytes for RGBA8 pixels (alpha ignored, as in jpeg-js) at `quality` (1-100), or null when the
 * module is unavailable, refuses the input, or traps; the caller then encodes with jpeg-js.
 */
export async function encodeJpegWasm(data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number): Promise<Uint8Array | null> {
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) return null;
  if (width < 1 || height < 1 || width > 0xffff || height > 0xffff || data.length !== width * height * 4) return null;
  const wasm = await readyInstance();
  if (!wasm) return null;
  try {
    const ptr = wasm.alloc(data.length);
    if (!ptr) return null;
    try {
      new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data);
      encodeCalls += 1;
      if (wasm.encode_rgba8(ptr, data.length, width, height, jpegWasmExportMode(quality)) !== 1) return null;
      // Copy out: the next call reuses (and may move) the output buffer.
      return new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()).slice();
    } finally {
      wasm.free(ptr, data.length);
    }
  } catch (error) {
    // A trap leaves the instance in an unknown state: drop it; the compiled module rebuilds one next time.
    instance = null;
    console.warn(`jpeg-wasm: using jpeg-js (${error instanceof Error ? error.message : String(error)})`);
    return null;
  } finally {
    if (instance && instance.memory.buffer.byteLength > RETAIN_MEMORY_BYTES) instance = null;
  }
}

/** Test seam: how many times `encode_rgba8` was called this session. */
export function jpegWasmEncodeCalls(): number {
  return encodeCalls;
}

/** Test seam: replace the module bytes and/or the pinned digest, and forget any loaded instance. */
export function setJpegWasmSourceForTests(source: ModuleSource | null, sha256: string = JPEG_WASM_SHA256): void {
  sourceOverride = source;
  expectedSha256 = sha256;
  compiled = null;
  instance = null;
}
