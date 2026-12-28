/**
 * Multi-scale oriented patch (MOPS) feature detector, descriptor matcher, RANSAC homography estimator,
 * nonlinear LM homography refiner, and pairwise overlap/parallax verifier for panorama stitching.
 * Pure math with zero DOM or React dependencies.
 */

import { applyHomography, invertHomography, type Homography } from '@/lib/homography';
import { solveLinearSystem } from '@/lib/linearSystem';

export interface GrayFloatImage {
  readonly data: Float32Array;
  readonly width: number;
  readonly height: number;
}

export interface PanoramaKeypoint {
  /** Position in the image's working-resolution coordinates. */
  readonly x: number;
  readonly y: number;
  /** 64-element zero-mean, unit-variance, contrast-clamped patch descriptor. */
  readonly desc: Float32Array;
}

export interface FeatureSet {
  readonly width: number;
  readonly height: number;
  readonly keypoints: readonly PanoramaKeypoint[];
  /** Coarse 16-bin luminance + 3-channel mean color signature for honest no-overlap vs different-place reporting. */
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
  /** True when the pair forms a reliable panoramic overlap. */
  readonly matched: boolean;
  /** Homography mapping working pixels of photo `i` to working pixels of photo `j`. */
  readonly hIJ: Homography | null;
  /** Inlier correspondences `(x1, y1)` in `i` <-> `(x2, y2)` in `j`. */
  readonly inliers: readonly PointMatch[];
  /** Optional dense-fallback alignment confidence for choosing the best anchor camera. */
  readonly fallbackScore?: number;
  /** Why `matched` is false: decides what the person is told when nothing can be joined. */
  readonly rejectReason: 'none' | 'too-little-overlap' | 'parallax' | 'unrelated';
}

const DESC_SIDE = 8;
const DESC_LEN = DESC_SIDE * DESC_SIDE;
const DESC_SAMPLE_STEP = 4.5;

/** Converts straight sRGB RGBA8 to luminance in `[0, 1]`. */
export function rgbaToLuminance(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): GrayFloatImage {
  const n = width * height;
  const data = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    data[i] = (0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!) * (1 / 255);
  }
  return { data, width, height };
}

