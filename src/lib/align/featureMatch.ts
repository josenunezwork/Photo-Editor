/**
 * Multi-scale Harris corners, RootSIFT outline descriptors (with unsigned mod-pi fallback for
 * old-vs-new photos), PROSAC/RANSAC homography voting, and Cauchy LM refinement.
 */

import { applyHomography, invertHomography, type Homography } from '@/lib/homography';
import { solveLinearSystem } from '@/lib/linearSystem';

export interface GrayFloatImage { readonly data: Float32Array; readonly width: number; readonly height: number }
export interface AlignKeypoint { readonly x: number; readonly y: number; readonly scale: number; readonly angle: number; readonly strength: number; readonly desc: Float32Array }
export interface FeatureSet { readonly width: number; readonly height: number; readonly keypoints: readonly AlignKeypoint[] }
export interface PointMatch { readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }
export interface PairwiseMatchResult {
  readonly i: number; readonly j: number; readonly matched: boolean; readonly hIJ: Homography | null;
  readonly inliers: readonly PointMatch[]; readonly tentativeCount: number; readonly overlapFraction: number;
  readonly medianErrorPx: number; readonly overlapZncc: number; readonly edgeAgreement: number;
  readonly usedOutlineFallback: boolean; readonly isSimilarity?: boolean;
  readonly rejectReason: 'none' | 'too-little-overlap' | 'parallax' | 'unrelated';
}

const DESC_LEN = 128;
const U_DESC_LEN = 64;

export const IDENTITY_HOMOGRAPHY: Homography = Object.freeze([1, 0, 0, 0, 1, 0, 0, 0, 1]);

export function maxCornerDisplacement(H: Homography, width: number, height: number): number {
  let maxD = 0;
  for (const c of [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }]) {
    const p = applyHomography(H, c);
    if (!p) return Infinity;
    maxD = Math.max(maxD, Math.hypot(p.x - c.x, p.y - c.y));
  }
  return maxD;
}

export function rgbaToWorkingGray(rgba: Uint8Array | Uint8ClampedArray, srcW: number, srcH: number, maxLongEdge = 900): GrayFloatImage {
  const longEdge = Math.max(srcW, srcH);
  const inv255 = 1 / 255;
  if (longEdge <= maxLongEdge) {
    const data = new Float32Array(srcW * srcH);
    for (let i = 0, p = 0; i < data.length; i += 1, p += 4) data[i] = (0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!) * inv255;
    return { data, width: srcW, height: srcH };
  }
  const s = maxLongEdge / longEdge;
  const outW = Math.max(16, Math.round(srcW * s)), outH = Math.max(16, Math.round(srcH * s));
  const data = new Float32Array(outW * outH);
  const stepX = srcW / outW, stepY = srcH / outH;
  const strideX = Math.max(1, Math.floor(stepX / 3)), strideY = Math.max(1, Math.floor(stepY / 3));
  for (let y = 0; y < outH; y += 1) {
    const y0 = Math.floor(y * stepY), y1 = Math.min(srcH, Math.max(y0 + 1, Math.ceil((y + 1) * stepY)));
    for (let x = 0; x < outW; x += 1) {
      const x0 = Math.floor(x * stepX), x1 = Math.min(srcW, Math.max(x0 + 1, Math.ceil((x + 1) * stepX)));
      let sum = 0, n = 0;
      for (let sy = y0; sy < y1; sy += strideY) for (let sx = x0; sx < x1; sx += strideX) {
        const p = (sy * srcW + sx) * 4;
        sum += 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
        n += 1;
      }
      data[y * outW + x] = n > 0 ? (sum / n) * inv255 : 0;
    }
  }
  return { data, width: outW, height: outH };
}

export function blur5(img: GrayFloatImage): GrayFloatImage {
  const { data: src, width: w, height: h } = img;
  const tmp = new Float32Array(w * h), dst = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const r = y * w;
    for (let x = 0; x < w; x += 1) {
      tmp[r + x] = (src[r + Math.max(0, x - 2)]! + 4 * src[r + Math.max(0, x - 1)]! + 6 * src[r + x]! + 4 * src[r + Math.min(w - 1, x + 1)]! + src[r + Math.min(w - 1, x + 2)]!) * 0.0625;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const ym2 = Math.max(0, y - 2) * w, ym1 = Math.max(0, y - 1) * w, y0 = y * w, yp1 = Math.min(h - 1, y + 1) * w, yp2 = Math.min(h - 1, y + 2) * w;
    for (let x = 0; x < w; x += 1) {
      dst[y0 + x] = (tmp[ym2 + x]! + 4 * tmp[ym1 + x]! + 6 * tmp[y0 + x]! + 4 * tmp[yp1 + x]! + tmp[yp2 + x]!) * 0.0625;
    }
  }
  return { data: dst, width: w, height: h };
}

export function sampleGrayBilinear(data: Float32Array, w: number, h: number, x: number, y: number): number {
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x, cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = Math.floor(cx), y0 = Math.floor(cy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0, fy = cy - y0, i0 = y0 * w, i1 = y1 * w;
  return (data[i0 + x0]! * (1 - fx) + data[i0 + x1]! * fx) * (1 - fy) + (data[i1 + x0]! * (1 - fx) + data[i1 + x1]! * fx) * fy;
}

export function gradientMagData(img: GrayFloatImage): Float32Array {
  const { data, width: w, height: h } = blur5(img);
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    const r = y * w;
    for (let x = 1; x < w - 1; x += 1) out[r + x] = Math.hypot((data[r + x + 1]! - data[r + x - 1]!) * 0.5, (data[r + x + w]! - data[r + x - w]!) * 0.5);
  }
  return out;
}

