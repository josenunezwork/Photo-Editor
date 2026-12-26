/**
 * Healing brush math — gradient-domain (Poisson) seamless cloning.
 *
 * The clone stamp copies source pixels verbatim; a healing brush instead keeps
 * the *texture* (gradients) of the sampled source while blending its *tone* into
 * the surrounding destination so the patch has no visible seam. This is the same
 * math GIMP's heal tool and Photoshop's healing brush use.
 *
 * The membrane is the harmonic function of `solveLaplaceFill` in `@/lib/poisson`:
 *
 *   result = source + membrane
 *
 * where `membrane` is the harmonic function that equals (destination − source)
 * on the hole boundary and satisfies Laplace's equation on the interior. Adding
 * it to the source leaves interior gradients (∇²membrane = 0 ⇒ ∇²result =
 * ∇²source) untouched while forcing the boundary to match the destination
 * (result = source + (dest − source) = dest at the seam).
 *
 * The sRGB membrane keeps that solver's byte semantics: the boundary
 * correction is `dest − source` clamped to −128..127 (the `128 + d` byte
 * encoding), and the solved membrane rounds to whole levels; a multigrid
 * solve reaches it in a few cycles. Corrections beyond ±127
 * clamp, which is fine for a heal brush operating over similar-tone regions. The
 * membrane is low-frequency, so an optional working-resolution cap solves it
 * downscaled and bilinearly upsamples the result with negligible error.
 *
 * Pure, deterministic (no RNG), no GPU.
 */
import { srgbToLinearChannel } from '@/lib/color/color';
import { solveByteHealMembrane, solveHealMembraneMultigrid } from './healMembraneMultigrid';

export interface HealOptions {
  /** Solve signed tone corrections and feather in linear light without byte clipping. */
  linearLight?: boolean;
  /**
   * Working-resolution cap (long edge, px) for the membrane solve. When the
   * patch exceeds it, the membrane is solved downscaled and bilinearly
   * upsampled. Default 0 = solve at full resolution.
   */
  cap?: number;
  /**
   * Linear-light only: solve the membrane with {@link solveHealMembraneMultigrid}.
   * Same membrane to within the solver tolerance (at most one 8-bit level apart
   * in practice), several times faster on a wide patch, but not the same bytes.
   * Leave it off wherever the output is pinned or replayed.
   */
  multigrid?: boolean;
}

/**
 * Solve the harmonic correction membrane (dest − source) over the hole.
 *
 * Same system and byte semantics as the plain `solveLaplaceFill` route (the
 * correction clamps to −128..127, the result rounds to whole levels and
 * clamps the same way), solved with {@link solveByteHealMembrane} so a wide
 * brush dab settles in a few multigrid cycles instead of hundreds of sweeps.
 */
function solveMembrane(
  source: ArrayLike<number>,
  destination: ArrayLike<number>,
  holeMask: Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const total = width * height;
  const values = new Float64Array(total * 3);
  for (let i = 0; i < total; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      const d = (destination[i * 4 + c] ?? 0) - (source[i * 4 + c] ?? 0);
      // The byte encoding `128 + d` clamps to 0..255.
      values[i * 3 + c] = d < -128 ? -128 : d > 127 ? 127 : d;
    }
  }
  seedHole(values, holeMask, width, height);
  solveByteHealMembrane(values, holeMask, width, height);

  const membrane = new Float32Array(total * 3);
  for (let i = 0; i < total * 3; i += 1) {
    const v = Math.round(values[i]!);
    membrane[i] = v < -128 ? -128 : v > 127 ? 127 : v;
  }
  return membrane;
}

/** Start each channel's hole at the mean of its boundary neighbours, as the plain solve does. */
function seedHole(values: Float64Array, mask: Uint8Array, width: number, height: number): void {
  const total = width * height;
  for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    let count = 0;
    let first = -1;
    for (let p = 0; p < total; p += 1) {
      if (!mask[p]) continue;
      if (first < 0) first = p;
      const x = p % width;
      const y = (p - x) / width;
      if (x > 0 && !mask[p - 1]) { sum += values[(p - 1) * 3 + c]!; count += 1; }
      if (x < width - 1 && !mask[p + 1]) { sum += values[(p + 1) * 3 + c]!; count += 1; }
      if (y > 0 && !mask[p - width]) { sum += values[(p - width) * 3 + c]!; count += 1; }
      if (y < height - 1 && !mask[p + width]) { sum += values[(p + width) * 3 + c]!; count += 1; }
    }
    if (first < 0) return;
    const seed = count > 0 ? sum / count : values[first * 3 + c]!;
    for (let p = 0; p < total; p += 1) if (mask[p]) values[p * 3 + c] = seed;
  }
}

