/**
 * Healing brush math — gradient-domain (Poisson) seamless cloning.
 *
 * The clone stamp copies source pixels verbatim; a healing brush instead keeps
 * the *texture* (gradients) of the sampled source while blending its *tone* into
 * the surrounding destination so the patch has no visible seam. This is the same
 * math GIMP's heal tool and Photoshop's healing brush use.
 *
 * Implementation reuses {@link solveLaplaceFill} (harmonic membrane solver):
 *
 *   result = source + membrane
 *
 * where `membrane` is the harmonic function that equals (destination − source)
 * on the hole boundary and satisfies Laplace's equation on the interior. Adding
 * it to the source leaves interior gradients (∇²membrane = 0 ⇒ ∇²result =
 * ∇²source) untouched while forcing the boundary to match the destination
 * (result = source + (dest − source) = dest at the seam).
 *
 * The membrane is solved through the Uint8 Laplace solver by encoding the
 * boundary correction as `128 + (dest − source)` (clamped to a byte), solving
 * the hole harmonically, then subtracting the 128 bias. Corrections beyond ±127
 * clamp, which is fine for a heal brush operating over similar-tone regions. The
 * membrane is low-frequency, so an optional working-resolution cap solves it
 * downscaled and bilinearly upsamples the result with negligible error.
 *
 * Pure, deterministic (no RNG), no GPU.
 */
import { solveLaplaceFill, type PoissonImage } from '@/lib/poisson';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

export interface HealRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HealOptions {
  /** Solve signed tone corrections and feather in linear light without byte clipping. */
  linearLight?: boolean;
  /**
   * Working-resolution cap (long edge, px) for the membrane solve. When the
   * patch exceeds it, the membrane is solved downscaled and bilinearly
   * upsampled. Default 0 = solve at full resolution.
   */
  cap?: number;
}

/**
 * Build a per-pixel hole mask from brush-stroke coverage over `rect`. Row-major
 * over the rect (width `rect.w`); a pixel is a hole (value 1) when its coverage
 * exceeds `threshold`. Coverage is indexed in the full stroke buffer of width
 * `strokeWidth`; pixels outside the stroke buffer count as empty.
 */
export function buildHoleMaskFromCoverage(
  coverage: ArrayLike<number>,
  strokeWidth: number,
  rect: HealRect,
  threshold = 0,
): Uint8Array {
  const mask = new Uint8Array(Math.max(0, rect.w) * Math.max(0, rect.h));
  if (rect.w <= 0 || rect.h <= 0 || strokeWidth <= 0) {
    return mask;
  }

  for (let y = 0; y < rect.h; y += 1) {
    const sy = rect.y + y;
    for (let x = 0; x < rect.w; x += 1) {
      const sx = rect.x + x;
      if (sx < 0 || sy < 0 || sx >= strokeWidth) {
        continue;
      }
      const value = coverage[sy * strokeWidth + sx] ?? 0;
      if (value > threshold) {
        mask[y * rect.w + x] = 1;
      }
    }
  }

  return mask;
}

/** Solve the harmonic correction membrane (dest − source) over the hole. */
function solveMembrane(
  source: ArrayLike<number>,
  destination: ArrayLike<number>,
  holeMask: Uint8Array,
  width: number,
  height: number,
): Float32Array {
  const total = width * height;
  const diff = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      const d = (destination[i * 4 + c] ?? 0) - (source[i * 4 + c] ?? 0);
      diff[i * 4 + c] = 128 + d;
    }
    diff[i * 4 + 3] = 255;
  }

  const image: PoissonImage = { width, height, data: diff };
  const solved = solveLaplaceFill(image, holeMask);

  const membrane = new Float32Array(total * 3);
  for (let i = 0; i < total; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      membrane[i * 3 + c] = (solved.data[i * 4 + c] ?? 128) - 128;
    }
  }
  return membrane;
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
  if (options.linearLight) return healRegionLinear(source, destination, holeMask, width, height);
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

const HEAL_LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));

/** Feather only the RGB channels; the caller retains the destination alpha. */
export function blendHealChannel(before: number, healed: number, weight: number): number {
  if (weight <= 0) return before;
  if (weight >= 1) return healed;
  const a = HEAL_LINEAR[before] ?? 0;
  const b = HEAL_LINEAR[healed] ?? 0;
  return Math.round(linearToSrgbChannel(a + (b - a) * weight) * 255);
}

/**
 * Signed float correction avoids the byte solver's ±127 tone ceiling. A bounded
 * red-black SOR solve keeps source texture while the unpainted boundary fixes
 * the destination tone. The regional caller supplies an unpainted border.
 */
function healRegionLinear(source: ArrayLike<number>, destination: ArrayLike<number>, mask: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const total = width * height;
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
  for (let i = 0; i < total; i++) if (mask[i]) for (let c = 0; c < 3; c++) {
    const value = Math.max(0, Math.min(1, (HEAL_LINEAR[source[i * 4 + c] ?? 0] ?? 0) + membrane[i * 3 + c]!));
    output[i * 4 + c] = Math.round(linearToSrgbChannel(value) * 255);
  }
  return output;
}
