/**
 * Shared multi-scale corner detection, outline-first RootSIFT descriptors (with unsigned-outline
 * fallback for old-vs-new / contrast-inverted photos), PROSAC/RANSAC homography voting, and
 * Cauchy-weighted Levenberg-Marquardt refinement.
 *
 * Shared first half for both photo alignment (`Line Up Photos`, handheld HDR/Focus/Noise/People
 * stacks) and panorama stitching (`neon38`). Pure math, zero DOM or React dependencies.
 */

import { applyHomography, invertHomography, type Homography } from '@/lib/homography';

import { solveLinearSystem } from './linearSystem';

export interface GrayFloatImage {
  readonly data: Float32Array;
  readonly width: number;
  readonly height: number;
}

export interface AlignKeypoint {
  /** Position in the image's working-resolution coordinates. */
  readonly x: number;
  readonly y: number;
  /** Pyramid scale factor relative to working resolution (1, sqrt(2), 2, 2*sqrt(2)...). */
  readonly scale: number;
  /** Dominant gradient orientation in radians `[-pi, pi]`. */
  readonly angle: number;
  /** Corner strength score. */
  readonly strength: number;
  /** 128-element RootSIFT oriented-gradient descriptor (4x4 spatial cells x 8 angle bins). */
  readonly desc: Float32Array;
}

export type PanoramaKeypoint = AlignKeypoint;

export interface FeatureSet {
  readonly width: number;
  readonly height: number;
  readonly keypoints: readonly AlignKeypoint[];
  /** Coarse 16-bin luminance + 3-channel mean color signature for failure diagnostics. */
  readonly hist: Float32Array;
}

export interface PointMatch {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface PairwiseMatchResult {
  readonly i: number;
  readonly j: number;
  /** True when the pair forms a reliable geometric match. */
  readonly matched: boolean;
  /** Homography mapping working pixels of photo `i` to working pixels of photo `j`. */
  readonly hIJ: Homography | null;
  /** Inlier correspondences `(x1, y1)` in `i` <-> `(x2, y2)` in `j`. */
  readonly inliers: readonly PointMatch[];
  /** Total tentative descriptor matches before RANSAC. */
  readonly tentativeCount: number;
  /** Overlap area fraction relative to `min(area_i, area_j)`. */
  readonly overlapFraction: number;
  /** Median symmetric reprojection error in working pixels. */
  readonly medianErrorPx: number;
  /** Photometric ZNCC on the warped overlap. */
  readonly overlapZncc: number;
  /** Gradient-magnitude (outline) correlation on the warped overlap — robust to old-vs-new lighting. */
  readonly edgeAgreement: number;
  /** Whether the match came from the unsigned-outline fallback (e.g., contrast-inverted old photo). */
  readonly usedOutlineFallback: boolean;
  /** Diagnostic hint when `matched` is false. */
  readonly rejectReason: 'none' | 'too-little-overlap' | 'parallax' | 'unrelated';
}

export interface MatchFeatureOptions {
  /** Minimum overlap area fraction (0.12 for panoramas, 0.15 for same-scene alignment). */
  readonly minOverlap?: number;
  /** Allow large scale differences down to `0.25x` / up to `4x` (default `true`). */
  readonly allowScaleRange?: boolean;
  /** Try unsigned mod-pi outline matching if signed matching fails (for old-vs-new photos). */
  readonly enableOutlineFallback?: boolean;
}

const GRID_CELLS = 4;
const ORIENT_BINS = 8;
const DESC_LEN = GRID_CELLS * GRID_CELLS * ORIENT_BINS; // 128
const UNSIGNED_DESC_LEN = GRID_CELLS * GRID_CELLS * (ORIENT_BINS >> 1); // 64

/** Converts straight sRGB RGBA8 directly to a working-size luminance image using fast area averaging. */
export function rgbaToWorkingGray(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxLongEdge = 900,
): GrayFloatImage {
  const longEdge = Math.max(srcW, srcH);
  if (longEdge <= maxLongEdge) {
    const n = srcW * srcH;
    const data = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i += 1, p += 4) {
      data[i] = (0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!) * (1 / 255);
    }
    return { data, width: srcW, height: srcH };
  }

  const scale = maxLongEdge / longEdge;
  const outW = Math.max(16, Math.round(srcW * scale));
  const outH = Math.max(16, Math.round(srcH * scale));
  const data = new Float32Array(outW * outH);
  const stepX = srcW / outW;
  const stepY = srcH / outH;
  // Cap inner sampling to at most 4x4 taps per output pixel so 24 MP downsamples in ~12 ms.
  const strideX = Math.max(1, Math.floor(stepX / 3));
  const strideY = Math.max(1, Math.floor(stepY / 3));
  const inv255 = 1 / 255;

  for (let y = 0; y < outH; y += 1) {
    const y0 = Math.floor(y * stepY);
    const y1 = Math.min(srcH, Math.max(y0 + 1, Math.ceil((y + 1) * stepY)));
    const rowOut = y * outW;
    for (let x = 0; x < outW; x += 1) {
      const x0 = Math.floor(x * stepX);
      const x1 = Math.min(srcW, Math.max(x0 + 1, Math.ceil((x + 1) * stepX)));
      let sum = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy += strideY) {
        const sRow = sy * srcW;
        for (let sx = x0; sx < x1; sx += strideX) {
          const p = (sRow + sx) * 4;
          sum += 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
          count += 1;
        }
      }
      data[rowOut + x] = count > 0 ? (sum / count) * inv255 : 0;
    }
  }
  return { data, width: outW, height: outH };
}

/** Converts straight sRGB RGBA8 to luminance in `[0, 1]` at native size. */
export function rgbaToLuminance(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): GrayFloatImage {
  return rgbaToWorkingGray(rgba, width, height, Math.max(width, height));
}

/** Separable 5-tap `[1, 4, 6, 4, 1]/16` Gaussian blur. */
export function blur5(img: GrayFloatImage): GrayFloatImage {
  const { data: src, width: w, height: h } = img;
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const xm2 = x >= 2 ? x - 2 : 0;
      const xm1 = x >= 1 ? x - 1 : 0;
      const xp1 = x + 1 < w ? x + 1 : w - 1;
      const xp2 = x + 2 < w ? x + 2 : w - 1;
      tmp[row + x] = (src[row + xm2]! + 4 * src[row + xm1]! + 6 * src[row + x]! + 4 * src[row + xp1]! + src[row + xp2]!) * 0.0625;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const ym2 = (y >= 2 ? y - 2 : 0) * w;
    const ym1 = (y >= 1 ? y - 1 : 0) * w;
    const y0 = y * w;
    const yp1 = (y + 1 < h ? y + 1 : h - 1) * w;
    const yp2 = (y + 2 < h ? y + 2 : h - 1) * w;
    for (let x = 0; x < w; x += 1) {
      dst[y0 + x] = (tmp[ym2 + x]! + 4 * tmp[ym1 + x]! + 6 * tmp[y0 + x]! + 4 * tmp[yp1 + x]! + tmp[yp2 + x]!) * 0.0625;
    }
  }
  return { data: dst, width: w, height: h };
}

