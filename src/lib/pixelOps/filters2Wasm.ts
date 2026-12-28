/**
 * Lazy WASM-SIMD fast path for the second filter crate (native/filters2-wasm: image pyramid,
 * focus stack, exposure fusion, dehaze, canny, photo noise reduction).
 *
 * The JS kernels stay the reference and keep their synchronous signatures. Each caller asks here
 * first: if the module is compiled and instantiated, the call runs in WASM; otherwise the first
 * ask starts a background load and the caller runs its JS path. The module is never fetched
 * before a filter is used, so it is not part of the boot bundle, and every failure (no SIMD,
 * digest mismatch, missing file, size cap, allocation failure, trap) returns null so the JS path
 * runs instead.
 *
 * Same input, same bytes, all session: `pyramid` and `dehaze` are latched as tolerance ops (within
 * 1/255 of JS), fixing each op's path at its first call of the session (WASM if ready then, else JS
 * for the rest of the session). `canny` is bit-identical to the JS reference so it is not latched
 * (preloading in the worker still ensures the first browser call hits WASM). Under Node (CLI, vitest)
 * the module is read, digest-checked and instantiated synchronously on first call; a browser host
 * that wants the fast path awaits `loadFilters2Wasm()` before first use. A retired instance is rebuilt
 * synchronously from the compiled module so a large call never flips the next one to JS.
 */

/** sha256 of native/filters2-wasm/filters2.wasm as built by native/filters2-wasm/build.sh. */
export const FILTERS2_WASM_SHA256 = '865010658ee286d99ec3913def2c8c8bea477449c6724653d1e1e8ca19a7748f';

/** Larger single-channel planes run in JS so 1-2 Float32 planes stay comfortably inside wasm32 linear memory. */
export const FILTERS2_WASM_MAX_PIXELS = 40_000_000;
/** After a call leaves linear memory above this, the instance is dropped (memory cannot shrink) and rebuilt. */
const RETAIN_MEMORY_BYTES = 256 * 1024 * 1024;
/** Largest Gaussian blur radius handled in WASM (matches GAUSSIAN_MAX_RADIUS in lib.rs). */
const GAUSSIAN_MAX_RADIUS = 4096;
/** Chunk size for `pyramid_accum_band_f32` (1 MiB per plane = 3-4 MiB total linear memory regardless of image size). */
const ACCUM_CHUNK_FLOATS = 262_144;

/** Smallest module using a v128 instruction (the wasm-feature-detect SIMD probe). */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

interface Filters2Exports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  gaussian_blur_f32(buf: number, w: number, h: number, kernel: number, kLen: number): number;
  reduce_f32(src: number, dst: number, w: number, h: number): number;
  expand_f32(src: number, sw: number, sh: number, dst: number, tw: number, th: number): number;
  laplacian3x3_f32(src: number, dst: number, w: number, h: number): number;
  pyramid_accum_band_f32(acc: number, weight: number, current: number, expanded: number, len: number): number;
  dehaze_rgba(
    rgba: number,
    w: number,
    h: number,
    patchRadius: number,
    omega: number,
    t0: number,
    smoothRadius: number,
  ): number;
  canny_rgba(
    rgba: number,
    w: number,
    h: number,
    kernel: number,
    kLen: number,
    highP: number,
    lowRatio: number,
  ): number;
  photo_denoise_rgba(
    src: number, w: number, h: number, keepFrom: number, keepRows: number, dst: number,
    patchRadius: number, searchRadius: number, table: number,
  ): number;
  photo_bm3d_rgba(
    src: number, basic: number, w: number, h: number, keepFrom: number, keepRows: number, dst: number,
    patchRadius: number, searchRadius: number, table: number, strength: number,
  ): number;
}

const REQUIRED_EXPORTS = [
  'memory',
  'alloc',
  'free',
  'gaussian_blur_f32',
  'reduce_f32',
  'expand_f32',
  'laplacian3x3_f32',
  'pyramid_accum_band_f32',
  'dehaze_rgba',
  'canny_rgba',
  'photo_denoise_rgba',
  'photo_bm3d_rgba',
] as const;

type ModuleSource = () => Promise<BufferSource>;