function buildRootSift(gx: Float32Array, gy: Float32Array, w: number, h: number, px: number, py: number, angle: number): Float32Array | null {
  const desc = new Float32Array(DESC_LEN);
  const cosA = Math.cos(-angle), sinA = Math.sin(-angle), ix0 = Math.round(px), iy0 = Math.round(py);
  let energy = 0;
  for (let dy = -9; dy <= 9; dy += 1) {
    const yy = iy0 + dy;
    if (yy < 1 || yy >= h - 1) continue;
    for (let dx = -9; dx <= 9; dx += 1) {
      const xx = ix0 + dx;
      if (xx < 1 || xx >= w - 1) continue;
      const rx = (cosA * (xx - px) - sinA * (yy - py)) * 0.25 + 1.5;
      const ry = (sinA * (xx - px) + cosA * (yy - py)) * 0.25 + 1.5;
      if (rx <= -1 || rx >= 4 || ry <= -1 || ry >= 4) continue;
      const vx = gx[yy * w + xx]!, vy = gy[yy * w + xx]!, mag = Math.hypot(vx, vy);
      if (mag < 1e-5) continue;
      const wt = mag * Math.exp(-((xx - px) ** 2 + (yy - py) ** 2) / 72);
      energy += wt;
      let rel = Math.atan2(vy, vx) - angle;
      while (rel < 0) rel += 2 * Math.PI;
      while (rel >= 2 * Math.PI) rel -= 2 * Math.PI;
      const fBin = (rel * 4) / Math.PI, b0 = Math.floor(fBin) & 7, b1 = (b0 + 1) & 7, fb = fBin - Math.floor(fBin);
      const cx0 = Math.floor(rx), cy0 = Math.floor(ry), fx = rx - cx0, fy = ry - cy0;
      for (let dcy = 0; dcy <= 1; dcy += 1) {
        const cy = cy0 + dcy;
        if (cy < 0 || cy >= 4) continue;
        const wy = dcy === 0 ? 1 - fy : fy;
        for (let dcx = 0; dcx <= 1; dcx += 1) {
          const cx = cx0 + dcx;
          if (cx < 0 || cx >= 4) continue;
          const wxy = wt * wy * (dcx === 0 ? 1 - fx : fx), base = (cy * 4 + cx) * 8;
          desc[base + b0] = desc[base + b0]! + wxy * (1 - fb);
          desc[base + b1] = desc[base + b1]! + wxy * fb;
        }
      }
    }
  }
  if (energy < 1e-4) return null;
  let normSq = 0;
  for (let k = 0; k < DESC_LEN; k += 1) normSq += desc[k]! * desc[k]!;
  if (normSq < 1e-12) return null;
  const invN = 1 / Math.sqrt(normSq);
  let l1 = 0;
  for (let k = 0; k < DESC_LEN; k += 1) { const v = Math.min(0.2, desc[k]! * invN); desc[k] = v; l1 += v; }
  if (l1 < 1e-9) return null;
  for (let k = 0; k < DESC_LEN; k += 1) desc[k] = Math.sqrt(desc[k]! / l1);
  return desc;
}