function sampleBilinear(data: Float32Array, w: number, h: number, x: number, y: number): number {
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  const cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = x0 + 1 < w ? x0 + 1 : w - 1;
  const y1 = y0 + 1 < h ? y0 + 1 : h - 1;
  const fx = cx - x0;
  const fy = cy - y0;
  const idx = y0 * w + x0;
  const top = data[idx]! + (data[idx + (x1 - x0)]! - data[idx]!) * fx;
  const botIdx = y1 * w + x0;
  const bot = data[botIdx]! + (data[botIdx + (x1 - x0)]! - data[botIdx]!) * fx;
  return top + (bot - top) * fy;
}

/** Smooth anti-aliased resize by arbitrary factor `scale < 1` (used for half-octave pyramid levels). */
function downsampleRatio(img: GrayFloatImage, outW: number, outH: number): GrayFloatImage {
  const blurred = blur5(img);
  const { data, width: sw, height: sh } = blurred;
  const out = new Float32Array(outW * outH);
  const sx = sw / outW;
  const sy = sh / outH;
  for (let y = 0; y < outH; y += 1) {
    const fy = (y + 0.5) * sy - 0.5;
    const row = y * outW;
    for (let x = 0; x < outW; x += 1) {
      out[row + x] = sampleBilinear(data, sw, sh, (x + 0.5) * sx - 0.5, fy);
    }
  }
  return { data: out, width: outW, height: outH };
}

/**
 * Computes a 128-dim RootSIFT gradient-orientation descriptor around `(px, py)` rotated by `angle`.
 * Purely gradient-based (outlines count, not absolute brightness or color), normalized with L2 + 0.2
 * saturation clamp + L1/sqrt (RootSIFT) for high discriminability under noise, light, and tilt.
 */
function buildGradientDescriptor(
  gx: Float32Array,
  gy: Float32Array,
  w: number,
  h: number,
  px: number,
  py: number,
  angle: number,
): Float32Array | null {
  const desc = new Float32Array(DESC_LEN);
  const cosA = Math.cos(-angle);
  const sinA = Math.sin(-angle);
  // Patch spans 16x16 pixels (4x4 cells of 4 px each) in the smoothed octave.
  const cellWidth = 4.0;
  const radius = 9;
  const invSigma2 = 1 / (2 * 6.0 * 6.0);
  const ix0 = Math.round(px);
  const iy0 = Math.round(py);
  const binScale = ORIENT_BINS / (2 * Math.PI);

  let energy = 0;
  for (let dy = -radius; dy <= radius; dy += 1) {
    const yy = iy0 + dy;
    if (yy < 1 || yy >= h - 1) continue;
    const rOff = yy * w;
    for (let dx = -radius; dx <= radius; dx += 1) {
      const xx = ix0 + dx;
      if (xx < 1 || xx >= w - 1) continue;
      // Rotate offset into canonical keypoint frame.
      const rx = (cosA * (xx - px) - sinA * (yy - py)) / cellWidth + 1.5;
      const ry = (sinA * (xx - px) + cosA * (yy - py)) / cellWidth + 1.5;
      if (rx <= -1 || rx >= GRID_CELLS || ry <= -1 || ry >= GRID_CELLS) continue;

      const vx = gx[rOff + xx]!;
      const vy = gy[rOff + xx]!;
      const mag = Math.hypot(vx, vy);
      if (mag < 1e-5) continue;

      const r2 = (xx - px) * (xx - px) + (yy - py) * (yy - py);
      const weight = mag * Math.exp(-r2 * invSigma2);
      energy += weight;

      let relAng = Math.atan2(vy, vx) - angle;
      while (relAng < 0) relAng += 2 * Math.PI;
      while (relAng >= 2 * Math.PI) relAng -= 2 * Math.PI;
      const fBin = relAng * binScale;
      const b0 = Math.floor(fBin) % ORIENT_BINS;
      const b1 = (b0 + 1) % ORIENT_BINS;
      const fb = fBin - Math.floor(fBin);

      const cx0 = Math.floor(rx);
      const cy0 = Math.floor(ry);
      const fx = rx - cx0;
      const fy = ry - cy0;

      for (let dcy = 0; dcy <= 1; dcy += 1) {
        const cy = cy0 + dcy;
        if (cy < 0 || cy >= GRID_CELLS) continue;
        const wy = dcy === 0 ? 1 - fy : fy;
        for (let dcx = 0; dcx <= 1; dcx += 1) {
          const cx = cx0 + dcx;
          if (cx < 0 || cx >= GRID_CELLS) continue;
          const wxy = weight * wy * (dcx === 0 ? 1 - fx : fx);
          const cellBase = (cy * GRID_CELLS + cx) * ORIENT_BINS;
          desc[cellBase + b0] = desc[cellBase + b0]! + wxy * (1 - fb);
          desc[cellBase + b1] = desc[cellBase + b1]! + wxy * fb;
        }
      }
    }
  }

  if (energy < 1e-4) return null;

  // SIFT L2 normalize -> clamp 0.2 -> re-normalize -> RootSIFT (L1 norm + sqrt -> unit L2!).
  let normSq = 0;
  for (let k = 0; k < DESC_LEN; k += 1) normSq += desc[k]! * desc[k]!;
  if (normSq < 1e-12) return null;
  const invNorm1 = 1 / Math.sqrt(normSq);
  let l1 = 0;
  for (let k = 0; k < DESC_LEN; k += 1) {
    const v = Math.min(0.2, desc[k]! * invNorm1);
    desc[k] = v;
    l1 += v;
  }
  if (l1 < 1e-9) return null;
  const invL1 = 1 / l1;
  // sqrt(v / L1) has exact unit L2 norm because sum(v / L1) = 1!
  for (let k = 0; k < DESC_LEN; k += 1) {
    desc[k] = Math.sqrt(desc[k]! * invL1);
  }
  return desc;
}

/**
 * Extracts half-octave multi-scale grid-stratified Harris corners + 128-dim RootSIFT outline descriptors.
 * Half-octave spacing (`1, 1.41, 2, 2.83`) gives strong matching across scale changes like 0.8x and 1.25x.
 */
