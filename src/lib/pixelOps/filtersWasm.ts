/**
 * Lazy WASM-SIMD fast path for whole-image filters (native/filters-wasm).
 *
 * The JS filters stay the reference and keep their synchronous signatures. Each
 * one asks here first: if the module is compiled and instantiated, the call runs
 * in WASM; otherwise the first ask starts a background load and the caller runs
 * its JS path. The module is never fetched before a filter is used, so it is
 * not part of the boot bundle, and every failure (no SIMD, missing file, size
 * cap, allocation failure, trap) returns null so the JS path runs instead.
 *
 * Same input, same bytes, all session: resize, retinex, NLM, Kuwahara, TV denoise, anisotropic
 * diffusion, XDoG, bilateral, Match Color, CLAHE, Catmull-Rom resample, detail-transfer composite,
 * harmonic SOR and exemplar patch search are latched (most are only within a tolerance of JS), so each of them latches its path at its first call of the
 * session (WASM if ready then, else JS for the rest of the session) instead of
 * switching when a background load lands. Under Node (CLI, vitest) the module is
 * read and instantiated synchronously at the first call, so batch runs use WASM
 * from the first image; a browser host that wants the fast path for these ops
 * awaits `loadFiltersWasm()` before their first use. A retired instance is
 * rebuilt synchronously from the compiled module so a large call never flips the
 * next one to JS. Median and SLIC are bit-identical and switch as soon as the module is ready.
 */

/** Larger images run in JS: retinex scratch at this size is about 2.4 GB of the 4 GB wasm32 address space. */
export const FILTERS_WASM_MAX_PIXELS = 40_000_000;
/** After a call leaves linear memory above this, the instance is dropped (memory cannot shrink) and rebuilt. */
const RETAIN_MEMORY_BYTES = 256 * 1024 * 1024;

/** Smallest module using a v128 instruction (the wasm-feature-detect SIMD probe). */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

interface FiltersExports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  median_rgba(src: number, dst: number, w: number, h: number, radius: number): number;
  retinex_rgba(src: number, dst: number, w: number, h: number, scales: number, count: number, alpha: number, beta: number, clip: number): number;
  resize_rgba(src: number, sw: number, sh: number, dst: number, tw: number, th: number, tables: number): number;
  resize_rgba_band(
    src: number, sw: number, sh: number, srcYStart: number, srcBandH: number,
    dst: number, tw: number, th: number, dstYStart: number, dstYEnd: number, tables: number,
  ): number;
  nlm_rgba(src: number, dst: number, w: number, h: number, patchRadius: number, searchRadius: number, strength: number): number;
  kuwahara_rgba(src: number, dst: number, w: number, h: number, radius: number, tensorRadius: number, anisotropy: number): number;
  tv_rgba(src: number, dst: number, w: number, h: number, lambda: number, iterations: number): number;
  anisotropic_rgba(src: number, dst: number, w: number, h: number, iterations: number, lut: number, lambda: number): number;
  /** Writes [vector, scalar] pixel updates of the last anisotropic_rgba call as two f64 (optional: older builds lack it). */
  anisotropic_lane_counts?(out: number): void;
  xdog_rgba(src: number, dst: number, w: number, h: number, k1: number, n1: number, k2: number, n2: number,
    sharpen: number, epsilon: number, phi: number, luma: number): number;
  bilateral_rgba(src: number, dst: number, w: number, h: number, radius: number, spatial: number, range: number): number;
  slic_rgba(src: number, dst: number, w: number, h: number, step: number, compactness: number, iterations: number): number;
  match_color_rgba(src: number, dst: number, w: number, h: number, reference: number, rw: number, rh: number): number;
  clahe_rgba(src: number, dst: number, w: number, h: number, tilesX: number, tilesY: number, clipLimit: number): number;
  resample_catmull_rom_rgba(
    src: number, sw: number, sh: number, dst: number, tw: number, th: number,
    srgbToLinear: number, linearToSrgb8: number,
  ): number;
  detail_transfer_composite_rgba(
    dstRgba: number, activeW: number, activeH: number, roiW: number, roiH: number, minRx: number, minRy: number,
    alpha: number, excludeMask: number, patchRgba: number, pw: number, ph: number,
    workingSrcRgba: number, preserveHf: number, srgbToLinear: number, linearToSrgb8: number, outChanged: number,
  ): number;
  harmonic_sor_solve(
    gridRgba: number, stride: number, paddedH: number, ptsPad: number, degs: number,
    count: number, iters: number, omega: number,
  ): number;
  exemplar_pack_patches(
    rgba: number, width: number, height: number, vx: number, vy: number,
    count: number, radius: number, outPacked: number,
  ): number;
  exemplar_best_patch(
    packed: number, vx: number, vy: number, count: number, tx: number, ty: number,
    activeOffs: number, activeChunks: number, numActive: number, kn: number,
  ): number;
}

const REQUIRED_EXPORTS = ['memory', 'alloc', 'free', 'median_rgba', 'retinex_rgba', 'resize_rgba', 'resize_rgba_band', 'nlm_rgba', 'kuwahara_rgba', 'tv_rgba',
  'anisotropic_rgba', 'xdog_rgba', 'bilateral_rgba', 'slic_rgba', 'match_color_rgba', 'clahe_rgba',
  'resample_catmull_rom_rgba', 'detail_transfer_composite_rgba',
  'harmonic_sor_solve', 'exemplar_pack_patches', 'exemplar_best_patch'] as const;

type ModuleSource = () => Promise<BufferSource>;