export function extractAlignFeatures(gray: GrayFloatImage, maxFeatures = 800): FeatureSet {
  const scales = [1, Math.SQRT2, 2, 2 * Math.SQRT2];
  const quotas = [0.40, 0.30, 0.18, 0.12];
  const baseBlur = blur5(gray);
  const keypoints: AlignKeypoint[] = [];
  let prevImg = baseBlur;

  for (let oi = 0; oi < scales.length; oi += 1) {
    const sc = scales[oi]!, ow = Math.round(gray.width / sc), oh = Math.round(gray.height / sc);
    if (ow < 48 || oh < 48) break;
    let img = baseBlur;
    if (oi > 0) {
      const src = blur5(oi === 1 ? baseBlur : prevImg), out = new Float32Array(ow * oh);
      const rx = src.width / ow, ry = src.height / oh;
      for (let y = 0; y < oh; y += 1) for (let x = 0; x < ow; x += 1) out[y * ow + x] = sampleGrayBilinear(src.data, src.width, src.height, (x + 0.5) * rx - 0.5, (y + 0.5) * ry - 0.5);
      img = { data: out, width: ow, height: oh };
    }
    prevImg = img;
    const { width: w, height: h } = img;
    const border = sc <= 1.1 ? 10 : sc <= 2.1 ? 8 : 6;
    if (w <= border * 2 + 4 || h <= border * 2 + 4) continue;

    const sm = blur5(img).data, gx = new Float32Array(w * h), gy = new Float32Array(w * h);
    const ixx = new Float32Array(w * h), iyy = new Float32Array(w * h), ixy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x, dx = (sm[i + 1]! - sm[i - 1]!) * 0.5, dy = (sm[i + w]! - sm[i - w]!) * 0.5;
      gx[i] = dx; gy[i] = dy; ixx[i] = dx * dx; iyy[i] = dy * dy; ixy[i] = dx * dy;
    }
    const sxx = blur5({ data: ixx, width: w, height: h }).data;
    const syy = blur5({ data: iyy, width: w, height: h }).data;
    const sxy = blur5({ data: ixy, width: w, height: h }).data;
    const resp = new Float32Array(w * h);
    for (let y = border; y < h - border; y += 1) for (let x = border; x < w - border; x += 1) {
      const i = y * w + x, tr = sxx[i]! + syy[i]!;
      if (tr < 8e-6) continue;
      const r = (sxx[i]! * syy[i]! - sxy[i]! * sxy[i]!) / (tr + 1e-6);
      if (r > 1.2e-5) resp[i] = r;
    }

    const gxCells = 10, gyCells = 6, quota = Math.round(maxFeatures * quotas[oi]!);
    const cells: { x: number; y: number; s: number }[][] = Array.from({ length: gxCells * gyCells }, () => []);
    for (let y = border; y < h - border; y += 1) for (let x = border; x < w - border; x += 1) {
      const i = y * w + x, v = resp[i]!;
      if (v <= 0 || v < resp[i - 1]! || v <= resp[i + 1]! || v < resp[i - w]! || v <= resp[i + w]! || v < resp[i - w - 1]! || v < resp[i - w + 1]! || v <= resp[i + w - 1]! || v <= resp[i + w + 1]!) continue;
      const dxx = resp[i - 1]! - 2 * v + resp[i + 1]!, dyy = resp[i - w]! - 2 * v + resp[i + w]!;
      const ox = Math.abs(dxx) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (resp[i - 1]! - resp[i + 1]!) / dxx)) : 0;
      const oy = Math.abs(dyy) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (resp[i - w]! - resp[i + w]!) / dyy)) : 0;
      const cx = Math.min(gxCells - 1, Math.floor(((x - border) / Math.max(1, w - 2 * border)) * gxCells));
      const cy = Math.min(gyCells - 1, Math.floor(((y - border) / Math.max(1, h - 2 * border)) * gyCells));
      cells[cy * gxCells + cx]!.push({ x: x + ox, y: y + oy, s: v });
    }

    const perCellCap = Math.max(4, Math.ceil((quota / (gxCells * gyCells)) * 2.4));
    const lists = cells.map((cell) => {
      cell.sort((a, b) => b.s - a.s);
      const kept: { x: number; y: number; s: number }[] = [];
      for (const c of cell) {
        if (kept.some((k) => (k.x - c.x) ** 2 + (k.y - c.y) ** 2 < 16)) continue;
        kept.push(c);
        if (kept.length >= perCellCap) break;
      }
      return kept;
    });
    const picked: { x: number; y: number; s: number }[] = [];
    const cur = new Int32Array(lists.length);
    for (let more = true; picked.length < quota && more;) {
      more = false;
      for (let ci = 0; ci < lists.length && picked.length < quota; ci += 1) {
        const cx = ci % gxCells, takes = cx <= 1 || cx >= gxCells - 2 ? 2 : 1;
        for (let t = 0; t < takes && picked.length < quota && cur[ci]! < lists[ci]!.length; t += 1) {
          picked.push(lists[ci]![cur[ci]!]!);
          cur[ci] = cur[ci]! + 1;
          more = true;
        }
      }
    }

    const ori = new Float32Array(18), oriSm = new Float32Array(18), scaleX = gray.width / w, scaleY = gray.height / h;
    for (const pt of picked) {
      ori.fill(0);
      const ix0 = Math.round(pt.x), iy0 = Math.round(pt.y);
      for (let dy = -7; dy <= 7; dy += 1) for (let dx = -7; dx <= 7; dx += 1) {
        const r2 = dx * dx + dy * dy, yy = iy0 + dy, xx = ix0 + dx;
        if (r2 > 49 || yy < 1 || yy >= h - 1 || xx < 1 || xx >= w - 1) continue;
        const mag = Math.hypot(gx[yy * w + xx]!, gy[yy * w + xx]!);
        if (mag < 1e-4) continue;
        let a = Math.atan2(gy[yy * w + xx]!, gx[yy * w + xx]!);
        if (a < 0) a += 2 * Math.PI;
        const b = Math.floor((a * 18) / (2 * Math.PI)) % 18;
        ori[b] = ori[b]! + mag * Math.exp(-r2 / 28);
      }
      let bestB = 0, bestV = 0;
      for (let b = 0; b < 18; b += 1) {
        oriSm[b] = 0.25 * ori[(b + 17) % 18]! + 0.5 * ori[b]! + 0.25 * ori[(b + 1) % 18]!;
        if (oriSm[b]! > bestV) { bestV = oriSm[b]!; bestB = b; }
      }
      if (bestV < 1e-6) continue;
      const pV = oriSm[(bestB + 17) % 18]!, nV = oriSm[(bestB + 1) % 18]!, den = pV - 2 * bestV + nV;
      const sh = Math.abs(den) > 1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (pV - nV) / den)) : 0;
      const angle = ((bestB + 0.5 + sh) * 2 * Math.PI) / 18 - Math.PI;
      const desc = buildRootSift(gx, gy, w, h, pt.x, pt.y, angle);
      if (desc) keypoints.push({ x: pt.x * scaleX, y: pt.y * scaleY, scale: sc, angle, strength: pt.s, desc });
    }
  }
  return { width: gray.width, height: gray.height, keypoints };
}