export function extractAlignFeatures(
  gray: GrayFloatImage,
  rgba?: Uint8Array | Uint8ClampedArray,
  maxFeatures = 800,
): FeatureSet {
  const hist = new Float32Array(20);
  const totalPix = gray.width * gray.height;
  const hStride = Math.max(1, Math.floor(totalPix / 8000));
  let hCount = 0;
  let rMean = 0;
  let gMean = 0;
  let bMean = 0;
  for (let i = 0; i < totalPix; i += hStride) {
    const lum = gray.data[i]!;
    const bin = Math.max(0, Math.min(15, Math.floor(lum * 16)));
    hist[bin] = hist[bin]! + 1;
    if (rgba && rgba.length >= totalPix * 4) {
      const p = i * 4;
      rMean += rgba[p]! * (1 / 255);
      gMean += rgba[p + 1]! * (1 / 255);
      bMean += rgba[p + 2]! * (1 / 255);
    }
    hCount += 1;
  }
  if (hCount > 0) {
    for (let b = 0; b < 16; b += 1) hist[b] = hist[b]! / hCount;
    hist[16] = rMean / hCount;
    hist[17] = gMean / hCount;
    hist[18] = bMean / hCount;
    hist[19] = 1;
  }

  // 4 half-octave scales: 1, sqrt(2), 2, 2*sqrt(2).
  const targetScales = [1, Math.SQRT2, 2, 2 * Math.SQRT2];
  const quotaFracs = [0.40, 0.30, 0.18, 0.12];
  const baseBlurred = blur5(gray);
  const octaves: { img: GrayFloatImage; scaleX: number; scaleY: number; scale: number; quota: number }[] = [];
  for (let oi = 0; oi < targetScales.length; oi += 1) {
    const s = targetScales[oi]!;
    const ow = Math.round(gray.width / s);
    const oh = Math.round(gray.height / s);
    if (ow < 48 || oh < 48) break;
    const img = oi === 0 ? baseBlurred : downsampleRatio(oi === 1 ? baseBlurred : octaves[oi - 1]!.img, ow, oh);
    octaves.push({
      img,
      scaleX: gray.width / ow,
      scaleY: gray.height / oh,
      scale: s,
      quota: Math.round(maxFeatures * quotaFracs[oi]!),
    });
  }

  const allKeypoints: AlignKeypoint[] = [];

  for (const octave of octaves) {
    const { img, scaleX, scaleY, scale: octScale, quota } = octave;
    const { width: w, height: h } = img;
    const border = octScale <= 1.1 ? 10 : octScale <= 2.1 ? 8 : 6;
    if (w <= border * 2 + 4 || h <= border * 2 + 4) continue;

    // 1. Gradients + structure tensor components (pre-smoothed to reject sensor noise).
    const smooth = blur5(img).data;
    const gx = new Float32Array(w * h);
    const gy = new Float32Array(w * h);
    const ixx = new Float32Array(w * h);
    const iyy = new Float32Array(w * h);
    const ixy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y += 1) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 1) {
        const idx = row + x;
        const dx = (smooth[idx + 1]! - smooth[idx - 1]!) * 0.5;
        const dy = (smooth[idx + w]! - smooth[idx - w]!) * 0.5;
        gx[idx] = dx;
        gy[idx] = dy;
        ixx[idx] = dx * dx;
        iyy[idx] = dy * dy;
        ixy[idx] = dx * dy;
      }
    }

    const sxx = blur5({ data: ixx, width: w, height: h }).data;
    const syy = blur5({ data: iyy, width: w, height: h }).data;
    const sxy = blur5({ data: ixy, width: w, height: h }).data;

    // 2. Brown & Lowe harmonic-mean Harris corner response: det(M) / (tr(M) + eps).
    const resp = new Float32Array(w * h);
    const minResp = 1.2e-5;
    for (let y = border; y < h - border; y += 1) {
      const row = y * w;
      for (let x = border; x < w - border; x += 1) {
        const idx = row + x;
        const a = sxx[idx]!;
        const b = syy[idx]!;
        const c = sxy[idx]!;
        const tr = a + b;
        if (tr < 8e-6) continue;
        const r = (a * b - c * c) / (tr + 1e-6);
        if (r > minResp) resp[idx] = r;
      }
    }

    // 3. 3x3 local maxima collected into a 10x6 spatial grid.
    const gridX = 10;
    const gridY = 6;
    const cells: { x: number; y: number; s: number }[][] = Array.from({ length: gridX * gridY }, () => []);
    const spanW = Math.max(1, w - 2 * border);
    const spanH = Math.max(1, h - 2 * border);

    for (let y = border; y < h - border; y += 1) {
      const row = y * w;
      for (let x = border; x < w - border; x += 1) {
        const idx = row + x;
        const v = resp[idx]!;
        if (v <= 0) continue;
        if (
          v < resp[idx - 1]! || v <= resp[idx + 1]!
          || v < resp[idx - w]! || v <= resp[idx + w]!
          || v < resp[idx - w - 1]! || v < resp[idx - w + 1]!
          || v <= resp[idx + w - 1]! || v <= resp[idx + w + 1]!
        ) continue;
        const dxx = resp[idx - 1]! - 2 * v + resp[idx + 1]!;
        const dyy = resp[idx - w]! - 2 * v + resp[idx + w]!;
        const sx = Math.abs(dxx) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (resp[idx - 1]! - resp[idx + 1]!) / dxx)) : 0;
        const sy = Math.abs(dyy) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (resp[idx - w]! - resp[idx + w]!) / dyy)) : 0;
        const cx = Math.min(gridX - 1, Math.floor(((x - border) / spanW) * gridX));
        const cy = Math.min(gridY - 1, Math.floor(((y - border) / spanH) * gridY));
        cells[cy * gridX + cx]!.push({ x: x + sx, y: y + sy, s: v });
      }
    }

    const perCellCap = Math.max(4, Math.ceil((quota / (gridX * gridY)) * 2.4));
    const minSepSq = 16;
    const cellLists: { x: number; y: number; s: number }[][] = [];
    for (let ci = 0; ci < cells.length; ci += 1) {
      const cell = cells[ci]!;
      const kept: { x: number; y: number; s: number }[] = [];
      if (cell.length > 0) {
        cell.sort((p, q) => q.s - p.s);
        for (const cand of cell) {
          let close = false;
          for (let k = 0; k < kept.length; k += 1) {
            const dx = kept[k]!.x - cand.x;
            const dy = kept[k]!.y - cand.y;
            if (dx * dx + dy * dy < minSepSq) { close = true; break; }
          }
          if (close) continue;
          kept.push(cand);
          if (kept.length >= perCellCap) break;
        }
      }
      cellLists.push(kept);
    }

    const picked: { x: number; y: number; s: number }[] = [];
    const cursor = new Int32Array(cells.length);
    let progressed = true;
    while (picked.length < quota && progressed) {
      progressed = false;
      for (let cy = 0; cy < gridY && picked.length < quota; cy += 1) {
        for (let cx = 0; cx < gridX && picked.length < quota; cx += 1) {
          const ci = cy * gridX + cx;
          const list = cellLists[ci]!;
          const isOuterStrip = cx <= 1 || cx >= gridX - 2;
          const takes = isOuterStrip ? 2 : 1;
          for (let t = 0; t < takes && picked.length < quota; t += 1) {
            const idx = cursor[ci]!;
            if (idx < list.length) {
              picked.push(list[idx]!);
              cursor[ci] = idx + 1;
              progressed = true;
            }
          }
        }
      }
    }

    // 4. Dominant gradient orientation + RootSIFT descriptor.
    const oriBins = new Float32Array(18);
    const oriSmooth = new Float32Array(18);

    for (const pt of picked) {
      oriBins.fill(0);
      const ix0 = Math.round(pt.x);
      const iy0 = Math.round(pt.y);
      const rad = 7;
      for (let dy = -rad; dy <= rad; dy += 1) {
        const yy = iy0 + dy;
        if (yy < 1 || yy >= h - 1) continue;
        const rOff = yy * w;
        for (let dx = -rad; dx <= rad; dx += 1) {
          const r2 = dx * dx + dy * dy;
          if (r2 > rad * rad) continue;
          const xx = ix0 + dx;
          if (xx < 1 || xx >= w - 1) continue;
          const vx = gx[rOff + xx]!;
          const vy = gy[rOff + xx]!;
          const mag = Math.hypot(vx, vy);
          if (mag < 1e-4) continue;
          const weight = mag * Math.exp(-r2 * (1 / 28));
          let ang = Math.atan2(vy, vx);
          if (ang < 0) ang += 2 * Math.PI;
          const bin = Math.floor((ang * 18) / (2 * Math.PI)) % 18;
          oriBins[bin] = oriBins[bin]! + weight;
        }
      }
      for (let b = 0; b < 18; b += 1) {
        oriSmooth[b] = 0.25 * oriBins[(b + 17) % 18]! + 0.5 * oriBins[b]! + 0.25 * oriBins[(b + 1) % 18]!;
      }
      let bestBin = 0;
      let bestVal = oriSmooth[0]!;
      for (let b = 1; b < 18; b += 1) {
        if (oriSmooth[b]! > bestVal) { bestVal = oriSmooth[b]!; bestBin = b; }
      }
      if (bestVal < 1e-6) continue;
      const prev = oriSmooth[(bestBin + 17) % 18]!;
      const next = oriSmooth[(bestBin + 1) % 18]!;
      const denom = prev - 2 * bestVal + next;
      const shift = Math.abs(denom) > 1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (prev - next) / denom)) : 0;
      const angle = (((bestBin + 0.5 + shift) * 2 * Math.PI) / 18) - Math.PI;

      const desc = buildGradientDescriptor(gx, gy, w, h, pt.x, pt.y, angle);
      if (!desc) continue;

      allKeypoints.push({
        x: pt.x * scaleX,
        y: pt.y * scaleY,
        scale: octScale,
        angle,
        strength: pt.s,
        desc,
      });
    }
  }

  return { width: gray.width, height: gray.height, keypoints: allKeypoints, hist };
}

