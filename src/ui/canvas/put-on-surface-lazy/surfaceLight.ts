/** Neutral pattern-removed illumination extraction: clipped Multiply shadow ratio + optional cylinder specular Screen shine. */
import { blurScalarFieldGaussian, clamp, encodeLinearToSrgb8, linearLuma, SRGB8_TO_LINEAR, type RgbaBuffer, type SurfacePoint } from './surfaceMath';

export interface SurfaceLightMaps { readonly width: number; readonly height: number; readonly lightRgba: Uint8Array; readonly shineRgba: Uint8Array | null }

const quantile = (values: Float32Array, length: number, q: number): number =>
  length <= 0 ? 0 : values.slice(0, length).sort()[clamp(Math.floor((length - 1) * q), 0, length - 1)]!;

function bilateralSmooth(src: Float32Array, weight: Float32Array, width: number, height: number, radius: number, rangeSigma: number): Float32Array {
  const out = new Float32Array(width * height), r = clamp(Math.round(radius), 1, 4), step = r >= 3 ? 2 : 1;
  const invS2 = 1 / (2 * Math.max(1, r * 0.65) ** 2), dxA: number[] = [], dyA: number[] = [], wA: number[] = [];
  for (let dy = -r; dy <= r; dy += step) for (let dx = -r; dx <= r; dx += step) { dxA.push(dx); dyA.push(dy); wA.push(Math.exp(-(dx * dx + dy * dy) * invS2)); }
  const lutN = 256, maxD = Math.max(1e-4, rangeSigma * 3.6), scale = lutN / maxD;
  const rLut = Float32Array.from({ length: lutN + 1 }, (_, k) => Math.exp(-(((k / lutN) * maxD) ** 2) / (2 * rangeSigma * rangeSigma + 1e-9)));
  for (let y = 0; y < height; y += 1) for (let x = 0, row = y * width; x < width; x += 1) {
    const i = row + x, c = src[i]!;
    let acc = 0, wSum = 0;
    for (let t = 0; t < dxA.length; t += 1) {
      const xx = x + dxA[t]!, yy = y + dyA[t]!;
      if (xx < 0 || xx >= width || yy < 0 || yy >= height) continue;
      const j = yy * width + xx, valid = weight[j]!, diff = Math.abs(src[j]! - c);
      if (valid <= 0.05 || diff >= maxD) continue;
      const w = valid * wA[t]! * rLut[(diff * scale) | 0]!;
      acc += src[j]! * w; wSum += w;
    }
    out[i] = wSum > 1e-6 ? acc / wSum : c;
  }
  return out;
}