export function multiplyHomography(A: Homography, B: Homography): Homography {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

export function rescaleHomography(
  H: Homography, fSW: number, fSH: number, fRW: number, fRH: number, tSW: number, tSH: number, tRW: number, tRH: number,
): Homography {
  const sSX = fSW / tSW, sSY = fSH / tSH, sRX = tRW / fRW, sRY = tRH / fRH;
  const raw: Homography = [H[0] * sRX * sSX, H[1] * sRX * sSY, H[2] * sRX, H[3] * sRY * sSX, H[4] * sRY * sSY, H[5] * sRY, H[6] * sSX, H[7] * sSY, H[8]];
  const inv = Math.abs(raw[8]) > 1e-10 ? 1 / raw[8] : 1;
  return [raw[0] * inv, raw[1] * inv, raw[2] * inv, raw[3] * inv, raw[4] * inv, raw[5] * inv, raw[6] * inv, raw[7] * inv, raw[8] * inv];
}

export function fitHomographyDlt(matches: readonly PointMatch[], indices: readonly number[]): Homography | null {
  if (indices.length < 4) return null;
  const norm = (which: 1 | 2) => {
    let mx = 0, my = 0, d = 0;
    for (const i of indices) { mx += which === 1 ? matches[i]!.x1 : matches[i]!.x2; my += which === 1 ? matches[i]!.y1 : matches[i]!.y2; }
    mx /= indices.length; my /= indices.length;
    for (const i of indices) d += Math.hypot((which === 1 ? matches[i]!.x1 : matches[i]!.x2) - mx, (which === 1 ? matches[i]!.y1 : matches[i]!.y2) - my);
    return { mx, my, s: d / indices.length > 1e-6 ? Math.SQRT2 / (d / indices.length) : 1 };
  };
  const t1 = norm(1), t2 = norm(2), ATA = new Float64Array(64), ATb = new Float64Array(8), rx = new Float64Array(8), ry = new Float64Array(8);
  for (const idx of indices) {
    const p = matches[idx]!, x = (p.x1 - t1.mx) * t1.s, y = (p.y1 - t1.my) * t1.s, u = (p.x2 - t2.mx) * t2.s, v = (p.y2 - t2.my) * t2.s;
    rx[0] = x; rx[1] = y; rx[2] = 1; rx[3] = 0; rx[4] = 0; rx[5] = 0; rx[6] = -u * x; rx[7] = -u * y;
    ry[0] = 0; ry[1] = 0; ry[2] = 0; ry[3] = x; ry[4] = y; ry[5] = 1; ry[6] = -v * x; ry[7] = -v * y;
    for (let r = 0; r < 8; r += 1) {
      ATb[r] = ATb[r]! + rx[r]! * u + ry[r]! * v;
      for (let c = r; c < 8; c += 1) ATA[r * 8 + c] = ATA[r * 8 + c]! + rx[r]! * rx[c]! + ry[r]! * ry[c]!;
    }
  }
  for (let r = 0; r < 8; r += 1) { for (let c = 0; c < r; c += 1) ATA[r * 8 + c] = ATA[c * 8 + r]!; ATA[r * 8 + r] = ATA[r * 8 + r]! + 1e-10; }
  const sol = solveLinearSystem(ATA, ATb, 8);
  if (!sol) return null;
  const hNorm: Homography = [sol[0]!, sol[1]!, sol[2]!, sol[3]!, sol[4]!, sol[5]!, sol[6]!, sol[7]!, 1];
  const T1: Homography = [t1.s, 0, -t1.s * t1.mx, 0, t1.s, -t1.s * t1.my, 0, 0, 1];
  const T2Inv: Homography = [1 / t2.s, 0, t2.mx, 0, 1 / t2.s, t2.my, 0, 0, 1];
  const H = multiplyHomography(T2Inv, multiplyHomography(hNorm, T1));
  const inv = Math.abs(H[8]) > 1e-10 ? 1 / H[8] : 1;
  return [H[0] * inv, H[1] * inv, H[2] * inv, H[3] * inv, H[4] * inv, H[5] * inv, H[6] * inv, H[7] * inv, H[8] * inv];
}

export function isSaneHomography(H: Homography, w1: number, h1: number, w2: number, h2: number, minArea = 0.08, maxArea = 12): boolean {
  const expected = (w2 * h2) / Math.max(1, w1 * h1);
  let minD = Infinity, maxD = 0;
  for (const [fx, fy] of [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]] as const) {
    const x = w1 * fx, y = h1 * fy, w = H[6] * x + H[7] * y + H[8];
    if (!Number.isFinite(w) || w <= 0.1) return false;
    const px = (H[0] * x + H[1] * y + H[2]) / w, py = (H[3] * x + H[4] * y + H[5]) / w;
    const j00 = (H[0] - H[6] * px) / w, j01 = (H[1] - H[7] * px) / w, j10 = (H[3] - H[6] * py) / w, j11 = (H[4] - H[7] * py) / w;
    const det = j00 * j11 - j01 * j10, rel = det / expected;
    if (!Number.isFinite(rel) || rel < minArea || rel > maxArea) return false;
    if ((j00 * j00 + j01 * j01 + j10 * j10 + j11 * j11) / Math.max(1e-9, det) > 8.5) return false;
    if (rel < minD) minD = rel;
    if (rel > maxD) maxD = rel;
  }
  return maxD / Math.max(1e-9, minD) <= 6.5;
}

export function refineHomographyLm(H: Homography, inliers: readonly PointMatch[]): Homography {
  if (inliers.length < 4) return H;
  const h = Float64Array.from(H), JTJ = new Float64Array(64), JTr = new Float64Array(8), Jx = new Float64Array(8), Jy = new Float64Array(8);
  let lambda = 1e-3;
  const cost = (v: Float64Array) => {
    let s = 0;
    for (const p of inliers) {
      const w = v[6]! * p.x1 + v[7]! * p.y1 + v[8]!;
      if (w <= 1e-6) return Infinity;
      const ex = (v[0]! * p.x1 + v[1]! * p.y1 + v[2]!) / w - p.x2, ey = (v[3]! * p.x1 + v[4]! * p.y1 + v[5]!) / w - p.y2;
      s += Math.log(1 + (ex * ex + ey * ey) / 2.25);
    }
    return s;
  };
  let cur = cost(h);
  for (let it = 0; it < 15; it += 1) {
    JTJ.fill(0); JTr.fill(0);
    for (const p of inliers) {
      const w = h[6]! * p.x1 + h[7]! * p.y1 + h[8]!;
      if (w <= 1e-6) continue;
      const iw = 1 / w, px = (h[0]! * p.x1 + h[1]! * p.y1 + h[2]!) * iw, py = (h[3]! * p.x1 + h[4]! * p.y1 + h[5]!) * iw;
      const ex = px - p.x2, ey = py - p.y2, wt = 1 / (1 + (ex * ex + ey * ey) / 2.25);
      Jx[0] = p.x1 * iw; Jx[1] = p.y1 * iw; Jx[2] = iw; Jx[3] = 0; Jx[4] = 0; Jx[5] = 0; Jx[6] = -px * p.x1 * iw; Jx[7] = -px * p.y1 * iw;
      Jy[0] = 0; Jy[1] = 0; Jy[2] = 0; Jy[3] = p.x1 * iw; Jy[4] = p.y1 * iw; Jy[5] = iw; Jy[6] = -py * p.x1 * iw; Jy[7] = -py * p.y1 * iw;
      for (let r = 0; r < 8; r += 1) {
        JTr[r] = JTr[r]! - wt * (Jx[r]! * ex + Jy[r]! * ey);
        for (let c = r; c < 8; c += 1) JTJ[r * 8 + c] = JTJ[r * 8 + c]! + wt * (Jx[r]! * Jx[c]! + Jy[r]! * Jy[c]!);
      }
    }
    for (let r = 0; r < 8; r += 1) { for (let c = 0; c < r; c += 1) JTJ[r * 8 + c] = JTJ[c * 8 + r]!; JTJ[r * 8 + r] = JTJ[r * 8 + r]! * (1 + lambda) + 1e-9; }
    const d = solveLinearSystem(JTJ, JTr, 8);
    if (!d) break;
    const cand = h.slice();
    let sn = 0;
    for (let k = 0; k < 8; k += 1) { cand[k] = cand[k]! + d[k]!; sn += d[k]! * d[k]!; }
    const nc = cost(cand);
    if (nc < cur) { h.set(cand); cur = nc; lambda = Math.max(1e-7, lambda * 0.35); if (sn < 1e-12) break; }
    else if ((lambda = Math.min(1e4, lambda * 5)) >= 1e4) break;
  }
  return [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!, h[8]!];
}