/** Alias matching panorama's feature-extraction entrypoint (`neon38`) for direct drop-in sharing. */
export const extractPanoramaFeatures = extractAlignFeatures;

// ── Normalized DLT homography + sanity + Cauchy LM refinement ────────────────

function normalizePoints(
  pts: readonly PointMatch[],
  indices: readonly number[],
  which: 1 | 2,
): { mx: number; my: number; s: number } {
  let mx = 0;
  let my = 0;
  for (const idx of indices) {
    const p = pts[idx]!;
    mx += which === 1 ? p.x1 : p.x2;
    my += which === 1 ? p.y1 : p.y2;
  }
  mx /= indices.length;
  my /= indices.length;
  let dist = 0;
  for (const idx of indices) {
    const p = pts[idx]!;
    const dx = (which === 1 ? p.x1 : p.x2) - mx;
    const dy = (which === 1 ? p.y1 : p.y2) - my;
    dist += Math.hypot(dx, dy);
  }
  const avg = dist / indices.length;
  const s = avg > 1e-6 ? Math.SQRT2 / avg : 1;
  return { mx, my, s };
}

export function multiplyHomography(A: Homography, B: Homography): Homography {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

/** Rescales a homography `H: srcWork -> refWork` to `srcFull -> refFull`. */
export function rescaleHomography(
  H: Homography,
  fromSrcW: number,
  fromSrcH: number,
  fromRefW: number,
  fromRefH: number,
  toSrcW: number,
  toSrcH: number,
  toRefW: number,
  toRefH: number,
): Homography {
  const sSrcX = fromSrcW / toSrcW;
  const sSrcY = fromSrcH / toSrcH;
  const sRefX = toRefW / fromRefW;
  const sRefY = toRefH / fromRefH;
  // T_ref * H * T_src
  const scaled: Homography = [
    H[0] * sRefX * sSrcX, H[1] * sRefX * sSrcY, H[2] * sRefX,
    H[3] * sRefY * sSrcX, H[4] * sRefY * sSrcY, H[5] * sRefY,
    H[6] * sSrcX, H[7] * sSrcY, H[8],
  ];
  const inv = Math.abs(scaled[8]) > 1e-10 ? 1 / scaled[8] : 1;
  return [
    scaled[0] * inv, scaled[1] * inv, scaled[2] * inv,
    scaled[3] * inv, scaled[4] * inv, scaled[5] * inv,
    scaled[6] * inv, scaled[7] * inv, scaled[8] * inv,
  ];
}

/** Normalized DLT least-squares homography solver (`h8 = 1` gauge) for 4 or more correspondences. */
export function fitHomographyDlt(matches: readonly PointMatch[], indices: readonly number[]): Homography | null {
  const m = indices.length;
  if (m < 4) return null;
  const t1 = normalizePoints(matches, indices, 1);
  const t2 = normalizePoints(matches, indices, 2);

  const ATA = new Float64Array(64);
  const ATb = new Float64Array(8);
  const rowX = new Float64Array(8);
  const rowY = new Float64Array(8);

  for (const idx of indices) {
    const p = matches[idx]!;
    const x = (p.x1 - t1.mx) * t1.s;
    const y = (p.y1 - t1.my) * t1.s;
    const u = (p.x2 - t2.mx) * t2.s;
    const v = (p.y2 - t2.my) * t2.s;
    rowX[0] = x; rowX[1] = y; rowX[2] = 1; rowX[3] = 0; rowX[4] = 0; rowX[5] = 0; rowX[6] = -u * x; rowX[7] = -u * y;
    rowY[0] = 0; rowY[1] = 0; rowY[2] = 0; rowY[3] = x; rowY[4] = y; rowY[5] = 1; rowY[6] = -v * x; rowY[7] = -v * y;
    for (let r = 0; r < 8; r += 1) {
      const rx = rowX[r]!;
      const ry = rowY[r]!;
      ATb[r] = ATb[r]! + rx * u + ry * v;
      const off = r * 8;
      for (let c = r; c < 8; c += 1) {
        ATA[off + c] = ATA[off + c]! + rx * rowX[c]! + ry * rowY[c]!;
      }
    }
  }
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < r; c += 1) ATA[r * 8 + c] = ATA[c * 8 + r]!;
    ATA[r * 8 + r] = ATA[r * 8 + r]! + 1e-10;
  }
  const sol = solveLinearSystem(ATA, ATb, 8);
  if (!sol) return null;
  const hNorm: Homography = [sol[0]!, sol[1]!, sol[2]!, sol[3]!, sol[4]!, sol[5]!, sol[6]!, sol[7]!, 1];

  const T1: Homography = [t1.s, 0, -t1.s * t1.mx, 0, t1.s, -t1.s * t1.my, 0, 0, 1];
  const T2Inv: Homography = [1 / t2.s, 0, t2.mx, 0, 1 / t2.s, t2.my, 0, 0, 1];
  const H = multiplyHomography(T2Inv, multiplyHomography(hNorm, T1));
  const scale = Math.abs(H[8]) > 1e-10 ? 1 / H[8] : 1;
  return [
    H[0] * scale, H[1] * scale, H[2] * scale,
    H[3] * scale, H[4] * scale, H[5] * scale,
    H[6] * scale, H[7] * scale, H[8] * scale,
  ];
}