/** Nearest-neighbour downscale of an RGBA buffer; OR-combine for the mask. */
function downscale(
  source: ArrayLike<number>,
  destination: ArrayLike<number>,
  holeMask: Uint8Array,
  width: number,
  height: number,
  dw: number,
  dh: number,
): { src: Uint8ClampedArray; dst: Uint8ClampedArray; mask: Uint8Array } {
  const src = new Uint8ClampedArray(dw * dh * 4);
  const dst = new Uint8ClampedArray(dw * dh * 4);
  const mask = new Uint8Array(dw * dh);
  const sx = width / dw;
  const sy = height / dh;

  for (let y = 0; y < dh; y += 1) {
    const fy0 = Math.floor(y * sy);
    const fy1 = Math.min(height, Math.max(fy0 + 1, Math.floor((y + 1) * sy)));
    const cy = Math.min(height - 1, Math.floor((y + 0.5) * sy));
    for (let x = 0; x < dw; x += 1) {
      const fx0 = Math.floor(x * sx);
      const fx1 = Math.min(width, Math.max(fx0 + 1, Math.floor((x + 1) * sx)));
      const cx = Math.min(width - 1, Math.floor((x + 0.5) * sx));
      const di = (y * dw + x) * 4;
      const si = (cy * width + cx) * 4;
      for (let c = 0; c < 4; c += 1) {
        src[di + c] = source[si + c] ?? 0;
        dst[di + c] = destination[si + c] ?? 0;
      }
      // OR the mask over the whole source block so no hole coverage is lost.
      let hole = 0;
      for (let by = fy0; by < fy1 && !hole; by += 1) {
        for (let bx = fx0; bx < fx1; bx += 1) {
          if (holeMask[by * width + bx]) {
            hole = 1;
            break;
          }
        }
      }
      mask[y * dw + x] = hole;
    }
  }

  return { src, dst, mask };
}

/** Bilinearly sample a single channel of the small membrane at full-res coords. */
function sampleMembrane(
  membrane: Float32Array,
  dw: number,
  dh: number,
  fx: number,
  fy: number,
  channel: number,
): number {
  const x = Math.min(dw - 1, Math.max(0, fx));
  const y = Math.min(dh - 1, Math.max(0, fy));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(dw - 1, x0 + 1);
  const y1 = Math.min(dh - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const v00 = membrane[(y0 * dw + x0) * 3 + channel] ?? 0;
  const v10 = membrane[(y0 * dw + x1) * 3 + channel] ?? 0;
  const v01 = membrane[(y1 * dw + x0) * 3 + channel] ?? 0;
  const v11 = membrane[(y1 * dw + x1) * 3 + channel] ?? 0;
  const top = v00 + (v10 - v00) * tx;
  const bottom = v01 + (v11 - v01) * tx;
  return top + (bottom - top) * ty;
}

/**
 * Heal the `holeMask` pixels of `source` so their tone matches `destination` at
 * the hole boundary while keeping the source's gradients/texture. Returns a new
 * RGBA buffer; non-hole pixels and every alpha channel are copied unchanged.
 */
export function healRegion(
  source: ArrayLike<number>,
  destination: ArrayLike<number>,
  holeMask: Uint8Array,
  width: number,
  height: number,
  options: HealOptions = {},
): Uint8ClampedArray {
  if (options.linearLight) return healRegionLinear(source, destination, holeMask, width, height, options.multigrid === true);
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total * 4; i += 1) {
    out[i] = source[i] ?? 0;
  }
  if (total === 0) {
    return out;
  }

  const cap = options.cap ?? 0;
  const longEdge = Math.max(width, height);
  const scale = cap > 0 && longEdge > cap ? cap / longEdge : 1;

  if (scale >= 1) {
    const membrane = solveMembrane(source, destination, holeMask, width, height);
    for (let i = 0; i < total; i += 1) {
      if (!holeMask[i]) {
        continue;
      }
      for (let c = 0; c < 3; c += 1) {
        out[i * 4 + c] = (source[i * 4 + c] ?? 0) + membrane[i * 3 + c];
      }
    }
    return out;
  }

  const dw = Math.max(1, Math.round(width * scale));
  const dh = Math.max(1, Math.round(height * scale));
  const { src, dst, mask } = downscale(source, destination, holeMask, width, height, dw, dh);
  const membrane = solveMembrane(src, dst, mask, dw, dh);

  for (let y = 0; y < height; y += 1) {
    // Map to small-grid coords using pixel centres.
    const my = (y + 0.5) * (dh / height) - 0.5;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!holeMask[i]) {
        continue;
      }
      const mx = (x + 0.5) * (dw / width) - 0.5;
      for (let c = 0; c < 3; c += 1) {
        out[i * 4 + c] = (source[i * 4 + c] ?? 0) + sampleMembrane(membrane, dw, dh, mx, my, c);
      }
    }
  }

  return out;
}