let state = 'idle' as 'idle' | 'loading' | 'ready' | 'unavailable';
let compiled = null as WebAssembly.Module | null;
let exportsReady = null as Filters2Exports | null;
let pending = null as Promise<boolean> | null;
let disabled = false;
let sourceOverride = null as ModuleSource | null;
let expectedSha256 = FILTERS2_WASM_SHA256 as string | null;
let calls = 0;

/** Ops within a tolerance of JS (not bit-identical): their path, fixed at their first call of the session. */
type LatchedOp = 'pyramid' | 'dehaze' | 'photoDenoise';
let latched = {} as Partial<Record<LatchedOp, boolean>>;

const moduleUrl = () => new URL('../../../native/filters2-wasm/filters2.wasm', import.meta.url);

const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');

function asUint8Array(source: BufferSource): Uint8Array<ArrayBuffer> {
  if (source instanceof Uint8Array && source.buffer instanceof ArrayBuffer) {
    return source as Uint8Array<ArrayBuffer>;
  }
  if (ArrayBuffer.isView(source)) {
    const copy = new Uint8Array(source.byteLength);
    copy.set(new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
    return copy;
  }
  return new Uint8Array(source);
}

/** Node only: the module bytes read synchronously (and sha256-checked), or null where impossible (browsers, workers). */
function nodeSyncBytes(): Uint8Array<ArrayBuffer> | null {
  const url = moduleUrl();
  if (url.protocol !== 'file:') return null;
  // `process.getBuiltinModule` (Node 22.3+) loads node builtins without imports a browser build would try to resolve.
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as { readFileSync(path: string): Uint8Array } | undefined;
  const nodeUrl = proc?.getBuiltinModule?.('node:url') as { fileURLToPath(url: URL): string } | undefined;
  if (!fs || !nodeUrl) return null;
  const bytes = new Uint8Array(fs.readFileSync(nodeUrl.fileURLToPath(url)));
  if (expectedSha256 !== null) {
    const cryptoMod = proc?.getBuiltinModule?.('node:crypto') as
      | { createHash(alg: string): { update(data: Uint8Array): { digest(enc: 'hex'): string } } }
      | undefined;
    if (!cryptoMod) throw new Error('filters2.wasm: node:crypto unavailable for digest check');
    const digest = cryptoMod.createHash('sha256').update(bytes).digest('hex');
    if (digest !== expectedSha256) {
      throw new Error(`filters2.wasm: sha256 ${digest} does not match pinned ${expectedSha256}`);
    }
  }
  return bytes;
}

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
  if (!response.ok) throw new Error(`filters2.wasm: HTTP ${response.status}`);
  return response.arrayBuffer();
}

function asExports(instance: WebAssembly.Instance): Filters2Exports {
  for (const name of REQUIRED_EXPORTS) {
    if (!(name in instance.exports)) throw new Error(`filters2.wasm: missing export ${name}`);
  }
  return instance.exports as unknown as Filters2Exports;
}

async function instantiate(): Promise<boolean> {
  try {
    if (!compiled) {
      if (typeof WebAssembly !== 'object' || !WebAssembly.validate(SIMD_PROBE)) throw new Error('no wasm SIMD');
      const raw = await (sourceOverride ?? defaultSource)();
      const bytes = asUint8Array(raw);
      if (expectedSha256 !== null) {
        if (!globalThis.crypto?.subtle) throw new Error('filters2.wasm: crypto.subtle unavailable');
        const digest = toHex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
        if (digest !== expectedSha256) {
          throw new Error(`filters2.wasm: sha256 ${digest} does not match pinned ${expectedSha256}`);
        }
      }
      if (!WebAssembly.validate(bytes)) throw new Error('filters2.wasm does not validate');
      compiled = await WebAssembly.compile(bytes);
    }
    exportsReady = asExports(await WebAssembly.instantiate(compiled, {}));
    state = 'ready';
    return true;
  } catch {
    compiled = null;
    exportsReady = null;
    state = 'unavailable';
    return false;
  } finally {
    pending = null;
  }
}

/**
 * Synchronous load where the host can read the file synchronously (Node). Returns false, leaving the state
 * for the async load, when it cannot; a test source override is async-only, so it models a browser.
 */