/** Rejects folded, inverted, horizon-crossing, or wildly sheared homographies. */
export function isSaneHomography(
  H: Homography,
  w1: number,
  h1: number,
  w2: number,
  h2: number,
  minAreaRatio = 0.08,
  maxAreaRatio = 12.0,
): boolean {
  const pts = [
    { x: w1 * 0.5, y: h1 * 0.5 },
    { x: w1 * 0.1, y: h1 * 0.1 },
    { x: w1 * 0.9, y: h1 * 0.1 },
    { x: w1 * 0.9, y: h1 * 0.9 },
    { x: w1 * 0.1, y: h1 * 0.9 },
  ];
  const expectedAreaScale = (w2 * h2) / Math.max(1, w1 * h1);
  let minDet = Infinity;
  let maxDet = 0;
  for (const p of pts) {
    const w = H[6] * p.x + H[7] * p.y + H[8];
    if (!Number.isFinite(w) || w <= 0.1) return false;
    const px = (H[0] * p.x + H[1] * p.y + H[2]) / w;
    const py = (H[3] * p.x + H[4] * p.y + H[5]) / w;
    const j00 = (H[0] - H[6] * px) / w;
    const j01 = (H[1] - H[7] * px) / w;
    const j10 = (H[3] - H[6] * py) / w;
    const j11 = (H[4] - H[7] * py) / w;
    const det = j00 * j11 - j01 * j10;
    const relDet = det / expectedAreaScale;
    if (!Number.isFinite(relDet) || relDet < minAreaRatio || relDet > maxAreaRatio) return false;
    // Reject extreme aspect-ratio squash (singular value ratio > 4).
    const frobSq = j00 * j00 + j01 * j01 + j10 * j10 + j11 * j11;
    if (frobSq / Math.max(1e-9, det) > 8.5) return false;
    if (relDet < minDet) minDet = relDet;
    if (relDet > maxDet) maxDet = relDet;
  }
  // Perspective foreshortening ratio across the frame cannot exceed 6x on a real photo.
  if (maxDet / Math.max(1e-9, minDet) > 6.5) return false;
  return true;
}

/** Refines a homography on inliers using Cauchy-weighted Levenberg-Marquardt minimizing forward reprojection error. */
export function refineHomographyLm(H: Homography, inliers: readonly PointMatch[]): Homography {
  if (inliers.length < 4) return H;
  const h = Float64Array.from(H);
  let lambda = 1e-3;
  const sigma2 = 2.25;
  const JTJ = new Float64Array(64);
  const JTr = new Float64Array(8);
  const Jx = new Float64Array(8);
  const Jy = new Float64Array(8);

  const evalCost = (vec: Float64Array): number => {
    let sum = 0;
    for (const p of inliers) {
      const w = vec[6]! * p.x1 + vec[7]! * p.y1 + vec[8]!;
      if (w <= 1e-6) return Infinity;
      const ex = (vec[0]! * p.x1 + vec[1]! * p.y1 + vec[2]!) / w - p.x2;
      const ey = (vec[3]! * p.x1 + vec[4]! * p.y1 + vec[5]!) / w - p.y2;
      sum += Math.log(1 + (ex * ex + ey * ey) / sigma2);
    }
    return sum;
  };

  let curCost = evalCost(h);
  for (let iter = 0; iter < 15; iter += 1) {
    JTJ.fill(0);
    JTr.fill(0);
    for (const p of inliers) {
      const w = h[6]! * p.x1 + h[7]! * p.y1 + h[8]!;
      if (w <= 1e-6) continue;
      const invW = 1 / w;
      const px = (h[0]! * p.x1 + h[1]! * p.y1 + h[2]!) * invW;
      const py = (h[3]! * p.x1 + h[4]! * p.y1 + h[5]!) * invW;
      const ex = px - p.x2;
      const ey = py - p.y2;
      const wt = 1 / (1 + (ex * ex + ey * ey) / sigma2);
      Jx[0] = p.x1 * invW; Jx[1] = p.y1 * invW; Jx[2] = invW;
      Jx[3] = 0; Jx[4] = 0; Jx[5] = 0;
      Jx[6] = -px * p.x1 * invW; Jx[7] = -px * p.y1 * invW;
      Jy[0] = 0; Jy[1] = 0; Jy[2] = 0;
      Jy[3] = p.x1 * invW; Jy[4] = p.y1 * invW; Jy[5] = invW;
      Jy[6] = -py * p.x1 * invW; Jy[7] = -py * p.y1 * invW;
      for (let r = 0; r < 8; r += 1) {
        const jxr = Jx[r]!;
        const jyr = Jy[r]!;
        JTr[r] = JTr[r]! - wt * (jxr * ex + jyr * ey);
        const off = r * 8;
        for (let c = r; c < 8; c += 1) {
          JTJ[off + c] = JTJ[off + c]! + wt * (jxr * Jx[c]! + jyr * Jy[c]!);
        }
      }
    }
    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < r; c += 1) JTJ[r * 8 + c] = JTJ[c * 8 + r]!;
      JTJ[r * 8 + r] = JTJ[r * 8 + r]! * (1 + lambda) + 1e-9;
    }
    const delta = solveLinearSystem(JTJ, JTr, 8);
    if (!delta) break;
    const cand = h.slice();
    let stepNorm = 0;
    for (let k = 0; k < 8; k += 1) {
      cand[k] = cand[k]! + delta[k]!;
      stepNorm += delta[k]! * delta[k]!;
    }
    const nextCost = evalCost(cand);
    if (nextCost < curCost) {
      h.set(cand);
      curCost = nextCost;
      lambda = Math.max(1e-7, lambda * 0.35);
      if (stepNorm < 1e-12) break;
    } else {
      lambda = Math.min(1e4, lambda * 5);
      if (lambda >= 1e4) break;
    }
  }
  return [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!, h[8]!];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gradientMagImage(img: GrayFloatImage): GrayFloatImage {
  const blurred = blur5(img);
  const { data, width: w, height: h } = blurred;
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 1) {
      const idx = row + x;
      const dx = (data[idx + 1]! - data[idx - 1]!) * 0.5;
      const dy = (data[idx + w]! - data[idx - w]!) * 0.5;
      out[idx] = Math.hypot(dx, dy);
    }
  }
  return { data: out, width: w, height: h };
}

