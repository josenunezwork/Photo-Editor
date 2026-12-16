/**
 * Lazy WASM-SIMD fast path for linear-light multigrid healing (`native/heal-wasm`).
 *
 * `healRegion` in `src/tools/paint/heal.ts` stays the JS reference and fallback
 * and keeps its synchronous signature. This module lives under `src/lib/pixelOps/`
 * (`whole-layer-pixel-ops` chunk, outside the editor boot chunks per ADR 0011)
 * and registers itself with `heal.ts` when loaded. Every failure (no SIMD,
 * missing file, size cap, allocation failure, trap) returns null so the JS path
 * runs instead.
 *
 * Within 1/255 of JS: `heal_membrane_linear_rgba` packs RGB in
 * `f32x4` lanes and is within 1/255 of the JS `Float32Array` solver (which widens
 * intermediate sums to `f64`), so the path is chosen per dab (WASM once ready; a dab that finds the module still loading runs JS for that dab only; a failed load
 * or a trap latches JS for the rest of the session). Under Node
 * (CLI, vitest) the module is read and instantiated synchronously at the first
 * call; a browser host that wants the fast path awaits `loadHealWasm()` (or
 * `preloadHealWasm()`) before the first dab. Linear memory buffers (`tables`,
 * `src`, `dst`, `mask`, `out`) are reused across dabs to avoid per-dab allocation
 * churn; a retired instance is rebuilt synchronously from the compiled module so
 * a large call never flips the next dab to JS.
 */
import { registerHealWasmRuntime, resetHealWasmSessionForTests } from '@/tools/paint/heal';

/** Larger patches run in JS: avoids exhausting the 4 GB wasm32 address space. */
export const HEAL_WASM_MAX_PIXELS = 16_000_000;
/** After a call leaves linear memory above this, the instance is dropped (memory cannot shrink) and rebuilt. */
const RETAIN_MEMORY_BYTES = 256 * 1024 * 1024;
/** 256 sRGB-to-linear floats + 255 encode thresholds (same layout as `resize_rgba`). */
const TABLES_LENGTH = 511;

/** Smallest module using a v128 instruction (the wasm-feature-detect SIMD probe). */
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

interface HealExports {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  free(ptr: number, len: number): void;
  heal_membrane_linear_rgba(src: number, dst: number, mask: number, out: number, w: number, h: number, tables: number): number;
}

const REQUIRED_EXPORTS = ['memory', 'alloc', 'free', 'heal_membrane_linear_rgba'] as const;

type ModuleSource = () => Promise<BufferSource>;

interface DabBuffers {
  tablesPtr: number;
  tablesRef: Float32Array | null;
  rgbaCap: number;
  srcPtr: number;
  dstPtr: number;
  outPtr: number;
  maskCap: number;
  maskPtr: number;
}

let state = 'idle' as 'idle' | 'loading' | 'ready' | 'unavailable';
let compiled = null as WebAssembly.Module | null;
let exportsReady = null as HealExports | null;
let buffers = null as DabBuffers | null;
let pending = null as Promise<boolean> | null;
let disabled = false;
let sourceOverride = null as ModuleSource | null;
let calls = 0;
let bufferAllocations = 0;
/** Path decision fixed at the first call of the session (null = unlatched). */
let latched = null as boolean | null;

const moduleUrl = () => new URL('../../../native/heal-wasm/heal.wasm', import.meta.url);

/** Node only: the module bytes read synchronously, or null where that is impossible (browsers, workers). */
function nodeSyncBytes(): Uint8Array<ArrayBuffer> | null {
  const url = moduleUrl();
  if (url.protocol !== 'file:') return null;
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
  if (!response.ok) throw new Error(`heal.wasm: HTTP ${response.status}`);
  return response.arrayBuffer();
}

function asExports(instance: WebAssembly.Instance): HealExports {
  for (const name of REQUIRED_EXPORTS) {
    if (!(name in instance.exports)) throw new Error(`heal.wasm: missing export ${name}`);
  }
  return instance.exports as unknown as HealExports;
}

