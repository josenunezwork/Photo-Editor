/**
 * Pure on-device feature extraction and image-quality measurement for grouping
 * similar shots and picking the sharpest, best-framed keeper.
 *
 * Operates solely on decoded RGBA pixel buffers (no ML models, no face/eye
 * heuristics, no network calls, no DOM). Runs identically in a Web Worker or
 * Node test runner.
 */

export const SIMILAR_SHOT_FEATURE_VERSION = 3;
export const SIMILAR_GRID_SIDE = 24;
export const SIMILAR_GRID_LEN = SIMILAR_GRID_SIDE * SIMILAR_GRID_SIDE;
export const SIMILAR_HOG_LEN = 64; // 4x4 spatial cells x 4 unsigned orientation bins
export const SIMILAR_COLOR_SUMMARY_LEN = 12;

export interface ShotPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface SimilarShotFeature {
  readonly version: number;
  readonly aspectRatio: number;
  /** 24x24 zero-mean unit-variance luminance grid quantized to [-127, 127] (scale 32). */
  readonly lumaGrid: readonly number[];
  /** 24x24 lighting-invariant opponent chromaticity a = (R - G)/(Y + 0.18), scaled by 100. */
  readonly chromaA: readonly number[];
  /** 24x24 lighting-invariant opponent chromaticity b = (0.5*(R+G) - B)/(Y + 0.18), scaled by 100. */
  readonly chromaB: readonly number[];
  /** 24x24 local edge-magnitude grid (0..255) for structural correlation under alignment. */
  readonly edgeGrid: readonly number[];
  /** 24x24 foreground/texture importance weight (32..255) so plain studio backdrops do not dominate. */
  readonly fgWeight: readonly number[];
  /** 64-dim L2-normalized 4x4x4 unsigned gradient orientation descriptor for fast prefiltering. */
  readonly hog: readonly number[];
  /** Compact color/tone summary [meanA, meanB, stdA, stdB, meanY, stdY, 6-bin opponent angle hist]. */
  readonly colorSummary: readonly number[];
  /** Weighted subject centroid in normalized coordinates [0, 1], used as the default 100% zoom focus. */
  readonly subjectX: number;
  readonly subjectY: number;
  /** Fraction of frame area covered by the salient subject region. */
  readonly subjectArea: number;
  /** Noise-resistant, contrast-normalized sharpness measured over the subject region. */
  readonly subjectSharpness: number;
  /** Noise-resistant, contrast-normalized sharpness measured over the full frame. */
  readonly globalSharpness: number;
  /** Immerkaer robust sensor noise estimate on a 0..255 luminance scale. */
  readonly noise: number;
  /** Clipped highlight fraction (>= 250/255) overall and weighted over the subject. */
  readonly highlightsClipped: number;
  readonly subjectHighlightsClipped: number;
  /** Crushed shadow fraction (<= 5/255) overall and weighted over the subject. */
  readonly shadowsClipped: number;
  readonly subjectShadowsClipped: number;
  /** Mean luminance in [0, 1] inside the subject and overall. */
  readonly subjectLumaMean: number;
  readonly lumaMean: number;
  /** Robust luminance spread (P90 - P10) in [0, 1]. */
  readonly lumaContrast: number;
  /** Weighted border cut-off score (0 = intact inside frame, higher = subject clipped at frame border). */
  readonly borderCutScore: number;
  /** Per-edge border cut-off [top, right, bottom, left] in [0, 1]. */
  readonly borderEdges: readonly [number, number, number, number];
  /** Confident horizon/vertical tilt in degrees [-20, 20], or 0 when lines are not strongly structured. */
  readonly tiltDegrees: number;
  /** Confidence [0, 1] that the scene has rectilinear lines to judge tilt from. */
  readonly tiltConfidence: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function quantizeSigned(value: number, scale: number): number {
  return clamp(Math.round(value * scale), -127, 127);
}

/** Separable 3x3 binomial filter [1, 2, 1]/4 for noise suppression without destroying real edges. */
function binomialSmooth(src: Float32Array, width: number, height: number): Float32Array {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < width ? x + 1 : width - 1;
      tmp[row + x] = 0.25 * src[row + xm] + 0.5 * src[row + x] + 0.25 * src[row + xp];
    }
  }
  for (let y = 0; y < height; y++) {
    const ym = (y > 0 ? y - 1 : 0) * width;
    const yc = y * width;
    const yp = (y + 1 < height ? y + 1 : height - 1) * width;
    for (let x = 0; x < width; x++) {
      out[yc + x] = 0.25 * tmp[ym + x] + 0.5 * tmp[yc + x] + 0.25 * tmp[yp + x];
    }
  }
  return out;
}

