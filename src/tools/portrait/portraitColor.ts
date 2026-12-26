/**
 * Shared linear-light Oklab color math, Smooth Skin tone helpers, GIMP/Compositor
 * Dodge-and-Burn transfer kernel, and fast separable blurs for Filter ▸ Touch Up Portrait.
 *
 * Pure deterministic math (no DOM, no WebGL, no ML); safe in Web Workers and tests.
 * Reuses the editor's exact sRGB LUT (`@/tools/paint/heal`) and Oklab transform
 * (`@/engine/ops/edgeSafeDetail`) rather than duplicating transfer tables.
 */
import { linearToOklab } from '@/engine/ops/edgeSafeDetail';
import {
  SMOOTH_SKIN_LEAST_YELLOW,
  SMOOTH_SKIN_PIGMENT,
} from '@/engine/ops/smoothSkin';
import { encodeHealLinear, HEAL_LINEAR } from '@/tools/paint/heal';

/** Precomputed sRGB8 -> linear [0..1] table shared with `@/tools/paint/heal`. */
export const SRGB8_TO_LINEAR = HEAL_LINEAR;

/** Exact linear [0..1] -> sRGB8 encoding shared with `@/tools/paint/heal`. */
export const linearToSrgb8 = encodeHealLinear;

const oklabScratch = new Float64Array(3);

/** Fast sRGB8 -> linear-light Oklab via `@/engine/ops/edgeSafeDetail:linearToOklab`. */
export function srgb8ToOklab(r8: number, g8: number, b8: number, out: Float32Array | Float64Array, offset = 0): void {
  linearToOklab(SRGB8_TO_LINEAR[r8]!, SRGB8_TO_LINEAR[g8]!, SRGB8_TO_LINEAR[b8]!, oklabScratch);
  out[offset] = oklabScratch[0]!;
  out[offset + 1] = oklabScratch[1]!;
  out[offset + 2] = oklabScratch[2]!;
}

/** Oklab (L, a, b) -> linear RGB, written into `out[offset..offset+2]`. */
export function oklabToLinearRgb(L: number, a: number, b: number, out: Float32Array, offset = 0): void {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  out[offset] = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  out[offset + 1] = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  out[offset + 2] = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
}

/** Redness beyond yellow in Oklab (from Smooth Skin): separates blood redness from brown melanin pigment. */
export function skinRedness(L: number, a: number, b: number): number {
  return a - Math.max(b, SMOOTH_SKIN_LEAST_YELLOW * L);
}

/** Pigment-compensated lightness in Oklab (from Smooth Skin): freckles sit near the surrounding skin's level. */
export function skinClearLightness(L: number, a: number, b: number): number {
  return L + SMOOTH_SKIN_PIGMENT[0] * a + SMOOTH_SKIN_PIGMENT[1] * b;
}

export type DodgeBurnTransferRange = 'shadows' | 'midtones' | 'highlights';

/**
 * GIMP / Compositor Dodge & Burn transfer curve (`Compositor.shaders.ts:dodgeBurn`) on encoded [0..1] values.
 * Positive `exposure` dodges (lightens); negative `exposure` burns (darkens).
 */
export function dodgeBurnTransfer(encoded: number, exposure: number, range: DodgeBurnTransferRange): number {
  const v = encoded <= 0 ? 0 : encoded >= 1 ? 1 : encoded;
  if (exposure === 0) return v;
  if (range === 'highlights') {
    const factor = 1 + exposure * 0.333333;
    return Math.min(1, Math.max(0, v * factor));
  }
  if (range === 'midtones') {
    const factor = exposure < 0 ? 1 - exposure * 0.333333 : 1 / (1 + exposure);
    return Math.min(1, Math.max(0, v ** factor));
  }
  // Shadows range
  if (exposure >= 0) {
    const factor = 0.333333 * exposure;
    return Math.min(1, Math.max(0, factor + v - factor * v));
  }
  const factor = -0.333333 * exposure;
  return v < factor ? 0 : Math.min(1, (v - factor) / (1 - factor));
}

/**
 * Separable edge-clamped box blur (in place). Two or three passes approximate a Gaussian blur in O(N).
 * Uses boundary clamping so edges never darken toward zero.
 */
