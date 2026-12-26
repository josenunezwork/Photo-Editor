/**
 * Take People Away — multi-shot moving-object / crowd removal from 3 to 8 aligned photos.
 *
 * Uses robust per-channel exposure equalization, a coarse motion-silhouette gate, and full-res
 * vector consensus clustering (never per-channel median, avoiding color fringing and ghosts).
 * Where all shots differ at a pixel, picks the most likely shot using medoid + neighbor-boundary
 * continuity and reports the plain-language location(s) of those contested areas.
 *
 * Pure, deterministic, zero DOM/React dependencies; dynamically imported / run in worker.
 */

import { MergeInputError } from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

export const TAKE_PEOPLE_AWAY_MIN_INPUTS = 3;
export const TAKE_PEOPLE_AWAY_MAX_INPUTS = 8;

export interface ContestedRegion {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Fraction of total image pixels covered by this contested region. */
  readonly fraction: number;
  /** Plain human location phrase, e.g. "center", "bottom left". */
  readonly place: string;
}

export interface RemoveMovingResult {
  readonly image: RgbaImage;
  /** Total fraction of image pixels where no two shots agreed. */
  readonly contestedFraction: number;
  /** Significant contiguous areas where every shot differed (sorted largest first). */
  readonly contestedRegions: readonly ContestedRegion[];
  /** Human-readable notice when significant areas differed in every shot, else null. */
  readonly notice: string | null;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
}

function assertRemoveMovingInputs(images: readonly RgbaImage[]): void {
  if (images.length < TAKE_PEOPLE_AWAY_MIN_INPUTS || images.length > TAKE_PEOPLE_AWAY_MAX_INPUTS) {
    throw new MergeInputError(
      `Take People Away needs ${TAKE_PEOPLE_AWAY_MIN_INPUTS} to ${TAKE_PEOPLE_AWAY_MAX_INPUTS} images (got ${images.length}).`,
    );
  }
  const { width, height } = images[0]!;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new MergeInputError('Images must have positive integer dimensions.');
  }
  const expected = width * height * 4;
  for (let k = 0; k < images.length; k += 1) {
    const img = images[k]!;
    if (img.width !== width || img.height !== height || img.data.length !== expected) {
      throw new MergeInputError('All images must share the same dimensions.');
    }
  }
}