function quantileFromHistogram(hist: Uint32Array, total: number, fraction: number): number {
  if (total <= 0) return 0;
  const target = total * fraction;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return hist.length - 1;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

/**
 * Extracts a compact, lighting- and small-transform-tolerant visual fingerprint
 * together with subject-focused sharpness, clipping, framing, and tilt metrics.
 */
export function extractSimilarShotFeature(pixels: ShotPixels): SimilarShotFeature {
  const { width, height, data } = pixels;
  const count = width * height;
  if (width < 8 || height < 8 || data.length < count * 4) {
    throw new Error('Similar-shot feature extraction requires an RGBA frame at least 8 × 8.');
  }

  const luma = new Float32Array(count);
  const lumaHist = new Uint32Array(256);

  const cellCount = new Float32Array(SIMILAR_GRID_LEN);
  const cellY = new Float32Array(SIMILAR_GRID_LEN);
  const cellA = new Float32Array(SIMILAR_GRID_LEN);
  const cellB = new Float32Array(SIMILAR_GRID_LEN);
  const cellHigh = new Float32Array(SIMILAR_GRID_LEN);
  const cellLow = new Float32Array(SIMILAR_GRID_LEN);
  const hueBins = new Float64Array(6);

  let visible = 0;
  let sumY = 0;
  let sumA = 0;
  let sumB = 0;
  let highCount = 0;
  let lowCount = 0;
  let chromaWeightSum = 0;

  for (let y = 0; y < height; y++) {
    const gy = Math.min(SIMILAR_GRID_SIDE - 1, Math.floor((y * SIMILAR_GRID_SIDE) / height));
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      const off = idx * 4;
      const r = data[off]! / 255;
      const g = data[off + 1]! / 255;
      const b = data[off + 2]! / 255;
      const alpha = data[off + 3]!;
      const yVal = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      luma[idx] = yVal * 255;

      const denom = yVal + 0.18;
      const a = (r - g) / denom;
      const bv = (0.5 * (r + g) - b) / denom;

      if (alpha < 128) continue;
      visible += 1;
      const bin = clamp(Math.round(yVal * 255), 0, 255);
      lumaHist[bin] += 1;
      sumY += yVal;
      sumA += a;
      sumB += bv;

      const isHigh = yVal >= 246 / 255 || (r >= 253 / 255 && g >= 253 / 255 && b >= 253 / 255);
      const isLow = yVal <= 5 / 255;
      if (isHigh) highCount += 1;
      if (isLow) lowCount += 1;

      const chromaMag = Math.hypot(a, bv);
      if (chromaMag > 0.08 && yVal > 0.06 && yVal < 0.96) {
        const angle = Math.atan2(bv, a) + Math.PI;
        const hBin = Math.min(5, Math.floor((angle / (2 * Math.PI)) * 6));
        hueBins[hBin] += chromaMag;
        chromaWeightSum += chromaMag;
      }

      const gx = Math.min(SIMILAR_GRID_SIDE - 1, Math.floor((x * SIMILAR_GRID_SIDE) / width));
      const cell = gy * SIMILAR_GRID_SIDE + gx;
      cellCount[cell] += 1;
      cellY[cell] += yVal;
      cellA[cell] += a;
      cellB[cell] += bv;
      if (isHigh) cellHigh[cell] += 1;
      if (isLow) cellLow[cell] += 1;
    }
  }

  const safeVisible = Math.max(1, visible);
  const lumaMean = sumY / safeVisible;
  const meanA = sumA / safeVisible;
  const meanB = sumB / safeVisible;
  const p10 = quantileFromHistogram(lumaHist, visible, 0.1);
  const p90 = quantileFromHistogram(lumaHist, visible, 0.9);
  const lumaContrast = Math.max(0.05, (p90 - p10) / 255);

  let varY = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < SIMILAR_GRID_LEN; i++) {
    const n = cellCount[i];
    if (n > 0) {
      cellY[i] /= n;
      cellA[i] /= n;
      cellB[i] /= n;
      cellHigh[i] /= n;
      cellLow[i] /= n;
    } else {
      cellY[i] = lumaMean;
      cellA[i] = meanA;
      cellB[i] = meanB;
    }
    const dy = cellY[i] - lumaMean;
    const da = cellA[i] - meanA;
    const db = cellB[i] - meanB;
    varY += dy * dy;
    varA += da * da;
    varB += db * db;
  }
  const stdY = Math.sqrt(varY / SIMILAR_GRID_LEN);
  const stdA = Math.sqrt(varA / SIMILAR_GRID_LEN);
  const stdB = Math.sqrt(varB / SIMILAR_GRID_LEN);

  // 1. Robust pixel noise estimate (Immerkaer 3x3 high-pass on smooth pixels).
  const noiseHist = new Uint32Array(256);
  let noiseSamples = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      const grad = Math.abs(luma[i + 1] - luma[i - 1]) + Math.abs(luma[i + width] - luma[i - width]);
      if (grad >= 18) continue;
      const k = Math.abs(
        luma[i - width - 1] - 2 * luma[i - width] + luma[i - width + 1]
        - 2 * luma[i - 1] + 4 * luma[i] - 2 * luma[i + 1]
        + luma[i + width - 1] - 2 * luma[i + width] + luma[i + width + 1],
      );
      noiseHist[Math.min(255, Math.round(k / 6))] += 1;
      noiseSamples += 1;
    }
  }
  const noise = noiseSamples >= 32
    ? quantileFromHistogram(noiseHist, noiseSamples, 0.5) / 0.6745
    : 0;

  // 2. Multi-scale luminance for coherence-gated sharpness, HOG, and tilt.
  // Raw luma preserves sub-pixel high-frequency sharpness (catching mild defocus on 256px thumbnails);
  // smooth1 (sigma ~0.7px) supplies robust directional coherence & HOG; smooth4 (sigma ~1.4px) is the coarse reference.
  const smooth1 = binomialSmooth(luma, width, height);
  const smooth2 = binomialSmooth(smooth1, width, height);
  const smooth3 = binomialSmooth(smooth2, width, height);
  const smooth4 = binomialSmooth(smooth3, width, height);

  const gx0 = new Float32Array(count);
  const gy0 = new Float32Array(count);
  const gx1 = new Float32Array(count);
  const gy1 = new Float32Array(count);
  const gx2 = new Float32Array(count);
  const gy2 = new Float32Array(count);

  for (let y = 1; y < height - 1; y++) {
    const rm = (y - 1) * width;
    const rc = y * width;
    const rp = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      const i = rc + x;
      // Unsmoothed centered differences retain fine 1-2px detail lost by pre-smoothing.
      gx0[i] = (luma[rc + x + 1]! - luma[rc + x - 1]!) * 0.5;
      gy0[i] = (luma[rp + x]! - luma[rm + x]!) * 0.5;
      gx1[i] = (
        -smooth1[rm + x - 1]! + smooth1[rm + x + 1]!
        - 2 * smooth1[rc + x - 1]! + 2 * smooth1[rc + x + 1]!
        - smooth1[rp + x - 1]! + smooth1[rp + x + 1]!
      ) * 0.25;
      gy1[i] = (
        -smooth1[rm + x - 1]! - 2 * smooth1[rm + x]! - smooth1[rm + x + 1]!
        + smooth1[rp + x - 1]! + 2 * smooth1[rp + x]! + smooth1[rp + x + 1]!
      ) * 0.25;
      gx2[i] = (
        -smooth4[rm + x - 1]! + smooth4[rm + x + 1]!
        - 2 * smooth4[rc + x - 1]! + 2 * smooth4[rc + x + 1]!
        - smooth4[rp + x - 1]! + smooth4[rp + x + 1]!
      ) * 0.25;
      gy2[i] = (
        -smooth4[rm + x - 1]! - 2 * smooth4[rm + x]! - smooth4[rm + x + 1]!
        + smooth4[rp + x - 1]! + 2 * smooth4[rp + x]! + smooth4[rp + x + 1]!
      ) * 0.25;
    }
  }

  const cellFineEnergy = new Float64Array(SIMILAR_GRID_LEN);
  const cellCoarseEnergy = new Float64Array(SIMILAR_GRID_LEN);
  const cellEdgeMag = new Float64Array(SIMILAR_GRID_LEN);
  const cellGradSamples = new Float64Array(SIMILAR_GRID_LEN);
  const hog = new Float64Array(SIMILAR_HOG_LEN);
  const tiltHist = new Float64Array(90);
  let totalTiltWeight = 0;

  const noiseFloorSq = (1.15 * noise) * (1.15 * noise);

  for (let y = 2; y < height - 2; y++) {
    const gyCell = Math.min(SIMILAR_GRID_SIDE - 1, Math.floor((y * SIMILAR_GRID_SIDE) / height));
    const hogY = Math.min(3, Math.floor((y * 4) / height));
    const rm = (y - 1) * width;
    const rc = y * width;
    const rp = (y + 1) * width;
    for (let x = 2; x < width - 2; x++) {
      const i = rc + x;
      const gxc = gx1[i]!;
      const gyc = gy1[i]!;
      const smFineSq = gxc * gxc + gyc * gyc;

      // Directional coherence across 3x3 on smooth1: ~1 on true sharp edges, ~0.11 on random sensor noise.
      const mgx = (
        gx1[rm + x - 1]! + gx1[rm + x]! + gx1[rm + x + 1]!
        + gx1[rc + x - 1]! + gxc + gx1[rc + x + 1]!
        + gx1[rp + x - 1]! + gx1[rp + x]! + gx1[rp + x + 1]!
      ) / 9;
      const mgy = (
        gy1[rm + x - 1]! + gy1[rm + x]! + gy1[rm + x + 1]!
        + gy1[rc + x - 1]! + gyc + gy1[rc + x + 1]!
        + gy1[rp + x - 1]! + gy1[rp + x]! + gy1[rp + x + 1]!
      ) / 9;
      const meanVecSq = mgx * mgx + mgy * mgy;
      const localEnergySq = (
        gx1[rm + x - 1]! ** 2 + gy1[rm + x - 1]! ** 2 + gx1[rm + x]! ** 2 + gy1[rm + x]! ** 2 + gx1[rm + x + 1]! ** 2 + gy1[rm + x + 1]! ** 2
        + gx1[rc + x - 1]! ** 2 + gy1[rc + x - 1]! ** 2 + smFineSq + gx1[rc + x + 1]! ** 2 + gy1[rc + x + 1]! ** 2
        + gx1[rp + x - 1]! ** 2 + gy1[rp + x - 1]! ** 2 + gx1[rp + x]! ** 2 + gy1[rp + x]! ** 2 + gx1[rp + x + 1]! ** 2 + gy1[rp + x + 1]! ** 2
      ) / 9;
      const coherence = localEnergySq > 1e-4 ? meanVecSq / localEnergySq : 0;

      // Project the unsmoothed gradient onto the coherent local edge normal so genuine 1-pixel
      // sharp edges retain full high-frequency slope while isotropic sensor noise cancels out.
      // Exclude near-clipped pixels (>= 248 or <= 5) so burnt highlight knees never mimic sharpness,
      // and gate fine & coarse equally by the noise floor so brightness scaling cancels identically.
      const dirMag = Math.sqrt(meanVecSq);
      const rawProj = dirMag > 1e-3 ? (gx0[i]! * mgx + gy0[i]! * mgy) / dirMag : 0;
      const rawAlignedSq = rawProj > 0 ? rawProj * rawProj : 0;
      const coherentFineSq = rawAlignedSq * coherence * coherence;
      const cgx = gx2[i]!;
      const cgy = gy2[i]!;
      const coarseSq = (cgx * cgx + cgy * cgy) * coherence * coherence;
      const unclipped = luma[i]! > 5 && luma[i]! < 248
        && luma[rc + x - 1]! < 248 && luma[rc + x + 1]! < 248
        && luma[rm + x]! < 248 && luma[rp + x]! < 248;
      const aboveNoise = coherentFineSq > noiseFloorSq && coherence >= 0.42;
      const mag = Math.sqrt(meanVecSq > noiseFloorSq ? meanVecSq - noiseFloorSq : 0);

      const gxCell = Math.min(SIMILAR_GRID_SIDE - 1, Math.floor((x * SIMILAR_GRID_SIDE) / width));
      const cell = gyCell * SIMILAR_GRID_SIDE + gxCell;
      if (unclipped && aboveNoise) {
        cellFineEnergy[cell] += coherentFineSq;
        cellCoarseEnergy[cell] += coarseSq;
      }
      cellEdgeMag[cell] += mag;
      cellGradSamples[cell] += 1;

      if (mag > 1.5) {
        let angle = Math.atan2(mgy, mgx);
        if (angle < 0) angle += Math.PI;
        const hogX = Math.min(3, Math.floor((x * 4) / width));
        const oBin = Math.min(3, Math.floor((angle / Math.PI) * 4));
        hog[(hogY * 4 + hogX) * 4 + oBin] += mag;

        // Fold strong, directionally coherent edge orientation mod 90 deg into [-45, +45) for horizon/vertical tilt.
        // High coherence (>= 0.80) rejects foliage, rocks, ripples and reflections so real horizons & buildings stand out.
        if (mag > 4.0 && coherence >= 0.80) {
          let deg = (angle * 180) / Math.PI;
          deg = ((deg + 45) % 90) - 45;
          const tBin = clamp(Math.floor(deg + 45), 0, 89);
          const wTilt = mag * mag * (coherence - 0.74);
          tiltHist[tBin] += wTilt;
          totalTiltWeight += wTilt;
        }
      }
    }
  }

  let maxCellEdge = 1e-6;
  for (let i = 0; i < SIMILAR_GRID_LEN; i++) {
    if (cellGradSamples[i] > 0) {
      cellFineEnergy[i] /= cellGradSamples[i];
      cellCoarseEnergy[i] /= cellGradSamples[i];
      cellEdgeMag[i] /= cellGradSamples[i];
      if (cellEdgeMag[i] > maxCellEdge) maxCellEdge = cellEdgeMag[i];
    }
  }

  // 3. Border-prototype + local-structure subject saliency on 24x24 (no face model).
  const borderEdgePrototypes: Array<[number, number, number]> = [];
  const edgeLists: number[][] = [[], [], [], []]; // top, right, bottom, left
  for (let i = 0; i < SIMILAR_GRID_SIDE; i++) {
    edgeLists[0]!.push(i);
    edgeLists[1]!.push(i * SIMILAR_GRID_SIDE + (SIMILAR_GRID_SIDE - 1));
    edgeLists[2]!.push((SIMILAR_GRID_SIDE - 1) * SIMILAR_GRID_SIDE + i);
    edgeLists[3]!.push(i * SIMILAR_GRID_SIDE);
  }
  for (const indices of edgeLists) {
    borderEdgePrototypes.push([
      medianOf(indices.map(i => cellY[i]!)),
      medianOf(indices.map(i => cellA[i]!)),
      medianOf(indices.map(i => cellB[i]!)),
    ]);
  }

  const borderDist = new Float32Array(SIMILAR_GRID_LEN);
  let maxBorderDist = 1e-6;
  for (let i = 0; i < SIMILAR_GRID_LEN; i++) {
    let best = Infinity;
    for (const [py, pa, pb] of borderEdgePrototypes) {
      const d = Math.hypot((cellY[i] - py) * 1.1, (cellA[i] - pa) * 1.6, (cellB[i] - pb) * 1.6);
      if (d < best) best = d;
    }
    borderDist[i] = best;
    if (best > maxBorderDist) maxBorderDist = best;
  }

  const rawSal = new Float32Array(SIMILAR_GRID_LEN);
  for (let gy = 0; gy < SIMILAR_GRID_SIDE; gy++) {
    const dy = (gy + 0.5) / SIMILAR_GRID_SIDE - 0.5;
    for (let gx = 0; gx < SIMILAR_GRID_SIDE; gx++) {
      const dx = (gx + 0.5) / SIMILAR_GRID_SIDE - 0.5;
      const i = gy * SIMILAR_GRID_SIDE + gx;
      const normDist = borderDist[i] / maxBorderDist;
      const normEdge = Math.min(1, cellEdgeMag[i] / Math.max(4, maxCellEdge * 0.85));
      const centerBias = 0.28 + 0.72 * Math.exp(-3.2 * (dx * dx + dy * dy));
      rawSal[i] = (0.52 * normDist + 0.48 * normEdge) * centerBias;
    }
  }

  const smoothSal = binomialSmooth(rawSal, SIMILAR_GRID_SIDE, SIMILAR_GRID_SIDE);
  const sortedSal = [...smoothSal].sort((a, b) => a - b);
  const salP60 = sortedSal[Math.floor(sortedSal.length * 0.6)] ?? 0.2;
  const salMax = sortedSal[sortedSal.length - 1] ?? 1;
  const salFloor = Math.max(0.14, salP60 * 0.85);
  const salSpan = Math.max(0.08, salMax - salFloor);

  const subjectMask = new Float32Array(SIMILAR_GRID_LEN);
  let subjWeightSum = 0;
  let subjXSum = 0;
  let subjYSum = 0;
  let subjHighSum = 0;
  let subjLowSum = 0;
  let subjLumaSum = 0;

  for (let gy = 0; gy < SIMILAR_GRID_SIDE; gy++) {
    for (let gx = 0; gx < SIMILAR_GRID_SIDE; gx++) {
      const i = gy * SIMILAR_GRID_SIDE + gx;
      const w = clamp((smoothSal[i] - salFloor) / salSpan, 0, 1);
      subjectMask[i] = w;
      if (w > 0.05) {
        subjWeightSum += w;
        subjXSum += w * ((gx + 0.5) / SIMILAR_GRID_SIDE);
        subjYSum += w * ((gy + 0.5) / SIMILAR_GRID_SIDE);
        subjHighSum += w * cellHigh[i];
        subjLowSum += w * cellLow[i];
        subjLumaSum += w * cellY[i];
      }
    }
  }

  if (subjWeightSum < 4) {
    subjWeightSum = 0;
    subjXSum = 0;
    subjYSum = 0;
    subjHighSum = 0;
    subjLowSum = 0;
    subjLumaSum = 0;
    for (let gy = 0; gy < SIMILAR_GRID_SIDE; gy++) {
      const dy = (gy + 0.5) / SIMILAR_GRID_SIDE - 0.5;
      for (let gx = 0; gx < SIMILAR_GRID_SIDE; gx++) {
        const dx = (gx + 0.5) / SIMILAR_GRID_SIDE - 0.5;
        const i = gy * SIMILAR_GRID_SIDE + gx;
        const w = Math.exp(-6 * (dx * dx + dy * dy));
        subjectMask[i] = w;
        subjWeightSum += w;
        subjXSum += w * ((gx + 0.5) / SIMILAR_GRID_SIDE);
        subjYSum += w * ((gy + 0.5) / SIMILAR_GRID_SIDE);
        subjHighSum += w * cellHigh[i];
        subjLowSum += w * cellLow[i];
        subjLumaSum += w * cellY[i];
      }
    }
  }

  const subjectX = clamp(subjXSum / subjWeightSum, 0.05, 0.95);
  const subjectY = clamp(subjYSum / subjWeightSum, 0.05, 0.95);
  const subjectArea = clamp(subjWeightSum / SIMILAR_GRID_LEN, 0, 1);
  const subjectHighlightsClipped = subjHighSum / subjWeightSum;
  const subjectShadowsClipped = subjLowSum / subjWeightSum;
  const subjectLumaMean = subjLumaSum / subjWeightSum;

  // 4. Subject-weighted sharpness: scale-ratio coherent edge steepness.
  // Comparing fine coherent gradients against coarse blurred gradients over the exact
  // same subject pixels cancels brightness/exposure scaling identically, while noise-floor
  // subtraction and 3x3 vector coherence prevent sensor noise from imitating sharpness.
  const contrastPx = Math.max(22, lumaContrast * 255);
  const contrastNormSq = contrastPx * contrastPx;

  let subjFine = 0;
  let subjCoarse = 0;
  let subjSharpWeight = 0;
  let globFine = 0;
  let globCoarse = 0;
  let globWeight = 0;

  let subjMeanY = 0;
  let subjSqY = 0;
  for (let i = 0; i < SIMILAR_GRID_LEN; i++) {
    const sw = subjectMask[i];
    if (sw > 0.05) {
      subjMeanY += sw * cellY[i];
      subjSqY += sw * cellY[i] * cellY[i];
    }
  }
  const subjStdPx = Math.sqrt(Math.max(0, subjSqY / subjWeightSum - (subjMeanY / subjWeightSum) ** 2)) * 255;
  const subjContrastSq = Math.max(24, Math.max(contrastPx * 0.75, subjStdPx * 2.2)) ** 2;

  for (let gy = 1; gy < SIMILAR_GRID_SIDE - 1; gy++) {
    for (let gx = 1; gx < SIMILAR_GRID_SIDE - 1; gx++) {
      const i = gy * SIMILAR_GRID_SIDE + gx;
      const fine = cellFineEnergy[i];
      const coarse = cellCoarseEnergy[i];
      const sw = subjectMask[i];
      if (sw > 0.05) {
        const detailBoost = 0.35 + 0.65 * Math.min(1, cellEdgeMag[i] / Math.max(3, maxCellEdge * 0.65));
        const w = sw * detailBoost;
        subjFine += w * fine;
        subjCoarse += w * coarse;
        subjSharpWeight += w;
      }
      globFine += fine;
      globCoarse += coarse;
      globWeight += 1;
    }
  }

  const computeSharpnessScore = (fineSum: number, coarseSum: number, wSum: number, _normSq: number): number => {
    if (wSum <= 0) return 0;
    const meanFine = fineSum / wSum;
    const meanCoarse = coarseSum / wSum;
    // Pure scale-invariant ratio of unsmoothed coherent edge slope to smoothed coarse edge slope:
    // brightness/exposure scaling cancels identically while even mild defocus blur lowers the ratio.
    return Math.sqrt(meanFine / (meanCoarse + 0.02));
  };

  const subjectSharpness = computeSharpnessScore(subjFine, subjCoarse, subjSharpWeight, subjContrastSq);
  const globalSharpness = computeSharpnessScore(globFine, globCoarse, globWeight, contrastNormSq);

  // 5. Border cut-off measurement.
  // Detects when a salient, in-focus subject (hair, fur, contour) or a smooth subject on a clean
  // surround (studio/portrait backdrop) crosses a frame edge, while staying quiet on full-bleed
  // scenery and outdoor horizons.
  const allBorderIndices: number[] = [];
  for (let x = 0; x < SIMILAR_GRID_SIDE; x++) {
    allBorderIndices.push(x, (SIMILAR_GRID_SIDE - 1) * SIMILAR_GRID_SIDE + x);
  }
  for (let y = 1; y < SIMILAR_GRID_SIDE - 1; y++) {
    allBorderIndices.push(y * SIMILAR_GRID_SIDE, y * SIMILAR_GRID_SIDE + (SIMILAR_GRID_SIDE - 1));
  }
  const interiorEdges: number[] = [];
  const interiorFine: number[] = [];
  for (let gy = 2; gy < SIMILAR_GRID_SIDE - 2; gy++) {
    for (let gx = 2; gx < SIMILAR_GRID_SIDE - 2; gx++) {
      const i = gy * SIMILAR_GRID_SIDE + gx;
      interiorEdges.push(cellEdgeMag[i]!);
      interiorFine.push(cellFineEnergy[i]!);
    }
  }
  interiorEdges.sort((a, b) => a - b);
  interiorFine.sort((a, b) => a - b);
  const subjectEdgeRef = Math.max(4, interiorEdges[Math.floor(interiorEdges.length * 0.90)] ?? maxCellEdge * 0.6);
  const subjectFineRef = Math.max(10, interiorFine[Math.floor(interiorFine.length * 0.90)] ?? 14);

  const quietBorder = [...allBorderIndices]
    .sort((a, b) => cellEdgeMag[a]! - cellEdgeMag[b]!)
    .slice(0, Math.max(12, Math.floor(allBorderIndices.length * 0.35)));
  const bgY = medianOf(quietBorder.map(i => cellY[i]!));
  const bgA = medianOf(quietBorder.map(i => cellA[i]!));
  const bgB = medianOf(quietBorder.map(i => cellB[i]!));
  const quietBorderEdge = medianOf(quietBorder.map(i => cellEdgeMag[i]!)) / subjectEdgeRef;
  const invContrast = 1 / Math.max(0.18, lumaContrast);
  const colorDist = (y1: number, a1: number, b1: number, y2: number, a2: number, b2: number) =>
    Math.hypot((y1 - y2) * invContrast * 0.55, (a1 - a2) * 1.6, (b1 - b2) * 1.6);
  const quietDists = quietBorder.map(i => colorDist(cellY[i]!, cellA[i]!, cellB[i]!, bgY, bgA, bgB));
  const quietColorSpread = medianOf(quietDists);
  // Plain surround (studio backdrop / clean wall) lets smooth, low-texture subjects (e.g. a matte mug)
  // register when sliced at the edge without causing sky-vs-ocean horizons to false-fire.
  const plainSurround = quietBorderEdge < 0.14 && quietColorSpread < 0.18;
  const surroundFactor = clamp(1 - (quietBorderEdge - 0.18) / 0.35, 0, 1);

  const measureBorderEdge = (
    edgeCells: readonly number[],
    innerCells: readonly number[],
    inner2Cells: readonly number[],
  ): number => {
    if (surroundFactor <= 0.05) return 0;
    const n = edgeCells.length;
    let contact = 0;
    let runLen = 0;
    let maxRun = 0;
    for (let k = 1; k < n - 1; k++) {
      const eIdx = edgeCells[k]!;
      const inIdx = innerCells[k]!;
      const in2Idx = inner2Cells[k]!;

      const eEdge = cellEdgeMag[eIdx]! / subjectEdgeRef;
      const inEdge = cellEdgeMag[inIdx]! / subjectEdgeRef;
      const eFine = Math.sqrt(cellFineEnergy[eIdx]! / subjectFineRef);
      const inFine = Math.sqrt(cellFineEnergy[inIdx]! / subjectFineRef);
      const edgeStrength = Math.min(1, 0.65 * eEdge + 0.35 * inEdge);
      const fineStrength = Math.min(1, 0.65 * eFine + 0.35 * inFine);

      const dBg = colorDist(cellY[eIdx]!, cellA[eIdx]!, cellB[eIdx]!, bgY, bgA, bgB);
      const dInner = colorDist(cellY[eIdx]!, cellA[eIdx]!, cellB[eIdx]!, cellY[inIdx]!, cellA[inIdx]!, cellB[inIdx]!);
      const innerSal = Math.max(subjectMask[inIdx]!, subjectMask[in2Idx]! * 0.85);

      // Signal A: In-focus detailed subject texture (hair, fur, clothing, face) slicing right across the border.
      const sharpCrossing = eEdge > 0.52 && fineStrength > 0.64 && (innerSal > 0.24 || (plainSurround && dBg > 0.26));
      // Signal B: Smooth solid subject on a genuinely uniform backdrop intruding across the border.
      const toneCrossing = plainSurround && dBg > 0.30 && dInner < 0.24 && (innerSal > 0.22 || edgeStrength > 0.30);

      if (sharpCrossing || toneCrossing) {
        runLen += 1;
        if (runLen > maxRun) maxRun = runLen;
        contact += sharpCrossing
          ? Math.max(0.65, edgeStrength, fineStrength)
          : Math.max(0.55, Math.min(1, dBg * 0.85), innerSal);
      } else {
        runLen = 0;
      }
    }
    if (maxRun < 2) return 0;
    return clamp((contact / Math.max(1, (n - 2) * 0.32)) * surroundFactor, 0, 1);
  };

  const topEdge = Array.from({ length: SIMILAR_GRID_SIDE }, (_, x) => x);
  const topInner = Array.from({ length: SIMILAR_GRID_SIDE }, (_, x) => SIMILAR_GRID_SIDE + x);
  const topInner2 = Array.from({ length: SIMILAR_GRID_SIDE }, (_, x) => 2 * SIMILAR_GRID_SIDE + x);

  const bottomEdge = Array.from({ length: SIMILAR_GRID_SIDE }, (_, x) => (SIMILAR_GRID_SIDE - 1) * SIMILAR_GRID_SIDE + x);
  const bottomInner = Array.from({ length: SIMILAR_GRID_SIDE }, (_, x) => (SIMILAR_GRID_SIDE - 2) * SIMILAR_GRID_SIDE + x);
  const bottomInner2 = Array.from({ length: SIMILAR_GRID_SIDE }, (_, x) => (SIMILAR_GRID_SIDE - 3) * SIMILAR_GRID_SIDE + x);

  const leftEdge = Array.from({ length: SIMILAR_GRID_SIDE }, (_, y) => y * SIMILAR_GRID_SIDE);
  const leftInner = Array.from({ length: SIMILAR_GRID_SIDE }, (_, y) => y * SIMILAR_GRID_SIDE + 1);
  const leftInner2 = Array.from({ length: SIMILAR_GRID_SIDE }, (_, y) => y * SIMILAR_GRID_SIDE + 2);

  const rightEdge = Array.from({ length: SIMILAR_GRID_SIDE }, (_, y) => y * SIMILAR_GRID_SIDE + (SIMILAR_GRID_SIDE - 1));
  const rightInner = Array.from({ length: SIMILAR_GRID_SIDE }, (_, y) => y * SIMILAR_GRID_SIDE + (SIMILAR_GRID_SIDE - 2));
  const rightInner2 = Array.from({ length: SIMILAR_GRID_SIDE }, (_, y) => y * SIMILAR_GRID_SIDE + (SIMILAR_GRID_SIDE - 3));

  const cutTop = measureBorderEdge(topEdge, topInner, topInner2);
  const cutRight = measureBorderEdge(rightEdge, rightInner, rightInner2);
  const cutBottom = measureBorderEdge(bottomEdge, bottomInner, bottomInner2);
  const cutLeft = measureBorderEdge(leftEdge, leftInner, leftInner2);

  // Full-bleed scenery touches all three upper/side borders; a genuine subject cut-off leaves
  // at least one quiet border among top/left/right (bottom is weighted lightly because portraits
  // and standing subjects naturally meet the bottom frame edge).
  const upperSidesAsc = [cutTop, cutRight, cutLeft].sort((a, b) => a - b);
  const openSurroundFactor = clamp(1 - (upperSidesAsc[0]! - 0.14) / 0.28, 0, 1);
  const weightedEdges = [1.20 * cutTop, 1.10 * cutRight, 1.10 * cutLeft, 0.20 * cutBottom].sort((a, b) => b - a);
  const borderCutScore = clamp((0.78 * weightedEdges[0]! + 0.22 * weightedEdges[1]!) * openSurroundFactor, 0, 1);

  // 6. Confident horizon / vertical tilt estimation.
  // Smooth the high-coherence mod-90 orientation histogram with a 5-tap binomial kernel to merge
  // +-1.5 deg Sobel quantization, then measure the peak's prominence against off-peak angles.
  let tiltDegrees = 0;
  let tiltConfidence = 0;
  if (totalTiltWeight > 120) {
    const smoothTilt = new Float64Array(90);
    for (let i = 0; i < 90; i++) {
      smoothTilt[i] = (
        tiltHist[(i + 88) % 90]!
        + 4 * tiltHist[(i + 89) % 90]!
        + 6 * tiltHist[i]!
        + 4 * tiltHist[(i + 1) % 90]!
        + tiltHist[(i + 2) % 90]!
      ) / 16;
    }
    let bestBin = 45;
    let bestVal = 0;
    for (let i = 25; i <= 65; i++) {
      if (smoothTilt[i]! > bestVal) {
        bestVal = smoothTilt[i]!;
        bestBin = i;
      }
    }
    const offPeakBins: number[] = [];
    let peakBandMass = 0;
    for (let i = 0; i < 90; i++) {
      const dist = Math.min(Math.abs(i - bestBin), 90 - Math.abs(i - bestBin));
      if (dist <= 4) peakBandMass += tiltHist[i]!;
      else if (dist >= 10) offPeakBins.push(smoothTilt[i]!);
    }
    const offPeakMedian = medianOf(offPeakBins);
    const offPeakMean = offPeakBins.length > 0
      ? offPeakBins.reduce((s, v) => s + v, 0) / offPeakBins.length
      : totalTiltWeight / 90;
    const baseline = Math.max(1e-6, 0.5 * offPeakMedian + 0.5 * offPeakMean);
    const peakFraction = peakBandMass / Math.max(1e-6, totalTiltWeight);
    const ratio = bestVal / baseline;
    const ratioConf = clamp((ratio - 2.4) / 5.0, 0, 1);
    const massConf = clamp((peakFraction - 0.11) / 0.22, 0, 1);
    tiltConfidence = Math.min(ratioConf, massConf);
    if (tiltConfidence >= 0.30) {
      const leftVal = smoothTilt[(bestBin + 89) % 90]!;
      const rightVal = smoothTilt[(bestBin + 1) % 90]!;
      const denom = leftVal - 2 * bestVal + rightVal;
      const offset = Math.abs(denom) > 1e-6 ? clamp(0.5 * (leftVal - rightVal) / denom, -0.5, 0.5) : 0;
      tiltDegrees = clamp(bestBin + offset + 0.5 - 45, -20, 20);
    }
  }

  // 7. Pack compact quantized fingerprint arrays.
  const lumaGrid = new Array<number>(SIMILAR_GRID_LEN);
  const chromaA = new Array<number>(SIMILAR_GRID_LEN);
  const chromaB = new Array<number>(SIMILAR_GRID_LEN);
  const edgeGrid = new Array<number>(SIMILAR_GRID_LEN);
  const fgWeight = new Array<number>(SIMILAR_GRID_LEN);
  const invStdY = stdY > 0.02 ? 1 / stdY : 0;

  for (let i = 0; i < SIMILAR_GRID_LEN; i++) {
    lumaGrid[i] = quantizeSigned((cellY[i] - lumaMean) * invStdY, 32);
    chromaA[i] = quantizeSigned(cellA[i], 100);
    chromaB[i] = quantizeSigned(cellB[i], 100);
    edgeGrid[i] = clamp(Math.round((cellEdgeMag[i] / Math.max(4, maxCellEdge)) * 255), 0, 255);
    const active = Math.max(borderDist[i] / maxBorderDist, Math.min(1, cellEdgeMag[i] / Math.max(4, maxCellEdge * 0.8)));
    fgWeight[i] = clamp(Math.round(32 + 223 * active), 32, 255);
  }

  let hogNorm = 0;
  for (let i = 0; i < SIMILAR_HOG_LEN; i++) hogNorm += hog[i] * hog[i];
  hogNorm = Math.sqrt(hogNorm) || 1;
  const hogOut = new Array<number>(SIMILAR_HOG_LEN);
  for (let i = 0; i < SIMILAR_HOG_LEN; i++) {
    hogOut[i] = Math.round((hog[i] / hogNorm) * 1000) / 1000;
  }

  const safeHue = Math.max(1e-6, chromaWeightSum);
  const colorSummary: number[] = [
    Math.round(meanA * 1000) / 1000,
    Math.round(meanB * 1000) / 1000,
    Math.round(stdA * 1000) / 1000,
    Math.round(stdB * 1000) / 1000,
    Math.round(lumaMean * 1000) / 1000,
    Math.round(stdY * 1000) / 1000,
    ...Array.from(hueBins, v => Math.round((v / safeHue) * 1000) / 1000),
  ];

  return {
    version: SIMILAR_SHOT_FEATURE_VERSION,
    aspectRatio: width / height,
    lumaGrid,
    chromaA,
    chromaB,
    edgeGrid,
    fgWeight,
    hog: hogOut,
    colorSummary,
    subjectX,
    subjectY,
    subjectArea,
    subjectSharpness,
    globalSharpness,
    noise,
    highlightsClipped: highCount / safeVisible,
    subjectHighlightsClipped,
    shadowsClipped: lowCount / safeVisible,
    subjectShadowsClipped,
    subjectLumaMean,
    lumaMean,
    lumaContrast,
    borderCutScore,
    borderEdges: [cutTop, cutRight, cutBottom, cutLeft],
    tiltDegrees,
    tiltConfidence,
  };
}