export function boxBlurClamped(plane: Float32Array, width: number, height: number, radius: number, scratch?: Float32Array): void {
  const r = Math.max(1, Math.round(radius));
  const span = 2 * r + 1;
  const invSpan = 1 / span;
  const line = scratch && scratch.length >= Math.max(width, height) ? scratch : new Float32Array(Math.max(width, height));

  // Horizontal pass
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) line[x] = plane[row + x]!;
    const first = line[0]!;
    const last = line[width - 1]!;
    let sum = first * (r + 1);
    for (let k = 1; k <= r; k += 1) sum += line[k < width ? k : width - 1]!;
    for (let x = 0; x < width; x += 1) {
      plane[row + x] = sum * invSpan;
      const addIdx = x + r + 1;
      const subIdx = x - r;
      sum += (addIdx < width ? line[addIdx]! : last) - (subIdx >= 0 ? line[subIdx]! : first);
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) line[y] = plane[y * width + x]!;
    const first = line[0]!;
    const last = line[height - 1]!;
    let sum = first * (r + 1);
    for (let k = 1; k <= r; k += 1) sum += line[k < height ? k : height - 1]!;
    for (let y = 0; y < height; y += 1) {
      plane[y * width + x] = sum * invSpan;
      const addIdx = y + r + 1;
      const subIdx = y - r;
      sum += (addIdx < height ? line[addIdx]! : last) - (subIdx >= 0 ? line[subIdx]! : first);
    }
  }
}

/** Two-pass box blur approximating Gaussian smoothing of standard deviation `sigma`. */
export function gaussianBlurApprox(plane: Float32Array, width: number, height: number, sigma: number, passes = 2): void {
  if (sigma <= 0.35) return;
  const radius = Math.max(1, Math.round(Math.sqrt((3 * sigma * sigma) / passes)));
  const scratch = new Float32Array(Math.max(width, height));
  for (let p = 0; p < passes; p += 1) boxBlurClamped(plane, width, height, radius, scratch);
}

/** Normalized weighted local mean: blurs `value * weight` and `weight` separately to prevent mask bleed. */
export function weightedGaussianMean(
  values: Float32Array,
  weights: Float32Array,
  width: number,
  height: number,
  sigma: number,
): Float32Array {
  const n = width * height;
  const num = new Float32Array(n);
  const den = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const w = weights[i]!;
    num[i] = values[i]! * w;
    den[i] = w;
  }
  gaussianBlurApprox(num, width, height, sigma, 2);
  gaussianBlurApprox(den, width, height, sigma, 2);
  for (let i = 0; i < n; i += 1) {
    num[i] = den[i]! > 1e-4 ? num[i]! / den[i]! : values[i]!;
  }
  return num;
}

/** Linear-light src-over composite of a tight-bbox straight-alpha RGBA patch onto a full canvas buffer in place. */
export function compositePatchLinear(
  base: Uint8Array,
  baseWidth: number,
  baseHeight: number,
  patch: { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  opacity: number,
): void {
  const op = Math.min(1, Math.max(0, opacity));
  if (op <= 0) return;
  const x0 = Math.max(0, patch.x);
  const y0 = Math.max(0, patch.y);
  const x1 = Math.min(baseWidth, patch.x + patch.width);
  const y1 = Math.min(baseHeight, patch.y + patch.height);
  for (let y = y0; y < y1; y += 1) {
    const py = y - patch.y;
    for (let x = x0; x < x1; x += 1) {
      const pi = (py * patch.width + (x - patch.x)) * 4;
      const pa = (patch.rgba[pi + 3]! / 255) * op;
      if (pa <= 0) continue;
      const bi = (y * baseWidth + x) * 4;
      if (pa >= 1) {
        base[bi] = patch.rgba[pi]!;
        base[bi + 1] = patch.rgba[pi + 1]!;
        base[bi + 2] = patch.rgba[pi + 2]!;
        continue;
      }
      const inv = 1 - pa;
      base[bi] = linearToSrgb8(SRGB8_TO_LINEAR[base[bi]!]! * inv + SRGB8_TO_LINEAR[patch.rgba[pi]!]! * pa);
      base[bi + 1] = linearToSrgb8(SRGB8_TO_LINEAR[base[bi + 1]!]! * inv + SRGB8_TO_LINEAR[patch.rgba[pi + 1]!]! * pa);
      base[bi + 2] = linearToSrgb8(SRGB8_TO_LINEAR[base[bi + 2]!]! * inv + SRGB8_TO_LINEAR[patch.rgba[pi + 2]!]! * pa);
    }
  }
}

export function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
