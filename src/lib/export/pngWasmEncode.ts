/**
 * Browser (and Node) loader for native/png-wasm/png_encoder.wasm (the png crate with fdeflate/zlib), the PNG export's
 * and PNG Size Pack's encoder. It writes a PNG whose decoded pixels equal the input exactly (lossless), so
 * pngWriter.ts stays the reference: the bytes differ, the pixels do not.
 *
 * Reached only from lazily imported export paths, never from boot (ADR 0011). The bytes are checked against the
 * pinned sha256 before compiling, the same pin as the CLI's Node loader (the CLI's Node loader under scripts/catalogue). Every
 * failure (fetch, digest, compile, instantiate, encoder refusal, trap) resolves to null and the caller writes the file
 * with pngWriter instead. A load failure or a trap sets one session latch that keeps every later export on JS, so the
 * same pixels give the same bytes all session. An export that finished before the latch was set keeps its WASM bytes.
 */

/** sha256 of native/png-wasm/png_encoder.wasm; equal to the CLI loader's `PNG_WASM_SHA256` (pinned by a test). */
export const PNG_WASM_SHA256 = '6aa2d8e3ecf764b3b52959350525f983bf1a28f3578fc15e1c46c49fe3663705';

/** Mode word: low byte row filter (5 adaptive), next byte zlib level (1-9) or 0 for fdeflate. */
const modeWord = (filter: number, deflate: number) => (deflate << 8) | filter;
/** At most 256 colors go as a palette, and a picture without transparency leaves its alpha out: the same pixels, a smaller file. */
const SLIM = 0x1_0000;
/** Browser Export PNG: adaptive filter, zlib level 2 (smaller than pngWriter's fast path and faster). */
export const PNG_WASM_EXPORT_MODE = modeWord(5, 2) | SLIM;
/** PNG Size Pack and saves: adaptive filter, zlib level 3. */
export const PNG_WASM_PACK_MODE = modeWord(5, 3);
/** The clipboard's PNG: "up" filter, fdeflate. 24 megapixels take 0.2 s instead of 0.8 s, and 54 MB instead of 34 MB. */
export const PNG_WASM_CLIPBOARD_MODE = modeWord(2, 0);

/** After a call leaves linear memory above this, the instance is dropped (memory cannot shrink) and rebuilt. */
const RETAIN_MEMORY_BYTES = 256 * 1024 * 1024;

interface PngExports {
  readonly memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  out_ptr(): number;
  out_len(): number;
  encode_rgba8(ptr: number, len: number, width: number, height: number, mode: number): number;
}
const REQUIRED_EXPORTS = ['memory', 'alloc', 'free', 'out_ptr', 'out_len', 'encode_rgba8'] as const;

type ModuleSource = () => Promise<BufferSource>;

const moduleUrl = () => new URL('../../../native/png-wasm/png_encoder.wasm', import.meta.url);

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
  if (!response.ok) throw new Error(`png_encoder.wasm: HTTP ${response.status}`);
  return response.arrayBuffer();
}

let sourceOverride = null as ModuleSource | null;
let expectedSha256 = PNG_WASM_SHA256;
let compiled = null as Promise<WebAssembly.Module | null> | null;
let instance = null as PngExports | null;
/** The one in-flight instantiation, shared so concurrent exports never build (and encode on) separate instances. */
let instantiating = null as Promise<PngExports | null> | null;
/** Set by any load failure or trap; once set, every export this session goes to pngWriter. */
let latched = false;
/** Bumped by the test seam so an instantiation started before a reset cannot install itself afterwards. */
let generation = 0;
let encodeCalls = 0;

const toHex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

async function compile(): Promise<WebAssembly.Module | null> {
  try {
    if (typeof WebAssembly !== 'object' || !globalThis.crypto?.subtle) return null;
    const bytes = await (sourceOverride ?? defaultSource)();
    const digest = toHex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
    if (digest !== expectedSha256) throw new Error(`sha256 ${digest} does not match the pinned ${expectedSha256}`);
    return await WebAssembly.compile(bytes);
  } catch {
    return null;
  }
}

function latch(): null {
  latched = true;
  instance = null;
  return null;
}

async function instantiate(): Promise<PngExports | null> {
  const started = generation;
  compiled ??= compile();
  const module = await compiled;
  if (started !== generation) return null;
  if (!module) return latch();
  try {
    const exports = (await WebAssembly.instantiate(module, {})).exports;
    for (const name of REQUIRED_EXPORTS) {
      if (!(name in exports)) throw new Error(`missing export ${name}`);
    }
    if (started !== generation) return null;
    instance = exports as unknown as PngExports;
    return instance;
  } catch {
    return started === generation ? latch() : null;
  }
}

async function readyInstance(): Promise<PngExports | null> {
  if (latched) return null;
  if (instance) return instance;
  if (!instantiating) {
    const pending = instantiate().finally(() => { if (instantiating === pending) instantiating = null; });
    instantiating = pending;
  }
  return instantiating;
}

/**
 * Lossless RGBA8 PNG bytes for straight-alpha pixels, or null when the module is unavailable, refuses the input,
 * or traps; the caller then encodes with pngWriter.
 */
export async function encodePngWasm(data: Uint8Array | Uint8ClampedArray, width: number, height: number, mode: number): Promise<Uint8Array | null> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || data.length !== width * height * 4) return null;
  let wasm = await readyInstance();
  // Another export may have trapped (latched) or dropped the instance while this one waited: re-check after the await.
  while (wasm && !latched && wasm !== instance) wasm = await readyInstance();
  if (!wasm || latched) return null;
  try {
    const ptr = wasm.alloc(data.length);
    if (!ptr) return null;
    try {
      new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data);
      encodeCalls += 1;
      if (wasm.encode_rgba8(ptr, data.length, width, height, mode) !== 1) return null;
      // Copy out: the next call reuses (and may move) the output buffer.
      return new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()).slice();
    } finally {
      wasm.free(ptr, data.length);
    }
  } catch {
    // A trap leaves the instance in an unknown state. Latch the session to pngWriter so the same pixels give the same
    // bytes on every later export (ADR 0011 rule 2); only the test seam clears the latch.
    return latch();
  } finally {
    if (instance && instance.memory.buffer.byteLength > RETAIN_MEMORY_BYTES) instance = null;
  }
}

/** Test seam: how many times `encode_rgba8` was called this session. */
export function pngWasmEncodeCalls(): number {
  return encodeCalls;
}

/** Test seam: replace the module bytes and/or the pinned digest, and forget any loaded instance. */
export function setPngWasmSourceForTests(source: ModuleSource | null, sha256: string = PNG_WASM_SHA256): void {
  sourceOverride = source;
  expectedSha256 = sha256;
  compiled = null;
  instance = null;
  instantiating = null;
  latched = false;
  generation += 1;
}