/** Separable 5-tap `[1, 4, 6, 4, 1]/16` Gaussian blur. */
function blur5(img: GrayFloatImage): GrayFloatImage {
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

/** 2x anti-aliased downsample using a 5-tap prefilter. */
function downsample2x(img: GrayFloatImage): GrayFloatImage {
  const blurred = blur5(img);
  const { data, width: w, height: h } = blurred;
  const ow = Math.max(8, w >> 1);
  const oh = Math.max(8, h >> 1);
  const out = new Float32Array(ow * oh);
  for (let y = 0; y < oh; y += 1) {
    const sy = Math.min(h - 1, y * 2);
    const sRow = sy * w;
    const dRow = y * ow;
    for (let x = 0; x < ow; x += 1) {
      out[dRow + x] = data[sRow + Math.min(w - 1, x * 2)]!;
    }
  }
  return { data: out, width: ow, height: oh };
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

/**
 * Extracts multi-scale grid-stratified Harris corners + MOPS 8x8 normalized rotated descriptors.
 * Grid stratification guarantees strong feature density even in the outer 20% overlap strips.
 */
export function extractPanoramaFeatures(
  gray: GrayFloatImage,
  rgba?: Uint8Array | Uint8ClampedArray,
  maxFeatures = 880,
): FeatureSet {
  // Build coarse histogram for honest failure classification.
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
    if (rgba) {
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

  // 3 pyramid octaves: scale 1, 2, 4.
  const octaves: { img: GrayFloatImage; scale: number; quota: number }[] = [];
  let cur = blur5(gray);
  const quotas = [Math.round(maxFeatures * 0.56), Math.round(maxFeatures * 0.30), Math.round(maxFeatures * 0.14)];
  let scale = 1;
  for (let oct = 0; oct < 3; oct += 1) {
    if (cur.width < 48 || cur.height < 48) break;
    octaves.push({ img: cur, scale, quota: quotas[oct]! });
    cur = downsample2x(cur);
    scale *= 2;
  }

  const allKeypoints: PanoramaKeypoint[] = [];

  for (const octave of octaves) {
    const { img, scale: octScale, quota } = octave;
    const { data, width: w, height: h } = img;
    // Clamp descriptor sampling safely near borders so octaves 2/3 never discard outer 20% overlap strips.
    const border = octScale === 1 ? 12 : octScale === 2 ? 9 : 6;
    if (w <= border * 2 + 4 || h <= border * 2 + 4) continue;

    // 1. Gradients + structure tensor components.
    const gx = new Float32Array(w * h);
    const gy = new Float32Array(w * h);
    const ixx = new Float32Array(w * h);
    const iyy = new Float32Array(w * h);
    const ixy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y += 1) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 1) {
        const idx = row + x;
        const dx = (data[idx + 1]! - data[idx - 1]!) * 0.5;
        const dy = (data[idx + w]! - data[idx - w]!) * 0.5;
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
    // Collect down to a soft floor so low-contrast bokeh/wall/sky shots still retain usable corners
    // when strong corners (> 1.8e-5) are scarce, while per-cell sorting still picks strong corners first.
    const resp = new Float32Array(w * h);
    const minResp = 2.0e-6;
    for (let y = border; y < h - border; y += 1) {
      const row = y * w;
      for (let x = border; x < w - border; x += 1) {
        const idx = row + x;
        const a = sxx[idx]!;
        const b = syy[idx]!;
        const c = sxy[idx]!;
        const tr = a + b;
        if (tr < 2e-6) continue;
        const r = (a * b - c * c) / (tr + 1e-6);
        if (r > minResp) resp[idx] = r;
      }
    }

    // 3. 3x3 local maxima collected into a 10x6 spatial grid (outer 2 columns = 20% strips on each side).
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
        // Parabolic sub-pixel peak refinement.
        const dxx = resp[idx - 1]! - 2 * v + resp[idx + 1]!;
        const dyy = resp[idx - w]! - 2 * v + resp[idx + w]!;
        const sx = Math.abs(dxx) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (resp[idx - 1]! - resp[idx + 1]!) / dxx)) : 0;
        const sy = Math.abs(dyy) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (resp[idx - w]! - resp[idx + w]!) / dyy)) : 0;
        const cx = Math.min(gridX - 1, Math.floor(((x - border) / spanW) * gridX));
        const cy = Math.min(gridY - 1, Math.floor(((y - border) / spanH) * gridY));
        cells[cy * gridX + cx]!.push({ x: x + sx, y: y + sy, s: v });
      }
    }

    // Per-cell minimum spacing + true round-robin stratification with extra quota in the outer 20% strips.
    const perCellCap = Math.max(4, Math.ceil((quota / (gridX * gridY)) * 2.4));
    const minSepSq = 16; // 4 px minimum separation at this octave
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

    // Round-robin fill up to `quota`: strong corners (>= 1.8e-5) fill first so textured subjects never lose budget
    // to smooth-wall sensor grain; sparse/plain/bokeh shots then backfill remaining slots from fainter corners.
    const picked: { x: number; y: number; s: number }[] = [];
    const cursor = new Int32Array(cells.length);
    for (const minStrength of [1.8e-5, 0]) {
      let progressed = true;
      while (picked.length < quota && progressed) {
        progressed = false;
        for (let cy = 0; cy < gridY && picked.length < quota; cy += 1) {
          for (let cx = 0; cx < gridX && picked.length < quota; cx += 1) {
            const ci = cy * gridX + cx;
            const list = cellLists[ci]!;
            const takes = (cx <= 1 || cx >= gridX - 2) ? 2 : 1;
            for (let t = 0; t < takes && picked.length < quota; t += 1) {
              const idx = cursor[ci]!;
              if (idx < list.length && list[idx]!.s >= minStrength) {
                picked.push(list[idx]!);
                cursor[ci] = idx + 1;
                progressed = true;
              }
            }
          }
        }
      }
    }

    // 4. Prefiltered image for noise-resistant descriptor sampling (sigma ~ 2.0).
    const descImg = blur5(blur5(img)).data;
    const oriBins = new Float32Array(18);
    const oriSmooth = new Float32Array(18);

    for (const pt of picked) {
      // 18-bin gradient orientation histogram in a radius-7 window.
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
      const prev = oriSmooth[(bestBin + 17) % 18]!;
      const next = oriSmooth[(bestBin + 1) % 18]!;
      const denom = prev - 2 * bestVal + next;
      const shift = Math.abs(denom) > 1e-9 ? 0.5 * (prev - next) / denom : 0;
      const angle = (((bestBin + 0.5 + shift) * 2 * Math.PI) / 18) - Math.PI;

      // Sample 8x8 oriented MOPS patch.
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const desc = new Float32Array(DESC_LEN);
      let mean = 0;
      let idxD = 0;
      for (let py = 0; py < DESC_SIDE; py += 1) {
        const ly = (py - (DESC_SIDE - 1) * 0.5) * DESC_SAMPLE_STEP;
        for (let px = 0; px < DESC_SIDE; px += 1) {
          const lx = (px - (DESC_SIDE - 1) * 0.5) * DESC_SAMPLE_STEP;
          const sx = pt.x + cosA * lx - sinA * ly;
          const sy = pt.y + sinA * lx + cosA * ly;
          const v = sampleBilinear(descImg, w, h, sx, sy);
          desc[idxD] = v;
          mean += v;
          idxD += 1;
        }
      }
      mean /= DESC_LEN;
      let varSum = 0;
      for (let k = 0; k < DESC_LEN; k += 1) {
        const d = desc[k]! - mean;
        desc[k] = d;
        varSum += d * d;
      }
      const std = Math.sqrt(varSum / DESC_LEN);
      if (std < 0.0028) continue;
      const invStd = 1 / std;
      // Clamp normalized values to [-2.8, 2.8] and re-normalize to unit L2 norm (SIFT-style nonlinear light invariance).
      let normSq = 0;
      for (let k = 0; k < DESC_LEN; k += 1) {
        const v = Math.max(-2.8, Math.min(2.8, desc[k]! * invStd));
        desc[k] = v;
        normSq += v * v;
      }
      const invNorm = 1 / Math.sqrt(normSq + 1e-12);
      for (let k = 0; k < DESC_LEN; k += 1) desc[k] = desc[k]! * invNorm;

      allKeypoints.push({ x: pt.x * octScale, y: pt.y * octScale, desc });
    }
  }

  return { width: gray.width, height: gray.height, keypoints: allKeypoints, hist };
}