/** Measures geometric overlap, photometric ZNCC, and outline/edge correlation on the warped overlap. */
function measureOverlapAndAgreement(
  grayI: GrayFloatImage,
  grayJ: GrayFloatImage,
  featWidthI: number,
  featHeightI: number,
  featWidthJ: number,
  featHeightJ: number,
  hIJ: Homography,
): { readonly overlapFraction: number; readonly zncc: number; readonly edgeAgreement: number } {
  const { data: dI, width: wI, height: hI } = grayI;
  const { data: dJ, width: wJ, height: hJ } = grayJ;
  const edgeI = gradientMagImage(grayI).data;
  const edgeJ = gradientMagImage(grayJ).data;
  const sxI = featWidthI / wI;
  const syI = featHeightI / hI;
  const invSxJ = wJ / featWidthJ;
  const invSyJ = hJ / featHeightJ;
  const stride = Math.max(2, Math.floor(Math.max(wI, hI) / 72));

  let totalI = 0;
  let inside = 0;
  let sumI = 0;
  let sumJ = 0;
  let sumII = 0;
  let sumJJ = 0;
  let sumIJ = 0;
  let eSumI = 0;
  let eSumJ = 0;
  let eSumII = 0;
  let eSumJJ = 0;
  let eSumIJ = 0;

  for (let y = 2; y < hI - 2; y += stride) {
    const row = y * wI;
    const fy = y * syI;
    for (let x = 2; x < wI - 2; x += stride) {
      totalI += 1;
      const fx = x * sxI;
      const w = hIJ[6] * fx + hIJ[7] * fy + hIJ[8];
      if (w <= 1e-4) continue;
      const u = ((hIJ[0] * fx + hIJ[1] * fy + hIJ[2]) / w) * invSxJ;
      const v = ((hIJ[3] * fx + hIJ[4] * fy + hIJ[5]) / w) * invSyJ;
      if (u < 2 || v < 2 || u >= wJ - 3 || v >= hJ - 3) continue;
      inside += 1;
      const vi = dI[row + x]!;
      const vj = sampleBilinear(dJ, wJ, hJ, u, v);
      sumI += vi; sumJ += vj; sumII += vi * vi; sumJJ += vj * vj; sumIJ += vi * vj;
      const ei = edgeI[row + x]!;
      const ej = sampleBilinear(edgeJ, wJ, hJ, u, v);
      eSumI += ei; eSumJ += ej; eSumII += ei * ei; eSumJJ += ej * ej; eSumIJ += ei * ej;
    }
  }

  const fracI = totalI > 0 ? inside / totalI : 0;
  const hJI = invertHomography(hIJ);
  let fracJ = fracI;
  if (hJI) {
    const sxJ = featWidthJ / wJ;
    const syJ = featHeightJ / hJ;
    const invSxI = wI / featWidthI;
    const invSyI = hI / featHeightI;
    const strideJ = Math.max(2, Math.floor(Math.max(wJ, hJ) / 72));
    let totalJ = 0;
    let insideJ = 0;
    for (let y = 2; y < hJ - 2; y += strideJ) {
      const fy = y * syJ;
      for (let x = 2; x < wJ - 2; x += strideJ) {
        totalJ += 1;
        const fx = x * sxJ;
        const w = hJI[6] * fx + hJI[7] * fy + hJI[8];
        if (w <= 1e-4) continue;
        const u = ((hJI[0] * fx + hJI[1] * fy + hJI[2]) / w) * invSxI;
        const v = ((hJI[3] * fx + hJI[4] * fy + hJI[5]) / w) * invSyI;
        if (u >= 2 && v >= 2 && u < wI - 3 && v < hI - 3) insideJ += 1;
      }
    }
    if (totalJ > 0) fracJ = insideJ / totalJ;
  }

  const overlapFraction = Math.min(fracI, fracJ);
  let zncc = 0;
  let edgeAgreement = 0;
  if (inside >= 24) {
    const mI = sumI / inside;
    const mJ = sumJ / inside;
    const vI = sumII / inside - mI * mI;
    const vJ = sumJJ / inside - mJ * mJ;
    if (vI > 1e-5 && vJ > 1e-5) zncc = (sumIJ / inside - mI * mJ) / Math.sqrt(vI * vJ);

    const emI = eSumI / inside;
    const emJ = eSumJ / inside;
    const evI = eSumII / inside - emI * emI;
    const evJ = eSumJJ / inside - emJ * emJ;
    if (evI > 1e-7 && evJ > 1e-7) edgeAgreement = (eSumIJ / inside - emI * emJ) / Math.sqrt(evI * evJ);
  }
  return { overlapFraction, zncc, edgeAgreement };
}

/** Cosine similarity between two coarse image histograms. */
export function histogramSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < 16; i += 1) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  const lumCos = na > 1e-9 && nb > 1e-9 ? dot / Math.sqrt(na * nb) : 0;
  const colorDiff = Math.hypot(a[16]! - b[16]!, a[17]! - b[17]!, a[18]! - b[18]!);
  return lumCos * Math.max(0, 1 - colorDiff * 1.3);
}

/** Folds a 128-dim signed RootSIFT descriptor into a 64-dim unsigned (mod-pi) outline descriptor. */
function foldUnsignedDescriptors(kps: readonly AlignKeypoint[]): Float32Array {
  const out = new Float32Array(kps.length * UNSIGNED_DESC_LEN);
  for (let i = 0; i < kps.length; i += 1) {
    const src = kps[i]!.desc;
    const base = i * UNSIGNED_DESC_LEN;
    let normSq = 0;
    for (let cell = 0; cell < GRID_CELLS * GRID_CELLS; cell += 1) {
      const sOff = cell * ORIENT_BINS;
      const dOff = base + cell * 4;
      for (let b = 0; b < 4; b += 1) {
        // Undo sqrt before summing opposite gradient polarities, then re-sqrt after normalization.
        const v0 = src[sOff + b]!;
        const v1 = src[sOff + b + 4]!;
        const folded = Math.sqrt(v0 * v0 + v1 * v1);
        out[dOff + b] = folded;
        normSq += folded * folded;
      }
    }
    const inv = 1 / Math.sqrt(normSq + 1e-12);
    for (let k = 0; k < UNSIGNED_DESC_LEN; k += 1) out[base + k] = out[base + k]! * inv;
  }
  return out;
}

/**
 * Rotates each 4x4 cell grid by 180° (`cell -> 15 - cell`) so corners whose dominant gradient
 * flipped by pi under contrast inversion (`I -> 1 - I`) still match their exact spatial layout.
 */
function rotateUnsignedDescriptors180(descs: Float32Array, count: number): Float32Array {
  const out = new Float32Array(descs.length);
  for (let i = 0; i < count; i += 1) {
    const base = i * UNSIGNED_DESC_LEN;
    for (let cell = 0; cell < GRID_CELLS * GRID_CELLS; cell += 1) {
      const srcOff = base + cell * 4;
      const dstOff = base + (15 - cell) * 4;
      out[dstOff] = descs[srcOff]!;
      out[dstOff + 1] = descs[srcOff + 1]!;
      out[dstOff + 2] = descs[srcOff + 2]!;
      out[dstOff + 3] = descs[srcOff + 3]!;
    }
  }
  return out;
}

interface RankedMatch extends PointMatch {
  readonly ratioSq: number;
}