export const HEAL_LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
/** Exact inverse rounding thresholds: byte `k` is chosen once `linear >= threshold[k - 1]`. */
const HEAL_ENCODE_THRESHOLDS = Float64Array.from({ length: 255 }, (_, i) => srgbToLinearChannel((i + 0.5) / 255));
/**
 * 4096-bin linear→sRGB base LUT built lazily from `HEAL_ENCODE_THRESHOLDS`.
 * Max sRGB slope is `12.92 * 255 ≈ 3294.6 < 4096`, so every bin crosses at most
 * one threshold and a single comparison against `HEAL_ENCODE_THRESHOLDS[lo]` is exact.
 */
const HEAL_ENCODE_LUT_SIZE = 4096;
let healEncodeLutCache = null as Uint8Array | null;
function healEncodeLut(): Uint8Array {
  if (healEncodeLutCache) return healEncodeLutCache;
  const lut = new Uint8Array(HEAL_ENCODE_LUT_SIZE + 1);
  let k = 0;
  for (let i = 0; i <= HEAL_ENCODE_LUT_SIZE; i++) {
    const linear = i / HEAL_ENCODE_LUT_SIZE;
    while (k < 255 && linear >= HEAL_ENCODE_THRESHOLDS[k]!) k += 1;
    lut[i] = k;
  }
  return (healEncodeLutCache = lut);
}

/** Exact linear-to-sRGB8 encoding via the shared threshold table; avoids `Math.pow` per pixel. */
export function encodeHealLinear(linear: number): number {
  if (linear <= 0) return 0;
  if (linear >= 1) return 255;
  const lo = healEncodeLut()[(linear * HEAL_ENCODE_LUT_SIZE) | 0]!;
  return lo < 255 && linear >= HEAL_ENCODE_THRESHOLDS[lo]! ? lo + 1 : lo;
}

/** 511-float table shared with `native/heal-wasm` (256 byte-to-linear + 255 encode thresholds, matching `resize_rgba`). */
let wasmTables = null as Float32Array | null;
function healWasmTables(): Float32Array {
  if (wasmTables) return wasmTables;
  const tables = new Float32Array(511);
  tables.set(HEAL_LINEAR);
  for (let k = 0; k < 255; k++) tables[256 + k] = HEAL_ENCODE_THRESHOLDS[k]!;
  return (wasmTables = tables);
}

/** Contract implemented by `src/lib/pixelOps/healWasm.ts` and registered lazily to keep boot chunks free of WASM. */
export interface HealWasmRuntime {
  healMembraneLinearWasm(
    source: ArrayLike<number>,
    destination: ArrayLike<number>,
    mask: Uint8Array,
    width: number,
    height: number,
    tables: Float32Array,
  ): Uint8ClampedArray | null;
}

let wasmRuntime = null as HealWasmRuntime | null;
let wasmChunkPromise = null as Promise<boolean> | null;
let wasmUnloadedLatch = false;

/** Connects the lazy `healWasm` runtime without statically importing it into the editor boot chunk (ADR 0011). */
export function registerHealWasmRuntime(runtime: HealWasmRuntime | null): void {
  wasmRuntime = runtime;
  // Only unregistering resets the session latch: a runtime that registers after dab 1 already ran JS must not
  // switch the session to WASM bytes mid-stroke (ADR 0011 rule 2).
  if (runtime === null) {
    wasmUnloadedLatch = false;
    wasmChunkPromise = null;
  }
}

/** Test hook: restore the session latch and chunk promise to their initial state. */
export function resetHealWasmSessionForTests(): void {
  wasmUnloadedLatch = false;
  wasmChunkPromise = null;
}

