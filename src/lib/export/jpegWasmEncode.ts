/**
 * Browser (and Node) loader for native/jpeg-wasm/jpeg_encoder.wasm. Every JPEG export takes its smaller encoder
 * (native/jpeg-wasm/src/small.rs): full color from quality 90 on, below that color at half size where the picture loses
 * nothing by it. The CLI writes with the same binary's other encoder (jpeg-encoder 0.7.1, MIT OR Apache-2.0).
 *
 * Reached only from the lazily imported JPEG export branch, never from boot (ADR 0011, 2026-12-11 rule).
 * The bytes are checked against the pinned sha256 before compiling, the same pin as the CLI's Node loader
 * (scripts/marketplaceBatch/jpegWasmEncoder.ts). Every failure (fetch, digest, compile, instantiate, encoder
 * refusal, trap) resolves to null and the caller writes the file with jpeg-js (or, below 90, the canvas) instead. A load failure (fetch, digest,
 * compile, instantiate) or a trap sets one session latch that keeps every later export on jpeg-js, including exports
 * already waiting on the module, so the same pixels give the same bytes all session (ADR 0011 rule 2). An export that
 * finished before the latch was set keeps its WASM bytes.
 */

/** sha256 of native/jpeg-wasm/jpeg_encoder.wasm; equal to the CLI loader's `JPEG_WASM_SHA256` (pinned by a test). */
export const JPEG_WASM_SHA256 = '604027375dc7514c5089276ff5828a1693595eb28055183b230d69a7680e54ed';

/**
 * Mode bits for a quality (1-100): the smaller encoder, in progressive scans. From 95 on, the quality of the Print
 * choice, the file has one plain scan: it is 4 percent larger and opens in every print shop's program.
 */
export const jpegWasmExportMode = (quality: number): number => (quality & 0xff) | (quality >= 95 ? 0x400 : 0x600);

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
/** The one in-flight instantiation, shared so concurrent exports never build (and encode on) separate instances. */
let instantiating = null as Promise<JpegExports | null> | null;
/** Set by any load failure or trap; once set, every export this session goes to jpeg-js. */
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

async function instantiate(): Promise<JpegExports | null> {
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
    instance = exports as unknown as JpegExports;
    return instance;
  } catch {
    return started === generation ? latch() : null;
  }
}

async function readyInstance(): Promise<JpegExports | null> {
  if (latched) return null;
  if (instance) return instance;
  if (!instantiating) {
    const pending = instantiate().finally(() => { if (instantiating === pending) instantiating = null; });
    instantiating = pending;
  }
  return instantiating;
}

/**
 * Baseline 4:4:4 JPEG bytes for RGBA8 pixels (alpha ignored, as in jpeg-js) at `quality` (1-100), or null when the
 * module is unavailable, refuses the input, or traps; the caller then encodes with jpeg-js.
 */
export async function encodeJpegWasm(data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number): Promise<Uint8Array | null> {
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) return null;
  if (width < 1 || height < 1 || width > 0xffff || height > 0xffff || data.length !== width * height * 4) return null;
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
      if (wasm.encode_rgba8(ptr, data.length, width, height, jpegWasmExportMode(quality)) !== 1) return null;
      // Copy out: the next call reuses (and may move) the output buffer.
      return new Uint8Array(wasm.memory.buffer, wasm.out_ptr(), wasm.out_len()).slice();
    } finally {
      wasm.free(ptr, data.length);
    }
  } catch {
    // A trap leaves the instance in an unknown state. Latch the session to jpeg-js so the same pixels give the same
    // bytes on every later export (ADR 0011 rule 2); only the test seam clears the latch.
    return latch();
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
  instantiating = null;
  latched = false;
  generation += 1;
}