function emptyBuffers(): DabBuffers {
  return { tablesPtr: 0, tablesRef: null, rgbaCap: 0, srcPtr: 0, dstPtr: 0, outPtr: 0, maskCap: 0, maskPtr: 0 };
}

async function instantiate(): Promise<boolean> {
  try {
    if (!compiled) {
      if (typeof WebAssembly !== 'object' || !WebAssembly.validate(SIMD_PROBE)) throw new Error('no wasm SIMD');
      const bytes = await (sourceOverride ?? defaultSource)();
      if (!WebAssembly.validate(bytes)) throw new Error('heal.wasm does not validate');
      compiled = await WebAssembly.compile(bytes);
    }
    exportsReady = asExports(await WebAssembly.instantiate(compiled, {}));
    buffers = emptyBuffers();
    state = 'ready';
    return true;
  } catch {
    compiled = null;
    exportsReady = null;
    buffers = null;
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
    if (!WebAssembly.validate(bytes)) throw new Error('heal.wasm does not validate');
    compiled = new WebAssembly.Module(bytes);
    exportsReady = asExports(new WebAssembly.Instance(compiled, {}));
    buffers = emptyBuffers();
    state = 'ready';
    return true;
  } catch {
    compiled = null;
    exportsReady = null;
    buffers = null;
    state = 'unavailable';
    return false;
  }
}

/** Loads `heal.wasm` now (tests, benches, or a browser host before the first heal dab). Resolves false when unavailable. */
export function loadHealWasm(): Promise<boolean> {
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
function readyExports(): HealExports | null {
  if (disabled) return null;
  if (state === 'ready' && exportsReady) return exportsReady;
  if (state === 'idle' && loadSync()) return exportsReady;
  if (state === 'idle') void loadHealWasm();
  return null;
}

/**
 * Drops the instance after a trap or a large call and rebuilds it synchronously from the compiled module,
 * so linear memory does not stay bloated and the next dab does not fall back to JS.
 */
function retire(): void {
  exportsReady = null;
  buffers = null;
  try {
    if (!compiled) throw new Error('not compiled');
    exportsReady = asExports(new WebAssembly.Instance(compiled, {}));
    buffers = emptyBuffers();
    state = 'ready';
  } catch {
    compiled = null;
    state = 'unavailable';
  }
}

/** Ensures reusable WASM linear-memory buffers fit `(rgbaLen, maskLen)` and the 511-float table. */
function ensureBuffers(ex: HealExports, rgbaLen: number, maskLen: number, tables: Float32Array): DabBuffers | null {
  const b = (buffers ??= emptyBuffers());
  if (b.tablesPtr === 0) {
    const ptr = ex.alloc(TABLES_LENGTH * 4);
    if (ptr === 0) return null;
    b.tablesPtr = ptr;
    b.tablesRef = null;
    bufferAllocations += 1;
  }
  if (rgbaLen > b.rgbaCap) {
    if (b.srcPtr) ex.free(b.srcPtr, b.rgbaCap);
    if (b.dstPtr) ex.free(b.dstPtr, b.rgbaCap);
    if (b.outPtr) ex.free(b.outPtr, b.rgbaCap);
    b.srcPtr = 0;
    b.dstPtr = 0;
    b.outPtr = 0;
    b.rgbaCap = 0;
    const srcPtr = ex.alloc(rgbaLen);
    if (srcPtr === 0) return null;
    const dstPtr = ex.alloc(rgbaLen);
    if (dstPtr === 0) {
      ex.free(srcPtr, rgbaLen);
      return null;
    }
    const outPtr = ex.alloc(rgbaLen);
    if (outPtr === 0) {
      ex.free(srcPtr, rgbaLen);
      ex.free(dstPtr, rgbaLen);
      return null;
    }
    b.srcPtr = srcPtr;
    b.dstPtr = dstPtr;
    b.outPtr = outPtr;
    b.rgbaCap = rgbaLen;
    bufferAllocations += 1;
  }
  if (maskLen > b.maskCap) {
    if (b.maskPtr) ex.free(b.maskPtr, b.maskCap);
    b.maskPtr = 0;
    b.maskCap = 0;
    const maskPtr = ex.alloc(maskLen);
    if (maskPtr === 0) return null;
    b.maskPtr = maskPtr;
    b.maskCap = maskLen;
    bufferAllocations += 1;
  }
  // Construct typed-array views after all `alloc` calls in case linear memory grew.
  if (b.tablesRef !== tables) {
    new Float32Array(ex.memory.buffer, b.tablesPtr, TABLES_LENGTH).set(tables);
    b.tablesRef = tables;
  }
  return b;
}

function withinCap(width: number, height: number): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    && width * height <= HEAL_WASM_MAX_PIXELS;
}