/** Builds per-shot, per-channel 256-entry exposure equalization LUTs mapping shot `k` to shot `0`'s tone. */
export function buildExposureEqualizationLuts(images: readonly RgbaImage[]): {
  readonly luts: readonly (readonly [Uint8Array, Uint8Array, Uint8Array])[];
  readonly noiseSigma: number;
} {
  const count = images.length;
  const ref = images[0]!;
  const pixelCount = ref.width * ref.height;
  const stride = Math.max(1, Math.floor(pixelCount / 6000));
  const identity = Uint8Array.from({ length: 256 }, (_, v) => v);
  const luts: [Uint8Array, Uint8Array, Uint8Array][] = [[identity, identity, identity]];

  const diffsForNoise: number[] = [];

  for (let k = 1; k < count; k += 1) {
    const src = images[k]!;
    const channelLuts: [Uint8Array, Uint8Array, Uint8Array] = [
      new Uint8Array(256),
      new Uint8Array(256),
      new Uint8Array(256),
    ];

    for (let c = 0; c < 3; c += 1) {
      const ratios: number[] = [];
      const offsets: number[] = [];
      for (let i = 0; i < pixelCount; i += stride) {
        const p = i * 4;
        if (ref.data[p + 3]! < 200 || src.data[p + 3]! < 200) continue;
        const vr = ref.data[p + c]!;
        const vs = src.data[p + c]!;
        if (vr < 16 || vr > 239 || vs < 16 || vs > 239) continue;
        ratios.push(vr / vs);
        offsets.push(vr - vs);
      }

      if (ratios.length < 32) {
        channelLuts[c]!.set(identity);
        continue;
      }

      ratios.sort((a, b) => a - b);
      offsets.sort((a, b) => a - b);
      const medRatio = ratios[ratios.length >> 1]!;
      const medOffset = offsets[offsets.length >> 1]!;
      // Use a bounded blend of gain and offset so auto-exposure and white-balance drift normalize cleanly
      // without amplifying sensor noise or inventing wild shifts when most of the scene changed.
      const gain = Math.max(0.75, Math.min(1.35, medRatio));
      // Check whether simple gain matches better than pure offset on the IQR.
      let errGain = 0;
      let errOffset = 0;
      const lo = ratios.length >> 2;
      const hi = (ratios.length * 3) >> 2;
      for (let idx = lo; idx < hi; idx += 1) {
        errGain += Math.abs(ratios[idx]! - gain) * 128;
        errOffset += Math.abs(offsets[idx]! - medOffset);
      }
      const lut = channelLuts[c]!;
      if (errGain <= errOffset) {
        // Compute residual median bias after gain.
        const biasSamples: number[] = [];
        for (let i = 0; i < pixelCount; i += stride) {
          const p = i * 4;
          if (ref.data[p + 3]! < 200 || src.data[p + 3]! < 200) continue;
          const vr = ref.data[p + c]!;
          const vs = src.data[p + c]!;
          if (vr < 16 || vr > 239 || vs < 16 || vs > 239) continue;
          biasSamples.push(vr - vs * gain);
        }
        biasSamples.sort((a, b) => a - b);
        const bias = biasSamples.length > 0
          ? Math.max(-24, Math.min(24, biasSamples[biasSamples.length >> 1]!))
          : 0;
        for (let v = 0; v < 256; v += 1) lut[v] = clampByte(v * gain + bias);
      } else {
        const clampedOff = Math.max(-36, Math.min(36, medOffset));
        for (let v = 0; v < 256; v += 1) lut[v] = clampByte(v + clampedOff);
      }
    }
    luts.push(channelLuts);
  }

  // Estimate per-pixel noise floor from the minimum pairwise difference at sampled pixels
  // (using the minimum across pairs rejects moving objects automatically).
  for (let i = 0; i < pixelCount; i += stride) {
    const p = i * 4;
    let bestPair = 255;
    for (let a = 0; a < count; a += 1) {
      if (images[a]!.data[p + 3]! < 200) continue;
      const la = luts[a]!;
      const ra = la[0][images[a]!.data[p]!]!;
      const ga = la[1][images[a]!.data[p + 1]!]!;
      const ba = la[2][images[a]!.data[p + 2]!]!;
      for (let b = a + 1; b < count; b += 1) {
        if (images[b]!.data[p + 3]! < 200) continue;
        const lb = luts[b]!;
        const d = Math.max(
          Math.abs(ra - lb[0][images[b]!.data[p]!]!),
          Math.abs(ga - lb[1][images[b]!.data[p + 1]!]!),
          Math.abs(ba - lb[2][images[b]!.data[p + 2]!]!),
        );
        if (d < bestPair) bestPair = d;
      }
    }
    if (bestPair < 255) diffsForNoise.push(bestPair);
  }

  let noiseSigma = 6;
  if (diffsForNoise.length >= 16) {
    diffsForNoise.sort((a, b) => a - b);
    const mad = diffsForNoise[diffsForNoise.length >> 1]!;
    noiseSigma = Math.max(2, Math.min(40, mad / (0.6745 * Math.SQRT2)));
  }

  return { luts, noiseSigma };
}