function collectTentativeMatches(
  kpsI: readonly AlignKeypoint[],
  kpsJ: readonly AlignKeypoint[],
  descsI: Float32Array,
  descsJ: Float32Array,
  dim: number,
  strictRatioSq: number,
  relaxedRatioSq: number,
  descsJAlt?: Float32Array,
): PointMatch[] {
  const nI = kpsI.length;
  const nJ = kpsJ.length;
  const strictMatches: RankedMatch[] = [];
  const relaxedMatches: RankedMatch[] = [];

  for (let a = 0; a < nI; a += 1) {
    const offA = a * dim;
    let bestDot = -2;
    let secondDot = -2;
    let bestB = -1;
    for (let b = 0; b < nJ; b += 1) {
      const offB = b * dim;
      let dot = 0;
      for (let k = 0; k < dim; k += 8) {
        dot += descsI[offA + k]! * descsJ[offB + k]!
          + descsI[offA + k + 1]! * descsJ[offB + k + 1]!
          + descsI[offA + k + 2]! * descsJ[offB + k + 2]!
          + descsI[offA + k + 3]! * descsJ[offB + k + 3]!
          + descsI[offA + k + 4]! * descsJ[offB + k + 4]!
          + descsI[offA + k + 5]! * descsJ[offB + k + 5]!
          + descsI[offA + k + 6]! * descsJ[offB + k + 6]!
          + descsI[offA + k + 7]! * descsJ[offB + k + 7]!;
      }
      if (descsJAlt) {
        let altDot = 0;
        for (let k = 0; k < dim; k += 8) {
          altDot += descsI[offA + k]! * descsJAlt[offB + k]!
            + descsI[offA + k + 1]! * descsJAlt[offB + k + 1]!
            + descsI[offA + k + 2]! * descsJAlt[offB + k + 2]!
            + descsI[offA + k + 3]! * descsJAlt[offB + k + 3]!
            + descsI[offA + k + 4]! * descsJAlt[offB + k + 4]!
            + descsI[offA + k + 5]! * descsJAlt[offB + k + 5]!
            + descsI[offA + k + 6]! * descsJAlt[offB + k + 6]!
            + descsI[offA + k + 7]! * descsJAlt[offB + k + 7]!;
        }
        if (altDot > dot) dot = altDot;
      }
      if (dot > bestDot) {
        secondDot = bestDot;
        bestDot = dot;
        bestB = b;
      } else if (dot > secondDot) {
        secondDot = dot;
      }
    }
    if (bestB < 0) continue;
    const d1Sq = Math.max(0, 2 - 2 * bestDot);
    const d2Sq = Math.max(1e-9, 2 - 2 * secondDot);
    const ratioSq = d1Sq / d2Sq;
    if (ratioSq < strictRatioSq && bestDot > 0.45) {
      strictMatches.push({ x1: kpsI[a]!.x, y1: kpsI[a]!.y, x2: kpsJ[bestB]!.x, y2: kpsJ[bestB]!.y, ratioSq });
    } else if (ratioSq < relaxedRatioSq && bestDot > 0.52) {
      relaxedMatches.push({ x1: kpsI[a]!.x, y1: kpsI[a]!.y, x2: kpsJ[bestB]!.x, y2: kpsJ[bestB]!.y, ratioSq });
    }
  }

  const combined = strictMatches.length >= 70 ? strictMatches : [...strictMatches, ...relaxedMatches];
  combined.sort((a, b) => a.ratioSq - b.ratioSq);
  if (combined.length > 300) combined.length = 300;
  return combined;
}

function runProsacRansac(
  idxI: number,
  idxJ: number,
  featI: FeatureSet,
  featJ: FeatureSet,
  grayI: GrayFloatImage,
  grayJ: GrayFloatImage,
  tentative: readonly PointMatch[],
  minOverlap: number,
  usedOutlineFallback: boolean,
): PairwiseMatchResult {
  const empty: PairwiseMatchResult = {
    i: idxI,
    j: idxJ,
    matched: false,
    hIJ: null,
    inliers: [],
    tentativeCount: tentative.length,
    overlapFraction: 0,
    medianErrorPx: Infinity,
    overlapZncc: 0,
    edgeAgreement: 0,
    usedOutlineFallback,
    rejectReason: 'unrelated',
  };
  const nT = tentative.length;
  if (nT < 8) return empty;

  const threshPx = Math.max(3.0, Math.min(5.5, Math.max(featI.width, featI.height) * 0.0045));
  const threshSq = threshPx * threshPx;
  const rng = mulberry32(((idxI + 1) * 73856093) ^ ((idxJ + 1) * 19349663) ^ (nT * 83492791) ^ (usedOutlineFallback ? 997 : 0));
  let maxIters = 1800;
  let bestInlierIdx: number[] = [];
  let bestScore = -1;
  let bestH: Homography | null = null;
  const sampleIdx = [0, 0, 0, 0];

  for (let iter = 0; iter < maxIters; iter += 1) {
    const pool = iter < 450
      ? Math.min(nT, Math.max(12, Math.floor(12 + ((nT - 12) * iter) / 450)))
      : nT;
    let ok = true;
    for (let s = 0; s < 4; s += 1) {
      let pick = Math.floor(rng() * pool);
      let tries = 0;
      while (tries < 16 && sampleIdx.slice(0, s).includes(pick)) {
        pick = Math.floor(rng() * pool);
        tries += 1;
      }
      if (sampleIdx.slice(0, s).includes(pick)) { ok = false; break; }
      sampleIdx[s] = pick;
    }
    if (!ok) continue;

    const H = fitHomographyDlt(tentative, sampleIdx);
    if (!H || !isSaneHomography(H, featI.width, featI.height, featJ.width, featJ.height)) continue;
    const Hinv = invertHomography(H);
    if (!Hinv) continue;

    let count = 0;
    let mlesacScore = 0;
    for (let k = 0; k < nT; k += 1) {
      const m = tentative[k]!;
      const p2 = applyHomography(H, { x: m.x1, y: m.y1 });
      if (!p2) continue;
      const e1 = (p2.x - m.x2) ** 2 + (p2.y - m.y2) ** 2;
      if (e1 > threshSq) continue;
      const p1 = applyHomography(Hinv, { x: m.x2, y: m.y2 });
      if (!p1) continue;
      const e2 = (p1.x - m.x1) ** 2 + (p1.y - m.y1) ** 2;
      const sym = 0.5 * (e1 + e2);
      if (sym <= threshSq) {
        count += 1;
        mlesacScore += 1 - sym / threshSq;
      }
    }

    if (mlesacScore > bestScore && count >= 6) {
      bestScore = mlesacScore;
      bestH = H;
      const list: number[] = [];
      for (let k = 0; k < nT; k += 1) {
        const m = tentative[k]!;
        const p2 = applyHomography(H, { x: m.x1, y: m.y1 });
        if (!p2) continue;
        const p1 = applyHomography(Hinv, { x: m.x2, y: m.y2 });
        if (!p1) continue;
        const sym = 0.5 * ((p2.x - m.x2) ** 2 + (p2.y - m.y2) ** 2 + (p1.x - m.x1) ** 2 + (p1.y - m.y1) ** 2);
        if (sym <= threshSq) list.push(k);
      }
      bestInlierIdx = list;
      const inlierFrac = list.length / nT;
      if (inlierFrac > 0.14) {
        const pGood = Math.pow(inlierFrac, 4);
        const needed = Math.ceil(Math.log(1 - 0.999) / Math.log(Math.max(1e-9, 1 - pGood)));
        if (Number.isFinite(needed) && needed < maxIters) {
          maxIters = Math.max(iter + 30, Math.min(maxIters, needed + 30));
        }
      }
    }
  }

  if (!bestH || bestInlierIdx.length < 8) {
    return { ...empty, rejectReason: nT >= 20 ? 'parallax' : 'unrelated' };
  }

  let refinedH = fitHomographyDlt(tentative, bestInlierIdx) ?? bestH;
  refinedH = refineHomographyLm(refinedH, bestInlierIdx.map((idx) => tentative[idx]!));
  if (!isSaneHomography(refinedH, featI.width, featI.height, featJ.width, featJ.height)) {
    return { ...empty, rejectReason: 'parallax' };
  }

  const refInv = invertHomography(refinedH);
  const finalInliers: PointMatch[] = [];
  const errors: number[] = [];
  const tightThreshSq = (threshPx * 1.05) ** 2;
  for (const m of tentative) {
    const p2 = applyHomography(refinedH, { x: m.x1, y: m.y1 });
    const p1 = refInv ? applyHomography(refInv, { x: m.x2, y: m.y2 }) : null;
    if (!p2 || !p1) continue;
    const sym = 0.5 * ((p2.x - m.x2) ** 2 + (p2.y - m.y2) ** 2 + (p1.x - m.x1) ** 2 + (p1.y - m.y1) ** 2);
    if (sym <= tightThreshSq) {
      finalInliers.push(m);
      errors.push(Math.sqrt(sym));
    }
  }
  if (finalInliers.length >= 8) {
    refinedH = refineHomographyLm(refinedH, finalInliers);
  }
  errors.sort((a, b) => a - b);
  const medianErrorPx = errors.length > 0 ? errors[Math.floor(errors.length * 0.5)]! : Infinity;

  let overlapTentative = 0;
  let minX = Infinity; let maxX = -Infinity;
  let minY = Infinity; let maxY = -Infinity;
  for (const m of tentative) {
    const p2 = applyHomography(refinedH, { x: m.x1, y: m.y1 });
    if (p2 && p2.x >= 0 && p2.y >= 0 && p2.x < featJ.width && p2.y < featJ.height) {
      overlapTentative += 1;
    }
  }
  for (const m of finalInliers) {
    if (m.x1 < minX) minX = m.x1;
    if (m.x1 > maxX) maxX = m.x1;
    if (m.y1 < minY) minY = m.y1;
    if (m.y1 > maxY) maxY = m.y1;
  }
  const spreadArea = finalInliers.length > 0
    ? ((maxX - minX) * (maxY - minY)) / Math.max(1, featI.width * featI.height)
    : 0;

  const { overlapFraction, zncc, edgeAgreement } = measureOverlapAndAgreement(
    grayI, grayJ, featI.width, featI.height, featJ.width, featJ.height, refinedH,
  );
  const nIn = finalInliers.length;
  const probMin = Math.max(9, 5.5 + 0.16 * overlapTentative);

  if (overlapFraction < minOverlap) {
    return {
      i: idxI,
      j: idxJ,
      matched: false,
      hIJ: refinedH,
      inliers: finalInliers,
      tentativeCount: nT,
      overlapFraction,
      medianErrorPx,
      overlapZncc: zncc,
      edgeAgreement,
      usedOutlineFallback,
      rejectReason: nIn >= 8 && (zncc > 0.25 || edgeAgreement > 0.22) ? 'too-little-overlap' : 'unrelated',
    };
  }

  // Accept strong geometric + outline OR photometric agreement (old-vs-new photos may have low ZNCC but clear outline agreement).
  const geomValid = nIn >= probMin && medianErrorPx <= threshPx * 0.85 && spreadArea >= 0.03;
  const contentValid = zncc >= 0.30
    || edgeAgreement >= 0.22
    || (edgeAgreement >= 0.14 && nIn >= Math.max(18, probMin * 1.4))
    || (zncc >= 0.15 && nIn >= Math.max(18, probMin * 1.4));
  const matched = geomValid && contentValid;

  let rejectReason: PairwiseMatchResult['rejectReason'] = 'none';
  if (!matched) {
    if (overlapTentative >= 18 && nIn < probMin) rejectReason = 'parallax';
    else if (medianErrorPx > threshPx * 0.85) rejectReason = 'parallax';
    else rejectReason = 'unrelated';
  }

  return {
    i: idxI,
    j: idxJ,
    matched,
    hIJ: refinedH,
    inliers: finalInliers,
    tentativeCount: nT,
    overlapFraction,
    medianErrorPx,
    overlapZncc: zncc,
    edgeAgreement,
    usedOutlineFallback,
    rejectReason,
  };
}