function measureOverlap(gI: GrayFloatImage, gJ: GrayFloatImage, fWI: number, fHI: number, fWJ: number, fHJ: number, hIJ: Homography) {
  const eI = gradientMagData(gI), eJ = gradientMagData(gJ), st = Math.max(2, Math.floor(Math.max(gI.width, gI.height) / 72));
  const sxI = fWI / gI.width, syI = fHI / gI.height, ixJ = gJ.width / fWJ, iyJ = gJ.height / fHJ;
  let tot = 0, ins = 0, sI = 0, sJ = 0, sII = 0, sJJ = 0, sIJ = 0, eSI = 0, eSJ = 0, eII = 0, eJJ = 0, eIJ = 0;
  for (let y = 2; y < gI.height - 2; y += st) for (let x = 2; x < gI.width - 2; x += st) {
    tot += 1;
    const fx = x * sxI, fy = y * syI, w = hIJ[6] * fx + hIJ[7] * fy + hIJ[8];
    if (w <= 1e-4) continue;
    const u = ((hIJ[0] * fx + hIJ[1] * fy + hIJ[2]) / w) * ixJ, v = ((hIJ[3] * fx + hIJ[4] * fy + hIJ[5]) / w) * iyJ;
    if (u < 2 || v < 2 || u >= gJ.width - 3 || v >= gJ.height - 3) continue;
    ins += 1;
    const vi = gI.data[y * gI.width + x]!, vj = sampleGrayBilinear(gJ.data, gJ.width, gJ.height, u, v);
    sI += vi; sJ += vj; sII += vi * vi; sJJ += vj * vj; sIJ += vi * vj;
    const ei = eI[y * gI.width + x]!, ej = sampleGrayBilinear(eJ, gJ.width, gJ.height, u, v);
    eSI += ei; eSJ += ej; eII += ei * ei; eJJ += ej * ej; eIJ += ei * ej;
  }
  const fI = tot > 0 ? ins / tot : 0;
  let fJ = fI;
  const hJI = invertHomography(hIJ);
  if (hJI) {
    let tJ = 0, iJ = 0;
    for (let y = 2; y < gJ.height - 2; y += st) for (let x = 2; x < gJ.width - 2; x += st) {
      tJ += 1;
      const fx = x * (fWJ / gJ.width), fy = y * (fHJ / gJ.height), w = hJI[6] * fx + hJI[7] * fy + hJI[8];
      if (w <= 1e-4) continue;
      const u = ((hJI[0] * fx + hJI[1] * fy + hJI[2]) / w) * (gI.width / fWI), v = ((hJI[3] * fx + hJI[4] * fy + hJI[5]) / w) * (gI.height / fHI);
      if (u >= 2 && v >= 2 && u < gI.width - 3 && v < gI.height - 3) iJ += 1;
    }
    if (tJ > 0) fJ = iJ / tJ;
  }
  const corr = (a: number, b: number, aa: number, bb: number, ab: number, eps: number) => {
    if (ins < 24) return 0;
    const vA = aa / ins - (a / ins) ** 2, vB = bb / ins - (b / ins) ** 2;
    return vA > eps && vB > eps ? (ab / ins - (a / ins) * (b / ins)) / Math.sqrt(vA * vB) : 0;
  };
  return { overlapFraction: Math.min(fI, fJ), zncc: corr(sI, sJ, sII, sJJ, sIJ, 1e-5), edgeAgreement: corr(eSI, eSJ, eII, eJJ, eIJ, 1e-7) };
}

function collectMatches(
  kI: readonly AlignKeypoint[], kJ: readonly AlignKeypoint[], dI: Float32Array, dJ: Float32Array, dim: number, dJAlt?: Float32Array,
): PointMatch[] {
  const strict: (PointMatch & { r: number })[] = [], relaxed: (PointMatch & { r: number })[] = [];
  for (let a = 0; a < kI.length; a += 1) {
    const oA = a * dim;
    let b1 = -2, b2 = -2, best = -1;
    for (let b = 0; b < kJ.length; b += 1) {
      const oB = b * dim;
      let dot = 0, alt = 0;
      for (let k = 0; k < dim; k += 1) dot += dI[oA + k]! * dJ[oB + k]!;
      if (dJAlt) {
        for (let k = 0; k < dim; k += 1) alt += dI[oA + k]! * dJAlt[oB + k]!;
        if (alt > dot) dot = alt;
      }
      if (dot > b1) { b2 = b1; b1 = dot; best = b; } else if (dot > b2) b2 = dot;
    }
    if (best < 0) continue;
    const r = Math.max(0, 2 - 2 * b1) / Math.max(1e-9, 2 - 2 * b2);
    const m = { x1: kI[a]!.x, y1: kI[a]!.y, x2: kJ[best]!.x, y2: kJ[best]!.y, r };
    if (r < 0.72 && b1 > 0.45) strict.push(m);
    else if (r < 0.84 && b1 > 0.52) relaxed.push(m);
  }
  const out = strict.length >= 70 ? strict : [...strict, ...relaxed];
  out.sort((a, b) => a.r - b.r);
  return out.slice(0, 300);
}