export function buildSurfaceLightMaps(
  photo: RgbaBuffer, surfaceMask: Uint8Array, seed: SurfacePoint, spanPx: number,
  options: { readonly isCylinder: boolean; readonly planarFrameOnly: boolean },
): SurfaceLightMaps {
  const { width, height, data } = photo, total = width * height;
  const luma = new Float32Array(total), crA = new Float32Array(total), cgA = new Float32Array(total), hasC = new Uint8Array(total), satA = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const p = i * 4, lr = SRGB8_TO_LINEAR[data[p]!]!, lg = SRGB8_TO_LINEAR[data[p + 1]!]!, lb = SRGB8_TO_LINEAR[data[p + 2]!]!;
    luma[i] = linearLuma(lr, lg, lb);
    const sum = lr + lg + lb;
    if (sum > 0.012) { crA[i] = lr / sum; cgA[i] = lg / sum; hasC[i] = 1; satA[i] = Math.hypot(crA[i]! - 1 / 3, cgA[i]! - 1 / 3); }
    else { crA[i] = 1 / 3; cgA[i] = 1 / 3; }
  }
  const crS = new Float32Array(Math.min(8192, total)), cgS = new Float32Array(crS.length);
  let cCount = 0;
  for (let i = 0, st = Math.max(1, Math.floor(total / 8192)); i < total && cCount < crS.length; i += st) if (surfaceMask[i]! >= 128 && hasC[i]) { crS[cCount] = crA[i]!; cgS[cCount] = cgA[i]!; cCount += 1; }
  const seedIdx = clamp(Math.round(seed.y), 0, height - 1) * width + clamp(Math.round(seed.x), 0, width - 1);
  const medCr = cCount >= 24 ? quantile(crS, cCount, 0.5) : crA[seedIdx]!, medCg = cCount >= 24 ? quantile(cgS, cCount, 0.5) : cgA[seedIdx]!;

  const inlierW = new Float32Array(total), inlierL = new Float32Array(Math.min(16384, total));
  let inlierN = 0;
  for (let i = 0, st = Math.max(1, Math.floor(total / 16384)); i < total; i += 1) {
    const cd = hasC[i] ? Math.abs(crA[i]! - medCr) + Math.abs(cgA[i]! - medCg) : 0;
    const wc = cd <= 0.045 ? 1 : cd >= 0.11 ? 0 : (0.11 - cd) / 0.065;
    if (surfaceMask[i]! >= 128) { inlierW[i] = Math.max(0.08, wc); if (wc >= 0.5 && i % st === 0 && inlierN < inlierL.length) inlierL[inlierN++] = luma[i]!; }
    else inlierW[i] = wc * 0.25;
  }
  if (inlierN < 16) {
    inlierN = 0;
    const r = clamp(Math.round(spanPx * 0.06), 4, 18);
    for (let y = Math.max(0, Math.floor(seed.y) - r); y <= Math.min(height - 1, Math.floor(seed.y) + r) && inlierN < inlierL.length; y += 1)
      for (let x = Math.max(0, Math.floor(seed.x) - r); x <= Math.min(width - 1, Math.floor(seed.x) + r) && inlierN < inlierL.length; x += 1) inlierL[inlierN++] = luma[y * width + x]!;
  }
  const refLuma = Math.max(0.015, quantile(inlierL, inlierN, 0.72)), medLuma = Math.max(0.01, quantile(inlierL, inlierN, 0.5));
  const wLuma = Float32Array.from({ length: total }, (_, i) => luma[i]! * inlierW[i]!);
  const pSig = clamp(spanPx * 0.025, 2.0, 12.0), numS = blurScalarFieldGaussian(wLuma, width, height, pSig), denS = blurScalarFieldGaussian(inlierW, width, height, pSig);
  const clean = Float32Array.from({ length: total }, (_, i) => (inlierW[i]! > 0.65 ? luma[i]! : denS[i]! > 1e-4 ? numS[i]! / denS[i]! : refLuma));
  const smooth = bilateralSmooth(clean, inlierW, width, height, clamp(Math.round(spanPx * 0.016), 2, 4), Math.max(0.035, refLuma * 0.28));
  const fineL = blurScalarFieldGaussian(clean, width, height, clamp(spanPx * 0.0045, 0.85, 1.8));
  const foldL = blurScalarFieldGaussian(smooth, width, height, clamp(spanPx * 0.022, 2.2, 16.0));

  let pA = medLuma, pBx = 0, pBy = 0;
  if (options.planarFrameOnly) {
    let pw = 0, sx = 0, sy = 0, sz = 0, xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
    for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) if (surfaceMask[y * width + x]! >= 128) {
      const nx = x / Math.max(1, width), ny = y / Math.max(1, height), z = foldL[y * width + x]!;
      pw += 1; sx += nx; sy += ny; sz += z; xx += nx * nx; xy += nx * ny; yy += ny * ny; xz += nx * z; yz += ny * z;
    }
    const vx = xx - (sx * sx) / Math.max(1, pw), vy = yy - (sy * sy) / Math.max(1, pw), cxy = xy - (sx * sy) / Math.max(1, pw), det = vx * vy - cxy * cxy;
    if (pw >= 16 && det > 1e-8 * pw * pw) { pBx = ((xz - (sx * sz) / pw) * vy - (yz - (sy * sz) / pw) * cxy) / det; pBy = ((yz - (sy * sz) / pw) * vx - (xz - (sx * sz) / pw) * cxy) / det; pA = (sz - pBx * sx - pBy * sy) / pw; }
  }

  const eps = Math.max(0.018, refLuma * 0.08), baseSat = Math.hypot(medCr - 1 / 3, medCg - 1 / 3);
  const lightRgba = new Uint8Array(total * 4), shineRgba = options.isCylinder ? new Uint8Array(total * 4) : null;
  let maxShine = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0, ny = y / Math.max(1, height), row = y * width; x < width; x += 1) {
    const i = row + x, p = i * 4;
    const ratio = options.planarFrameOnly
      ? clamp(0.75 + 0.25 * ((pA + pBx * (x / Math.max(1, width)) + pBy * ny + eps) / (Math.max(0.05, medLuma) + eps)), 0.86, 1.06)
      : clamp((foldL[i]! + eps) / (refLuma + eps), 0.16, 1.38);
    const weave = options.planarFrameOnly ? 0 : clamp((clean[i]! - fineL[i]!) / (refLuma + 0.05), -0.26, 0.26);
    const lb = encodeLinearToSrgb8(clamp(Math.min(options.planarFrameOnly ? 1 : 0.96, ratio) * (1 + weave * 1.1), 0.14, 1.0));
    lightRgba[p] = lb; lightRgba[p + 1] = lb; lightRgba[p + 2] = lb; lightRgba[p + 3] = 255;
    if (shineRgba) {
      const ex = Math.max(0, luma[i]! - refLuma * 1.03);
      const spec = ex > 0 ? clamp((ex / (refLuma + 0.15)) * 0.85 * (baseSat > 0.04 ? clamp(1.15 - satA[i]! / (baseSat + 0.02), 0.5, 1.2) : 0.9), 0, 0.55) : 0;
      const sb = encodeLinearToSrgb8(clamp(Math.max(0, ratio - 1.0) * 0.22 + spec * 0.24, 0, 0.55));
      if (surfaceMask[i]! >= 128 && sb > maxShine) maxShine = sb;
      shineRgba[p] = sb; shineRgba[p + 1] = sb; shineRgba[p + 2] = sb; shineRgba[p + 3] = 255;
    }
  }
  return { width, height, lightRgba, shineRgba: shineRgba && maxShine >= 10 ? shineRgba : null };
}