// ── Linear algebra + 4-point Normalized DLT homography ───────────────────────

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

export function multiply3x3(A: Homography, B: Homography): Homography {
  return [
    A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8],
  ];
}

/** Normalized DLT least-squares homography solver (`h8 = 1` gauge) for 4 or more correspondences. */
export function fitHomographyDlt(matches: readonly PointMatch[], indices: readonly number[]): Homography | null {
  const m = indices.length;
  if (m < 4) return null;
  const t1 = normalizePoints(matches, indices, 1);
  const t2 = normalizePoints(matches, indices, 2);

  // Build normal equations A^T A h = A^T b for 8 unknowns (with h8 = 1).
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
  const H = multiply3x3(T2Inv, multiply3x3(hNorm, T1));
  const scale = Math.abs(H[8]) > 1e-10 ? 1 / H[8] : 1;
  return [
    H[0] * scale, H[1] * scale, H[2] * scale,
    H[3] * scale, H[4] * scale, H[5] * scale,
    H[6] * scale, H[7] * scale, H[8] * scale,
  ];
}

/**
 * Rejects folded, inverted, horizon-crossing, or wildly sheared homographies.
 * Evaluates projective depth and Jacobian determinant ONLY on actual overlap/correspondence points
 * (never on far non-overlapping corners of image 1, which on wide-angle 24-32 mm rotations lie 70-90 deg
 * off image 2's optical axis and legitimately have large Jacobian stretch or negative w outside image 2).
 */
function isSaneHomography(
  H: Homography,
  w1: number,
  h1: number,
  w2: number,
  h2: number,
  samplePts?: readonly PointMatch[],
): boolean {
  const expectedAreaScale = (w2 * h2) / Math.max(1, w1 * h1);
  const checkPoint = (x: number, y: number, minDet: number, maxDet: number): boolean => {
    const w = H[6] * x + H[7] * y + H[8];
    if (!Number.isFinite(w) || w <= 0.1) return false;
    const px = (H[0] * x + H[1] * y + H[2]) / w;
    const py = (H[3] * x + H[4] * y + H[5]) / w;
    const j00 = (H[0] - H[6] * px) / w;
    const j01 = (H[1] - H[7] * px) / w;
    const j10 = (H[3] - H[6] * py) / w;
    const j11 = (H[4] - H[7] * py) / w;
    const det = j00 * j11 - j01 * j10;
    const relDet = det / expectedAreaScale;
    return Number.isFinite(relDet) && relDet >= minDet && relDet <= maxDet;
  };

  if (samplePts && samplePts.length > 0) {
    // 4-point chirality check: reject twisted / reflected quads before checking inliers.
    if (samplePts.length === 4) {
      const [p0, p1, p2, p3] = samplePts as [PointMatch, PointMatch, PointMatch, PointMatch];
      const cross = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const s1a = cross(p0.x1, p0.y1, p1.x1, p1.y1, p2.x1, p2.y1);
      const s2a = cross(p0.x2, p0.y2, p1.x2, p1.y2, p2.x2, p2.y2);
      const s1b = cross(p0.x1, p0.y1, p2.x1, p2.y1, p3.x1, p3.y1);
      const s2b = cross(p0.x2, p0.y2, p2.x2, p2.y2, p3.x2, p3.y2);
      if (s1a * s2a <= 0 || s1b * s2b <= 0) return false;
    }
    const stride = Math.max(1, Math.floor(samplePts.length / 16));
    for (let i = 0; i < samplePts.length; i += stride) {
      if (!checkPoint(samplePts[i]!.x1, samplePts[i]!.y1, 0.12, 8.5)) return false;
    }
  }

  // Verify every grid point of image 1 that actually projects inside image 2 is well-behaved (no overlap folding).
  let insideCount = 0;
  for (let gy = 0; gy < 5; gy += 1) {
    const y = ((gy + 0.5) / 5) * h1;
    for (let gx = 0; gx < 5; gx += 1) {
      const x = ((gx + 0.5) / 5) * w1;
      const w = H[6] * x + H[7] * y + H[8];
      if (!Number.isFinite(w) || w <= 0.05) continue;
      const px = (H[0] * x + H[1] * y + H[2]) / w;
      const py = (H[3] * x + H[4] * y + H[5]) / w;
      if (px < 0 || py < 0 || px >= w2 || py >= h2) continue;
      insideCount += 1;
      if (!checkPoint(x, y, 0.10, 10.0)) return false;
    }
  }
  return insideCount >= 1;
}