/**
 * Matches features between photo `i` and photo `j` using RootSIFT Lowe ratio test, PROSAC/RANSAC
 * homography voting, LM refinement, and outline + photometric verification.
 * Falls back to unsigned (mod-pi) outline descriptors when signed matching fails (e.g., old photo vs new one).
 */
export function matchFeaturePair(
  idxI: number,
  idxJ: number,
  featI: FeatureSet,
  featJ: FeatureSet,
  grayI: GrayFloatImage,
  grayJ: GrayFloatImage,
  options: MatchFeatureOptions = {},
): PairwiseMatchResult {
  const minOverlap = options.minOverlap ?? 0.12;
  const enableOutlineFallback = options.enableOutlineFallback ?? true;
  const kpsI = featI.keypoints;
  const kpsJ = featJ.keypoints;
  if (kpsI.length < 8 || kpsJ.length < 8) {
    return {
      i: idxI, j: idxJ, matched: false, hIJ: null, inliers: [], tentativeCount: 0,
      overlapFraction: 0, medianErrorPx: Infinity, overlapZncc: 0, edgeAgreement: 0,
      usedOutlineFallback: false, rejectReason: 'unrelated',
    };
  }

  const descsI = new Float32Array(kpsI.length * DESC_LEN);
  for (let a = 0; a < kpsI.length; a += 1) descsI.set(kpsI[a]!.desc, a * DESC_LEN);
  const descsJ = new Float32Array(kpsJ.length * DESC_LEN);
  for (let b = 0; b < kpsJ.length; b += 1) descsJ.set(kpsJ[b]!.desc, b * DESC_LEN);

  const signedTentative = collectTentativeMatches(kpsI, kpsJ, descsI, descsJ, DESC_LEN, 0.72, 0.84);
  const signedResult = runProsacRansac(idxI, idxJ, featI, featJ, grayI, grayJ, signedTentative, minOverlap, false);
  if (signedResult.matched || !enableOutlineFallback) {
    return signedResult;
  }

  // Second pass: unsigned (mod-pi) outline descriptors with 0°/180° cell-grid matching catch
  // old-vs-new photos where light polarity flipped (rotating dominant gradient orientation by pi).
  const uI = foldUnsignedDescriptors(kpsI);
  const uJ = foldUnsignedDescriptors(kpsJ);
  const uJRot180 = rotateUnsignedDescriptors180(uJ, kpsJ.length);
  const unsignedTentative = collectTentativeMatches(kpsI, kpsJ, uI, uJ, UNSIGNED_DESC_LEN, 0.72, 0.85, uJRot180);
  const unsignedResult = runProsacRansac(idxI, idxJ, featI, featJ, grayI, grayJ, unsignedTentative, minOverlap, true);
  if (unsignedResult.matched) return unsignedResult;
  return unsignedResult.inliers.length > signedResult.inliers.length ? unsignedResult : signedResult;
}