let state = 'idle' as 'idle' | 'loading' | 'ready' | 'unavailable';
let compiled = null as WebAssembly.Module | null;
let exportsReady = null as FiltersExports | null;
let pending = null as Promise<boolean> | null;
let disabled = false;
let sourceOverride = null as ModuleSource | null;
let calls = 0;
let anisotropicLanes = null as readonly [number, number] | null;
/** Ops within a tolerance of JS (not bit-identical): their path, fixed at their first call of the session. */
type LatchedOp = 'resize' | 'retinex' | 'nlm' | 'kuwahara' | 'tv' | 'anisotropic' | 'xdog' | 'bilateral' | 'matchColor' | 'clahe'
  | 'catmullRom' | 'detailTransfer' | 'harmonicSor' | 'exemplar';
let latched = {} as Partial<Record<LatchedOp, boolean>>;

const moduleUrl = () => new URL('../../../native/filters-wasm/filters.wasm', import.meta.url);

/** Node only: the module bytes read synchronously, or null where that is impossible (browsers, workers). */
function nodeSyncBytes(): Uint8Array<ArrayBuffer> | null {
  const url = moduleUrl();
  if (url.protocol !== 'file:') return null;
  // `process.getBuiltinModule` (Node 22.3+) loads node:fs without an import a browser build would try to resolve.
  const proc = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as { readFileSync(path: string): Uint8Array } | undefined;
  const nodeUrl = proc?.getBuiltinModule?.('node:url') as { fileURLToPath(url: URL): string } | undefined;
  if (!fs || !nodeUrl) return null;
  return new Uint8Array(fs.readFileSync(nodeUrl.fileURLToPath(url)));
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
  if (!response.ok) throw new Error(`filters.wasm: HTTP ${response.status}`);
  return response.arrayBuffer();
}

function asExports(instance: WebAssembly.Instance): FiltersExports {
  for (const name of REQUIRED_EXPORTS) {
    if (!(name in instance.exports)) throw new Error(`filters.wasm: missing export ${name}`);
  }
  return instance.exports as unknown as FiltersExports;
}