function fitSimilarityIrls(matches: readonly PointMatch[], indices: readonly number[]): Homography | null {
  if (indices.length < 2) return null;
  const wts = new Float64Array(indices.length).fill(1);
  let a = 1, b = 0, tx = 0, ty = 0;
  for (let it = 0; it < 4; it += 1) {
    let sw = 0, mx1 = 0, my1 = 0, mx2 = 0, my2 = 0;
    for (let k = 0; k < indices.length; k += 1) {
      const m = matches[indices[k]!]!, w = wts[k]!;
      sw += w; mx1 += w * m.x1; my1 += w * m.y1; mx2 += w * m.x2; my2 += w * m.y2;
    }
    if (sw < 1e-9) return null;
    mx1 /= sw; my1 /= sw; mx2 /= sw; my2 /= sw;
    let den = 0, na = 0, nb = 0;
    for (let k = 0; k < indices.length; k += 1) {
      const m = matches[indices[k]!]!, w = wts[k]!;
      const x1 = m.x1 - mx1, y1 = m.y1 - my1, x2 = m.x2 - mx2, y2 = m.y2 - my2;
      den += w * (x1 * x1 + y1 * y1);
      na += w * (x1 * x2 + y1 * y2);
      nb += w * (x1 * y2 - y1 * x2);
    }
    if (den < 1e-6) return null;
    a = na / den; b = nb / den;
    const sc = Math.hypot(a, b);
    if (!Number.isFinite(sc) || sc < 0.25 || sc > 4) return null;
    tx = mx2 - (a * mx1 - b * my1);
    ty = my2 - (b * mx1 + a * my1);
    for (let k = 0; k < indices.length; k += 1) {
      const m = matches[indices[k]!]!;
      const ex = a * m.x1 - b * m.y1 + tx - m.x2, ey = b * m.x1 + a * m.y1 + ty - m.y2;
      wts[k] = 1 / (1 + (ex * ex + ey * ey) / 2.25);
    }
  }
  return [a, -b, tx, b, a, ty, 0, 0, 1];
}

