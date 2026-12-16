/**
 * Browser (and Node) lazy loader for `native/colour-wasm/icc_transform.wasm` (`moxcms`, BSD-3-Clause OR Apache-2.0,
 * compiled with WebAssembly SIMD and without the CLI's WebP/CMYK codecs). Converts straight-alpha RGBA8 pixels in
 * place from an embedded or `nclx`-synthesised RGB or grey ICC profile to sRGB, streaming in fixed 4 MiB chunks so
 * linear memory stays bounded even for 67 MP HEIC photos.
 *
 * Reached only from the lazy HEIC decode path (`foreignImageDecode.ts`), never from boot (ADR 0011, 2026-12-11 rule).
 * The bytes are checked against the pinned SHA-256 before compiling. Load failures (fetch, digest, compile,
 * instantiate) and traps latch the session to the stand-in PNG + browser decode fallback so one session produces
 * consistent outputs (ADR 0011 rule 2). A profile refusal (corrupt profile, CMYK, or a LUT profile omitted from the
 * slim build) leaves `rgba` untouched and returns false without latching, so that photo falls back to the browser
 * decoder while later Display P3 photos still convert in place.
 */

/** sha256 of native/colour-wasm/icc_transform.wasm as built by `native/colour-wasm/build.sh --icc`. */
export const ICC_TRANSFORM_WASM_SHA256 = 'a98b9c2ff23d49ac541a13c7b7669302c85d6fcdf05dec318a101e5448c98bc0';

/** Rendering intents as the WASM numbers them (ICC header order). Chromium's skcms uses perceptual. */
export const ICC_INTENT = { perceptual: 0, relative: 1, saturation: 2, absolute: 3 } as const;

/** Fixed streaming chunk size: 1,048,576 pixels (4 MiB), keeping peak WASM linear memory under ~8 MiB. */
export const ICC_TRANSFORM_CHUNK_BYTES = 4 * 1024 * 1024;

/** After a call leaves linear memory above this, the instance is dropped so memory can be collected. */
const RETAIN_MEMORY_BYTES = 64 * 1024 * 1024;
/** Smallest valid ICC header size (128-byte header). */
const MIN_ICC_BYTES = 128;

interface IccTransformExports {
  readonly memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  prepare_transform(iccPtr: number, iccLen: number, intent: number): number;
  apply_transform_rgba8(pxPtr: number, pxLen: number): number;
  clear_transform(): void;
}
const REQUIRED_EXPORTS = ['memory', 'alloc', 'free', 'prepare_transform', 'apply_transform_rgba8', 'clear_transform'] as const;

type ModuleSource = () => Promise<BufferSource>;

const moduleUrl = () => new URL('../../../native/colour-wasm/icc_transform.wasm', import.meta.url);

async function defaultSource(): Promise<BufferSource> {
  const url = moduleUrl();
  if (url.protocol === 'file:') {
    // Node (vitest, CLI): read from disk. Variable specifiers keep node:* out of browser builds.
    const fsName = 'node:fs/promises', urlName = 'node:url';
    const fs = await import(/* @vite-ignore */ fsName) as { readFile(path: string): Promise<Uint8Array> };
    const nodeUrl = await import(/* @vite-ignore */ urlName) as { fileURLToPath(url: URL): string };
    return new Uint8Array(await fs.readFile(nodeUrl.fileURLToPath(url)));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`icc_transform.wasm: HTTP ${String(response.status)}`);
  return response.arrayBuffer();
}

let sourceOverride = null as ModuleSource | null;
let expectedSha256 = ICC_TRANSFORM_WASM_SHA256;
let compiled = null as Promise<WebAssembly.Module | null> | null;
let instance = null as IccTransformExports | null;
/** Shared in-flight instantiation so concurrent callers never build separate instances. */
let instantiating = null as Promise<IccTransformExports | null> | null;
/** Set on any load failure or trap; once set, every call this session falls back to the browser PNG route. */
let latched = false;
/** Bumped by the test seam so an instantiation started before a reset cannot install itself afterwards. */
let generation = 0;
let transformCalls = 0;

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

function latch(): false {
  latched = true;
  instance = null;
  return false;
}

async function instantiate(): Promise<IccTransformExports | null> {
  const started = generation;
  compiled ??= compile();
  const module = await compiled;
  if (started !== generation) return null;
  if (!module) {
    latch();
    return null;
  }
  try {
    const exports = (await WebAssembly.instantiate(module, {})).exports;
    for (const name of REQUIRED_EXPORTS) {
      if (!(name in exports)) throw new Error(`missing export ${name}`);
    }
    if (started !== generation) return null;
    instance = exports as unknown as IccTransformExports;
    return instance;
  } catch {
    if (started === generation) latch();
    return null;
  }
}

async function readyInstance(): Promise<IccTransformExports | null> {
  if (latched) return null;
  if (instance) return instance;
  if (!instantiating) {
    const pending = instantiate().finally(() => { if (instantiating === pending) instantiating = null; });
    instantiating = pending;
  }
  return instantiating;
}