/** Downsamples each exposure-equalized shot to a small grid (~1/8 scale) and flags per-shot moving silhouettes. */
function buildCoarseMotionOutliers(
  images: readonly RgbaImage[],
  luts: readonly (readonly [Uint8Array, Uint8Array, Uint8Array])[],
  threshold: number,
): { readonly cw: number; readonly ch: number; readonly scale: number; readonly outlier: readonly Uint8Array[] } | null {
  const { width, height } = images[0]!;
  if (Math.min(width, height) < 48) return null;

  const scale = Math.max(2, Math.min(8, Math.floor(Math.max(width, height) / 480) || 2));
  const cw = Math.max(8, Math.ceil(width / scale));
  const ch = Math.max(8, Math.ceil(height / scale));
  const count = images.length;
  const cells = cw * ch;

  // Box-average RGB per coarse cell for each shot.
  const coarseRgb: Uint8Array[] = [];
  const coarseAlpha: Uint8Array[] = [];
  for (let k = 0; k < count; k += 1) {
    const rgb = new Uint8Array(cells * 3);
    const alp = new Uint8Array(cells);
    const src = images[k]!.data;
    const lut = luts[k]!;
    const step = Math.max(1, scale >> 1);
    for (let cy = 0; cy < ch; cy += 1) {
      const y0 = cy * scale;
      const y1 = Math.min(height, y0 + scale);
      for (let cx = 0; cx < cw; cx += 1) {
        const x0 = cx * scale;
        const x1 = Math.min(width, x0 + scale);
        let sr = 0; let sg = 0; let sb = 0; let n = 0;
        for (let y = y0; y < y1; y += step) {
          const row = y * width;
          for (let x = x0; x < x1; x += step) {
            const p = (row + x) * 4;
            if (src[p + 3]! < 128) continue;
            sr += lut[0][src[p]!]!;
            sg += lut[1][src[p + 1]!]!;
            sb += lut[2][src[p + 2]!]!;
            n += 1;
          }
        }
        const ci = cy * cw + cx;
        if (n > 0) {
          rgb[ci * 3] = (sr / n + 0.5) | 0;
          rgb[ci * 3 + 1] = (sg / n + 0.5) | 0;
          rgb[ci * 3 + 2] = (sb / n + 0.5) | 0;
          alp[ci] = 1;
        }
      }
    }
    coarseRgb.push(rgb);
    coarseAlpha.push(alp);
  }

  // Flag shot `k` as an outlier at coarse cell `ci` when a clear consensus cluster exists without `k`.
  const coarseT = Math.max(12, Math.round(threshold * 0.72));
  const rawOutlier = Array.from({ length: count }, () => new Uint8Array(cells));
  const agreeCount = new Uint8Array(count);

  for (let ci = 0; ci < cells; ci += 1) {
    let bestCount = 0;
    let bestAnchor = -1;
    for (let a = 0; a < count; a += 1) {
      if (coarseAlpha[a]![ci] === 0) { agreeCount[a] = 0; continue; }
      const ra = coarseRgb[a]![ci * 3]!;
      const ga = coarseRgb[a]![ci * 3 + 1]!;
      const ba = coarseRgb[a]![ci * 3 + 2]!;
      let cnt = 0;
      for (let b = 0; b < count; b += 1) {
        if (coarseAlpha[b]![ci] === 0) continue;
        const d = Math.max(
          Math.abs(ra - coarseRgb[b]![ci * 3]!),
          Math.abs(ga - coarseRgb[b]![ci * 3 + 1]!),
          Math.abs(ba - coarseRgb[b]![ci * 3 + 2]!),
        );
        if (d <= coarseT) cnt += 1;
      }
      agreeCount[a] = cnt;
      if (cnt > bestCount) { bestCount = cnt; bestAnchor = a; }
    }
    if (bestCount < 2 || bestAnchor < 0) continue;
    const ra = coarseRgb[bestAnchor]![ci * 3]!;
    const ga = coarseRgb[bestAnchor]![ci * 3 + 1]!;
    const ba = coarseRgb[bestAnchor]![ci * 3 + 2]!;
    for (let k = 0; k < count; k += 1) {
      if (coarseAlpha[k]![ci] === 0) continue;
      const d = Math.max(
        Math.abs(ra - coarseRgb[k]![ci * 3]!),
        Math.abs(ga - coarseRgb[k]![ci * 3 + 1]!),
        Math.abs(ba - coarseRgb[k]![ci * 3 + 2]!),
      );
      if (d > coarseT) rawOutlier[k]![ci] = 1;
    }
  }

  // Dilate each outlier mask by 1 coarse cell so faint person shadows / coat edges get cleanly rejected too.
  const outlier = rawOutlier.map((src) => {
    const dst = new Uint8Array(cells);
    for (let y = 0; y < ch; y += 1) {
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y + 1 < ch ? y + 1 : ch - 1;
      for (let x = 0; x < cw; x += 1) {
        const x0 = x > 0 ? x - 1 : 0;
        const x1 = x + 1 < cw ? x + 1 : cw - 1;
        let hit = 0;
        for (let yy = y0; yy <= y1 && !hit; yy += 1) {
          const row = yy * cw;
          for (let xx = x0; xx <= x1; xx += 1) {
            if (src[row + xx]) { hit = 1; break; }
          }
        }
        dst[y * cw + x] = hit;
      }
    }
    return dst;
  });

  return { cw, ch, scale, outlier };
}

function describeLocation(cxNorm: number, cyNorm: number): string {
  const v = cyNorm < 0.34 ? 'top' : cyNorm > 0.66 ? 'bottom' : 'middle';
  const h = cxNorm < 0.34 ? 'left' : cxNorm > 0.66 ? 'right' : 'center';
  if (v === 'middle' && h === 'center') return 'the center';
  if (v === 'middle') return `the ${h}`;
  if (h === 'center') return `the ${v}`;
  return `the ${v} ${h}`;
}