function loadSync(): boolean {
  if (state !== 'idle' || sourceOverride) return false;
  try {
    if (typeof WebAssembly !== 'object' || !WebAssembly.validate(SIMD_PROBE)) throw new Error('no wasm SIMD');
    const bytes = nodeSyncBytes();
    if (!bytes) return false;
    if (!WebAssembly.validate(bytes)) throw new Error('filters2.wasm does not validate');
    compiled = new WebAssembly.Module(bytes);
    exportsReady = asExports(new WebAssembly.Instance(compiled, {}));
    state = 'ready';
    return true;
  } catch {
    compiled = null;
    exportsReady = null;
    state = 'unavailable';
    return false;
  }
}

/** Loads the module now (tests, benches, a browser host before first pyramid merge). Resolves false when unavailable. */
export function loadFilters2Wasm(): Promise<boolean> {
  if (disabled) return Promise.resolve(false);
  if (state === 'ready') return Promise.resolve(true);
  if (state === 'unavailable') return Promise.resolve(false);
  if (!pending) {
    state = 'loading';
    pending = instantiate();
  }
  return pending;
}

/** The instance to use for this call, or null (and a background load started) when it is not ready yet. */
function readyExports(): Filters2Exports | null {
  if (disabled) return null;
  if (state === 'ready' && exportsReady) return exportsReady;
  if (state === 'idle' && loadSync()) return exportsReady;
  if (state === 'idle') void loadFilters2Wasm();
  return null;
}

/**
 * Drops the instance after a trap or a large call and rebuilds it synchronously from the compiled module
 * (allowed on a browser main thread up to 8 MB of module), so the next call does not fall back to JS.
 */
function retire(): void {
  exportsReady = null;
  try {
    if (!compiled) throw new Error('not compiled');
    exportsReady = asExports(new WebAssembly.Instance(compiled, {}));
    state = 'ready';
  } catch {
    compiled = null;
    state = 'unavailable';
  }
}

function run<T>(op: LatchedOp | null, body: (ex: Filters2Exports) => T | null): T | null {
  if (disabled) return null;
  const ex = readyExports();
  if (op) {
    latched[op] ??= ex !== null;
    if (!latched[op]) return null;
  }
  if (!ex) return null;
  let result = null as T | null;
  let failed = false;
  try {
    result = body(ex);
    if (result !== null) calls += 1;
  } catch {
    failed = true;
    // A trap would trap again on the same input: the op stays on JS for the session, so its bytes never switch.
    if (op) latched[op] = false;
  }
  if (failed || ex.memory.buffer.byteLength > RETAIN_MEMORY_BYTES) retire();
  return failed ? null : result;
}

/** Allocates every length in order; frees and returns null if any allocation fails. */
function allocAll(ex: Filters2Exports, lengths: readonly number[]): number[] | null {
  const ptrs: number[] = [];
  for (const len of lengths) {
    const ptr = ex.alloc(len);
    if (ptr === 0) {
      ptrs.forEach((p, i) => ex.free(p, lengths[i]!));
      return null;
    }
    ptrs.push(ptr);
  }
  return ptrs;
}

function freeAll(ex: Filters2Exports, ptrs: readonly number[], lengths: readonly number[]): void {
  ptrs.forEach((p, i) => ex.free(p, lengths[i]!));
}

function withinCap(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    && width * height <= FILTERS2_WASM_MAX_PIXELS;
}

/**
 * WASM `gaussianBlurPlane` body (`kernel` built by the caller with JS's Math.exp).
 * Runs in-place on 1 Float32 plane with a small L2 ring buffer in WASM; returns null to run JS.
 */