function runRansac(
  i: number, j: number, fI: FeatureSet, fJ: FeatureSet, gI: GrayFloatImage, gJ: GrayFloatImage,
  tentative: readonly PointMatch[], minOverlap: number, usedOutlineFallback: boolean,
): PairwiseMatchResult {
  const fail = (rejectReason: PairwiseMatchResult['rejectReason'], extra?: Partial<PairwiseMatchResult>): PairwiseMatchResult => ({
    i, j, matched: false, hIJ: null, inliers: [], tentativeCount: tentative.length, overlapFraction: 0,
    medianErrorPx: Infinity, overlapZncc: 0, edgeAgreement: 0, usedOutlineFallback, isSimilarity: false, rejectReason, ...extra,
  });
  const nT = tentative.length;
  if (nT < 8) return fail('unrelated');
  const thresh = Math.max(3, Math.min(5.5, Math.max(fI.width, fI.height) * 0.0045)), tSq = thresh * thresh;
  const seed = (((i + 1) * 73856093) ^ ((j + 1) * 19349663) ^ (nT * 83492791) ^ (usedOutlineFallback ? 997 : 0)) >>> 0;
  const makeRng = (init: number) => {
    let s = init >>> 0;
    return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  };
  const simRng = makeRng(seed ^ 0x51f23);
  const rng = makeRng(seed);

  const symErr = (H: Homography, Hinv: Homography, m: PointMatch) => {
    const p2 = applyHomography(H, { x: m.x1, y: m.y1 }), p1 = p2 ? applyHomography(Hinv, { x: m.x2, y: m.y2 }) : null;
    return p2 && p1 ? 0.5 * ((p2.x - m.x2) ** 2 + (p2.y - m.y2) ** 2 + (p1.x - m.x1) ** 2 + (p1.y - m.y1) ** 2) : Infinity;
  };
  const collectInliers = (H: Homography) => {
    const Hinv = invertHomography(H), inl: PointMatch[] = [], errs: number[] = [], idx: number[] = [];
    if (!Hinv) return { inliers: inl, medianErrorPx: Infinity, indices: idx };
    for (let k = 0; k < nT; k += 1) {
      const m = tentative[k]!, e = symErr(H, Hinv, m);
      if (e <= (thresh * 1.05) ** 2) { inl.push(m); errs.push(Math.sqrt(e)); idx.push(k); }
    }
    errs.sort((a, b) => a - b);
    return { inliers: inl, medianErrorPx: errs.length > 0 ? errs[errs.length >> 1]! : Infinity, indices: idx };
  };

  // Pass 1: 2-point similarity RANSAC — far higher clean-sample probability on noisy low-light scenes
  // and immune to corner perspective blow-up when real features cluster on a central subject.
  let bestSimScore = -1, bestSimH: Homography | null = null, bestSimIdx: number[] = [];
  const simMaxIters = Math.min(700, Math.max(120, Math.floor((nT * (nT - 1)) / 2)));
  for (let it = 0; it < simMaxIters; it += 1) {
    const pool = it < 220 ? Math.min(nT, Math.max(10, Math.floor(10 + ((nT - 10) * it) / 220))) : nT;
    const pA = Math.floor(simRng() * pool);
    let pB = Math.floor(simRng() * pool);
    if (pB === pA) pB = (pA + 1) % pool;
    const mA = tentative[pA]!, mB = tentative[pB]!;
    const dx1 = mB.x1 - mA.x1, dy1 = mB.y1 - mA.y1, len1 = dx1 * dx1 + dy1 * dy1;
    if (len1 < 64) continue;
    const dx2 = mB.x2 - mA.x2, dy2 = mB.y2 - mA.y2;
    const a = (dx1 * dx2 + dy1 * dy2) / len1, b = (dx1 * dy2 - dy1 * dx2) / len1;
    const sc = Math.hypot(a, b);
    if (sc < 0.35 || sc > 2.8) continue;
    const H: Homography = [a, -b, mA.x2 - (a * mA.x1 - b * mA.y1), b, a, mA.y2 - (b * mA.x1 + a * mA.y1), 0, 0, 1];
    const Hinv = invertHomography(H);
    if (!Hinv) continue;
    let score = 0;
    const list: number[] = [];
    for (let k = 0; k < nT; k += 1) {
      const e = symErr(H, Hinv, tentative[k]!);
      if (e <= tSq) { list.push(k); score += 1 - e / tSq; }
    }
    if (score > bestSimScore && list.length >= 6) { bestSimScore = score; bestSimH = H; bestSimIdx = list; }
  }
  let simH: Homography | null = null;
  let simInliers: PointMatch[] = [], simMedErr = Infinity;
  if (bestSimH && bestSimIdx.length >= 8) {
    const refined = fitSimilarityIrls(tentative, bestSimIdx) ?? bestSimH;
    const c1 = collectInliers(refined);
    if (c1.inliers.length >= 8) {
      simH = fitSimilarityIrls(tentative, c1.indices) ?? refined;
      const c2 = collectInliers(simH);
      simInliers = c2.inliers; simMedErr = c2.medianErrorPx;
    }
  }

  // Pass 2: 4-point perspective homography RANSAC for genuine tilted/panoramic pairs.
  let maxIters = 1800, bestScore = -1, bestH: Homography | null = null, bestIdx: number[] = [];
  const sample = [0, 0, 0, 0];
  for (let it = 0; it < maxIters; it += 1) {
    const pool = it < 450 ? Math.min(nT, Math.max(12, Math.floor(12 + ((nT - 12) * it) / 450))) : nT;
    let ok = true;
    for (let s = 0; s < 4; s += 1) {
      let pick = Math.floor(rng() * pool), tries = 0;
      while (tries < 16 && sample.slice(0, s).includes(pick)) { pick = Math.floor(rng() * pool); tries += 1; }
      if (sample.slice(0, s).includes(pick)) { ok = false; break; }
      sample[s] = pick;
    }
    if (!ok) continue;
    const H = fitHomographyDlt(tentative, sample);
    if (!H || !isSaneHomography(H, fI.width, fI.height, fJ.width, fJ.height)) continue;
    const Hinv = invertHomography(H);
    if (!Hinv) continue;
    let score = 0;
    const list: number[] = [];
    for (let k = 0; k < nT; k += 1) {
      const e = symErr(H, Hinv, tentative[k]!);
      if (e <= tSq) { list.push(k); score += 1 - e / tSq; }
    }
    if (score > bestScore && list.length >= 6) {
      bestScore = score; bestH = H; bestIdx = list;
      const frac = list.length / nT;
      if (frac > 0.14) maxIters = Math.max(it + 30, Math.min(maxIters, Math.ceil(Math.log(0.001) / Math.log(Math.max(1e-9, 1 - frac ** 4))) + 30));
    }
  }
  let homH: Homography | null = null;
  let homInliers: PointMatch[] = [], homMedErr = Infinity;
  if (bestH && bestIdx.length >= 8) {
    const initH = refineHomographyLm(fitHomographyDlt(tentative, bestIdx) ?? bestH, bestIdx.map((idx) => tentative[idx]!));
    if (isSaneHomography(initH, fI.width, fI.height, fJ.width, fJ.height)) {
      const c1 = collectInliers(initH);
      homH = c1.inliers.length >= 8 ? refineHomographyLm(initH, c1.inliers) : initH;
      if (isSaneHomography(homH, fI.width, fI.height, fJ.width, fJ.height)) {
        const c2 = collectInliers(homH);
        homInliers = c2.inliers; homMedErr = c2.medianErrorPx;
      } else { homH = null; }
    }
  }

  if ((!homH || homInliers.length < 8) && (!simH || simInliers.length < 8)) {
    return fail(nT >= 20 ? 'parallax' : 'unrelated');
  }

  // Model selection: prefer 4-DOF similarity whenever it explains the inliers cleanly or improves
  // full-frame photometric agreement (preventing 8-DOF corner perspective blow-up on clustered features).
  const simOv = simH && simInliers.length >= 8 ? measureOverlap(gI, gJ, fI.width, fI.height, fJ.width, fJ.height, simH) : null;
  const homOv = homH && homInliers.length >= 8 ? measureOverlap(gI, gJ, fI.width, fI.height, fJ.width, fJ.height, homH) : null;
  const homSpread = (() => {
    if (homInliers.length === 0) return 0;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const m of homInliers) { if (m.x1 < x0) x0 = m.x1; if (m.x1 > x1) x1 = m.x1; if (m.y1 < y0) y0 = m.y1; if (m.y1 > y1) y1 = m.y1; }
    return ((x1 - x0) * (y1 - y0)) / Math.max(1, fI.width * fI.height);
  })();
  const useSim = Boolean(
    simH && simOv && simInliers.length >= 8 && (
      !homH || !homOv || homInliers.length < 8
      || (simInliers.length >= homInliers.length * 0.92 && simMedErr <= homMedErr * 1.15 + 0.15)
      || (simOv.zncc > 0.4 && homOv.zncc > 0.4 && simOv.zncc > homOv.zncc + 0.012 && simInliers.length >= homInliers.length * 0.72)
      || (simOv.edgeAgreement > homOv.edgeAgreement + 0.02 && simOv.zncc >= homOv.zncc - 0.01 && simInliers.length >= homInliers.length * 0.65)
      || (homSpread < 0.35 && simInliers.length >= homInliers.length * 0.85 && simMedErr <= homMedErr * 1.35 + 0.35)
    ),
  );

  const refH = useSim ? simH! : homH!;
  const inliers = useSim ? simInliers : homInliers;
  const medianErrorPx = useSim ? simMedErr : homMedErr;
  const { overlapFraction, zncc, edgeAgreement } = useSim ? simOv! : homOv!;

  let overlapTent = 0, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const m of tentative) { const p = applyHomography(refH, { x: m.x1, y: m.y1 }); if (p && p.x >= 0 && p.y >= 0 && p.x < fJ.width && p.y < fJ.height) overlapTent += 1; }
  for (const m of inliers) { if (m.x1 < minX) minX = m.x1; if (m.x1 > maxX) maxX = m.x1; if (m.y1 < minY) minY = m.y1; if (m.y1 > maxY) maxY = m.y1; }
  const spread = inliers.length > 0 ? ((maxX - minX) * (maxY - minY)) / Math.max(1, fI.width * fI.height) : 0;
  const probMin = Math.max(9, 5.5 + 0.16 * overlapTent);
  if (overlapFraction < minOverlap) return fail(inliers.length >= 8 && (zncc > 0.25 || edgeAgreement > 0.22) ? 'too-little-overlap' : 'unrelated', { hIJ: refH, inliers, overlapFraction, medianErrorPx, overlapZncc: zncc, edgeAgreement, isSimilarity: useSim });

  // Noisy low-light scenes with smooth backgrounds can yield many false noise tentative matches,
  // pushing `probMin` above the real corner count even when full-frame photometric and edge
  // agreement are strong. Requiring edgeAgreement >= 0.22 prevents accepting bad warps across
  // heavily defocused focus-stack slices (where low-frequency luma ZNCC stays deceptively high).
  const strongOverlapMatch = useSim && zncc >= 0.72 && edgeAgreement >= 0.22 && overlapFraction >= 0.5 && inliers.length >= 12 && medianErrorPx <= thresh * 0.75;
  const matched = (inliers.length >= probMin || strongOverlapMatch) && medianErrorPx <= thresh * 0.85 && spread >= 0.03
    && (zncc >= 0.30 || edgeAgreement >= 0.22 || ((edgeAgreement >= 0.14 || zncc >= 0.15) && inliers.length >= Math.max(18, probMin * 1.4)));
  const rejectReason = matched ? 'none' : (overlapTent >= 18 && inliers.length < probMin) || medianErrorPx > thresh * 0.85 ? 'parallax' : 'unrelated';
  return { i, j, matched, hIJ: refH, inliers, tentativeCount: nT, overlapFraction, medianErrorPx, overlapZncc: zncc, edgeAgreement, usedOutlineFallback, isSimilarity: useSim, rejectReason };
}