/** Finds connected contiguous regions in the coarse contested map and turns them into plain human places. */
function summarizeContestedRegions(
  contestedCounts: Uint32Array,
  gridW: number,
  gridH: number,
  cellSize: number,
  imgW: number,
  imgH: number,
): { readonly regions: readonly ContestedRegion[]; readonly notice: string | null } {
  const totalPixels = imgW * imgH;
  const cellMinPixels = Math.max(3, Math.floor(cellSize * cellSize * 0.28));
  const active = new Uint8Array(gridW * gridH);
  for (let i = 0; i < active.length; i += 1) {
    if (contestedCounts[i]! >= cellMinPixels) active[i] = 1;
  }

  const visited = new Uint8Array(gridW * gridH);
  const queue = new Int32Array(gridW * gridH);
  const regions: ContestedRegion[] = [];

  for (let start = 0; start < active.length; start += 1) {
    if (!active[start] || visited[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    let minX = gridW; let maxX = 0;
    let minY = gridH; let maxY = 0;
    let pixSum = 0;
    while (head < tail) {
      const idx = queue[head++]!;
      const gx = idx % gridW;
      const gy = (idx / gridW) | 0;
      if (gx < minX) minX = gx;
      if (gx > maxX) maxX = gx;
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
      pixSum += contestedCounts[idx]!;
      const neighbors = [
        gx > 0 ? idx - 1 : -1,
        gx + 1 < gridW ? idx + 1 : -1,
        gy > 0 ? idx - gridW : -1,
        gy + 1 < gridH ? idx + gridW : -1,
      ];
      for (const n of neighbors) {
        if (n >= 0 && active[n] && !visited[n]) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    const frac = pixSum / Math.max(1, totalPixels);
    // Ignore isolated 1-2 pixel specks; report real moving regions (>= 0.04% of frame and >= 24 px).
    if (pixSum < 24 || frac < 0.0004) continue;
    const x = Math.min(imgW - 1, minX * cellSize);
    const y = Math.min(imgH - 1, minY * cellSize);
    const x2 = Math.min(imgW, (maxX + 1) * cellSize);
    const y2 = Math.min(imgH, (maxY + 1) * cellSize);
    const cxNorm = (x + x2) * 0.5 / imgW;
    const cyNorm = (y + y2) * 0.5 / imgH;
    regions.push({
      x,
      y,
      width: Math.max(1, x2 - x),
      height: Math.max(1, y2 - y),
      fraction: frac,
      place: describeLocation(cxNorm, cyNorm),
    });
  }

  regions.sort((a, b) => b.fraction - a.fraction);
  if (regions.length === 0) {
    return { regions: [], notice: null };
  }

  const uniquePlaces: string[] = [];
  for (const r of regions) {
    if (!uniquePlaces.includes(r.place)) uniquePlaces.push(r.place);
    if (uniquePlaces.length >= 3) break;
  }

  const where = uniquePlaces.length === 1
    ? `near ${uniquePlaces[0]}`
    : uniquePlaces.length === 2
      ? `near ${uniquePlaces[0]} and ${uniquePlaces[1]}`
      : `near ${uniquePlaces[0]}, ${uniquePlaces[1]}, and ${uniquePlaces[2]}`;

  return {
    regions,
    notice: `All shots differed ${where}; chose the most likely look there.`,
  };
}

/**
 * Combines 3–8 aligned shots into one clean frame with moving people and objects removed.
 * Returns the merged image plus any areas where every single shot differed.
 */
export function removeMovingObjects(images: readonly RgbaImage[]): RemoveMovingResult {
  assertRemoveMovingInputs(images);

  const count = images.length;
  const { width, height } = images[0]!;
  const pixelCount = width * height;
  const out = new Uint8ClampedArray(pixelCount * 4);

  const { luts, noiseSigma } = buildExposureEqualizationLuts(images);
  const threshold = Math.max(18, Math.min(38, Math.round(noiseSigma * 4.5 + 8)));
  const invTwoSigmaSq = 1 / (2 * threshold * threshold);
  const weightLut = new Float32Array(256);
  for (let d = 0; d < 256; d += 1) {
    weightLut[d] = Math.exp(-(d * d) * invTwoSigmaSq);
  }

  const coarse = buildCoarseMotionOutliers(images, luts, threshold);

  // Compact coarse grid to record contested regions without holding a 24 MB mask.
  const cCell = Math.max(4, Math.min(32, Math.ceil(Math.max(width, height) / 160)));
  const cGridW = Math.max(1, Math.ceil(width / cCell));
  const cGridH = Math.max(1, Math.ceil(height / cCell));
  const contestedCounts = new Uint32Array(cGridW * cGridH);
  let totalContestedPixels = 0;

  const datas = images.map((img) => img.data);
  const rs = new Uint8Array(count);
  const gs = new Uint8Array(count);
  const bs = new Uint8Array(count);
  const as = new Uint8Array(count);
  const validIdx = new Uint8Array(count);
  const isOutlier = new Uint8Array(count);

  let prevResolved = false;
  let prevR = 0;
  let prevG = 0;
  let prevB = 0;

  for (let y = 0; y < height; y += 1) {
    prevResolved = false;
    const coarseRow = coarse ? Math.min(coarse.ch - 1, (y / coarse.scale) | 0) * coarse.cw : 0;
    const cGridRow = Math.min(cGridH - 1, (y / cCell) | 0) * cGridW;
    const rowOff = y * width;

    for (let x = 0; x < width; x += 1) {
      const p = (rowOff + x) * 4;
      const coarseIdx = coarse ? coarseRow + Math.min(coarse.cw - 1, (x / coarse.scale) | 0) : 0;

      let nValid = 0;
      let nNonOutlier = 0;
      for (let k = 0; k < count; k += 1) {
        const d = datas[k]!;
        const a = d[p + 3]!;
        as[k] = a;
        if (a === 0) continue;
        const lut = luts[k]!;
        rs[k] = lut[0][d[p]!]!;
        gs[k] = lut[1][d[p + 1]!]!;
        bs[k] = lut[2][d[p + 2]!]!;
        const outFlag = coarse ? coarse.outlier[k]![coarseIdx]! : 0;
        isOutlier[k] = outFlag;
        if (!outFlag) nNonOutlier += 1;
        validIdx[nValid++] = k;
      }

      if (nValid === 0) {
        prevResolved = false;
        continue;
      }
      if (nValid === 1) {
        const k = validIdx[0]!;
        out[p] = rs[k]!;
        out[p + 1] = gs[k]!;
        out[p + 2] = bs[k]!;
        out[p + 3] = as[k]!;
        prevR = rs[k]!; prevG = gs[k]!; prevB = bs[k]!;
        prevResolved = true;
        continue;
      }

      // Find the largest agreeing color cluster, strongly favoring shots not flagged by the coarse motion silhouette.
      const useCoarseFilter = nNonOutlier >= 2;
      let bestAnchor = validIdx[0]!;
      let bestCount = 0;
      let bestScore = -1;

      for (let ai = 0; ai < nValid; ai += 1) {
        const a = validIdx[ai]!;
        if (useCoarseFilter && isOutlier[a]) continue;
        const ra = rs[a]!;
        const ga = gs[a]!;
        const ba = bs[a]!;
        let cnt = 0;
        let score = 0;
        for (let bi = 0; bi < nValid; bi += 1) {
          const b = validIdx[bi]!;
          if (useCoarseFilter && isOutlier[b]) continue;
          const dist = Math.max(
            Math.abs(ra - rs[b]!),
            Math.abs(ga - gs[b]!),
            Math.abs(ba - bs[b]!),
          );
          if (dist <= threshold) {
            cnt += 1;
            score += weightLut[dist]!;
          }
        }
        if (cnt > bestCount || (cnt === bestCount && score > bestScore)) {
          bestCount = cnt;
          bestScore = score;
          bestAnchor = a;
        }
      }

      if (bestCount >= 2) {
        // Clear consensus: average ONLY shots agreeing with `bestAnchor` (moving shots get weight 0!).
        const ra = rs[bestAnchor]!;
        const ga = gs[bestAnchor]!;
        const ba = bs[bestAnchor]!;
        let sr = 0; let sg = 0; let sb = 0; let sa = 0; let sw = 0;
        for (let bi = 0; bi < nValid; bi += 1) {
          const b = validIdx[bi]!;
          if (useCoarseFilter && isOutlier[b]) continue;
          const dist = Math.max(
            Math.abs(ra - rs[b]!),
            Math.abs(ga - gs[b]!),
            Math.abs(ba - bs[b]!),
          );
          if (dist <= threshold) {
            const w = weightLut[dist]!;
            sr += rs[b]! * w;
            sg += gs[b]! * w;
            sb += bs[b]! * w;
            sa += as[b]! * w;
            sw += w;
          }
        }
        const inv = 1 / sw;
        const rr = (sr * inv + 0.5) | 0;
        const gg = (sg * inv + 0.5) | 0;
        const bb = (sb * inv + 0.5) | 0;
        out[p] = rr;
        out[p + 1] = gg;
        out[p + 2] = bb;
        out[p + 3] = (sa * inv + 0.5) | 0;
        prevR = rr; prevG = gg; prevB = bb;
        prevResolved = true;
      } else {
        // All shots differ at this pixel! Pick the most likely shot (vector medoid biased gently
        // toward neighboring resolved static color to prevent patchwork seams). Only count as a
        // contested spot where 3+ shots actually overlap and the gap exceeds local sub-pixel edge
        // interpolation error, so alignment borders and sharp static edges never emit false warnings.
        if (nValid >= TAKE_PEOPLE_AWAY_MIN_INPUTS) {
          const refD = datas[validIdx[0]!]!;
          const refLut = luts[validIdx[0]!]!;
          let minPair = 255;
          for (let ai = 0; ai < nValid; ai += 1) {
            const a = validIdx[ai]!;
            for (let bi = ai + 1; bi < nValid; bi += 1) {
              const b = validIdx[bi]!;
              const d = Math.max(
                Math.abs(rs[a]! - rs[b]!),
                Math.abs(gs[a]! - gs[b]!),
                Math.abs(bs[a]! - bs[b]!),
              );
              if (d < minPair) minPair = d;
            }
          }
          let localGrad = 0;
          if (x > 0 && x + 1 < width && y > 0 && y + 1 < height) {
            const pL = p - 4;
            const pR = p + 4;
            const pU = p - width * 4;
            const pDn = p + width * 4;
            const gx = Math.max(
              Math.abs(refLut[0][refD[pR]!]! - refLut[0][refD[pL]!]!),
              Math.abs(refLut[1][refD[pR + 1]!]! - refLut[1][refD[pL + 1]!]!),
              Math.abs(refLut[2][refD[pR + 2]!]! - refLut[2][refD[pL + 2]!]!),
            );
            const gy = Math.max(
              Math.abs(refLut[0][refD[pDn]!]! - refLut[0][refD[pU]!]!),
              Math.abs(refLut[1][refD[pDn + 1]!]! - refLut[1][refD[pU + 1]!]!),
              Math.abs(refLut[2][refD[pDn + 2]!]! - refLut[2][refD[pU + 2]!]!),
            );
            localGrad = gx > gy ? gx : gy;
          }
          if (minPair > threshold + Math.min(48, (localGrad * 0.45) | 0)) {
            totalContestedPixels += 1;
            const cgIdx = cGridRow + Math.min(cGridW - 1, (x / cCell) | 0);
            contestedCounts[cgIdx] = contestedCounts[cgIdx]! + 1;
          }
        }

        let chosen = validIdx[0]!;
        let bestCost = Infinity;
        for (let ai = 0; ai < nValid; ai += 1) {
          const a = validIdx[ai]!;
          const ra = rs[a]!;
          const ga = gs[a]!;
          const ba = bs[a]!;
          let cost = 0;
          for (let bi = 0; bi < nValid; bi += 1) {
            if (bi === ai) continue;
            const b = validIdx[bi]!;
            cost += Math.abs(ra - rs[b]!) + Math.abs(ga - gs[b]!) + Math.abs(ba - bs[b]!);
          }
          if (prevResolved) {
            const dPrev = Math.abs(ra - prevR) + Math.abs(ga - prevG) + Math.abs(ba - prevB);
            cost += dPrev * (nValid * 0.45);
          }
          if (cost < bestCost) {
            bestCost = cost;
            chosen = a;
          }
        }
        out[p] = rs[chosen]!;
        out[p + 1] = gs[chosen]!;
        out[p + 2] = bs[chosen]!;
        out[p + 3] = as[chosen]!;
        prevR = rs[chosen]!; prevG = gs[chosen]!; prevB = bs[chosen]!;
        prevResolved = true;
      }
    }
  }

  const { regions, notice } = summarizeContestedRegions(
    contestedCounts, cGridW, cGridH, cCell, width, height,
  );

  return {
    image: { width, height, data: out },
    contestedFraction: totalContestedPixels / Math.max(1, pixelCount),
    contestedRegions: regions,
    notice,
  };
}