/** Preloads the lazy `healWasm` chunk and compiles `heal.wasm` before the first interactive heal dab. */
export function preloadHealWasm(): Promise<boolean> {
  // Once the session is latched to JS the WASM bytes can never be used, so fetching and compiling heal.wasm is waste.
  if (wasmUnloadedLatch) return Promise.resolve(false);
  wasmChunkPromise ??= import('@/lib/pixelOps/healWasm')
    .then(async (mod) => {
      registerHealWasmRuntime({ healMembraneLinearWasm: mod.healMembraneLinearWasm });
      const ok = await mod.loadHealWasm();
      // Fetch/compile/validate/instantiate failure: the bytes can never be used, so JS for the whole session.
      if (!ok) wasmUnloadedLatch = true;
      return ok;
    })
    .catch(() => {
      wasmUnloadedLatch = true;
      return false;
    });
  return wasmChunkPromise;
}

/** Feather only the RGB channels; the caller retains the destination alpha. */
export function blendHealChannel(before: number, healed: number, weight: number): number {
  if (weight <= 0) return before;
  if (weight >= 1) return healed;
  const a = HEAL_LINEAR[before] ?? 0;
  const b = HEAL_LINEAR[healed] ?? 0;
  return encodeHealLinear(a + (b - a) * weight);
}

/**
 * Composite a healed RGB pixel with coverage `weight` src-over `dst` in linear
 * light (straight-alpha sRGB8). Byte-identical to `blendHealChannel` when
 * `dstA === 255`, and writes visible feathered alpha on transparent retouch
 * layers (`dstA < 255`).
 */
export function blendHealPixelOver(
  dstR: number,
  dstG: number,
  dstB: number,
  dstA: number,
  healedR: number,
  healedG: number,
  healedB: number,
  weight: number,
  out: Uint8Array | Uint8ClampedArray,
  offset: number,
): void {
  if (weight <= 0) {
    out[offset] = dstR;
    out[offset + 1] = dstG;
    out[offset + 2] = dstB;
    out[offset + 3] = dstA;
    return;
  }
  if (weight >= 1) {
    out[offset] = healedR;
    out[offset + 1] = healedG;
    out[offset + 2] = healedB;
    out[offset + 3] = 255;
    return;
  }
  if (dstA >= 255) {
    out[offset] = blendHealChannel(dstR, healedR, weight);
    out[offset + 1] = blendHealChannel(dstG, healedG, weight);
    out[offset + 2] = blendHealChannel(dstB, healedB, weight);
    out[offset + 3] = 255;
    return;
  }
  if (dstA <= 0) {
    const outAByte = Math.min(255, Math.max(0, Math.round(weight * 255)));
    if (outAByte <= 0) {
      out[offset] = 0;
      out[offset + 1] = 0;
      out[offset + 2] = 0;
      out[offset + 3] = 0;
      return;
    }
    out[offset] = healedR;
    out[offset + 1] = healedG;
    out[offset + 2] = healedB;
    out[offset + 3] = outAByte;
    return;
  }
  const da = dstA / 255;
  const outA = weight + da * (1 - weight);
  const outAByte = Math.min(255, Math.max(0, Math.round(outA * 255)));
  const srcFactor = weight / outA;
  out[offset] = blendHealChannel(dstR, healedR, srcFactor);
  out[offset + 1] = blendHealChannel(dstG, healedG, srcFactor);
  out[offset + 2] = blendHealChannel(dstB, healedB, srcFactor);
  out[offset + 3] = outAByte;
}

/**
 * Signed float correction avoids the byte solver's ±127 tone ceiling. A bounded
 * red-black SOR solve keeps source texture while the unpainted boundary fixes
 * the destination tone. The regional caller supplies an unpainted border.
 */