/** Refines a homography on inliers using Cauchy-weighted Levenberg-Marquardt minimizing forward reprojection error. */
export function refineHomographyLm(H: Homography, inliers: readonly PointMatch[]): Homography {
  if (inliers.length < 4) return H;
  const h = Float64Array.from(H);
  let lambda = 1e-3;
  const sigma2 = 2.25; // 1.5 px Cauchy scale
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

/** Deterministic fast PRNG (Mulberry32) so RANSAC results are 100% repeatable. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Estimates geometric overlap area fraction, raw photometric ZNCC, and vignetting-invariant high-pass ZNCC for `H: i -> j`. */
function measureOverlapAndZncc(
  grayI: GrayFloatImage,
  grayJ: GrayFloatImage,
  featWidthI: number,
  featHeightI: number,
  featWidthJ: number,
  featHeightJ: number,
  hIJ: Homography,
): { readonly overlapFraction: number; readonly zncc: number; readonly hpZncc: number } {
  const { data: dI, width: wI, height: hI } = grayI;
  const { data: dJ, width: wJ, height: hJ } = grayJ;
  const sxI = featWidthI / wI;
  const syI = featHeightI / hI;
  const invSxJ = wJ / featWidthJ;
  const invSyJ = hJ / featHeightJ;
  const stride = Math.max(2, Math.floor(Math.max(wI, hI) / 72));
  const hpStep = 3;
  let totalI = 0;
  let inside = 0;
  let sumI = 0;
  let sumJ = 0;
  let sumII = 0;
  let sumJJ = 0;
  let sumIJ = 0;
  let hpCount = 0;
  let hpII = 0;
  let hpJJ = 0;
  let hpIJ = 0;
  for (let y = 1; y < hI - 1; y += stride) {
    const row = y * wI;
    const fy = y * syI;
    for (let x = 1; x < wI - 1; x += stride) {
      totalI += 1;
      const fx = x * sxI;
      const w = hIJ[6] * fx + hIJ[7] * fy + hIJ[8];
      if (w <= 1e-4) continue;
      const invW = 1 / w;
      const px = (hIJ[0] * fx + hIJ[1] * fy + hIJ[2]) * invW;
      const py = (hIJ[3] * fx + hIJ[4] * fy + hIJ[5]) * invW;
      const u = px * invSxJ;
      const v = py * invSyJ;
      if (u < 1 || v < 1 || u >= wJ - 2 || v >= hJ - 2) continue;
      inside += 1;
      const vi = dI[row + x]!;
      const vj = sampleBilinear(dJ, wJ, hJ, u, v);
      sumI += vi;
      sumJ += vj;
      sumII += vi * vi;
      sumJJ += vj * vj;
      sumIJ += vi * vj;
      // Local high-pass residual is invariant to opposing corner vignetting ramps on plain walls/skies;
      // warp image J's stencil through the local Jacobian of hIJ so both stencils cover the same scene footprint.
      if (x >= hpStep && x < wI - hpStep && y >= hpStep && y < hI - hpStep) {
        const dux = (hIJ[0] - hIJ[6] * px) * invW * sxI * invSxJ * hpStep;
        const dvx = (hIJ[3] - hIJ[6] * py) * invW * sxI * invSyJ * hpStep;
        const duy = (hIJ[1] - hIJ[7] * px) * invW * syI * invSxJ * hpStep;
        const dvy = (hIJ[4] - hIJ[7] * py) * invW * syI * invSyJ * hpStep;
        const maxDu = Math.max(Math.abs(dux), Math.abs(duy));
        const maxDv = Math.max(Math.abs(dvx), Math.abs(dvy));
        if (u - maxDu >= 1 && u + maxDu < wJ - 2 && v - maxDv >= 1 && v + maxDv < hJ - 2) {
          const hi = vi - 0.25 * (dI[row + x - hpStep]! + dI[row + x + hpStep]! + dI[(y - hpStep) * wI + x]! + dI[(y + hpStep) * wI + x]!);
          const hj = vj - 0.25 * (
            sampleBilinear(dJ, wJ, hJ, u - dux, v - dvx)
            + sampleBilinear(dJ, wJ, hJ, u + dux, v + dvx)
            + sampleBilinear(dJ, wJ, hJ, u - duy, v - dvy)
            + sampleBilinear(dJ, wJ, hJ, u + duy, v + dvy)
          );
          hpCount += 1;
          hpII += hi * hi;
          hpJJ += hj * hj;
          hpIJ += hi * hj;
        }
      }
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
    for (let y = 1; y < hJ - 1; y += strideJ) {
      const fy = y * syJ;
      for (let x = 1; x < wJ - 1; x += strideJ) {
        totalJ += 1;
        const fx = x * sxJ;
        const w = hJI[6] * fx + hJI[7] * fy + hJI[8];
        if (w <= 1e-4) continue;
        const u = ((hJI[0] * fx + hJI[1] * fy + hJI[2]) / w) * invSxI;
        const v = ((hJI[3] * fx + hJI[4] * fy + hJI[5]) / w) * invSyI;
        if (u >= 1 && v >= 1 && u < wI - 2 && v < hI - 2) insideJ += 1;
      }
    }
    if (totalJ > 0) fracJ = insideJ / totalJ;
  }
  const overlapFraction = Math.min(fracI, fracJ);
  let zncc = 0;
  if (inside >= 24) {
    const mI = sumI / inside;
    const mJ = sumJ / inside;
    const vI = sumII / inside - mI * mI;
    const vJ = sumJJ / inside - mJ * mJ;
    if (vI > 1e-5 && vJ > 1e-5) zncc = (sumIJ / inside - mI * mJ) / Math.sqrt(vI * vJ);
  }
  let hpZncc = 0;
  if (hpCount >= 24 && hpII > 1e-5 && hpJJ > 1e-5) {
    hpZncc = hpIJ / Math.sqrt(hpII * hpJJ);
  }
  return { overlapFraction, zncc, hpZncc };
}

/** Cosine similarity between two coarse image histograms (for honest failure reporting). */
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

/**
 * Matches features between photo `i` and photo `j` using Lowe's ratio test, RANSAC homography,
 * LM refinement, and geometric + photometric verification.
 */
export function matchFeaturePair(
  idxI: number,
  idxJ: number,
  featI: FeatureSet,
  featJ: FeatureSet,
  grayI: GrayFloatImage,
  grayJ: GrayFloatImage,
): PairwiseMatchResult {
  const kpsI = featI.keypoints;
  const kpsJ = featJ.keypoints;
  const empty: PairwiseMatchResult = {
    i: idxI,
    j: idxJ,
    matched: false,
    hIJ: null,
    inliers: [],
    rejectReason: 'unrelated',
  };
  if (kpsI.length < 8 || kpsJ.length < 8) return empty;

  // Brute-force nearest + second-nearest neighbor in Float32Array(64) with dot-product shortcut:
  // since descriptors are unit L2 norm, ||a - b||^2 = 2 - 2*(a . b), so maximizing dot product minimizes L2^2!
  const nI = kpsI.length;
  const nJ = kpsJ.length;
  const descsJ = new Float32Array(nJ * DESC_LEN);
  for (let b = 0; b < nJ; b += 1) descsJ.set(kpsJ[b]!.desc, b * DESC_LEN);

  interface RankedMatch extends PointMatch {
    readonly ratioSq: number;
  }
  const strictMatches: RankedMatch[] = [];
  const relaxedMatches: RankedMatch[] = [];
  const strictRatioSq = 0.68; // Lowe ratio 0.825
  const relaxedRatioSq = 0.79; // Lowe ratio 0.89 fallback for noisy/20%-overlap scenes

  for (let a = 0; a < nI; a += 1) {
    const da = kpsI[a]!.desc;
    let bestDot = -2;
    let secondDot = -2;
    let bestB = -1;
    for (let b = 0; b < nJ; b += 1) {
      const off = b * DESC_LEN;
      let dot = 0;
      // Unrolled 8-at-a-time for V8 throughput (~3x faster).
      for (let k = 0; k < DESC_LEN; k += 8) {
        dot += da[k]! * descsJ[off + k]!
          + da[k + 1]! * descsJ[off + k + 1]!
          + da[k + 2]! * descsJ[off + k + 2]!
          + da[k + 3]! * descsJ[off + k + 3]!
          + da[k + 4]! * descsJ[off + k + 4]!
          + da[k + 5]! * descsJ[off + k + 5]!
          + da[k + 6]! * descsJ[off + k + 6]!
          + da[k + 7]! * descsJ[off + k + 7]!;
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
    if (ratioSq < strictRatioSq && bestDot > 0.35) {
      strictMatches.push({ x1: kpsI[a]!.x, y1: kpsI[a]!.y, x2: kpsJ[bestB]!.x, y2: kpsJ[bestB]!.y, ratioSq });
    } else if (ratioSq < relaxedRatioSq && bestDot > 0.42) {
      relaxedMatches.push({ x1: kpsI[a]!.x, y1: kpsI[a]!.y, x2: kpsJ[bestB]!.x, y2: kpsJ[bestB]!.y, ratioSq });
    }
  }

  // Sort by Lowe ratio ascending so PROSAC draws high-confidence matches first (crucial for 20% overlaps).
  const tentativeRanked: RankedMatch[] = strictMatches.length >= 60
    ? strictMatches
    : [...strictMatches, ...relaxedMatches];
  tentativeRanked.sort((a, b) => a.ratioSq - b.ratioSq);
  if (tentativeRanked.length > 260) tentativeRanked.length = 260;
  const tentative: PointMatch[] = tentativeRanked;
  if (tentative.length < 8) return empty;

  // PROSAC + RANSAC with adaptive stopping + symmetric transfer error threshold.
  const nT = tentative.length;
  const threshPx = Math.max(3.0, Math.min(5.5, Math.max(featI.width, featI.height) * 0.0042));
  const threshSq = threshPx * threshPx;
  const rng = mulberry32((idxI + 1) * 73856093 ^ (idxJ + 1) * 19349663 ^ nT);
  let maxIters = 1800;
  let bestInlierIdx: number[] = [];
  let bestScore = -1;
  let bestH: Homography | null = null;
  const sampleIdx = [0, 0, 0, 0];

  for (let iter = 0; iter < maxIters; iter += 1) {
    // Progressive PROSAC pool for the first 400 iterations finds low-inlier 20% overlaps rapidly.
    const pool = iter < 400
      ? Math.min(nT, Math.max(12, Math.floor(12 + ((nT - 12) * iter) / 400)))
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

    const samplePts = [tentative[sampleIdx[0]!]!, tentative[sampleIdx[1]!]!, tentative[sampleIdx[2]!]!, tentative[sampleIdx[3]!]!];
    const H = fitHomographyDlt(tentative, sampleIdx);
    if (!H || !isSaneHomography(H, featI.width, featI.height, featJ.width, featJ.height, samplePts)) continue;
    const Hinv = invertHomography(H);
    if (!Hinv) continue;

    let count = 0;
    let mlesacScore = 0;
    for (let k = 0; k < nT; k += 1) {
      const m = tentative[k]!;
      const p2 = applyHomography(H, { x: m.x1, y: m.y1 });
      if (!p2) continue;
      const dx1 = p2.x - m.x2;
      const dy1 = p2.y - m.y2;
      const e1 = dx1 * dx1 + dy1 * dy1;
      if (e1 > threshSq) continue;
      const p1 = applyHomography(Hinv, { x: m.x2, y: m.y2 });
      if (!p1) continue;
      const dx2 = p1.x - m.x1;
      const dy2 = p1.y - m.y1;
      const e2 = dx2 * dx2 + dy2 * dy2;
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
      if (inlierFrac > 0.15) {
        const pGood = Math.pow(inlierFrac, 4);
        const needed = Math.ceil(Math.log(1 - 0.999) / Math.log(Math.max(1e-9, 1 - pGood)));
        if (Number.isFinite(needed) && needed < maxIters) maxIters = Math.max(iter + 30, Math.min(maxIters, needed + 30));
      }
    }
  }

  if (!bestH || bestInlierIdx.length < 8) {
    return { ...empty, rejectReason: strictMatches.length >= 16 ? 'parallax' : 'unrelated' };
  }

  // Refit DLT on all inliers, then run nonlinear LM refinement and re-collect tight inliers.
  let refinedH = fitHomographyDlt(tentative, bestInlierIdx) ?? bestH;
  const initialInliers = bestInlierIdx.map((idx) => tentative[idx]!);
  refinedH = refineHomographyLm(refinedH, initialInliers);
  if (!isSaneHomography(refinedH, featI.width, featI.height, featJ.width, featJ.height, initialInliers)) {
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

  // Count how many tentative matches fall inside the projected overlap region (Brown & Lowe probabilistic test).
  let overlapTentative = 0;
  for (const m of tentative) {
    const p2 = applyHomography(refinedH, { x: m.x1, y: m.y1 });
    if (p2 && p2.x >= 0 && p2.y >= 0 && p2.x < featJ.width && p2.y < featJ.height) {
      overlapTentative += 1;
    }
  }

  const { overlapFraction, zncc, hpZncc } = measureOverlapAndZncc(
    grayI,
    grayJ,
    featI.width,
    featI.height,
    featJ.width,
    featJ.height,
    refinedH,
  );
  const nIn = finalInliers.length;
  const probMin = Math.max(9, 5.5 + 0.18 * overlapTentative);
  const effectiveZncc = Math.max(zncc, hpZncc);

  // A person is told to overlap by a fifth; an eighth still joins well.
  if (overlapFraction < 0.12) return { ...empty, rejectReason: nIn >= 8 && effectiveZncc > 0.25 ? 'too-little-overlap' : 'unrelated' };

  // Reject strong parallax or bogus matches (low photometric correlation + weak inlier consistency).
  const geomValid = nIn >= probMin && medianErrorPx <= threshPx * 0.85;
  const photoValid = effectiveZncc >= 0.35 || (effectiveZncc >= 0.18 && nIn >= Math.max(18, probMin * 1.4));
  const matched = geomValid && photoValid;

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
    rejectReason,
  };
}

function makeSmoothGradPlane(gray: GrayFloatImage, maxEdge: number, smoothPasses: number, normF: number) {
  const s = Math.min(1, maxEdge / Math.max(gray.width, gray.height));
  const w = Math.max(24, Math.round(gray.width * s)), h = Math.max(24, Math.round(gray.height * s));
  const small = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sRow = Math.min(gray.height - 1, Math.floor(((y + 0.5) * gray.height) / h)) * gray.width;
    for (let x = 0; x < w; x += 1) small[y * w + x] = gray.data[sRow + Math.min(gray.width - 1, Math.floor(((x + 0.5) * gray.width) / w))]!;
  }
  let cur: GrayFloatImage = { data: small, width: w, height: h };
  for (let p = 0; p < smoothPasses; p += 1) cur = blur5(cur);
  const d = cur.data, gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    const r = y * w;
    for (let x = 1; x < w - 1; x += 1) { gx[r + x] = (d[r + x + 1]! - d[r + x - 1]!) * 0.5; gy[r + x] = (d[r + w + x]! - d[r - w + x]!) * 0.5; }
  }
  return { w, h, gx, gy, f: normF * Math.max(w, h), cx: w * 0.5, cy: h * 0.5 };
}

function rotYPR(yaw: number, pitch: number, roll: number): Homography {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  return [cy * cr + sy * sp * sr, -cy * sr + sy * sp * cr, sy * cp, cp * sr, cp * cr, -sp, -sy * cr + cy * sp * sr, sy * sr + cy * sp * cr, cy * cp];
}

/**
 * Coarse-to-fine direct 3-DOF (yaw, pitch, roll) signed-gradient fallback matcher for low-texture or shallow-DOF
 * end shots that lacked enough Harris corners. Only invoked for shots disconnected after pass 1; strict signed-gradient
 * correlation (`>= 0.54`) rejects unrelated stranger photos while recovering smooth-wall / bokeh overlaps.
 */
export function matchPairDenseFallback(
  idxI: number,
  idxJ: number,
  featI: FeatureSet,
  featJ: FeatureSet,
  grayI: GrayFloatImage,
  grayJ: GrayFloatImage,
  normFI: number,
  normFJ: number,
): PairwiseMatchResult {
  const empty: PairwiseMatchResult = { i: idxI, j: idxJ, matched: false, hIJ: null, inliers: [], rejectReason: 'unrelated' };
  type GPlane = ReturnType<typeof makeSmoothGradPlane>;
  const pI88 = makeSmoothGradPlane(grayI, 88, 2, normFI), pJ88 = makeSmoothGradPlane(grayJ, 88, 2, normFJ);
  const pI220 = makeSmoothGradPlane(grayI, 220, 1, normFI), pJ220 = makeSmoothGradPlane(grayJ, 220, 1, normFJ);

  const proj = (R: Homography, dx: number, dy: number, pJ: GPlane, pad: number): readonly [number, number] | null => {
    const qz = R[6] * dx + R[7] * dy + R[8];
    if (qz <= 0.15) return null;
    const u = ((R[0] * dx + R[1] * dy + R[2]) / qz) * pJ.f + pJ.cx;
    const v = ((R[3] * dx + R[4] * dy + R[5]) / qz) * pJ.f + pJ.cy;
    return u >= pad && v >= pad && u < pJ.w - pad - 1 && v < pJ.h - pad - 1 ? [u, v] : null;
  };

  const evalR = (pI: GPlane, pJ: GPlane, yaw: number, pitch: number, roll: number, step: number) => {
    const R = rotYPR(yaw, pitch, roll);
    let n = 0, total = 0, ab = 0, aa = 0, bb = 0, sAx = 0, sAy = 0, sBx = 0, sBy = 0;
    for (let y = 2; y < pI.h - 2; y += step) {
      const dy = (y - pI.cy) / pI.f, row = y * pI.w;
      for (let x = 2; x < pI.w - 2; x += step) {
        total += 1;
        const uv = proj(R, (x - pI.cx) / pI.f, dy, pJ, 2);
        if (!uv) continue;
        const ax = pI.gx[row + x]!, ay = pI.gy[row + x]!;
        const bx = sampleBilinear(pJ.gx, pJ.w, pJ.h, uv[0], uv[1]), by = sampleBilinear(pJ.gy, pJ.w, pJ.h, uv[0], uv[1]);
        n += 1; sAx += ax; sAy += ay; sBx += bx; sBy += by;
        ab += ax * bx + ay * by; aa += ax * ax + ay * ay; bb += bx * bx + by * by;
      }
    }
    const ov = n / Math.max(1, total);
    if (ov < 0.15 || ov > 0.65 || n < 60) return { ncc: -1, ov };
    // Zero-mean gradient correlation cancels opposing radial-vignetting slopes across smooth walls and skies.
    const invN = 1 / n;
    const cAB = ab - (sAx * sBx + sAy * sBy) * invN;
    const cAA = aa - (sAx * sAx + sAy * sAy) * invN;
    const cBB = bb - (sBx * sBx + sBy * sBy) * invN;
    return cAA < 1e-6 || cBB < 1e-6 ? { ncc: -1, ov } : { ncc: cAB / Math.sqrt(cAA * cBB), ov };
  };

  const hfovI = 2 * Math.atan(pI88.cx / pI88.f), vfovI = 2 * Math.atan(pI88.cy / pI88.f);
  const starts: { yaw: number; pitch: number; roll: number; ncc: number; ov: number }[] = [];
  for (const sign of [-1, 1]) {
    for (const vertical of [false, true]) {
      const fov = vertical ? vfovI : hfovI;
      for (let frac = vertical ? 0.48 : 0.40; frac <= (vertical ? 0.82 : 0.86); frac += vertical ? 0.08 : 0.04) {
        for (const off of [-0.07, 0, 0.07]) {
          const yaw = vertical ? off : sign * fov * frac, pitch = vertical ? sign * fov * frac : off;
          const r = evalR(pI88, pJ88, yaw, pitch, 0, 2);
          if (r.ncc > 0.25) starts.push({ yaw, pitch, roll: 0, ncc: r.ncc, ov: r.ov });
        }
      }
    }
  }
  starts.sort((a, b) => b.ncc - a.ncc);
  if (starts.length === 0) return empty;

  const refine = (pI: GPlane, pJ: GPlane, st: { yaw: number; pitch: number; roll: number }, step: number, d0: number) => {
    const p = [st.yaw, st.pitch, st.roll];
    let best = evalR(pI, pJ, p[0]!, p[1]!, p[2]!, step);
    for (let d = d0; d >= 0.0005; d *= 0.5) {
      for (let k = 0; k < 3; k += 1) {
        for (const sgn of [-1, 1]) {
          const prev = p[k]!;
          const next = k === 2 ? Math.max(-0.18, Math.min(0.18, prev + sgn * d * 0.7)) : prev + sgn * d;
          p[k] = next;
          const ev = evalR(pI, pJ, p[0]!, p[1]!, p[2]!, step);
          if (ev.ncc > best.ncc) { best = ev; break; }
          p[k] = prev;
        }
      }
    }
    return { yaw: p[0]!, pitch: p[1]!, roll: p[2]!, ncc: best.ncc, ov: best.ov };
  };

  const picked: typeof starts = [];
  for (const s of starts) {
    if (picked.every((p) => Math.hypot(p.yaw - s.yaw, p.pitch - s.pitch) > 0.12)) picked.push(s);
    if (picked.length >= 3) break;
  }
  const refined = picked.map((s) => refine(pI220, pJ220, refine(pI88, pJ88, s, 1, 0.04), 2, 0.008)).sort((a, b) => b.ncc - a.ncc);
  const bestPre = refined[0] ?? { yaw: 0, pitch: 0, roll: 0, ncc: -1, ov: 0 };
  const far = (r: { yaw: number; pitch: number }, d: number) => Math.hypot(r.yaw - bestPre.yaw, r.pitch - bestPre.pitch) >= d;
  const secondNcc = refined.find((r, k) => k > 0 && far(r, 0.08))?.ncc ?? starts.find((s) => far(s, 0.12))?.ncc ?? -1;
  const peakMargin = bestPre.ncc - Math.max(0, secondNcc);
  const best = bestPre.ncc >= 0.45 ? refine(pI220, pJ220, bestPre, 1, 0.002) : bestPre;
  if (best.ncc < 0.54 || best.ov < 0.15 || best.ov > 0.65) return empty;

  const fI = normFI * Math.max(featI.width, featI.height);
  const fJ = normFJ * Math.max(featJ.width, featJ.height);
  const rawH = multiply3x3(
    [fJ, 0, featJ.width * 0.5, 0, fJ, featJ.height * 0.5, 0, 0, 1],
    multiply3x3(rotYPR(best.yaw, best.pitch, best.roll), [1 / fI, 0, -(featI.width * 0.5) / fI, 0, 1 / fI, -(featI.height * 0.5) / fI, 0, 0, 1]),
  );
  const sc = Math.abs(rawH[8]) > 1e-10 ? 1 / rawH[8] : 1;
  const hIJ = rawH.map((v) => v * sc) as unknown as Homography;
  if (!isSaneHomography(hIJ, featI.width, featI.height, featJ.width, featJ.height)) return empty;

  const { overlapFraction, zncc, hpZncc } = measureOverlapAndZncc(grayI, grayJ, featI.width, featI.height, featJ.width, featJ.height, hIJ);
  const effZ = Math.max(zncc, hpZncc);
  const distinctPeak = bestPre.ncc >= 0.63 && peakMargin >= 0.14 && hpZncc >= 0.28 && histogramSimilarity(featI.hist, featJ.hist) >= 0.58;
  // Require real high-pass agreement (`hpZncc >= 0.22`) so vertically-shaded blank walls cannot falsely match non-adjacent shots via raw `zncc`.
  if (overlapFraction < 0.14 || hpZncc < 0.22 || (effZ < 0.45 && !distinctPeak)) return empty;

  const inliers: PointMatch[] = [];
  for (let gy = 0; gy < 8; gy += 1) {
    const y1 = ((gy + 0.5) / 8) * featI.height;
    for (let gx = 0; gx < 10; gx += 1) {
      const x1 = ((gx + 0.5) / 10) * featI.width;
      const p2 = applyHomography(hIJ, { x: x1, y: y1 });
      if (p2 && p2.x >= 4 && p2.y >= 4 && p2.x < featJ.width - 4 && p2.y < featJ.height - 4) inliers.push({ x1, y1, x2: p2.x, y2: p2.y });
    }
  }
  return inliers.length < 16 ? empty : { i: idxI, j: idxJ, matched: true, hIJ, inliers, fallbackScore: best.ncc + hpZncc, rejectReason: 'none' };
}