/**
 * Thrown when a chunk after the first fails (a trap or an allocation failure): the earlier chunks of `rgba` are already
 * sRGB and cannot be restored without keeping whole-raster originals, so the caller must re-decode the photo and take
 * the fallback route. A failure before any pixel is written returns false with `rgba` untouched instead.
 */
export class IccPartialConversionError extends Error {
  constructor() { super('ICC conversion failed after part of the raster was converted'); this.name = 'IccPartialConversionError'; }
}

/**
 * Converts straight-alpha RGBA8 `rgba` in place from `icc` (RGB matrix/TRC or grey profile) to sRGB, preserving alpha.
 * Returns true when converted; returns false (leaving `rgba` unchanged on profile refusal, unavailability or a first-chunk failure; throws `IccPartialConversionError` if a later chunk fails) so the
 * caller can fall back to the stand-in PNG + browser decode route.
 */
export async function transformIccRgba8Wasm(
  icc: Uint8Array,
  rgba: Uint8Array | Uint8ClampedArray,
  intent: number = ICC_INTENT.perceptual,
): Promise<boolean> {
  const outcome = { partial: false };
  const done = await convert(icc, rgba, intent, outcome);
  if (outcome.partial) throw new IccPartialConversionError();
  return done;
}

async function convert(
  icc: Uint8Array,
  rgba: Uint8Array | Uint8ClampedArray,
  intent: number,
  outcome: { partial: boolean },
): Promise<boolean> {
  if (icc.byteLength < MIN_ICC_BYTES || rgba.length === 0 || rgba.length % 4 !== 0) return false;
  let wasm = await readyInstance();
  // Re-check after awaiting: another call may have trapped (latched) or retired the instance.
  while (wasm && !latched && wasm !== instance) wasm = await readyInstance();
  if (!wasm || latched) return false;
  let iccPtr = 0;
  let bufPtr = 0;
  let bufLen = 0;
  let prepared = false;
  // Bytes of `rgba` already overwritten with converted pixels. Each chunk is copied into WASM memory and written back
  // only after its conversion succeeds, so a failing chunk is still original and no copy of any chunk is kept.
  let converted = 0;
  let failedAfterConversionBegan = false;
  try {
    iccPtr = wasm.alloc(icc.byteLength);
    if (!iccPtr) return false;
    new Uint8Array(wasm.memory.buffer, iccPtr, icc.byteLength).set(icc);
    const prepRc = wasm.prepare_transform(iccPtr, icc.byteLength, intent);
    wasm.free(iccPtr, icc.byteLength);
    iccPtr = 0;
    if (prepRc !== 1) return false;
    prepared = true;

    bufLen = Math.min(ICC_TRANSFORM_CHUNK_BYTES, rgba.length);
    bufPtr = wasm.alloc(bufLen);
    if (!bufPtr) return false;

    transformCalls += 1;
    // Synchronous chunk loop (no await inside) so concurrent callers cannot interleave on the shared instance.
    for (let offset = 0; offset < rgba.length; offset += bufLen) {
      const len = Math.min(bufLen, rgba.length - offset);
      new Uint8Array(wasm.memory.buffer, bufPtr, len).set(rgba.subarray(offset, offset + len));
      if (wasm.apply_transform_rgba8(bufPtr, len) !== 1) {
        if (converted > 0) failedAfterConversionBegan = true;
        return false;
      }
      rgba.set(new Uint8Array(wasm.memory.buffer, bufPtr, len), offset);
      converted = offset + len;
    }
    return true;
  } catch {
    // A trap leaves linear memory / allocator state unknown: latch the session to the fallback path.
    if (converted > 0) failedAfterConversionBegan = true;
    return latch();
  } finally {
    if (!latched && wasm === instance) {
      if (iccPtr) wasm.free(iccPtr, icc.byteLength);
      if (bufPtr) wasm.free(bufPtr, bufLen);
      if (prepared) wasm.clear_transform();
      if (wasm.memory.buffer.byteLength > RETAIN_MEMORY_BYTES) instance = null;
    }
    outcome.partial = failedAfterConversionBegan;
  }
}

/** Test seam: how many times the WASM transform actually ran this session. */
export function iccTransformWasmCalls(): number {
  return transformCalls;
}

/** Test seam: current WASM linear memory size in bytes (0 when no instance is retained). */
export function iccTransformWasmMemoryBytes(): number {
  return instance ? instance.memory.buffer.byteLength : 0;
}

/** Test seam: replace the module bytes and/or the pinned digest, and reset any loaded instance or latch. */
export function setIccTransformWasmSourceForTests(source: ModuleSource | null, sha256: string = ICC_TRANSFORM_WASM_SHA256): void {
  sourceOverride = source;
  expectedSha256 = sha256;
  compiled = null;
  instance = null;
  instantiating = null;
  latched = false;
  generation += 1;
}