function healRegionLinear(source: ArrayLike<number>, destination: ArrayLike<number>, mask: Uint8Array, width: number, height: number, multigrid: boolean): Uint8ClampedArray {
  const total = width * height;
  for (let i = 0; i < total; i++) {
    if (destination[i * 4 + 3] === 0 && !mask[i]) return healRegionBesideTransparency(source, destination, mask, width, height);
  }
  if (multigrid) {
    // "Not loaded yet" (no runtime, or the module still loading) is not a failure: this dab runs JS and no latch is
    // set, so later dabs use WASM once loading finishes (within 1/255 of JS). Only a real load failure latches JS.
    if (wasmRuntime && !wasmUnloadedLatch) {
      const fast = wasmRuntime.healMembraneLinearWasm(source, destination, mask, width, height, healWasmTables());
      if (fast) return fast;
    }
  }
  const output = Uint8ClampedArray.from(source);
  const membrane = new Float32Array(total * 3);
  const mean = [0, 0, 0];
  let boundaryCount = 0;
  for (let i = 0; i < total; i++) {
    if (mask[i]) continue;
    boundaryCount++;
    for (let c = 0; c < 3; c++) {
      const correction = (HEAL_LINEAR[destination[i * 4 + c] ?? 0] ?? 0) - (HEAL_LINEAR[source[i * 4 + c] ?? 0] ?? 0);
      membrane[i * 3 + c] = correction;
      mean[c] = (mean[c] ?? 0) + correction;
    }
  }
  if (!boundaryCount) return output;
  for (let c = 0; c < 3; c++) mean[c] = (mean[c] ?? 0) / boundaryCount;
  for (let i = 0; i < total; i++) if (mask[i]) for (let c = 0; c < 3; c++) membrane[i * 3 + c] = mean[c] ?? 0;
  if (multigrid) {
    solveHealMembraneMultigrid(membrane, mask, width, height);
    return healedFromMembrane(output, source, membrane, mask, total);
  }
  const row = width * 3;
  // Reuse the same stencil throughout the solve. Store both colours in the
  // original red-black order so each sweep reads the same updated neighbours.
  const covered = new Uint32Array(total - boundaryCount);
  let coveredCount = 0;
  for (let parity = 0; parity < 2; parity++) for (let y = 1; y < height - 1; y++) {
    for (let x = 1 + ((y + parity) & 1); x < width - 1; x += 2) {
      const pixel = y * width + x;
      if (mask[pixel]) covered[coveredCount++] = pixel * 3;
    }
  }
  // Relaxation approaches 2 for wider patches; the cap bounds pointer latency.
  const omega = Math.min(1.94, 2 / (1 + Math.sin(Math.PI / Math.max(2, width, height))));
  for (let iteration = 0; iteration < 240; iteration++) {
    let change = 0;
    for (let i = 0; i < coveredCount; i++) {
      const index = covered[i]!;
      for (let c = 0; c < 3; c++) {
        const k = index + c;
        const previous = membrane[k]!;
        const next = previous + omega * ((membrane[k - 3]! + membrane[k + 3]! + membrane[k - row]! + membrane[k + row]!) * 0.25 - previous);
        membrane[k] = next;
        change = Math.max(change, Math.abs(next - previous));
      }
    }
    if (change < 0.000015) break;
  }
  return healedFromMembrane(output, source, membrane, mask, total);
}

/**
 * A fully transparent ring pixel has no visible colour, so its stored RGB (black
 * or whatever was erased) must not pull the repair. Those pixels join the free
 * set with a zero-flux edge, and only visible ring pixels fix the tone. The solve
 * runs in linear light scaled to byte units, matching the byte solver's tolerance.
 */
function healRegionBesideTransparency(source: ArrayLike<number>, destination: ArrayLike<number>, mask: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const total = width * height;
  const output = Uint8ClampedArray.from(source);
  const free = new Uint8Array(total);
  const values = new Float64Array(total * 3);
  const mean = [0, 0, 0];
  let visible = 0;
  for (let i = 0; i < total; i++) {
    if (mask[i] || destination[i * 4 + 3] === 0) { free[i] = 1; continue; }
    visible++;
    for (let c = 0; c < 3; c++) {
      const correction = 255 * ((HEAL_LINEAR[destination[i * 4 + c] ?? 0] ?? 0) - (HEAL_LINEAR[source[i * 4 + c] ?? 0] ?? 0));
      values[i * 3 + c] = correction;
      mean[c] = (mean[c] ?? 0) + correction;
    }
  }
  if (!visible) return output;
  for (let i = 0; i < total; i++) if (free[i]) for (let c = 0; c < 3; c++) values[i * 3 + c] = (mean[c] ?? 0) / visible;
  solveByteHealMembrane(values, free, width, height);
  const membrane = new Float32Array(total * 3);
  for (let k = 0; k < membrane.length; k++) membrane[k] = values[k]! / 255;
  return healedFromMembrane(output, source, membrane, mask, total);
}

function healedFromMembrane(output: Uint8ClampedArray, source: ArrayLike<number>, membrane: Float32Array, mask: Uint8Array, total: number): Uint8ClampedArray {
  for (let i = 0; i < total; i++) if (mask[i]) for (let c = 0; c < 3; c++) {
    output[i * 4 + c] = encodeHealLinear((HEAL_LINEAR[source[i * 4 + c] ?? 0] ?? 0) + membrane[i * 3 + c]!);
  }
  return output;
}