export function gaussianBlurPlaneWasm(
  data: Float32Array,
  width: number,
  height: number,
  kernel: Float32Array,
): Float32Array | null {
  if (!withinCap(width, height) || data.length !== width * height) return null;
  if (kernel.length < 1 || kernel.length % 2 === 0 || kernel.length > 2 * GAUSSIAN_MAX_RADIUS + 1) return null;
  if (!kernel.every(Number.isFinite)) return null;
  const byteLen = data.byteLength;
  return run('pyramid', (ex) => {
    const lengths = [byteLen, kernel.byteLength];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [buf, kPtr] = ptrs as [number, number];
    new Float32Array(ex.memory.buffer, buf, data.length).set(data);
    new Float32Array(ex.memory.buffer, kPtr, kernel.length).set(kernel);
    const code = ex.gaussian_blur_f32(buf, width, height, kPtr, kernel.length);
    const out = code === 0 ? new Float32Array(ex.memory.buffer.slice(buf, buf + byteLen)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/** WASM `reducePlane` into a caller-owned `out` buffer (avoids per-level plane allocations). */
export function reducePlaneWasmInto(
  data: Float32Array,
  width: number,
  height: number,
  out: Float32Array,
): boolean {
  if (!withinCap(width, height) || data.length !== width * height) return false;
  const outWidth = Math.max(1, Math.ceil(width / 2));
  const outHeight = Math.max(1, Math.ceil(height / 2));
  if (out.length !== outWidth * outHeight) return false;
  const outBytes = out.byteLength;
  const ok = run('pyramid', (ex) => {
    const lengths = [data.byteLength, outBytes];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst] = ptrs as [number, number];
    new Float32Array(ex.memory.buffer, src, data.length).set(data);
    const code = ex.reduce_f32(src, dst, width, height);
    if (code === 0) {
      out.set(new Float32Array(ex.memory.buffer, dst, out.length));
    }
    freeAll(ex, ptrs, lengths);
    return code === 0 ? true : null;
  });
  return ok === true;
}

/** WASM `reducePlane` body (5-tap `[1,4,6,4,1]/16` with ceil halving). Returns null to run JS. */
export function reducePlaneWasm(data: Float32Array, width: number, height: number): Float32Array | null {
  if (!withinCap(width, height) || data.length !== width * height) return null;
  const outWidth = Math.max(1, Math.ceil(width / 2));
  const outHeight = Math.max(1, Math.ceil(height / 2));
  const out = new Float32Array(outWidth * outHeight);
  return reducePlaneWasmInto(data, width, height, out) ? out : null;
}

/** WASM `expandPlane` into a caller-owned `out` buffer (avoids per-level plane allocations). */
export function expandPlaneWasmInto(
  data: Float32Array,
  srcWidth: number,
  srcHeight: number,
  width: number,
  height: number,
  out: Float32Array,
): boolean {
  if (!withinCap(srcWidth, srcHeight) || !withinCap(width, height) || data.length !== srcWidth * srcHeight) return false;
  if (out.length !== width * height) return false;
  const outBytes = out.byteLength;
  const ok = run('pyramid', (ex) => {
    const lengths = [data.byteLength, outBytes];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst] = ptrs as [number, number];
    new Float32Array(ex.memory.buffer, src, data.length).set(data);
    const code = ex.expand_f32(src, srcWidth, srcHeight, dst, width, height);
    if (code === 0) {
      out.set(new Float32Array(ex.memory.buffer, dst, out.length));
    }
    freeAll(ex, ptrs, lengths);
    return code === 0 ? true : null;
  });
  return ok === true;
}

/** WASM `expandPlane` body (bilinear upsample to `width x height`). Returns null to run JS. */
export function expandPlaneWasm(
  data: Float32Array,
  srcWidth: number,
  srcHeight: number,
  width: number,
  height: number,
): Float32Array | null {
  if (!withinCap(srcWidth, srcHeight) || !withinCap(width, height) || data.length !== srcWidth * srcHeight) return null;
  const out = new Float32Array(width * height);
  return expandPlaneWasmInto(data, srcWidth, srcHeight, width, height, out) ? out : null;
}

/** WASM `laplacian3x3` body (4-neighbour replicate-edge Laplacian). Returns null to run JS. */
export function laplacian3x3Wasm(data: Float32Array, width: number, height: number): Float32Array | null {
  if (!withinCap(width, height) || data.length !== width * height) return null;
  const byteLen = data.byteLength;
  return run('pyramid', (ex) => {
    const lengths = [byteLen, byteLen];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst] = ptrs as [number, number];
    new Float32Array(ex.memory.buffer, src, data.length).set(data);
    const code = ex.laplacian3x3_f32(src, dst, width, height);
    const out = code === 0 ? new Float32Array(ex.memory.buffer.slice(dst, dst + byteLen)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/**
 * WASM fused Laplacian band accumulate: `acc[i] += weight[i] * (current[i] - expanded[i])`, or
 * `acc[i] += weight[i] * current[i]` when `expanded` is null. Tiled in 1 MiB chunks per plane so
 * WASM linear memory stays <= 4 MiB even at 40 MP. Returns true if WASM ran, false to run JS.
 */
export function pyramidAccumBandWasm(
  acc: Float32Array,
  weight: Float32Array,
  current: Float32Array,
  expanded: Float32Array | null,
): boolean {
  const len = acc.length;
  if (len === 0 || len > FILTERS2_WASM_MAX_PIXELS) return false;
  if (weight.length !== len || current.length !== len || (expanded !== null && expanded.length !== len)) return false;
  const chunkFloats = Math.min(len, ACCUM_CHUNK_FLOATS);
  const chunkBytes = chunkFloats * 4;
  const ok = run('pyramid', (ex) => {
    const lengths = expanded === null
      ? [chunkBytes, chunkBytes, chunkBytes]
      : [chunkBytes, chunkBytes, chunkBytes, chunkBytes];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const pAcc = ptrs[0]!;
    const pWeight = ptrs[1]!;
    const pCur = ptrs[2]!;
    const pExp = expanded === null ? 0 : ptrs[3]!;
    let code = 0;
    // Results are staged and copied into the caller's `acc` only after every chunk succeeded, so a later
    // chunk's failure leaves `acc` untouched and the JS fallback does not accumulate earlier chunks twice.
    const staged = new Float32Array(len);
    for (let offset = 0; offset < len; offset += chunkFloats) {
      const n = Math.min(chunkFloats, len - offset);
      const end = offset + n;
      new Float32Array(ex.memory.buffer, pAcc, n).set(acc.subarray(offset, end));
      new Float32Array(ex.memory.buffer, pWeight, n).set(weight.subarray(offset, end));
      new Float32Array(ex.memory.buffer, pCur, n).set(current.subarray(offset, end));
      if (expanded !== null) {
        new Float32Array(ex.memory.buffer, pExp, n).set(expanded.subarray(offset, end));
      }
      code = ex.pyramid_accum_band_f32(pAcc, pWeight, pCur, pExp, n);
      if (code !== 0) break;
      staged.set(new Float32Array(ex.memory.buffer, pAcc, n), offset);
    }
    freeAll(ex, ptrs, lengths);
    if (code !== 0) return null;
    acc.set(staged);
    return true;
  });
  return ok === true;
}

/**
 * WASM `dehaze` body (Dark Channel Prior, in-place RGBA with 2 reused f32 scratch planes).
 * Returns a fresh RGBA byte buffer on success, or null to run the JS reference path.
 */
export function dehazeRgbaWasm(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  patchRadius: number,
  omega: number,
  t0: number,
  smoothRadius: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!Number.isInteger(patchRadius) || patchRadius < 1 || patchRadius > 0xffff_ffff) return null;
  if (!Number.isInteger(smoothRadius) || smoothRadius < 0 || smoothRadius > 0xffff_ffff) return null;
  if (!Number.isFinite(omega) || !Number.isFinite(t0)) return null;
  const len = data.length;
  return run('dehaze', (ex) => {
    const lengths = [len];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [buf] = ptrs as [number];
    new Uint8Array(ex.memory.buffer, buf, len).set(data);
    const code = ex.dehaze_rgba(buf, width, height, patchRadius, omega, t0, smoothRadius);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(buf, buf + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/**
 * WASM `canny` body (in-place RGBA with JS-supplied f64 Gaussian kernel for bit-identical binary
 * edge output). Returns a fresh RGBA byte buffer on success, or null to run the JS reference path.
 */
export function cannyRgbaWasm(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  kernel: Float64Array,
  highP: number,
  lowRatio: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || width < 3 || height < 3 || data.length !== width * height * 4) return null;
  if (kernel.length < 1 || kernel.length % 2 === 0 || kernel.length > 2 * GAUSSIAN_MAX_RADIUS + 1) return null;
  if (!kernel.every(Number.isFinite)) return null;
  if (!Number.isFinite(highP) || highP <= 0 || highP >= 1) return null;
  if (!Number.isFinite(lowRatio) || lowRatio <= 0 || lowRatio >= 1) return null;
  const len = data.length;
  const kBytes = kernel.byteLength;
  return run(null, (ex) => {
    const lengths = [len, kBytes];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [buf, kPtr] = ptrs as [number, number];
    new Uint8Array(ex.memory.buffer, buf, len).set(data);
    new Float64Array(ex.memory.buffer, kPtr, kernel.length).set(kernel);
    const code = ex.canny_rgba(buf, width, height, kPtr, kernel.length, highP, lowRatio);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(buf, buf + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/**
 * WASM `denoiseStrip` body (src/lib/pixelOps/photoDenoise.ts): cleans the kept rows of one RGBA strip. Returns those
 * rows' bytes, or null to run the JS reference path.
 */
export function photoDenoiseWasm(
  strip: Uint8ClampedArray, width: number, height: number, keepFrom: number, keepRows: number,
  patchRadius: number, searchRadius: number, table: Float32Array,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || strip.length !== width * height * 4) return null;
  const outBytes = width * keepRows * 4;
  return run('photoDenoise', (ex) => {
    const lengths = [strip.length, outBytes, table.byteLength];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst, tablePtr] = ptrs as [number, number, number];
    new Uint8Array(ex.memory.buffer, src, strip.length).set(strip);
    new Float32Array(ex.memory.buffer, tablePtr, table.length).set(table);
    const code = ex.photo_denoise_rgba(src, width, height, keepFrom, keepRows, dst, patchRadius, searchRadius, tablePtr);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + outBytes)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/**
 * WASM `bm3dStrip` body (src/lib/pixelOps/photoDenoise.ts): one pass of fused NLM chroma + collaborative 8x8 BM3D luma.
 * Pass 1 sets `basic` to null; Pass 2 passes Pass 1's output as `basic`. Returns the kept rows, or null for JS fallback.
 */
export function photoBm3dWasm(
  strip: Uint8ClampedArray, basic: Uint8ClampedArray | null, width: number, height: number, keepFrom: number, keepRows: number,
  patchRadius: number, searchRadius: number, table: Float32Array, strength: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || strip.length !== width * height * 4) return null;
  if (basic !== null && basic.length !== strip.length) return null;
  const outBytes = width * keepRows * 4;
  return run('photoDenoise', (ex) => {
    const lengths = basic === null
      ? [strip.length, outBytes, table.byteLength]
      : [strip.length, basic.length, outBytes, table.byteLength];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const src = ptrs[0]!;
    const basicPtr = basic === null ? 0 : ptrs[1]!;
    const dst = basic === null ? ptrs[1]! : ptrs[2]!;
    const tablePtr = basic === null ? ptrs[2]! : ptrs[3]!;
    new Uint8Array(ex.memory.buffer, src, strip.length).set(strip);
    if (basic !== null) new Uint8Array(ex.memory.buffer, basicPtr, basic.length).set(basic);
    new Float32Array(ex.memory.buffer, tablePtr, table.length).set(table);
    const code = ex.photo_bm3d_rgba(src, basicPtr, width, height, keepFrom, keepRows, dst, patchRadius, searchRadius, tablePtr, strength);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + outBytes)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/** Number of calls that ran in WASM since load (tests prove the fast path was reached). */
export function filters2WasmCallCount(): number {
  return calls;
}

/** Test and bench hook: force the JS path (`enabled: false`) or restore the default. */
export function setFilters2WasmEnabled(enabled: boolean): void {
  disabled = !enabled;
}

/** Test hook: forget the module and optionally load from another source / expected sha256 next time. */
export function resetFilters2WasmForTests(
  source: ModuleSource | null = null,
  sha256: string | null = FILTERS2_WASM_SHA256,
): void {
  state = 'idle';
  compiled = null;
  exportsReady = null;
  pending = null;
  disabled = false;
  sourceOverride = source;
  expectedSha256 = sha256;
  calls = 0;
  latched = {};
}
