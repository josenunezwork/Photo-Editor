// Paints the photo on a white backdrop from the sweep analysis: backdrop to white, soft shadows kept, product in its own tone.
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { DecodedSource } from '../marketplaceBatch/decode';
import type { PlainSweepAnalysis } from './consistency';

const linear = Float64Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));
const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.max(0, Math.min(1, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

const encode = (value: number): number => Math.round(linearToSrgbChannel(value) * 255);
/** Smallest linear value that encodes to each step, so `srgbByte` gives the same bytes as `encode` without a power per pixel. */
const stepAt = Float64Array.from({ length: 257 }, (_, step) => {
  if (step === 0) return -Infinity;
  if (step === 256) return Infinity;
  let low = 0, high = 1;
  for (let mid = 0.5; mid > low && mid < high; mid = (low + high) / 2) if (encode(mid) >= step) high = mid; else low = mid;
  return high;
});
const NEAR = 4096;
const nearStep = Uint8Array.from({ length: NEAR + 1 }, (_, i) => encode(i / NEAR));
export function srgbByte(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 255;
  let step = nearStep[Math.floor(value * NEAR)]!;
  while (value >= stepAt[step + 1]!) step++;
  while (value < stepAt[step]!) step--;
  return step;
}

export interface SweepPaint {
  readonly gains: readonly number[];
  readonly exposureFactor: number;
  readonly alpha: Uint8Array;
  /** Sides where the new canvas shows past the photo, so a shadow must fade out before the photo's end. */
  readonly pads: { readonly left: boolean; readonly right: boolean; readonly top: boolean; readonly bottom: boolean };
}
/** How far from a padded side the photo fades to white. */
export const fadeOf = ({ width, height }: Pick<DecodedSource, 'width' | 'height'>): number => Math.max(4, Math.round(Math.min(width, height) * 0.02));

export interface PaintArea {
  /** Skips pixels `out` already holds as pure white. */
  readonly unlessWhite?: boolean;
  /** Paints only the rim that the pads can fade. */
  readonly border?: boolean;
}

/** Paints into `out` and returns how many channels it clipped. */
export function paintSweep({ width, height, rgba }: DecodedSource, sweep: PlainSweepAnalysis, { gains, exposureFactor, alpha, pads }: SweepPaint, out: Uint8Array, { unlessWhite, border }: PaintArea = {}): number {
  const { noiseSigma, sweepThreshold, gw, grid, x0T, x1T, fxT, y0T, y1T, fyT, cleanSweep, sweepShadow, dist3 } = sweep;
  const deadband = Math.max(2.5, Math.min(5, noiseSigma * 1.5)), fade = fadeOf({ width, height });
  const [g0, g1, g2] = gains as [number, number, number];
  const edgeWeights = Float64Array.from({ length: 256 }, (_, d) => smoothstep(0.5, 3.5, d / 3));
  let clipped = 0;
  for (let y = 0; y < height; y++) {
    const r0 = y0T[y]! * gw, r1 = y1T[y]! * gw, fy = fyT[y]!, sy = 1 - fy, inside = y >= fade && height - 1 - y >= fade;
    for (let x = 0; x < width; x++) {
      if (border && inside && x === fade) x = Math.max(x, width - fade);
      const i = y * width + x, p = i * 4;
      if (unlessWhite && (out[p]! & out[p + 1]! & out[p + 2]!) === 255) continue;
      if (!alpha[i]) continue;
      const x0 = x0T[x]!, x1 = x1T[x]!, fx = fxT[x]!, sx = 1 - fx;
      const i00 = (r0 + x0) * 3, i01 = (r0 + x1) * 3, i10 = (r1 + x0) * 3, i11 = (r1 + x1) * 3;
      const v0 = rgba[p]!, v1 = rgba[p + 1]!, v2 = rgba[p + 2]!;
      const b0 = Math.max(1, Math.min(255, (grid[i00]! * sx + grid[i01]! * fx) * sy + (grid[i10]! * sx + grid[i11]! * fx) * fy));
      const b1 = Math.max(1, Math.min(255, (grid[i00 + 1]! * sx + grid[i01 + 1]! * fx) * sy + (grid[i10 + 1]! * sx + grid[i11 + 1]! * fx) * fy));
      const b2 = Math.max(1, Math.min(255, (grid[i00 + 2]! * sx + grid[i01 + 2]! * fx) * sy + (grid[i10 + 2]! * sx + grid[i11 + 2]! * fx) * fy));
      const off = Math.max(Math.abs(v0 - b0), Math.abs(v1 - b1), Math.abs(v2 - b2));
      if (cleanSweep[i] && off <= deadband) { out[p] = 255; out[p + 1] = 255; out[p + 2] = 255; continue; }
      const f0 = Math.floor(b0), f1 = Math.floor(b1), f2 = Math.floor(b2), m0 = b0 - f0, m1 = b1 - f1, m2 = b2 - f2;
      const l0 = Math.max(0.05, linear[f0]! * (1 - m0) + linear[Math.min(255, f0 + 1)]! * m0);
      const l1 = Math.max(0.05, linear[f1]! * (1 - m1) + linear[Math.min(255, f1 + 1)]! * m1);
      const l2 = Math.max(0.05, linear[f2]! * (1 - m2) + linear[Math.min(255, f2 + 1)]! * m2);
      const p0 = linear[v0]!, p1 = linear[v1]!, p2 = linear[v2]!, q0 = p0 / l0, q1 = p1 / l1, q2 = p2 / l2;
      const n0 = Math.min(1, q0), n1 = Math.min(1, q1), n2 = Math.min(1, q2);
      if (cleanSweep[i]) {
        const keepShadow = smoothstep(deadband, deadband * 2.5, off);
        out[p] = srgbByte(1 + (n0 - 1) * keepShadow); out[p + 1] = srgbByte(1 + (n1 - 1) * keepShadow); out[p + 2] = srgbByte(1 + (n2 - 1) * keepShadow);
        continue;
      }
      // Blend from shadow-preserving field normalization to subject tone across both edge distance and colour separation so soft shadows never form an isophote seam.
      const lightest = Math.max(q0, q1, q2), tint = lightest - Math.min(q0, q1, q2);
      let own = edgeWeights[dist3[i]!]! * smoothstep(sweepThreshold, sweepThreshold + 44, off);
      if (sweepShadow[i] || (lightest <= 1.02 && tint <= 0.16)) own *= 1 - smoothstep(0.35, 0.8, lightest) * (1 - smoothstep(0.07, 0.16, tint));
      const above = Math.max(0, p0 - l0, p1 - l1, p2 - l2);
      if (above > 0) own = Math.max(own, smoothstep(0.005, 0.04, above));
      const exposure = 1 + (exposureFactor - 1) * (exposureFactor < 1 ? smoothstep(12, 48, off) : 1);

      let rim = 0;
      if (sweepShadow[i]) {
        if (pads.left && x < fade) rim = Math.max(rim, 1 - x / fade);
        if (pads.right && width - 1 - x < fade) rim = Math.max(rim, 1 - (width - 1 - x) / fade);
        if (pads.top && y < fade) rim = Math.max(rim, 1 - y / fade);
        if (pads.bottom && height - 1 - y < fade) rim = Math.max(rim, 1 - (height - 1 - y) / fade);
        rim = rim * rim * (3 - 2 * rim);
      }
      let a = n0 * (1 - own) + p0 * g0 * exposure * own, b = n1 * (1 - own) + p1 * g1 * exposure * own, c = n2 * (1 - own) + p2 * g2 * exposure * own;
      if (rim > 0) { a = a * (1 - rim) + rim; b = b * (1 - rim) + rim; c = c * (1 - rim) + rim; }
      if (a > 1) clipped++; if (b > 1) clipped++; if (c > 1) clipped++;
      out[p] = srgbByte(a); out[p + 1] = srgbByte(b); out[p + 2] = srgbByte(c);
    }
  }
  return clipped;
}