async function instantiate(): Promise<boolean> {
  try {
    if (!compiled) {
      if (typeof WebAssembly !== 'object' || !WebAssembly.validate(SIMD_PROBE)) throw new Error('no wasm SIMD');
      const bytes = await (sourceOverride ?? defaultSource)();
      if (!WebAssembly.validate(bytes)) throw new Error('filters.wasm does not validate');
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
    if (!WebAssembly.validate(bytes)) throw new Error('filters.wasm does not validate');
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

/** Loads the module now (tests, benches, a browser host before its first resize or retinex). Resolves false when unavailable. */
export function loadFiltersWasm(): Promise<boolean> {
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
function readyExports(): FiltersExports | null {
  if (disabled) return null;
  if (state === 'ready' && exportsReady) return exportsReady;
  if (state === 'idle' && loadSync()) return exportsReady;
  if (state === 'idle') void loadFiltersWasm();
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

function run<T>(op: LatchedOp | null, body: (ex: FiltersExports) => T | null): T | null {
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
function allocAll(ex: FiltersExports, lengths: readonly number[]): number[] | null {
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

function freeAll(ex: FiltersExports, ptrs: readonly number[], lengths: readonly number[]): void {
  ptrs.forEach((p, i) => ex.free(p, lengths[i]!));
}

function withinCap(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    && width * height <= FILTERS_WASM_MAX_PIXELS;
}

/** WASM `medianFilter` body: returns the filtered bytes, or null to run the JS path. */
export function medianFilterWasm(data: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  const len = data.length;
  return run(null, (ex) => {
    const lengths = [len, len];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst] = ptrs as [number, number];
    new Uint8Array(ex.memory.buffer, src, len).set(data);
    new Uint8Array(ex.memory.buffer, dst, len).set(data);
    const code = ex.median_rgba(src, dst, width, height, radius);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/**
 * WASM `multiScaleRetinex` body (scales already filtered to positive values). Null (run JS) also when a
 * channel is near-flat: its stretch is then set by rounding, and only the JS path gives the JS bytes.
 */
export function multiScaleRetinexWasm(
  data: Uint8ClampedArray, width: number, height: number, scales: readonly number[], alpha: number, beta: number, clip: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4 || scales.length === 0) return null;
  const len = data.length;
  return run('retinex', (ex) => {
    const lengths = [len, len, scales.length * 8];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst, sigmas] = ptrs as [number, number, number];
    new Uint8Array(ex.memory.buffer, src, len).set(data);
    new Uint8Array(ex.memory.buffer, dst, len).set(data);
    new Float64Array(ex.memory.buffer, sigmas, scales.length).set(scales);
    const code = ex.retinex_rgba(src, dst, width, height, sigmas, scales.length, alpha, beta, clip);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/** Combined source + destination pixels targeted per band when resizing past `FILTERS_WASM_MAX_PIXELS` (~64 MB I/O). */
const RESIZE_BAND_TARGET_PIXELS = 16_000_000;

function validResizeDimensions(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    && width <= 0xffff_ffff && height <= 0xffff_ffff && Number.isSafeInteger(width * height * 4);
}

/** Exact global source row window `[srcY0, srcY1)` required for target rows `[dstY0, dstY1)` (matches `weights_range` in lib.rs). */
function resizeVerticalWindow(
  sourceHeight: number, targetHeight: number, dstY0: number, dstY1: number,
): { srcY0: number; srcY1: number } {
  const ratio = sourceHeight / targetHeight;
  const radius = ratio > 1 ? 3 * ratio : 1;
  const centerFirst = (dstY0 + 0.5) * ratio - 0.5;
  const centerLast = ((dstY1 - 1) + 0.5) * ratio - 0.5;
  const srcY0 = Math.min(sourceHeight - 1, Math.max(0, Math.ceil(centerFirst - radius)));
  const srcY1 = Math.min(sourceHeight, Math.max(0, Math.floor(centerLast + radius)) + 1);
  return { srcY0, srcY1 };
}

interface ResizeBand {
  dstY0: number;
  dstY1: number;
  srcY0: number;
  srcY1: number;
}

function planResizeBands(
  sourceWidth: number, sourceHeight: number, width: number, height: number, targetPixelsPerBand: number,
): ResizeBand[] | null {
  const ratio = sourceHeight / height;
  const radius = ratio > 1 ? 3 * ratio : 1;
  const haloRows = Math.ceil(2 * radius) + 2;
  const perDstRowPixels = sourceWidth * ratio + width;
  const usablePixels = Math.max(1, targetPixelsPerBand - haloRows * sourceWidth);
  const approxBandRows = Math.max(1, Math.floor(usablePixels / perDstRowPixels));
  const bandCount = Math.max(1, Math.ceil(height / approxBandRows));
  const step = Math.max(1, Math.ceil(height / bandCount));
  const bands: ResizeBand[] = [];
  for (let dstY0 = 0; dstY0 < height; dstY0 += step) {
    const dstY1 = Math.min(height, dstY0 + step);
    const { srcY0, srcY1 } = resizeVerticalWindow(sourceHeight, height, dstY0, dstY1);
    if (srcY1 <= srcY0) return null;
    const srcPixels = sourceWidth * (srcY1 - srcY0);
    const dstPixels = width * (dstY1 - dstY0);
    if (srcPixels > FILTERS_WASM_MAX_PIXELS || dstPixels > FILTERS_WASM_MAX_PIXELS
      || srcPixels + dstPixels > FILTERS_WASM_MAX_PIXELS) {
      if (dstY1 - dstY0 > 1) {
        for (let y = dstY0; y < dstY1; y += 1) {
          const rowWin = resizeVerticalWindow(sourceHeight, height, y, y + 1);
          const rSrc = sourceWidth * (rowWin.srcY1 - rowWin.srcY0);
          const rDst = width;
          if (rowWin.srcY1 <= rowWin.srcY0 || rSrc > FILTERS_WASM_MAX_PIXELS || rDst > FILTERS_WASM_MAX_PIXELS
            || rSrc + rDst > FILTERS_WASM_MAX_PIXELS) {
            return null;
          }
          bands.push({ dstY0: y, dstY1: y + 1, srcY0: rowWin.srcY0, srcY1: rowWin.srcY1 });
        }
        continue;
      }
      return null;
    }
    bands.push({ dstY0, dstY1, srcY0, srcY1 });
  }
  return bands;
}

/**
 * WASM `resizeExportPixels` body. `tables` is 256 sRGB-byte-to-linear values then 255 encode thresholds
 * (see resize.ts). Images past `FILTERS_WASM_MAX_PIXELS` run in horizontal row bands via `resize_rgba_band`
 * so linear memory stays well under `RETAIN_MEMORY_BYTES` with bit-identical output. Returns the target
 * RGBA bytes, or null to run the JS path.
 */
export function resizeExportPixelsWasm(
  data: Uint8Array | Uint8ClampedArray, sourceWidth: number, sourceHeight: number, width: number, height: number,
  tables: Float32Array, maxBandPixels?: number,
): Uint8Array | null {
  if (!validResizeDimensions(sourceWidth, sourceHeight) || !validResizeDimensions(width, height) || tables.length !== 511) {
    return null;
  }
  const sourceLen = sourceWidth * sourceHeight * 4, targetLen = width * height * 4;
  if (data.length !== sourceLen) return null;
  const useBands = maxBandPixels !== undefined || !withinCap(sourceWidth, sourceHeight) || !withinCap(width, height);
  if (!useBands) {
    return run('resize', (ex) => {
      const lengths = [sourceLen, targetLen, tables.byteLength];
      const ptrs = allocAll(ex, lengths);
      if (!ptrs) return null;
      const [src, dst, tab] = ptrs as [number, number, number];
      new Uint8Array(ex.memory.buffer, src, sourceLen).set(data);
      new Float32Array(ex.memory.buffer, tab, tables.length).set(tables);
      const code = ex.resize_rgba(src, sourceWidth, sourceHeight, dst, width, height, tab);
      const out = code === 0 ? new Uint8Array(ex.memory.buffer.slice(dst, dst + targetLen)) : null;
      freeAll(ex, ptrs, lengths);
      return out;
    });
  }
  const bandBudget = maxBandPixels !== undefined
    ? Math.max(1, Math.min(FILTERS_WASM_MAX_PIXELS, Math.floor(maxBandPixels)))
    : RESIZE_BAND_TARGET_PIXELS;
  const bands = planResizeBands(sourceWidth, sourceHeight, width, height, bandBudget);
  if (!bands) return null;
  const srcRowBytes = sourceWidth * 4;
  const dstRowBytes = width * 4;
  let maxSrcBandBytes = 0;
  let maxDstBandBytes = 0;
  for (const band of bands) {
    maxSrcBandBytes = Math.max(maxSrcBandBytes, (band.srcY1 - band.srcY0) * srcRowBytes);
    maxDstBandBytes = Math.max(maxDstBandBytes, (band.dstY1 - band.dstY0) * dstRowBytes);
  }
  return run('resize', (ex) => {
    const lengths = [maxSrcBandBytes, maxDstBandBytes, tables.byteLength];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst, tab] = ptrs as [number, number, number];
    new Float32Array(ex.memory.buffer, tab, tables.length).set(tables);
    const out = new Uint8Array(targetLen);
    for (const band of bands) {
      const srcBandH = band.srcY1 - band.srcY0;
      const dstBandH = band.dstY1 - band.dstY0;
      const srcBytes = srcBandH * srcRowBytes;
      const dstBytes = dstBandH * dstRowBytes;
      // Re-read ex.memory.buffer each band because WASM linear memory may grow inside resize_rgba_band.
      new Uint8Array(ex.memory.buffer, src, srcBytes).set(
        data.subarray(band.srcY0 * srcRowBytes, band.srcY1 * srcRowBytes),
      );
      const code = ex.resize_rgba_band(
        src, sourceWidth, sourceHeight, band.srcY0, srcBandH,
        dst, width, height, band.dstY0, band.dstY1, tab,
      );
      if (code !== 0) {
        freeAll(ex, ptrs, lengths);
        return null;
      }
      out.set(new Uint8Array(ex.memory.buffer, dst, dstBytes), band.dstY0 * dstRowBytes);
    }
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/** Largest NLM patch radius whose f32 patch sums stay exact (matches NLM_MAX_PATCH_RADIUS in lib.rs). */
const NLM_MAX_PATCH_RADIUS = 4;

/**
 * WASM `nonLocalMeans` body (radii already floored and clamped >= 1, strength >= 1e-4). Returns the denoised
 * bytes, or null to run the JS path (also for a patch radius past the exact f32 range or a non-finite strength).
 */
export function nonLocalMeansWasm(
  data: Uint8ClampedArray, width: number, height: number, patchRadius: number, searchRadius: number, strength: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!Number.isInteger(patchRadius) || patchRadius < 1 || patchRadius > NLM_MAX_PATCH_RADIUS) return null;
  if (!Number.isInteger(searchRadius) || searchRadius < 1 || !Number.isFinite(strength)) return null;
  const len = data.length;
  return run('nlm', (ex) => {
    const lengths = [len, len];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst] = ptrs as [number, number];
    new Uint8Array(ex.memory.buffer, src, len).set(data);
    const code = ex.nlm_rgba(src, dst, width, height, patchRadius, searchRadius, strength);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/** Largest Kuwahara sampling radius the WASM path takes (matches KUWAHARA_MAX_RADIUS in lib.rs). */
const KUWAHARA_MAX_RADIUS = 8;

/**
 * WASM `anisotropicKuwahara` body (radius already floored and clamped >= 2, tensor radius >= 1, anisotropy
 * >= 0). Returns the filtered bytes, or null to run the JS path (also for a radius past the WASM cap or a
 * non-finite anisotropy).
 */
export function anisotropicKuwaharaWasm(
  data: Uint8ClampedArray, width: number, height: number, radius: number, tensorRadius: number, anisotropy: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!Number.isInteger(radius) || radius < 2 || radius > KUWAHARA_MAX_RADIUS) return null;
  if (!Number.isInteger(tensorRadius) || tensorRadius < 1 || !Number.isFinite(anisotropy) || anisotropy < 0) return null;
  const len = data.length;
  return run('kuwahara', (ex) => {
    const lengths = [len, len];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst] = ptrs as [number, number];
    new Uint8Array(ex.memory.buffer, src, len).set(data);
    const code = ex.kuwahara_rgba(src, dst, width, height, radius, tensorRadius, anisotropy);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/** Largest iteration count the WASM diffusion paths take (matches DIFFUSION_MAX_ITERATIONS in lib.rs). */
const DIFFUSION_MAX_ITERATIONS = 1000;

/** Copies `data` in, runs `kernel(src, dst)`, returns the output bytes (code 0) or null. */
function runRgba(ex: FiltersExports, data: Uint8ClampedArray, kernel: (src: number, dst: number) => number): Uint8ClampedArray | null {
  const len = data.length;
  const lengths = [len, len];
  const ptrs = allocAll(ex, lengths);
  if (!ptrs) return null;
  const [src, dst] = ptrs as [number, number];
  new Uint8Array(ex.memory.buffer, src, len).set(data);
  const code = kernel(src, dst);
  const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
  freeAll(ex, ptrs, lengths);
  return out;
}

/**
 * WASM `totalVariationDenoise` body (lambda and iterations already clamped by the caller). Returns the denoised
 * bytes, or null to run the JS path (also for a non-finite lambda or an iteration count outside 1..1000).
 */
export function totalVariationWasm(
  data: Uint8ClampedArray, width: number, height: number, lambda: number, iterations: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!Number.isFinite(lambda) || !(lambda > 0)) return null;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > DIFFUSION_MAX_ITERATIONS) return null;
  return run('tv', (ex) => runRgba(ex, data, (src, dst) => ex.tv_rgba(src, dst, width, height, lambda, iterations)));
}

/**
 * WASM `anisotropicDiffusion` body (iterations and lambda already clamped by the caller, `lut` its 255^2 + 1 entry
 * conductance table). Same arithmetic and table as JS, so the same bytes. Returns null to run the JS path (also
 * for an iteration count outside 1..1000).
 */
export function anisotropicDiffusionWasm(
  data: Uint8ClampedArray, width: number, height: number, iterations: number, lut: Float32Array, lambda: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4 || lut.length !== 255 * 255 + 1) return null;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > DIFFUSION_MAX_ITERATIONS) return null;
  if (!(lambda > 0) || lambda > 0.25) return null;
  const len = data.length;
  return run('anisotropic', (ex) => {
    const lengths = [len, len, lut.byteLength];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst, tab] = ptrs as [number, number, number];
    new Uint8Array(ex.memory.buffer, src, len).set(data);
    new Float32Array(ex.memory.buffer, tab, lut.length).set(lut);
    const code = ex.anisotropic_rgba(src, dst, width, height, iterations, tab, lambda);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
    freeAll(ex, ptrs, lengths);
    anisotropicLanes = null;
    const counts = out && ex.anisotropic_lane_counts ? ex.alloc(16) : 0;
    if (counts) {
      ex.anisotropic_lane_counts!(counts);
      const [vector, scalar] = new Float64Array(ex.memory.buffer, counts, 2);
      anisotropicLanes = [vector!, scalar!];
      ex.free(counts, 16);
    }
    return out;
  });
}

/** Largest Gaussian radius the WASM XDoG path takes (matches XDOG_MAX_RADIUS in lib.rs). */
const XDOG_MAX_RADIUS = 4096;

/**
 * WASM `xdog` body (sigma and k already clamped, kernels built by the caller with JS's Math.exp). Returns the ink
 * bytes, or null to run the JS path (also for a non-finite sharpen, epsilon or phi, or a kernel past the cap).
 */
export function xdogWasm(
  data: Uint8ClampedArray, width: number, height: number, k1: Float64Array, k2: Float64Array,
  sharpen: number, epsilon: number, phi: number, luma: readonly [number, number, number],
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!Number.isFinite(sharpen) || !Number.isFinite(epsilon) || !Number.isFinite(phi)) return null;
  const okKernel = (k: Float64Array) => k.length % 2 === 1 && k.length <= 2 * XDOG_MAX_RADIUS + 1 && k.every(Number.isFinite);
  if (!okKernel(k1) || !okKernel(k2)) return null;
  const len = data.length;
  return run('xdog', (ex) => {
    const lengths = [len, len, k1.byteLength, k2.byteLength, 24];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst, p1, p2, pl] = ptrs as [number, number, number, number, number];
    new Uint8Array(ex.memory.buffer, src, len).set(data);
    new Float64Array(ex.memory.buffer, p1, k1.length).set(k1);
    new Float64Array(ex.memory.buffer, p2, k2.length).set(k2);
    new Float64Array(ex.memory.buffer, pl, 3).set(luma);
    const code = ex.xdog_rgba(src, dst, width, height, p1, k1.length, p2, k2.length, sharpen, epsilon, phi, pl);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/** Largest bilateral radius the WASM path takes (matches BILATERAL_MAX_RADIUS in lib.rs). */
const BILATERAL_MAX_RADIUS = 64;

/**
 * WASM `bilateral` body: `spatial` is the caller's (2r+1)^2 spatial table and `range` its 3*255^2 + 1 range table
 * (JS's own Math.exp values), so the bytes are JS's. Returns null to run the JS path (also for a radius outside
 * 1..64 or a table with a non-finite value).
 */
export function bilateralWasm(
  data: Uint8ClampedArray, width: number, height: number, radius: number, spatial: Float64Array, range: Float64Array,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!Number.isInteger(radius) || radius < 1 || radius > BILATERAL_MAX_RADIUS) return null;
  if (spatial.length !== (2 * radius + 1) ** 2 || range.length !== 3 * 255 * 255 + 1) return null;
  if (!spatial.every(Number.isFinite) || !range.every(Number.isFinite)) return null;
  const len = data.length;
  return run('bilateral', (ex) => {
    const lengths = [len, len, spatial.byteLength, range.byteLength];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst, ps, pr] = ptrs as [number, number, number, number];
    new Uint8Array(ex.memory.buffer, src, len).set(data);
    new Float64Array(ex.memory.buffer, ps, spatial.length).set(spatial);
    new Float64Array(ex.memory.buffer, pr, range.length).set(range);
    const code = ex.bilateral_rgba(src, dst, width, height, radius, ps, pr);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/** Largest SLIC iteration count the WASM path takes (matches SLIC_MAX_ITERATIONS in lib.rs). */
const SLIC_MAX_ITERATIONS = 1000;

/**
 * WASM `slicMosaic` body (grid step already floored and clamped >= 4, iterations floored >= 1). Same labels and bytes
 * as JS, so not latched. Returns null to run the JS path (also for a non-finite compactness, a non-integer step or an
 * iteration count past the cap).
 */
export function slicMosaicWasm(
  data: Uint8ClampedArray, width: number, height: number, step: number, compactness: number, iterations: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!Number.isInteger(step) || step < 4 || step > 0xffff_ffff || !Number.isFinite(compactness)) return null;
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > SLIC_MAX_ITERATIONS) return null;
  return run(null, (ex) => runRgba(ex, data, (src, dst) => ex.slic_rgba(src, dst, width, height, step, compactness, iterations)));
}

/**
 * WASM `matchColor` body: recolours `data` so its l-alpha-beta statistics match `reference`. Within 1/255 of JS (libm
 * log10/pow), latched per session. Returns null to run the JS path.
 */
export function matchColorWasm(
  data: Uint8ClampedArray, width: number, height: number, reference: Uint8ClampedArray, referenceWidth: number, referenceHeight: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!withinCap(referenceWidth, referenceHeight) || reference.length !== referenceWidth * referenceHeight * 4) return null;
  const len = data.length, refLen = reference.length;
  return run('matchColor', (ex) => {
    const lengths = [len, len, refLen];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst, ref] = ptrs as [number, number, number];
    new Uint8Array(ex.memory.buffer, src, len).set(data);
    new Uint8Array(ex.memory.buffer, ref, refLen).set(reference);
    const code = ex.match_color_rgba(src, dst, width, height, ref, referenceWidth, referenceHeight);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(dst, dst + len)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/**
 * WASM `clahe` (Adaptive Equalize) body (tilesX/tilesY already floored and clamped to 1..width / 1..height).
 * Runs in-place on one linear-memory buffer (halving peak RAM to ~92 MiB at 24 MP) using exact f64 `lumaBin`
 * and f32x4 ratio scaling, staying within 1/255 of JS; latched per session. Returns null to run the JS path.
 */
export function claheWasm(
  data: Uint8ClampedArray, width: number, height: number, tilesX: number, tilesY: number, clipLimit: number,
): Uint8ClampedArray | null {
  if (!withinCap(width, height) || data.length !== width * height * 4) return null;
  if (!Number.isInteger(tilesX) || tilesX < 1 || tilesX > width) return null;
  if (!Number.isInteger(tilesY) || tilesY < 1 || tilesY > height) return null;
  if (!Number.isFinite(clipLimit)) return null;
  const len = data.length;
  return run('clahe', (ex) => {
    const buf = ex.alloc(len);
    if (buf === 0) return null;
    new Uint8Array(ex.memory.buffer, buf, len).set(data);
    const code = ex.clahe_rgba(buf, buf, width, height, tilesX, tilesY, clipLimit);
    const out = code === 0 ? new Uint8ClampedArray(ex.memory.buffer.slice(buf, buf + len)) : null;
    ex.free(buf, len);
    return out;
  });
}

/**
 * WASM `resampleRgbaCatmullRom` body: separable clamped-Catmull-Rom resampler in premultiplied linear
 * light with a 4-row f32x4 ring cache and the caller's 4096-bucket sRGB encode LUT. Within 1/255 of JS,
 * latched per session. Returns null to run the JS path.
 */
export function resampleCatmullRomWasm(
  data: Uint8Array, sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number,
  srgbToLinear: Float32Array, linearToSrgb8: Uint8Array,
): Uint8Array | null {
  if (!withinCap(sourceWidth, sourceHeight) || !withinCap(targetWidth, targetHeight)) return null;
  const srcLen = sourceWidth * sourceHeight * 4;
  const dstLen = targetWidth * targetHeight * 4;
  if (data.length !== srcLen || srgbToLinear.length !== 256 || linearToSrgb8.length !== 4097) return null;
  return run('catmullRom', (ex) => {
    const lengths = [srcLen, dstLen, srgbToLinear.byteLength, linearToSrgb8.byteLength];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [src, dst, srgbPtr, lutPtr] = ptrs as [number, number, number, number];
    new Uint8Array(ex.memory.buffer, src, srcLen).set(data);
    new Float32Array(ex.memory.buffer, srgbPtr, 256).set(srgbToLinear);
    new Uint8Array(ex.memory.buffer, lutPtr, 4097).set(linearToSrgb8);
    const code = ex.resample_catmull_rom_rgba(src, sourceWidth, sourceHeight, dst, targetWidth, targetHeight, srgbPtr, lutPtr);
    const out = code === 0 ? new Uint8Array(ex.memory.buffer.slice(dst, dst + dstLen)) : null;
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

export interface DetailTransferCompositeWasmInput {
  readonly destinationData: Uint8Array;
  readonly destWidth: number;
  readonly destHeight: number;
  readonly roiX: number;
  readonly roiY: number;
  readonly roiWidth: number;
  readonly roiHeight: number;
  readonly minRx: number;
  readonly minRy: number;
  readonly activeW: number;
  readonly activeH: number;
  readonly alpha: Uint8Array | null;
  readonly excludeMask: Uint8Array | null;
  readonly patchData: Uint8Array;
  readonly patchWidth: number;
  readonly patchHeight: number;
  readonly workingSourceData: Uint8Array | null;
  readonly preserveHf: boolean;
  readonly srgbToLinear: Float32Array;
  readonly linearToSrgb8: Uint8Array;
}

function copyPlaneBox(
  src: Uint8Array, roiWidth: number, minRx: number, minRy: number, activeW: number, activeH: number, dst: Uint8Array,
): void {
  if (minRx === 0 && activeW === roiWidth) {
    const start = minRy * roiWidth;
    dst.set(src.subarray(start, start + activeH * roiWidth));
    return;
  }
  for (let row = 0; row < activeH; row += 1) {
    const start = (minRy + row) * roiWidth + minRx;
    dst.set(src.subarray(start, start + activeW), row * activeW);
  }
}

/**
 * WASM `compositeDetailTransferPatch` body for the `!sameSize && !patchCoordinates && featherRadius === 0`
 * path (`preserve-hf` and `none`/`match-grain` compositing). Operates in-place on the active ROI box so
 * pixels outside `[minRx..maxRx] x [minRy..maxRy]` are never passed to WASM. Within 1/255 of JS, latched
 * per session. Returns null to run the JS path.
 */
export function detailTransferCompositeWasm(
  input: DetailTransferCompositeWasmInput,
): { data: Uint8Array; changedPixels: number } | null {
  const {
    destinationData, destWidth, destHeight, roiX, roiY, roiWidth, roiHeight,
    minRx, minRy, activeW, activeH, alpha, excludeMask, patchData, patchWidth, patchHeight,
    workingSourceData, preserveHf, srgbToLinear, linearToSrgb8,
  } = input;
  if (!withinCap(activeW, activeH) || !withinCap(patchWidth, patchHeight)) return null;
  if (destWidth < 1 || destHeight < 1 || destinationData.length !== destWidth * destHeight * 4) return null;
  if (roiX < 0 || roiY < 0 || roiWidth < 1 || roiHeight < 1 || roiX + roiWidth > destWidth || roiY + roiHeight > destHeight) return null;
  if (minRx < 0 || minRy < 0 || minRx + activeW > roiWidth || minRy + activeH > roiHeight) return null;
  const activeCount = activeW * activeH;
  const activeRgbaLen = activeCount * 4;
  const patchLen = patchWidth * patchHeight * 4;
  if (patchData.length !== patchLen || srgbToLinear.length !== 256 || linearToSrgb8.length !== 4097) return null;
  if (alpha !== null && alpha.length !== roiWidth * roiHeight) return null;
  if (excludeMask !== null && excludeMask.length !== roiWidth * roiHeight) return null;
  if (preserveHf && (workingSourceData === null || workingSourceData.length !== patchLen)) return null;

  const useExclude = preserveHf && excludeMask !== null;
  const fullFrame = roiX === 0 && roiY === 0 && minRx === 0 && minRy === 0
    && activeW === destWidth && activeH === destHeight;

  return run('detailTransfer', (ex) => {
    const lengths: number[] = [activeRgbaLen, patchLen, srgbToLinear.byteLength, linearToSrgb8.byteLength, 4];
    const alphaIdx = alpha !== null ? lengths.push(activeCount) - 1 : -1;
    const exclIdx = useExclude ? lengths.push(activeCount) - 1 : -1;
    const workSrcIdx = preserveHf ? lengths.push(patchLen) - 1 : -1;

    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const dstPtr = ptrs[0]!;
    const patchPtr = ptrs[1]!;
    const srgbPtr = ptrs[2]!;
    const lutPtr = ptrs[3]!;
    const changedPtr = ptrs[4]!;
    const alphaPtr = alphaIdx >= 0 ? ptrs[alphaIdx]! : 0;
    const exclPtr = exclIdx >= 0 ? ptrs[exclIdx]! : 0;
    const workSrcPtr = workSrcIdx >= 0 ? ptrs[workSrcIdx]! : 0;

    const dstView = new Uint8Array(ex.memory.buffer, dstPtr, activeRgbaLen);
    if (fullFrame) {
      dstView.set(destinationData);
    } else {
      const activeRowBytes = activeW * 4;
      for (let row = 0; row < activeH; row += 1) {
        const srcStart = ((roiY + minRy + row) * destWidth + (roiX + minRx)) * 4;
        dstView.set(destinationData.subarray(srcStart, srcStart + activeRowBytes), row * activeRowBytes);
      }
    }
    if (alpha !== null) {
      copyPlaneBox(alpha, roiWidth, minRx, minRy, activeW, activeH, new Uint8Array(ex.memory.buffer, alphaPtr, activeCount));
    }
    if (useExclude && excludeMask !== null) {
      copyPlaneBox(excludeMask, roiWidth, minRx, minRy, activeW, activeH, new Uint8Array(ex.memory.buffer, exclPtr, activeCount));
    }
    new Uint8Array(ex.memory.buffer, patchPtr, patchLen).set(patchData);
    if (preserveHf && workingSourceData !== null) {
      new Uint8Array(ex.memory.buffer, workSrcPtr, patchLen).set(workingSourceData);
    }
    new Float32Array(ex.memory.buffer, srgbPtr, 256).set(srgbToLinear);
    new Uint8Array(ex.memory.buffer, lutPtr, 4097).set(linearToSrgb8);

    const code = ex.detail_transfer_composite_rgba(
      dstPtr, activeW, activeH, roiWidth, roiHeight, minRx, minRy,
      alphaPtr, exclPtr, patchPtr, patchWidth, patchHeight,
      workSrcPtr, preserveHf ? 1 : 0, srgbPtr, lutPtr, changedPtr,
    );

    let out: { data: Uint8Array; changedPixels: number } | null = null;
    if (code === 0) {
      const changedPixels = new Uint32Array(ex.memory.buffer, changedPtr, 1)[0]!;
      let data: Uint8Array;
      if (fullFrame) {
        data = new Uint8Array(ex.memory.buffer.slice(dstPtr, dstPtr + activeRgbaLen));
      } else {
        data = destinationData.slice();
        const resultBox = new Uint8Array(ex.memory.buffer, dstPtr, activeRgbaLen);
        const activeRowBytes = activeW * 4;
        for (let row = 0; row < activeH; row += 1) {
          const dstStart = ((roiY + minRy + row) * destWidth + (roiX + minRx)) * 4;
          data.set(resultBox.subarray(row * activeRowBytes, (row + 1) * activeRowBytes), dstStart);
        }
      }
      out = { data, changedPixels };
    }
    freeAll(ex, ptrs, lengths);
    return out;
  });
}

/**
 * WASM `harmonic_sor_solve` body: runs `iters` Gauss-Seidel SOR iterations in-place on a 1-px zero-padded
 * interleaved `[r, g, b, 0]` `Float32Array` grid (`stride * paddedH * 4` floats). Uses exact `f64` updates
 * (`f64x2` for R/G, scalar `f64` for B) so the result is bit-identical to the JS `Float32Array` reference.
 * Latched per session; returns `true` when WASM solved in-place, `false` to run the JS fallback.
 */
export function harmonicSorSolveWasm(
  grid: Float32Array,
  stride: number,
  paddedH: number,
  ptsPad: Uint32Array,
  degs: Uint8Array,
  count: number,
  iters: number,
  omega: number,
): boolean {
  if (!withinCap(stride, paddedH) || stride < 3 || paddedH < 3) return false;
  if (!Number.isInteger(count) || count < 0 || !Number.isInteger(iters) || iters < 0 || !Number.isFinite(omega)) return false;
  if (grid.length !== stride * paddedH * 4 || ptsPad.length < count || degs.length < count) return false;
  if (count === 0 || iters === 0) return true;
  const gridBytes = grid.byteLength;
  const ptsBytes = count * 4;
  const degsBytes = count;
  const solved = run('harmonicSor', (ex) => {
    const lengths = [gridBytes, ptsBytes, degsBytes];
    const ptrs = allocAll(ex, lengths);
    if (!ptrs) return null;
    const [gPtr, pPtr, dPtr] = ptrs as [number, number, number];
    new Float32Array(ex.memory.buffer, gPtr, grid.length).set(grid);
    new Uint32Array(ex.memory.buffer, pPtr, count).set(ptsPad.subarray(0, count));
    new Uint8Array(ex.memory.buffer, dPtr, count).set(degs.subarray(0, count));
    const code = ex.harmonic_sor_solve(gPtr, stride, paddedH, pPtr, dPtr, count, iters, omega);
    if (code === 0) {
      grid.set(new Float32Array(ex.memory.buffer, gPtr, grid.length));
    }
    freeAll(ex, ptrs, lengths);
    return code === 0 ? true : null;
  });
  return solved === true;
}

/** Packed chunked-planar stride per 9x9 candidate patch (6 chunks * 3 channels * 16 bytes). */
const EXEMPLAR_PATCH_STRIDE = 288;
/** Cap packed candidate buffer to 128 MiB (~466k candidates) to stay well within wasm32 memory. */
const EXEMPLAR_MAX_PACKED_BYTES = 128 * 1024 * 1024;

export interface ExemplarPatchSearchWasm {
  /**
   * Finds the lowest-cost candidate index in `0..count` matching JS `0.05 * Math.hypot(sx - tx, sy - ty) * kn + SSD`.
   * `activeOffs` holds `numActive` chunk byte offsets (`c * 48`), `activeChunks` holds `numActive * 64` bytes
   * `[mask(16), tgtR(16), tgtG(16), tgtB(16)]`. Returns `-1` to fall back to JS.
   */
  bestPatch(
    tx: number,
    ty: number,
    activeOffs: Uint32Array,
    activeChunks: Uint8Array,
    numActive: number,
    kn: number,
  ): number;
  /** Frees the packed candidate buffers in WASM linear memory. */
  dispose(): void;
}

/**
 * Packs immutable 9x9 (`R = 4`) valid source patches into WASM linear memory once per `exemplarInpaint`
 * run and returns a handle that executes SIMD masked SSD searches (`exemplar_best_patch`) per fill step.
 * Latched per session; returns null to run the JS path. Always call `dispose()` in a `finally` block.
 */
export function createExemplarSearchWasm(
  rgba: Uint8Array,
  width: number,
  height: number,
  vx: Int32Array,
  vy: Int32Array,
): ExemplarPatchSearchWasm | null {
  if (disabled) return null;
  if (!withinCap(width, height) || width < 9 || height < 9 || rgba.length !== width * height * 4) return null;
  const count = vx.length;
  if (count <= 0 || vy.length !== count) return null;
  const packedBytes = count * EXEMPLAR_PATCH_STRIDE;
  if (packedBytes > EXEMPLAR_MAX_PACKED_BYTES) return null;

  const ex = readyExports();
  latched.exemplar ??= ex !== null;
  if (!latched.exemplar || !ex) return null;

  const rgbaBytes = rgba.byteLength;
  const coordBytes = count * 4;
  const offsBytes = 6 * 4;
  const chunksBytes = 6 * 64;
  const lengths = [rgbaBytes, coordBytes, coordBytes, packedBytes, offsBytes, chunksBytes];
  const ptrs = allocAll(ex, lengths);
  if (!ptrs) {
    if (ex.memory.buffer.byteLength > RETAIN_MEMORY_BYTES) retire();
    return null;
  }
  const [rgbaPtr, vxPtr, vyPtr, packedPtr, offsPtr, chunksPtr] = ptrs as [number, number, number, number, number, number];
  let failed = false;
  let code = 1;
  try {
    new Uint8Array(ex.memory.buffer, rgbaPtr, rgbaBytes).set(rgba);
    new Int32Array(ex.memory.buffer, vxPtr, count).set(vx);
    new Int32Array(ex.memory.buffer, vyPtr, count).set(vy);
    code = ex.exemplar_pack_patches(rgbaPtr, width, height, vxPtr, vyPtr, count, 4, packedPtr);
  } catch {
    failed = true;
    latched.exemplar = false;
  }
  if (failed || code !== 0) {
    if (!failed) freeAll(ex, ptrs, lengths);
    if (failed || ex.memory.buffer.byteLength > RETAIN_MEMORY_BYTES) retire();
    return null;
  }
  // Source image copy is no longer needed once candidate patches are packed.
  ex.free(rgbaPtr, rgbaBytes);
  calls += 1;

  const keepPtrs = [vxPtr, vyPtr, packedPtr, offsPtr, chunksPtr] as const;
  const keepLengths = [coordBytes, coordBytes, packedBytes, offsBytes, chunksBytes] as const;
  let disposed = false;

  return {
    bestPatch(tx, ty, activeOffs, activeChunks, numActive, kn) {
      if (disposed || disabled || ex !== exportsReady) return -1;
      if (numActive <= 0 || numActive > 6 || kn <= 0 || kn > 81) return -1;
      try {
        new Uint32Array(ex.memory.buffer, offsPtr, numActive).set(activeOffs.subarray(0, numActive));
        new Uint8Array(ex.memory.buffer, chunksPtr, numActive * 64).set(activeChunks.subarray(0, numActive * 64));
        return ex.exemplar_best_patch(packedPtr, vxPtr, vyPtr, count, tx, ty, offsPtr, chunksPtr, numActive, kn);
      } catch {
        latched.exemplar = false;
        disposed = true;
        retire();
        return -1;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (ex === exportsReady) {
        freeAll(ex, keepPtrs, keepLengths);
        if (ex.memory.buffer.byteLength > RETAIN_MEMORY_BYTES) retire();
      }
    },
  };
}

/** Number of calls that ran in WASM since load (tests prove the fast path was reached). */
export function filtersWasmCallCount(): number {
  return calls;
}

/**
 * Test hook: `[vector, scalar]` pixel updates (pixels x channels x iterations) of the last WASM anisotropic call,
 * or null when it did not run in WASM or the module predates the counter.
 */
export function anisotropicLaneCountsForTests(): readonly [number, number] | null {
  return anisotropicLanes;
}

/** Test and bench hook: force the JS path (`enabled: false`) or restore the default. */
export function setFiltersWasmEnabled(enabled: boolean): void {
  disabled = !enabled;
}

/** Test hook: forget the module and optionally load from another source next time. */
export function resetFiltersWasmForTests(source: ModuleSource | null = null): void {
  state = 'idle';
  compiled = null;
  exportsReady = null;
  pending = null;
  disabled = false;
  sourceOverride = source;
  calls = 0;
  anisotropicLanes = null;
  latched = {};
}