function foldUnsigned(kps: readonly AlignKeypoint[]): Float32Array {
  const out = new Float32Array(kps.length * U_DESC_LEN);
  for (let i = 0; i < kps.length; i += 1) {
    const s = kps[i]!.desc, base = i * U_DESC_LEN;
    let n2 = 0;
    for (let c = 0; c < 16; c += 1) for (let b = 0; b < 4; b += 1) {
      const v = Math.hypot(s[c * 8 + b]!, s[c * 8 + b + 4]!);
      out[base + c * 4 + b] = v; n2 += v * v;
    }
    const inv = 1 / Math.sqrt(n2 + 1e-12);
    for (let k = 0; k < U_DESC_LEN; k += 1) out[base + k] = out[base + k]! * inv;
  }
  return out;
}

export function matchFeaturePair(
  i: number, j: number, fI: FeatureSet, fJ: FeatureSet, gI: GrayFloatImage, gJ: GrayFloatImage,
  options: { readonly minOverlap?: number; readonly enableOutlineFallback?: boolean } = {},
): PairwiseMatchResult {
  const minOverlap = options.minOverlap ?? 0.12;
  if (fI.keypoints.length < 8 || fJ.keypoints.length < 8) {
    return { i, j, matched: false, hIJ: null, inliers: [], tentativeCount: 0, overlapFraction: 0, medianErrorPx: Infinity, overlapZncc: 0, edgeAgreement: 0, usedOutlineFallback: false, rejectReason: 'unrelated' };
  }
  const pack = (kps: readonly AlignKeypoint[]) => { const out = new Float32Array(kps.length * DESC_LEN); kps.forEach((kp, idx) => out.set(kp.desc, idx * DESC_LEN)); return out; };
  const signed = runRansac(i, j, fI, fJ, gI, gJ, collectMatches(fI.keypoints, fJ.keypoints, pack(fI.keypoints), pack(fJ.keypoints), DESC_LEN), minOverlap, false);
  if (signed.matched || options.enableOutlineFallback === false) return signed;

  const uI = foldUnsigned(fI.keypoints), uJ = foldUnsigned(fJ.keypoints), uJ180 = new Float32Array(uJ.length);
  for (let a = 0; a < fJ.keypoints.length; a += 1) for (let c = 0; c < 16; c += 1) uJ180.set(uJ.subarray(a * U_DESC_LEN + c * 4, a * U_DESC_LEN + c * 4 + 4), a * U_DESC_LEN + (15 - c) * 4);
  const unsigned = runRansac(i, j, fI, fJ, gI, gJ, collectMatches(fI.keypoints, fJ.keypoints, uI, uJ, U_DESC_LEN, uJ180), minOverlap, true);
  return unsigned.matched || unsigned.inliers.length > signed.inliers.length ? unsigned : signed;
}