/**
 * WASM linear-light multigrid healing body (`heal_membrane_linear_rgba`).
 * `tables` is 256 sRGB-byte-to-linear floats followed by 255 encode thresholds.
 * Returns the healed RGBA bytes, or null to run the JS path.
 */
export function healMembraneLinearWasm(
  source: ArrayLike<number>,
  destination: ArrayLike<number>,
  mask: Uint8Array,
  width: number,
  height: number,
  tables: Float32Array,
): Uint8ClampedArray | null {
  if (disabled) return null;
  if (!withinCap(width, height) || tables.length !== TABLES_LENGTH) return null;
  const total = width * height;
  const rgbaLen = total * 4;
  if (source.length !== rgbaLen || destination.length !== rgbaLen || mask.length !== total) return null;

  const ex = readyExports();
  // Still loading (ex null, state not failed): JS for this dab only, no latch. Only a failed load or a trap latches.
  if (state === 'unavailable') latched = false;
  if (latched === false || !ex) return null;
  latched = true;

  let result = null as Uint8ClampedArray | null;
  let failed = false;
  try {
    const b = ensureBuffers(ex, rgbaLen, total, tables);
    if (b) {
      const mem = ex.memory.buffer;
      new Uint8ClampedArray(mem, b.srcPtr, rgbaLen).set(source);
      new Uint8ClampedArray(mem, b.dstPtr, rgbaLen).set(destination);
      new Uint8Array(mem, b.maskPtr, total).set(mask);
      const code = ex.heal_membrane_linear_rgba(b.srcPtr, b.dstPtr, b.maskPtr, b.outPtr, width, height, b.tablesPtr);
      if (code === 0) {
        // Re-read `ex.memory.buffer` because internal scratch vectors may have grown linear memory.
        result = new Uint8ClampedArray(ex.memory.buffer.slice(b.outPtr, b.outPtr + rgbaLen));
        calls += 1;
      }
    }
  } catch {
    failed = true;
    // A trap would trap again on the same input: stay on JS for the session so bytes never switch.
    latched = false;
  }
  if (failed || ex.memory.buffer.byteLength > RETAIN_MEMORY_BYTES) retire();
  return failed ? null : result;
}

/** Number of calls that ran in WASM since load (tests prove the fast path was reached). */
export function healWasmCallCount(): number {
  return calls;
}

/** Test hook: reusable buffer allocation events and current linear memory size. */
export function healWasmBufferStatsForTests(): { allocations: number; memoryBytes: number } {
  return { allocations: bufferAllocations, memoryBytes: exportsReady?.memory.buffer.byteLength ?? 0 };
}

/** Test and bench hook: force the JS path (`enabled: false`) or restore the default. */
export function setHealWasmEnabled(enabled: boolean): void {
  disabled = !enabled;
}

/** Test hook: forget the module and optionally load from another source next time. */
export function resetHealWasmForTests(source: ModuleSource | null = null): void {
  state = 'idle';
  compiled = null;
  exportsReady = null;
  buffers = null;
  pending = null;
  disabled = false;
  sourceOverride = source;
  calls = 0;
  bufferAllocations = 0;
  latched = null;
  resetHealWasmSessionForTests();
  registerHealWasmRuntime({ healMembraneLinearWasm });
}

registerHealWasmRuntime({ healMembraneLinearWasm });
