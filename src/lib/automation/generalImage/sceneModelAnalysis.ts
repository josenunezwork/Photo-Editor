import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import { proposeStraighten } from '@/tools/autoStraighten';
import { computeHolesOf } from './matteExpr';
import { detectNeutralOverlayStrokes } from './neutralOverlayGrounding';
import { completeOverlayStrokes } from './overlayStrokeFootprint';
import { detectRecolorHardware } from './recolorMaterial';
import { detectStraightStructuralLines } from './structuralLineProtection';

type SceneTiltAxis = 'vertical' | 'horizontal';
import { GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES } from './operationRegistry';
import {
  SCENE_MODEL_GRID,
  type SceneGeometry,
  type SceneNormalizedBox,
  type ScenePart,
  type ScenePartBounds,
  type ScenePartRelation,
  type ScenePeriodicityDescriptor,
  type ScenePerspectiveGeometry,
  type ScenePixelBox,
  type SceneReflectivityDescriptor,
  type SceneSurfaceDescriptor,
  type SceneSurfaceKind,
  type SceneTiltGeometry,
} from './sceneModelTypes';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Scene Bounds and Surface Analysis — Converts coordinate spaces and measures part extents and periodic surfaces.
//   2. Straighten and Perspective Geometry — Downsamples the photo and measures dominant axes and perspective divergence.
//   3. Scene Relations — Builds relations from part geometry and overlap.
//   4. Product and Mark Mask Extraction — Extracts mark components, isolates product support, and refines ROI masks.
//   5. Hardware, Holes, and Detached Marks — Finds attached hardware, interior voids, and marks outside the main subject.
//   6. Surround-Contrast Solid Bodies — Estimates background color novelty and admits enclosed mark components.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Scene Bounds and Surface Analysis ───────────────────────────────────────
const STRAIGHTEN_SAMPLE_EDGE = 512;
const PERSPECTIVE_DIVERGENCE_THRESHOLD_DEG = 1.5;

export function normalizedBoxToPixelBox(box: SceneNormalizedBox, size: Size): ScenePixelBox {
  const x = Math.max(0, Math.min(size.width - 1, Math.floor(box.left * size.width / SCENE_MODEL_GRID)));
  const y = Math.max(0, Math.min(size.height - 1, Math.floor(box.top * size.height / SCENE_MODEL_GRID)));
  const x1 = Math.max(x + 1, Math.min(size.width, Math.ceil(box.right * size.width / SCENE_MODEL_GRID)));
  const y1 = Math.max(y + 1, Math.min(size.height, Math.ceil(box.bottom * size.height / SCENE_MODEL_GRID)));
  return { x, y, width: x1 - x, height: y1 - y };
}

export function pixelBoxToNormalizedBox(box: ScenePixelBox, size: Size): SceneNormalizedBox {
  const left = Math.max(0, Math.min(SCENE_MODEL_GRID - 1, Math.floor(box.x * SCENE_MODEL_GRID / Math.max(1, size.width))));
  const top = Math.max(0, Math.min(SCENE_MODEL_GRID - 1, Math.floor(box.y * SCENE_MODEL_GRID / Math.max(1, size.height))));
  const right = Math.max(left + 1, Math.min(SCENE_MODEL_GRID, Math.ceil((box.x + box.width) * SCENE_MODEL_GRID / Math.max(1, size.width))));
  const bottom = Math.max(top + 1, Math.min(SCENE_MODEL_GRID, Math.ceil((box.y + box.height) * SCENE_MODEL_GRID / Math.max(1, size.height))));
  return { left, top, right, bottom };
}

export function buildScenePartBounds(workingBox: ScenePixelBox, working: Size, native: Size): ScenePartBounds {
  const nx = Math.max(0, Math.min(native.width - 1, Math.floor(workingBox.x * native.width / Math.max(1, working.width))));
  const ny = Math.max(0, Math.min(native.height - 1, Math.floor(workingBox.y * native.height / Math.max(1, working.height))));
  const nx1 = Math.max(nx + 1, Math.min(native.width, Math.ceil((workingBox.x + workingBox.width) * native.width / Math.max(1, working.width))));
  const ny1 = Math.max(ny + 1, Math.min(native.height, Math.ceil((workingBox.y + workingBox.height) * native.height / Math.max(1, working.height))));
  const nativeBox: ScenePixelBox = { x: nx, y: ny, width: nx1 - nx, height: ny1 - ny };
  return Object.freeze({
    working: Object.freeze({ ...workingBox }),
    native: Object.freeze(nativeBox),
    normalized: Object.freeze(pixelBoxToNormalizedBox(nativeBox, native)),
  });
}

/** Tier-0 build counters for tests: the straighten edge field is one shared reduction per geometry measurement. */
export const tier0AnalysisCounters = { axisEdgeFields: 0 };

export function maskBoundingBox(alpha: Uint8Array, width: number, height: number, threshold = 1): ScenePixelBox | null {
  // Same box as a full scan: the first and last hit rows bound y; between them each row only scans the columns that
  // could still widen the box (left of minX, right of maxX).
  let minY = -1;
  for (let y = 0; y < height && minY < 0; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) if (alpha[row + x]! >= threshold) { minY = y; break; }
  }
  if (minY < 0) return null;
  let maxY = minY;
  for (let y = height - 1; y > minY; y--) {
    const row = y * width;
    let hit = false;
    for (let x = 0; x < width; x++) if (alpha[row + x]! >= threshold) { hit = true; break; }
    if (hit) { maxY = y; break; }
  }
  let minX = width, maxX = -1;
  for (let y = minY; y <= maxY; y++) {
    const row = y * width;
    for (let x = 0; x < minX; x++) if (alpha[row + x]! >= threshold) { minX = x; break; }
    for (let x = width - 1; x > maxX; x--) if (alpha[row + x]! >= threshold) { maxX = x; break; }
  }
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function autocorrelationPeak(signal: Float64Array, minLag: number, maxLag: number): { score: number; period: number | null } {
  const n = signal.length;
  if (n < minLag * 2 + 2) return { score: 0, period: null };
  let mean = 0;
  for (let i = 0; i < n; i++) mean += signal[i]!;
  mean /= n;
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const d = signal[i]! - mean;
    energy += d * d;
  }
  if (energy < 1e-3 * n) return { score: 0, period: null };
  const clampedMax = Math.min(maxLag, Math.floor(n / 2));
  let bestScore = 0;
  let bestLag: number | null = null;
  let prev = 1;
  let rising = false;
  for (let lag = minLag; lag <= clampedMax; lag++) {
    let dot = 0;
    let normA = 0;
    let normB = 0;
    const count = n - lag;
    for (let i = 0; i < count; i++) {
      const a = signal[i]! - mean;
      const b = signal[i + lag]! - mean;
      dot += a * b;
      normA += a * a;
      normB += b * b;
    }
    const denom = Math.sqrt(normA * normB);
    const corr = denom > 1e-6 ? dot / denom : 0;
    if (corr > prev) rising = true;
    else if (rising && prev > bestScore) {
      bestScore = prev;
      bestLag = lag - 1;
      rising = false;
    }
    prev = corr;
  }
  if (rising && prev > bestScore) {
    bestScore = prev;
    bestLag = clampedMax;
  }
  return { score: Math.max(0, Math.min(1, bestScore)), period: bestLag };
}

/**
 * Detects repeating stripes, vents, louvers, and grilles inside a region using 1D luminance
 * projection autocorrelation along both axes. Pure CPU, O(area) with no per-pixel allocations.
 */
export function detectPeriodicSurface(
  image: RgbaImage,
  box: ScenePixelBox,
  mask?: Uint8Array | null,
): ScenePeriodicityDescriptor {
  const { width, height, data } = image;
  const x0 = Math.max(0, box.x);
  const y0 = Math.max(0, box.y);
  const x1 = Math.min(width, box.x + box.width);
  const y1 = Math.min(height, box.y + box.height);
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 10 || bh < 10) {
    return Object.freeze({ score: 0, axis: 'none', periodPx: null, isPeriodic: false });
  }
  const rowSum = new Float64Array(bh);
  const rowCnt = new Uint32Array(bh);
  const colSum = new Float64Array(bw);
  const colCnt = new Uint32Array(bw);
  let strongLumaGrad = 0;
  let sampleCount = 0;
  for (let y = y0; y < y1; y++) {
    const ry = y - y0;
    const row = y * width;
    for (let x = x0; x < x1; x++) {
      const idx = row + x;
      if (mask && mask[idx]! < 128) continue;
      const p = idx * 4;
      if (data[p + 3]! < 128) continue;
      const luma = 0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!;
      rowSum[ry]! += luma;
      rowCnt[ry]! += 1;
      colSum[x - x0]! += luma;
      colCnt[x - x0]! += 1;
      sampleCount++;
      if (x + 1 < x1 && y + 1 < y1) {
        const pr = (idx + 1) * 4;
        const pd = (idx + width) * 4;
        const lr = 0.2126 * data[pr]! + 0.7152 * data[pr + 1]! + 0.0722 * data[pr + 2]!;
        const ld = 0.2126 * data[pd]! + 0.7152 * data[pd + 1]! + 0.0722 * data[pd + 2]!;
        if (Math.abs(luma - lr) >= 14 || Math.abs(luma - ld) >= 14) strongLumaGrad++;
      }
    }
  }
  if (sampleCount < 64 || strongLumaGrad < sampleCount * 0.06) {
    return Object.freeze({ score: 0, axis: 'none', periodPx: null, isPeriodic: false });
  }
  const rowProfile = new Float64Array(bh);
  const colProfile = new Float64Array(bw);
  let validRows = 0, validCols = 0;
  for (let i = 0; i < bh; i++) {
    if (rowCnt[i]! > 0) { rowProfile[i] = rowSum[i]! / rowCnt[i]!; validRows++; }
  }
  for (let i = 0; i < bw; i++) {
    if (colCnt[i]! > 0) { colProfile[i] = colSum[i]! / colCnt[i]!; validCols++; }
  }
  // Remove slow linear ramp (lighting gradient) so shading does not masquerade as periodicity.
  const detrend = (arr: Float64Array) => {
    const n = arr.length;
    if (n < 4) return;
    const first = arr[0]!;
    const slope = (arr[n - 1]! - first) / (n - 1);
    for (let i = 0; i < n; i++) arr[i] = arr[i]! - (first + slope * i);
  };
  detrend(rowProfile);
  detrend(colProfile);

  // Measure profile contrast (std dev) so flat noise does not register as periodic.
  const stdDev = (arr: Float64Array) => {
    let mean = 0;
    for (let i = 0; i < arr.length; i++) mean += arr[i]!;
    mean /= Math.max(1, arr.length);
    let v = 0;
    for (let i = 0; i < arr.length; i++) { const d = arr[i]! - mean; v += d * d; }
    return Math.sqrt(v / Math.max(1, arr.length));
  };
  const rowStd = validRows >= 10 ? stdDev(rowProfile) : 0;
  const colStd = validCols >= 10 ? stdDev(colProfile) : 0;
  const horiz = rowStd >= 4.5 ? autocorrelationPeak(rowProfile, 3, Math.min(40, Math.floor(bh / 3))) : { score: 0, period: null };
  const vert = colStd >= 4.5 ? autocorrelationPeak(colProfile, 3, Math.min(40, Math.floor(bw / 3))) : { score: 0, period: null };
  const hPeriodic = horiz.score >= 0.45 && horiz.period !== null;
  const vPeriodic = vert.score >= 0.45 && vert.period !== null;
  const axis: ScenePeriodicityDescriptor['axis'] = hPeriodic && vPeriodic ? 'grid'
    : hPeriodic ? 'horizontal'
    : vPeriodic ? 'vertical'
    : 'none';
  const score = Math.max(horiz.score, vert.score);
  const periodPx = axis === 'horizontal' ? horiz.period
    : axis === 'vertical' ? vert.period
    : axis === 'grid' ? Math.round(((horiz.period ?? 0) + (vert.period ?? 0)) / 2)
    : null;
  return Object.freeze({
    score: Math.round(score * 1000) / 1000,
    axis,
    periodPx,
    isPeriodic: axis !== 'none',
  });
}

/**
 * Classifies a part's surface (flat, textured, periodic, reflective, transparent, mixed)
 * and extracts colour/luminance statistics in a single pass over the part's bounding box.
 */
export function analyzePartSurface(
  image: RgbaImage,
  mask: Uint8Array | null,
  box?: ScenePixelBox,
): SceneSurfaceDescriptor {
  const { width, height, data } = image;
  const region = box ?? (mask ? maskBoundingBox(mask, width, height, 128) : null) ?? { x: 0, y: 0, width, height };
  const x0 = Math.max(0, region.x);
  const y0 = Math.max(0, region.y);
  const x1 = Math.min(width, region.x + region.width);
  const y1 = Math.min(height, region.y + region.height);
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  const stride = area > 65_536 ? Math.max(1, Math.floor(Math.sqrt(area / 65_536))) : 1;

  let count = 0;
  let transparentCount = 0;
  let sumR = 0, sumG = 0, sumB = 0;
  let sumLuma = 0, sumLumaSq = 0;
  let sumChroma = 0;
  let sumGrad = 0, gradCount = 0;
  let specularCount = 0;

  for (let y = y0; y < y1; y += stride) {
    const row = y * width;
    for (let x = x0; x < x1; x += stride) {
      const idx = row + x;
      if (mask && mask[idx]! < 128) continue;
      const p = idx * 4;
      const a = data[p + 3]!;
      if (a < 16) { transparentCount++; continue; }
      const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      count++;
      sumR += r; sumG += g; sumB += b;
      sumLuma += luma; sumLumaSq += luma * luma;
      sumChroma += chroma;

      let localGrad = 0;
      if (x + stride < x1 && y + stride < y1) {
        const pr = (row + x + stride) * 4;
        const pd = ((y + stride) * width + x) * 4;
        const lr = 0.2126 * data[pr]! + 0.7152 * data[pr + 1]! + 0.0722 * data[pr + 2]!;
        const ld = 0.2126 * data[pd]! + 0.7152 * data[pd + 1]! + 0.0722 * data[pd + 2]!;
        localGrad = Math.hypot(luma - lr, luma - ld);
        sumGrad += localGrad;
        gradCount++;
      }
      if (luma >= 228 && chroma <= 26 && localGrad >= 18) specularCount++;
    }
  }

  if (count === 0) {
    const isTransparent = transparentCount > 0;
    return Object.freeze({
      kind: isTransparent ? 'transparent' : 'flat',
      flatness: 1,
      textureEnergy: 0,
      periodicity: Object.freeze({ score: 0, axis: 'none', periodPx: null, isPeriodic: false }),
      reflectivity: Object.freeze({ score: 0, specularFraction: 0, isReflective: false }),
      dominantRgb: Object.freeze([0, 0, 0] as const),
      meanLuma: 0,
      chromaMean: 0,
      isNeutral: true,
    });
  }

  const meanR = Math.round(sumR / count);
  const meanG = Math.round(sumG / count);
  const meanB = Math.round(sumB / count);
  const meanLuma = sumLuma / count;
  const lumaVariance = Math.max(0, sumLumaSq / count - meanLuma * meanLuma);
  const lumaStd = Math.sqrt(lumaVariance);
  const chromaMean = sumChroma / count;
  const meanGrad = gradCount > 0 ? sumGrad / gradCount : 0;
  const textureEnergy = Math.max(0, Math.min(1, meanGrad / 36));
  const flatness = Math.max(0, Math.min(1, 1 - Math.max(lumaStd / 45, textureEnergy)));

  const specularFraction = specularCount / count;
  const reflectivityScore = Math.max(0, Math.min(1, specularFraction * 8 + (lumaStd > 38 && specularFraction > 0.01 ? 0.25 : 0)));
  const reflectivity: SceneReflectivityDescriptor = Object.freeze({
    score: Math.round(reflectivityScore * 1000) / 1000,
    specularFraction: Math.round(specularFraction * 10000) / 10000,
    isReflective: specularFraction >= 0.025 && lumaStd >= 24,
  });

  const periodicity = detectPeriodicSurface(image, region, mask);
  const transparentRatio = transparentCount / (count + transparentCount);
  const kind: SceneSurfaceKind = transparentRatio > 0.8 ? 'transparent'
    : periodicity.isPeriodic ? 'periodic'
    : reflectivity.isReflective ? 'reflective'
    : flatness >= 0.72 && textureEnergy <= 0.16 ? 'flat'
    : textureEnergy >= 0.28 || lumaStd >= 26 ? 'textured'
    : 'mixed';

  return Object.freeze({
    kind,
    flatness: Math.round(flatness * 1000) / 1000,
    textureEnergy: Math.round(textureEnergy * 1000) / 1000,
    periodicity,
    reflectivity,
    dominantRgb: Object.freeze([meanR, meanG, meanB] as const),
    meanLuma: Math.round(meanLuma * 100) / 100,
    chromaMean: Math.round(chromaMean * 100) / 100,
    isNeutral: chromaMean <= 18,
  });
}

// ── 2. Straighten and Perspective Geometry ─────────────────────────────────────
function downsampleForStraighten(source: RgbaImage): RgbaImage {
  const ratio = Math.min(1, STRAIGHTEN_SAMPLE_EDGE / Math.max(source.width, source.height));
  if (ratio >= 1) return source;
  const width = Math.max(8, Math.round(source.width * ratio));
  const height = Math.max(8, Math.round(source.height * ratio));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height)) * source.width;
    for (let x = 0; x < width; x++) {
      const i = (row + Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width))) * 4;
      const o = (y * width + x) * 4;
      data[o] = source.data[i]!;
      data[o + 1] = source.data[i + 1]!;
      data[o + 2] = source.data[i + 2]!;
      data[o + 3] = source.data[i + 3]!;
    }
  }
  return { width, height, data };
}

/** Sobel edges of the straighten sample: x, y, unit normal (nx, ny) and capped weight, five floats per edge. */
interface AxisEdgeField {
  readonly edges: Float32Array;
  readonly edgeCount: number;
}

/** One edge field per geometry measurement, shared by both tilt axes (each axis used to rebuild it). */
function measureAxisEdgeField(sample: RgbaImage): AxisEdgeField | null {
  const { width, height, data } = sample;
  if (width < 8 || height < 8) return null;
  tier0AnalysisCounters.axisEdgeFields++;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (data[i * 4]! * 0.2126 + data[i * 4 + 1]! * 0.7152 + data[i * 4 + 2]! * 0.0722) * data[i * 4 + 3]! / 255;
  }
  const edges = new Float32Array(width * height * 5);
  let edgeCount = 0;
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;
      const gx = -gray[i - width - 1]! + gray[i - width + 1]! - 2 * gray[i - 1]! + 2 * gray[i + 1]! - gray[i + width - 1]! + gray[i + width + 1]!;
      const gy = -gray[i - width - 1]! - 2 * gray[i - width]! - gray[i - width + 1]! + gray[i + width - 1]! + 2 * gray[i + width]! + gray[i + width + 1]!;
      const weight = Math.hypot(gx, gy);
      if (weight < 70) continue;
      const edge = edgeCount++ * 5;
      edges[edge] = x;
      edges[edge + 1] = y;
      edges[edge + 2] = gx / weight;
      edges[edge + 3] = gy / weight;
      edges[edge + 4] = Math.min(100, weight);
    }
  }
  return { edges, edgeCount };
}

/**
 * Computes axis-separated vertical and horizontal roll estimates so perspective-sloped
 * horizontal edges do not override plumb architectural verticals.
 */
function measureAxisPeak(sample: RgbaImage, field: AxisEdgeField | null, axis: SceneTiltAxis): { degrees: number | null; confidence: number } {
  const { width, height } = sample;
  if (!field) return { degrees: null, confidence: 0 };
  const { edges: allEdges, edgeCount } = field;
  if (edgeCount < 20) return { degrees: null, confidence: 0 };
  // Keep only edges that can vote at some angle, in their original order (so every vote sum adds the same values in
  // the same order). Angles span +-15 deg, so |s| <= sin 15 deg < 0.2589 and c >= cos 15 deg > 0.9659, and |ny| <= 1:
  // a vertical vote needs |nx*c + ny*s| > 0.96, impossible when |nx| < 0.7 (bound 0.7 + 0.2589 < 0.96); a horizontal
  // vote needs it < 0.28, impossible when |nx| > 0.6 (bound 0.6 * 0.9659 - 0.2589 > 0.32).
  const kept = new Float32Array(edgeCount * 5);
  let keptCount = 0;
  for (let edge = 0; edge < edgeCount * 5; edge += 5) {
    const nx = Math.abs(allEdges[edge + 2]!), y = allEdges[edge + 1]!;
    const canVote = axis === 'vertical' ? nx >= 0.7 : nx <= 0.6 && y > height * 0.15 && y < height * 0.8;
    if (!canVote) continue;
    kept.set(allEdges.subarray(edge, edge + 5), keptCount++ * 5);
  }
  const edges = kept;
  const vertical = axis === 'vertical';
  const radius = Math.ceil(Math.hypot(width, height));
  const scores: number[] = [];
  const windowSums = new Float64Array(radius * 2 + 1);
  for (let step = -60; step <= 60; step++) {
    const angle = step * Math.PI / 720;
    const c = Math.cos(angle), s = Math.sin(angle);
    const votes = new Float32Array(radius * 2 + 1);
    const end = keptCount * 5;
    if (vertical) {
      for (let edge = 0; edge < end; edge += 5) {
        if (Math.abs(edges[edge + 2]! * c + edges[edge + 3]! * s) > 0.96) {
          votes[Math.round(edges[edge]! * c + edges[edge + 1]! * s) + radius]! += edges[edge + 4]!;
        }
      }
    } else {
      // Kept horizontal edges already satisfy the row band (0.15 h, 0.8 h).
      for (let edge = 0; edge < end; edge += 5) {
        if (Math.abs(edges[edge + 2]! * c + edges[edge + 3]! * s) < 0.28) {
          votes[Math.round(-edges[edge]! * s + edges[edge + 1]! * c) + radius]! += edges[edge + 4]!;
        }
      }
    }
    // Three-bin window sums, each the same left-to-right double sum the line search used to redo per pass.
    for (let i = 2; i < votes.length - 2; i++) windowSums[i] = votes[i - 1]! + votes[i]! + votes[i + 1]!;
    const selected: number[] = [];
    let score = 0;
    for (let line = 0; line < 3; line++) {
      let bestValue = 0, bestIndex = -1;
      for (let i = 2; i < votes.length - 2; i++) {
        let near = false;
        for (let k = 0; k < selected.length; k++) if (Math.abs(selected[k]! - i) < 8) { near = true; break; }
        if (near) continue;
        const value = windowSums[i]!;
        if (value > bestValue) { bestValue = value; bestIndex = i; }
      }
      if (bestIndex < 0) break;
      selected.push(bestIndex);
      score += bestValue;
    }
    const prior = Math.exp(-Math.abs(step) / 240);
    scores.push(score / (axis === 'vertical' ? height : width) * prior);
  }
  let best = 0;
  let sum = scores[0] ?? 0;
  for (let i = 1; i < scores.length; i++) {
    sum += scores[i]!;
    if (scores[i]! > scores[best]!) best = i;
  }
  const peak = scores[best] ?? 0;
  const average = sum / Math.max(1, scores.length);
  const confidence = peak > 0 ? Math.max(0, Math.min(1, 1 - average / peak)) : 0;
  if (!Number.isFinite(confidence) || confidence < 0.18) return { degrees: null, confidence: 0 };
  const deg = (-(best - 60) * 180) / 720;
  const clamped = Math.max(-GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, Math.min(GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, deg));
  return { degrees: Math.round(clamped * 1000) / 1000, confidence: Math.round(confidence * 1000) / 1000 };
}

export function measureSceneGeometry(
  source: RgbaImage,
  native: Size,
  backdrop: SceneGeometry['backdrop'],
  backdropRgb: readonly [number, number, number] | null,
  partBounds: Readonly<Record<string, ScenePartBounds>>,
  floorBounds?: ScenePixelBox | null,
): SceneGeometry {
  const sample = downsampleForStraighten(source);
  const edgeField = measureAxisEdgeField(sample);
  const vertical = measureAxisPeak(sample, edgeField, 'vertical');
  const horizontal = measureAxisPeak(sample, edgeField, 'horizontal');
  const legacyProposal = proposeStraighten(sample);

  const axisDivergenceDegrees = vertical.degrees !== null && horizontal.degrees !== null
    ? Math.round(Math.abs(vertical.degrees - horizontal.degrees) * 1000) / 1000
    : null;
  const hasPerspectiveSlope = axisDivergenceDegrees !== null && axisDivergenceDegrees > PERSPECTIVE_DIVERGENCE_THRESHOLD_DEG;

  let chosenAxis: 'vertical' | 'horizontal' | null = null;
  let recommendedRollDegrees: number | null = null;
  if (vertical.degrees !== null && vertical.confidence >= 0.30) {
    // Architectural verticals remain plumb under 1-point perspective while horizontal floor/ceiling lines converge.
    chosenAxis = 'vertical';
    recommendedRollDegrees = Math.abs(vertical.degrees) >= 0.25 ? vertical.degrees : null;
  } else if (vertical.degrees !== null && horizontal.degrees !== null && hasPerspectiveSlope) {
    // Disagreement between axes indicates perspective slope rather than pure camera roll; prefer plumb verticals.
    chosenAxis = 'vertical';
    recommendedRollDegrees = Math.abs(vertical.degrees) >= 0.25 ? vertical.degrees : null;
  } else if (vertical.degrees !== null && vertical.confidence >= horizontal.confidence * 0.8) {
    chosenAxis = 'vertical';
    recommendedRollDegrees = Math.abs(vertical.degrees) >= 0.25 ? vertical.degrees : null;
  } else if (horizontal.degrees !== null) {
    chosenAxis = 'horizontal';
    recommendedRollDegrees = Math.abs(horizontal.degrees) >= 0.25 ? horizontal.degrees : null;
  } else if (legacyProposal) {
    const deg = Math.max(-GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, Math.min(GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, legacyProposal.angle * 180 / Math.PI));
    recommendedRollDegrees = Math.abs(deg) >= 0.25 ? Math.round(deg * 1000) / 1000 : null;
  }

  const tilt: SceneTiltGeometry = Object.freeze({
    verticalDegrees: vertical.degrees,
    verticalConfidence: vertical.confidence,
    horizontalDegrees: horizontal.degrees,
    horizontalConfidence: horizontal.confidence,
    chosenAxis,
    recommendedRollDegrees,
    axisDivergenceDegrees,
  });

  const horizonYFraction = floorBounds
    ? Math.round((floorBounds.y / Math.max(1, source.height)) * 1000) / 1000
    : null;
  const perspective: ScenePerspectiveGeometry = Object.freeze({
    horizonYFraction,
    hasPerspectiveSlope,
    vanishingDivergenceDegrees: axisDivergenceDegrees,
  });

  return Object.freeze({
    native: Object.freeze({ width: native.width, height: native.height }),
    working: Object.freeze({ width: source.width, height: source.height }),
    backdrop,
    backdropRgb: backdropRgb ? Object.freeze([backdropRgb[0], backdropRgb[1], backdropRgb[2]] as const) : null,
    tilt,
    perspective,
    partBounds: Object.freeze({ ...partBounds }),
  });
}

// ── 3. Scene Relations ─────────────────────────────────────────────────────────
function boxesOverlap(a: ScenePixelBox, b: ScenePixelBox, pad = 0): boolean {
  return a.x - pad < b.x + b.width && a.x + a.width + pad > b.x
    && a.y - pad < b.y + b.height && a.y + a.height + pad > b.y;
}

function intersectionBox(a: ScenePixelBox, b: ScenePixelBox): ScenePixelBox | null {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/**
 * Derives spatial and semantic relations (attached-to, occludes, rests-on, contains, overlaps)
 * between known parts from their masks and bounds.
 */
export function deriveSceneRelations(parts: readonly ScenePart[], working: Size, native: Size): readonly ScenePartRelation[] {
  const relations: ScenePartRelation[] = [];
  const masks = new Map<string, Uint8Array>();
  for (const part of parts) {
    masks.set(part.name, part.mask.resolveWorkingMask());
  }

  const measureMaskPair = (a: ScenePart, b: ScenePart) => {
    const ma = masks.get(a.name)!;
    const mb = masks.get(b.name)!;
    const inter = intersectionBox(a.bounds.working, b.bounds.working);
    if (!inter) return { overlapPx: 0, areaA: 0, areaB: 0, contact: null as ScenePixelBox | null };
    let overlapPx = 0;
    let minX = working.width, minY = working.height, maxX = -1, maxY = -1;
    const w = working.width;
    for (let y = inter.y; y < inter.y + inter.height; y++) {
      const row = y * w;
      for (let x = inter.x; x < inter.x + inter.width; x++) {
        const idx = row + x;
        if (ma[idx]! >= 128 && mb[idx]! >= 128) {
          overlapPx++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    const areaA = Math.max(1, Math.round(a.coverage * working.width * working.height));
    const areaB = Math.max(1, Math.round(b.coverage * working.width * working.height));
    const contact = maxX >= 0
      ? buildScenePartBounds({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, working, native).native
      : null;
    return { overlapPx, areaA, areaB, contact };
  };

  const product = parts.find(p => p.kind === 'product');
  const floor = parts.find(p => p.kind === 'floor');
  const backdrop = parts.find(p => p.kind === 'backdrop');

  for (const part of parts) {
    if ((part.kind === 'cast-shadow' || part.kind === 'contact-shadow') && product) {
      relations.push(Object.freeze({
        kind: 'attached-to',
        subject: part.name,
        object: product.name,
        confidence: 0.9,
      }));
      if (floor) {
        relations.push(Object.freeze({
          kind: 'rests-on',
          subject: part.name,
          object: floor.name,
          confidence: 0.85,
        }));
      }
    }
    if (part.kind === 'product' && floor) {
      const pBottom = part.bounds.working.y + part.bounds.working.height;
      const fTop = floor.bounds.working.y;
      if (pBottom >= fTop - Math.max(4, Math.round(working.height * 0.04))) {
        const contactY = Math.max(0, Math.min(working.height - 2, pBottom - 2));
        const contact = buildScenePartBounds({
          x: part.bounds.working.x, y: contactY, width: part.bounds.working.width, height: Math.min(4, working.height - contactY),
        }, working, native).native;
        relations.push(Object.freeze({
          kind: 'rests-on',
          subject: part.name,
          object: floor.name,
          confidence: 0.82,
          contactBand: contact,
        }));
      }
    }
    if ((part.kind === 'product-subpart' || part.kind === 'glass-pane' || part.kind === 'label') && product && part.name !== product.name) {
      const { overlapPx, areaA } = measureMaskPair(part, product);
      if (overlapPx / areaA >= 0.45 || boxesOverlap(part.bounds.working, product.bounds.working)) {
        relations.push(Object.freeze({
          kind: 'contains',
          subject: product.name,
          object: part.name,
          confidence: Math.min(0.95, Math.max(0.6, overlapPx / areaA)),
          overlapFraction: Math.round((overlapPx / areaA) * 1000) / 1000,
        }));
      }
    }
    if ((part.kind === 'text' || part.kind === 'mark' || part.kind === 'logo') && product) {
      const { overlapPx, areaA, contact } = measureMaskPair(part, product);
      const frac = overlapPx / areaA;
      if (frac >= 0.15) {
        relations.push(Object.freeze({
          kind: 'occludes',
          subject: part.name,
          object: product.name,
          confidence: Math.min(0.95, 0.5 + frac * 0.45),
          overlapFraction: Math.round(frac * 1000) / 1000,
          ...(contact ? { contactBand: contact } : {}),
        }));
      } else if (backdrop) {
        relations.push(Object.freeze({
          kind: 'attached-to',
          subject: part.name,
          object: backdrop.name,
          confidence: 0.85,
        }));
      }
    }
    if ((part.kind === 'person' || part.kind === 'occluder') && product) {
      const { overlapPx, areaA, areaB, contact } = measureMaskPair(part, product);
      if (overlapPx > 0) {
        const frac = overlapPx / Math.min(areaA, areaB);
        if (frac >= 0.02) {
          relations.push(Object.freeze({
            kind: 'occludes',
            subject: part.name,
            object: product.name,
            confidence: Math.min(0.95, 0.6 + frac * 0.35),
            overlapFraction: Math.round((overlapPx / areaB) * 1000) / 1000,
            ...(contact ? { contactBand: contact } : {}),
          }));
        }
      } else if (boxesOverlap(part.bounds.working, product.bounds.working, Math.max(4, Math.round(working.width * 0.02)))) {
        relations.push(Object.freeze({
          kind: 'adjacent-to',
          subject: part.name,
          object: product.name,
          confidence: 0.75,
        }));
      }
    }
  }
  return Object.freeze(relations);
}
// ── 4. Product and Mark Mask Extraction ────────────────────────────────────────

/**
 * Extracts tight foreground mark components inside a box relative to the box's surrounding ring.
 * Prevents full-box inpainting from smearing adjacent clean product texture, seams, or vents.
 */
export function extractMarkComponentMask(
  source: RgbaImage,
  box: ScenePixelBox,
  ringPad = 14,
): { mask: Uint8Array; core: Uint8Array; bounds: ScenePixelBox } | null {
  const { width, height, data } = source;
  const x0 = Math.max(0, box.x);
  const y0 = Math.max(0, box.y);
  const x1 = Math.min(width, box.x + box.width);
  const y1 = Math.min(height, box.y + box.height);
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;

  const rx0 = Math.max(0, x0 - ringPad);
  const ry0 = Math.max(0, y0 - ringPad);
  const rx1 = Math.min(width, x1 + ringPad);
  const ry1 = Math.min(height, y1 + ringPad);
  const ringR: number[] = [], ringG: number[] = [], ringB: number[] = [];
  for (let y = ry0; y < ry1; y++) {
    const row = y * width;
    for (let x = rx0; x < rx1; x++) {
      if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
      const p = (row + x) * 4;
      if (data[p + 3]! < 128) continue;
      ringR.push(data[p]!);
      ringG.push(data[p + 1]!);
      ringB.push(data[p + 2]!);
    }
  }
  if (ringR.length < 16) return null;
  ringR.sort((a, b) => a - b);
  ringG.sort((a, b) => a - b);
  ringB.sort((a, b) => a - b);
  const mid = Math.floor(ringR.length / 2);
  const bgR = ringR[mid]!, bgG = ringG[mid]!, bgB = ringB[mid]!;
  const p90 = Math.min(ringR.length - 1, Math.floor(ringR.length * 0.9));
  const p10 = Math.floor(ringR.length * 0.1);
  const ringSpread = Math.max(ringR[p90]! - ringR[p10]!, ringG[p90]! - ringG[p10]!, ringB[p90]! - ringB[p10]!);
  const threshold = Math.max(18, Math.min(54, Math.round(ringSpread * 0.85 + 14)));

  const bw = x1 - x0, bh = y1 - y0;
  const local = new Uint8Array(bw * bh);
  let fgCount = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    const lrow = (y - y0) * bw;
    for (let x = x0; x < x1; x++) {
      const p = (row + x) * 4;
      if (data[p + 3]! < 128) continue;
      const diff = Math.max(Math.abs(data[p]! - bgR), Math.abs(data[p + 1]! - bgG), Math.abs(data[p + 2]! - bgB));
      if (diff >= threshold) {
        local[lrow + (x - x0)] = 1;
        fgCount++;
      }
    }
  }
  if (fgCount < 4) return null;

  const { components, labels } = labelComponents(local, bw, bh, 8);
  const keptIds = new Set(components.filter(c => c.pixels >= 4).map(c => c.id));
  if (keptIds.size === 0) return null;

  // Dilate kept foreground components by 2 px inside the box to capture antialias edges.
  const mask = new Uint8Array(width * height);
  const core = new Uint8Array(width * height);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      if (!keptIds.has(labels[ly * bw + lx]!)) continue;
      const gx = x0 + lx;
      const gy = y0 + ly;
      core[gy * width + gx] = 255;
      for (let dy = -2; dy <= 2; dy++) {
        const ny = gy + dy;
        if (ny < y0 || ny >= y1) continue;
        const nrow = ny * width;
        for (let dx = -2; dx <= 2; dx++) {
          const nx = gx + dx;
          if (nx < x0 || nx >= x1) continue;
          mask[nrow + nx] = 255;
          if (nx < minX) minX = nx;
          if (nx > maxX) maxX = nx;
          if (ny < minY) minY = ny;
          if (ny > maxY) maxY = ny;
        }
      }
    }
  }
  if (maxX < 0) return null;
  return { mask, core, bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } };
}

/** An isolated alpha cutout can establish one product even when it fills the frame. */
export function isolatedSourceProductMask(source: RgbaImage): Uint8Array | null {
  const { width, height, data } = source;
  const touchesTransparentBorder = (index: number) => data[index * 4 + 3]! < 128;
  const horizontal = Array.from({ length: width }, (_, x) => x);
  const vertical = Array.from({ length: height }, (_, y) => y * width);
  if (!horizontal.some(x => touchesTransparentBorder(x) || touchesTransparentBorder(x + (height - 1) * width))
    && !vertical.some(row => touchesTransparentBorder(row) || touchesTransparentBorder(row + width - 1))) return null;
  const alpha = Uint8Array.from({ length: width * height }, (_, i) => data[i * 4 + 3]!);
  const { components } = labelComponents(alpha, width, height, 4);
  return components.length === 1 ? alpha : null;
}

type OutlineSource = Readonly<{ data: Uint8Array | Uint8ClampedArray; width: number; height: number }>;

/** How far a finder's outline can lie off the object's own: a finder works on a small copy, so more on a large photo. */
export const outlineReach = ({ width, height }: Readonly<{ width: number; height: number }>) => Math.max(3, Math.ceil(Math.max(width, height) / 256));
const OUTLINE_MIN_CONTRAST = 12;

/**
 * A finder's mask with its outline moved onto the object's own, by at most `outlineReach` pixels. A pixel inside that
 * looks like the picture past the outline and not like the object is a spill over a neighbour, and goes; a pixel outside
 * that is the object's colour, or a blend with what lies past it that is mostly the object, is its rim, and is taken in
 * (a third colour is a neighbour). Where nothing tells the object from what lies past it, the outline draws back, but
 * keeps a line drawn there: a box with the floor's colour shows by its edge alone.
 */
export function settleFoundOutline(mask: Uint8Array, { data, width, height }: OutlineSource): Uint8Array {
  const reach = outlineReach({ width, height });
  const out = mask.slice(), within = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
  const inside = (x: number, y: number) => within(x, y) && mask[y * width + x]! >= 128;
  const difference = (a: number, b: number) => Math.max(...[0, 1, 2].map(c => Math.abs(data[a * 4 + c]! - data[b * 4 + c]!)));
  const nearOutline = new Uint8Array(mask.length);
  const mark = (i: number, step: number, along: number, count: number) => {
    if (along + 1 >= count || (mask[i]! >= 128) === (mask[i + step]! >= 128)) return;
    for (let k = Math.max(-along, 1 - reach); k <= reach && along + k < count; k++) nearOutline[i + k * step] = 1;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    mark(y * width + x, 1, x, width);
    mark(y * width + x, width, y, height);
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (nearOutline[y * width + x]) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    // (dx, dy) leads out of the object; `first` is the first pixel outside it, `core` lies safely in and `past` safely out.
    const own = inside(x, y);
    let k = 1;
    while (k <= reach && inside(x + dx * k * (own ? 1 : -1), y + dy * k * (own ? 1 : -1)) === own) k++;
    if (k > reach) continue;
    const first = own ? k : 1 - k, core = first - 1 - reach, past = first + (own ? 1 : reach + 1);
    if (!within(x + dx * past, y + dy * past) || inside(x + dx * past, y + dy * past) || !inside(x + dx * core, y + dy * core)) continue;
    const i = y * width + x, outer = i + (dy * width + dx) * past, inner = i + (dy * width + dx) * core;
    const contrast = difference(outer, inner), toOuter = difference(i, outer), toInner = difference(i, inner);
    if (contrast <= OUTLINE_MIN_CONTRAST) {
      const far = first + reach + 1, fx = x + dx * far, fy = y + dy * far;
      if (!own || toInner > OUTLINE_MIN_CONTRAST || !within(fx, fy) || difference(fy * width + fx, inner) > OUTLINE_MIN_CONTRAST) continue;
      out[i] = 0;
      break;
    }
    // A blend fades from pixel to pixel; a neighbour between the two in colour stays the same.
    const rim = toInner <= OUTLINE_MIN_CONTRAST || toInner < toOuter && toInner + toOuter <= contrast * 1.15 + OUTLINE_MIN_CONTRAST
      && difference(i + dy * width + dx, outer) < toOuter * 0.75;
    // The object's colour running on past the reach is a neighbour in that colour, not a rim the finder missed.
    if (!own && difference(outer - (dy * width + dx), inner) * 2 < contrast) continue;
    if (own ? toOuter * 2 < toInner : rim) { out[i] = own ? 0 : 255; break; }
  }
  return out;
}

/** Levels by which a pixel differs from the surface around an object before it shows as something else. */
const SURFACE_MIN_DIFFERENCE = 12;
/** Least share of a finder's answer that a thing standing free inside it takes. */
const FREE_THING_MIN_SHARE = 0.02;
/** Least share of that answer through which the surface shows. */
const OPEN_MIN_SHARE = 0.2;

/**
 * The pixels of `object` that show against the surface expected there: unlike the nearest surface to the left, right,
 * above and below, and unlike their mix by distance. A white product's own white on a white floor does not show.
 */
export function pixelsUnlikeSurface(object: Uint8Array, covered: Uint8Array, { data, width, height }: OutlineSource): readonly number[] {
  const count = width * height, nearest = [-1, 1, -width, width].map(step => {
    const from = new Int32Array(count).fill(-1);
    for (let k = 0; k < count; k++) {
      const i = step < 0 ? k : count - 1 - k, x = i % width, next = i + step;
      if (!covered[i]) from[i] = i;
      else if (next >= 0 && next < count && (Math.abs(step) !== 1 || x + step >= 0 && x + step < width)) from[i] = from[next]!;
    }
    return { from, step: Math.abs(step) };
  });
  const visible: number[] = [], unlike = (i: number, colour: readonly number[]) =>
    colour.some((value, c) => Math.abs(value - data[i * 4 + c]!) > SURFACE_MIN_DIFFERENCE);
  for (let i = 0; i < count; i++) {
    if (!object[i]) continue;
    const mix = [0, 0, 0];
    let weight = 0, shows = true;
    for (const { from, step } of nearest) {
      const at = from[i]!;
      if (at < 0) continue;
      const colour = [data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!], w = step / Math.max(step, Math.abs(at - i));
      shows &&= unlike(i, colour);
      weight += w;
      for (let c = 0; c < 3; c++) mix[c]! += colour[c]! * w;
    }
    if (weight && shows && unlike(i, mix.map(value => value / weight))) visible.push(i);
  }
  return visible;
}

/**
 * Whether a finder's answer reads as something open (a frame, a crate, a holder) with another thing standing free inside
 * it: what shows at the answer's outline is parted from what shows further in by the surface seen between them.
 */
export function holdsFreeStandingThing(found: Uint8Array, source: OutlineSource): boolean {
  const { width, height } = source, object = found.map(value => value >= 128 ? 1 : 0);
  const visible = pixelsUnlikeSurface(object, object, source), shows = new Uint8Array(object.length);
  const pixels = object.reduce((sum, value) => sum + value, 0);
  if (pixels - visible.length < OPEN_MIN_SHARE * pixels) return false;
  for (const i of visible) shows[i] = 1;
  const reach = outlineReach(source);
  const nearEdge = (i: number) => {
    const x = i % width, y = (i - x) / width;
    for (let k = 1; k <= reach + 1; k++) {
      if (x < k || y < k || x + k >= width || y + k >= height || !object[i - k] || !object[i + k] || !object[i - k * width] || !object[i + k * width]) return true;
    }
    return false;
  };
  const stack = visible.filter(nearEdge);
  if (!stack.length) return false;
  for (const i of stack) shows[i] = 0;
  while (stack.length) {
    const i = stack.pop()!, x = i % width;
    for (const dy of [-width, 0, width]) for (const dx of [-1, 0, 1]) {
      const next = i + dy + dx;
      if (next < 0 || next >= shows.length || x + dx < 0 || x + dx >= width || !shows[next]) continue;
      shows[next] = 0;
      stack.push(next);
    }
  }
  return shows.reduce((sum, value) => sum + value, 0) >= FREE_THING_MIN_SHARE * pixels;
}

/** Joins adjacent detections only when their distinct pixels account for one measured silhouette. */
export function mergeWholeProductMasks(
  candidates: readonly Uint8Array[],
  product: Uint8Array,
  width: number,
): Uint8Array | null {
  if (candidates.length < 2 || candidates.length > 6) return null;
  const owners = new Uint8Array(product.length);
  const union = new Uint8Array(product.length);
  for (const [index, alpha] of candidates.entries()) {
    const bit = 1 << index;
    let inside = 0;
    let outside = 0;
    for (let i = 0; i < product.length; i++) {
      const value = alpha[i]!;
      const silhouette = product[i]!;
      if (value >= 128) {
        if (silhouette >= 128) {
          inside++;
          owners[i] |= bit;
        } else outside++;
      }
      union[i] = Math.max(union[i]!, Math.min(value, silhouette));
    }
    if (inside < 4 || outside > inside * 0.02) return null;
  }

  const neighbours = candidates.map(() => 0);
  const unique = candidates.map(() => 0);
  let coverage = 0;
  let productPixels = 0;
  for (let i = 0; i < product.length; i++) {
    if (product[i]! >= 128) productPixels++;
    const owner = owners[i]!;
    if (!owner) continue;
    coverage++;
    if ((owner & (owner - 1)) === 0) unique[Math.log2(owner)]++;
    const adjacent = owner | (i % width > 0 ? owners[i - 1]! : 0)
      | (i % width < width - 1 ? owners[i + 1]! : 0)
      | (owners[i - width] ?? 0) | (owners[i + width] ?? 0);
    if ((adjacent & (adjacent - 1)) === 0) continue;
    for (let j = 0; j < candidates.length; j++) {
      if (owner & (1 << j)) neighbours[j] |= adjacent;
    }
  }
  // A dominant mask plus duplicate detections is already a whole-product candidate.
  if (coverage < productPixels * 0.8 || unique.some(count => count < productPixels * 0.03)) return null;
  let reached = 1;
  for (let pass = 1; pass < candidates.length; pass++) {
    for (let j = 0; j < candidates.length; j++) {
      if (reached & (1 << j)) reached |= neighbours[j]!;
    }
  }
  return reached === (1 << candidates.length) - 1 ? union : null;
}

/**
 * Projects a working-grid alpha8 mask onto a native ROI using bilinear interpolation,
 * with lightweight edge-guided snapping when the native RGBA crop is provided.
 */
export function refineMaskToNativeRoi(
  workingAlpha: Uint8Array,
  working: Size,
  native: Size,
  roi: ScenePixelBox,
  sourceNativeCrop?: RgbaImage,
): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  const sameGrid = working.width === native.width && working.height === native.height;
  if (sameGrid) {
    for (let y = 0; y < roi.height; y++) {
      const sy = roi.y + y;
      if (sy < 0 || sy >= working.height) continue;
      const srcRow = sy * working.width;
      const dstRow = y * roi.width;
      for (let x = 0; x < roi.width; x++) {
        const sx = roi.x + x;
        if (sx < 0 || sx >= working.width) continue;
        out[dstRow + x] = workingAlpha[srcRow + sx]!;
      }
    }
    return out;
  }

  // Bilinear upsampling from working grid to native ROI.
  const scaleX = working.width / Math.max(1, native.width);
  const scaleY = working.height / Math.max(1, native.height);
  for (let y = 0; y < roi.height; y++) {
    const fy = (roi.y + y + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(working.height - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(working.height - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, fy - y0));
    const r0 = y0 * working.width;
    const r1 = y1 * working.width;
    const dstRow = y * roi.width;
    for (let x = 0; x < roi.width; x++) {
      const fx = (roi.x + x + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(working.width - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(working.width - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, fx - x0));
      const v00 = workingAlpha[r0 + x0]!;
      const v10 = workingAlpha[r0 + x1]!;
      const v01 = workingAlpha[r1 + x0]!;
      const v11 = workingAlpha[r1 + x1]!;
      const top = v00 + (v10 - v00) * tx;
      const bot = v01 + (v11 - v01) * tx;
      out[dstRow + x] = Math.round(top + (bot - top) * ty);
    }
  }

  // Optional edge-guided refinement in the boundary band (0 < alpha < 255) when native pixels are supplied.
  if (sourceNativeCrop && sourceNativeCrop.width === roi.width && sourceNativeCrop.height === roi.height) {
    const { data } = sourceNativeCrop;
    const refined = out.slice();
    const w = roi.width, h = roi.height;
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const idx = row + x;
        const a = out[idx]!;
        if (a === 0 || a === 255) continue;
        // Compare pixel colour against nearby solid foreground (alpha >= 240) and background (alpha <= 15).
        let fgR = 0, fgG = 0, fgB = 0, fgN = 0;
        let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          const nrow = ny * w;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const nIdx = nrow + nx;
            const na = out[nIdx]!;
            const np = nIdx * 4;
            if (na >= 240) { fgR += data[np]!; fgG += data[np + 1]!; fgB += data[np + 2]!; fgN++; }
            else if (na <= 15) { bgR += data[np]!; bgG += data[np + 1]!; bgB += data[np + 2]!; bgN++; }
          }
        }
        if (fgN === 0 || bgN === 0) continue;
        fgR /= fgN; fgG /= fgN; fgB /= fgN;
        bgR /= bgN; bgG /= bgN; bgB /= bgN;
        const p = idx * 4;
        const dFg = Math.hypot(data[p]! - fgR, data[p + 1]! - fgG, data[p + 2]! - fgB);
        const dBg = Math.hypot(data[p]! - bgR, data[p + 1]! - bgG, data[p + 2]! - bgB);
        const denom = dFg + dBg;
        if (denom > 12) {
          const guided = Math.round((dBg / denom) * 255);
          refined[idx] = Math.round(a * 0.4 + guided * 0.6);
        }
      }
    }
    return refined;
  }
  return out;
}
// ── 5. Hardware, Holes, and Detached Marks ─────────────────────────────────────

/**
 * Classical `auto-hardware` detector inside an enclosing part mask: finds neutral metallic handles,
 * chrome trims, dark recesses, and bright specular hardware fittings while leaving chromatic painted
 * surfaces untouched.
 */
export function extractAutoHardwareMask(source: RgbaImage, insideMask: Uint8Array, method: 'legacy' | 'material' = 'legacy'): Uint8Array | null {
  if (method === 'material') return detectRecolorHardware(source, insideMask);
  const { width, height, data } = source;
  const n = width * height;
  if (insideMask.length !== n) return null;
  const sats: number[] = [];
  for (let i = 0; i < n; i++) {
    if (insideMask[i]! < 128) continue;
    const o = i * 4;
    if (data[o + 3]! < 128) continue;
    const r = data[o]!, g = data[o + 1]!, b = data[o + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if ((luma > 236 && maxC - minC < 14) || luma < 28) continue;
    sats.push((maxC - minC) / Math.max(1, maxC));
  }
  if (sats.length < 32) return null;
  sats.sort((a, b) => a - b);
  const medSat = sats[Math.floor(sats.length * 0.5)]!;
  const isChromatic = medSat >= 0.14;
  const raw = new Uint8Array(n);
  let hits = 0;
  for (let i = 0; i < n; i++) {
    if (insideMask[i]! < 128) continue;
    const o = i * 4;
    if (data[o + 3]! < 128) continue;
    const r = data[o]!, g = data[o + 1]!, b = data[o + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const sat = (maxC - minC) / Math.max(1, maxC);
    const isHole = luma > 236 && maxC - minC < 14;
    const isDark = luma < 28;
    const isNeutralRim = isChromatic && sat < medSat * 0.35 && luma > 120;
    if (isHole || isDark || isNeutralRim) {
      raw[i] = 255;
      hits++;
    }
  }
  return hits >= 8 && hits < n * 0.85 ? raw : null;
}

/**
 * Extracts interior background holes enclosed within a part silhouette: combines topological holes
 * of the mask (`computeHolesOf`) with enclosed studio-white pockets on non-white surfaces.
 */
export function extractInteriorHolesMask(
  source: RgbaImage,
  insideMask: Uint8Array,
  backdropRgb: readonly [number, number, number] | null,
): Uint8Array | null {
  const { width, height, data } = source;
  const n = width * height;
  if (insideMask.length !== n) return null;

  const holes = computeHolesOf(insideMask, width, height);
  let count = 0;
  for (let i = 0; i < n; i++) if (holes[i]! >= 128) count++;

  // On studio-white backdrops with a non-white subject, also detect enclosed studio-white cutouts
  // whose pixels were absorbed by a tight convex or dilated subject silhouette.
  const isWhiteBackdrop = backdropRgb !== null
    && Math.min(backdropRgb[0], backdropRgb[1], backdropRgb[2]) >= 225
    && Math.max(backdropRgb[0], backdropRgb[1], backdropRgb[2]) - Math.min(backdropRgb[0], backdropRgb[1], backdropRgb[2]) <= 18;
  if (isWhiteBackdrop) {
    let sumL = 0;
    let inCount = 0;
    for (let i = 0; i < n; i++) {
      if (insideMask[i]! < 128) continue;
      const o = i * 4;
      sumL += 0.2126 * data[o]! + 0.7152 * data[o + 1]! + 0.0722 * data[o + 2]!;
      inCount++;
    }
    const meanSubjectLuma = inCount > 0 ? sumL / inCount : 255;
    if (meanSubjectLuma < 220) {
      const nonWhite = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (insideMask[i]! < 128) continue;
        const o = i * 4;
        const r = data[o]!, g = data[o + 1]!, b = data[o + 2]!;
        const isWhitePx = Math.min(r, g, b) >= 232 && Math.max(r, g, b) - Math.min(r, g, b) <= 14;
        if (!isWhitePx) nonWhite[i] = 255;
      }
      const whiteHoles = computeHolesOf(nonWhite, width, height);
      for (let i = 0; i < n; i++) {
        if (whiteHoles[i]! >= 128 && insideMask[i]! >= 128 && holes[i]! < 128) {
          holes[i] = 255;
          count++;
        }
      }
    }
  }
  return count >= 8 ? holes : null;
}

/**
 * Extracts detached non-backdrop marks/captions sitting in a plain studio margin clear of the product
 * (and clear of already-detected corner marks), returning tight component masks rather than rectangles.
 */
export function extractDetachedMarginMarks(
  source: RgbaImage,
  productMask: Uint8Array,
  backdropRgb: readonly [number, number, number],
  excludeMask?: Uint8Array | null,
): readonly Readonly<{ mask: Uint8Array; core: Uint8Array; bounds: ScenePixelBox }>[] {
  const { width, height, data } = source;
  const n = width * height;
  if (productMask.length !== n) return [];

  const prodBin = new Uint8Array(n);
  for (let i = 0; i < n; i++) prodBin[i] = productMask[i]! >= 128 ? 1 : 0;
  const guardedProd = dilate(prodBin, width, height, 4);
  const detached = new Uint8Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    if (guardedProd[i] || (excludeMask && excludeMask[i]! >= 128)) continue;
    const o = i * 4;
    if (data[o + 3]! < 128) continue;
    const d = Math.max(
      Math.abs(data[o]! - backdropRgb[0]),
      Math.abs(data[o + 1]! - backdropRgb[1]),
      Math.abs(data[o + 2]! - backdropRgb[2]),
    );
    if (d >= 20) {
      detached[i] = 1;
      total++;
    }
  }
  if (total < 6 || total > n * 0.25) return [];

  // Group nearby detached strokes/letters (e.g. a margin caption line) via 4 px dilation before labelling.
  const grouped = dilate(detached, width, height, 4);
  const { components, labels } = labelComponents(grouped, width, height, 8);
  const significant = components
    .filter(c => c.pixels >= 16)
    .sort((a, b) => b.pixels - a.pixels)
    .slice(0, 6);

  const results: { readonly mask: Uint8Array; readonly core: Uint8Array; readonly bounds: ScenePixelBox }[] = [];
  for (const comp of significant) {
    // A component's labels lie inside its box, and a radius-2 dilation of them inside that box grown by 2, so the
    // per-component passes visit only that window (every pixel outside it stays 0, as in a full-frame pass).
    const { x: bx, y: by, width: bw, height: bh } = comp.box;
    const compBin = new Uint8Array(n);
    let fgCount = 0;
    for (let y = by; y < by + bh; y++) {
      for (let i = y * width + bx, end = i + bw; i < end; i++) {
        if (labels[i] === comp.id && detached[i]) {
          compBin[i] = 1;
          fgCount++;
        }
      }
    }
    if (fgCount < 6) continue;
    const padded = dilate(compBin, width, height, 2);
    const mask = new Uint8Array(n);
    const core = new Uint8Array(n);
    const px0 = Math.max(0, bx - 2), px1 = Math.min(width, bx + bw + 2);
    for (let y = Math.max(0, by - 2), py1 = Math.min(height, by + bh + 2); y < py1; y++) {
      for (let i = y * width + px0, end = y * width + px1; i < end; i++) {
        if (padded[i] && !guardedProd[i]) mask[i] = 255;
        core[i] = compBin[i]! * 255;
      }
    }
    const bounds = maskBoundingBox(mask, width, height, 128);
    if (bounds) results.push(Object.freeze({ mask, core, bounds }));
  }
  return Object.freeze(results);
}

// ── 6. Surround-Contrast Solid Bodies ──────────────────────────────────────────
export interface ContainedSolidBodyResult {
  readonly core: Uint8Array;
  readonly stats: {
    readonly reached: number;
    readonly triggered: number;
    readonly adversarialRejected: number;
  };
}

const NOVEL_RGB_QUANT_SHIFT = 2;
const NOVEL_RGB_GRID = 64;
const NOVEL_RGB_RADIUS_BINS = 6; // 6 * 4 = 24 sRGB Chebyshev levels (matches worker occluder distance).

/**
 * Flags pixels inside `box` whose Chebyshev RGB distance to every opaque pixel in the surrounding
 * `ringPad` band exceeds ~24 sRGB levels. Separating background surfaces that already appear in
 * the surround ring prevents multi-surface panels, grilles, and seams from bridging an opaque mark
 * to the seed border when single-median surround contrast floods.
 */
function buildSurroundNovelLocalMask(
  source: RgbaImage,
  box: ScenePixelBox,
  ringPad: number,
): Uint8Array {
  const { width, height, data } = source;
  const { x: x0, y: y0, width: bw, height: bh } = box;
  const rx0 = Math.max(0, x0 - ringPad);
  const ry0 = Math.max(0, y0 - ringPad);
  const rx1 = Math.min(width, x0 + bw + ringPad);
  const ry1 = Math.min(height, y0 + bh + ringPad);

  const cubeSize = NOVEL_RGB_GRID * NOVEL_RGB_GRID * NOVEL_RGB_GRID;
  const binSeen = new Uint8Array(cubeSize);
  let ringPixels = 0;
  for (let y = ry0; y < ry1; y++) {
    const row = y * width;
    for (let x = rx0; x < rx1; x++) {
      if (x >= x0 && x < x0 + bw && y >= y0 && y < y0 + bh) continue;
      const o = (row + x) * 4;
      if (data[o + 3]! < 128) continue;
      ringPixels++;
      const bi = ((data[o]! >> NOVEL_RGB_QUANT_SHIFT) << 12)
        | ((data[o + 1]! >> NOVEL_RGB_QUANT_SHIFT) << 6)
        | (data[o + 2]! >> NOVEL_RGB_QUANT_SHIFT);
      binSeen[bi] = 1;
    }
  }
  const novel = new Uint8Array(bw * bh);
  if (ringPixels < 16) return novel;

  const r = NOVEL_RGB_RADIUS_BINS;
  const pass1 = new Uint8Array(cubeSize);
  const pass2 = new Uint8Array(cubeSize);
  const nearRing = new Uint8Array(cubeSize);
  for (let ri = 0; ri < NOVEL_RGB_GRID; ri++) {
    for (let gi = 0; gi < NOVEL_RGB_GRID; gi++) {
      const base = (ri << 12) | (gi << 6);
      let count = 0;
      for (let bi = 0; bi <= r; bi++) count += binSeen[base + bi]!;
      for (let bi = 0; bi < NOVEL_RGB_GRID; bi++) {
        if (count > 0) pass1[base + bi] = 1;
        if (bi - r >= 0) count -= binSeen[base + bi - r]!;
        if (bi + r + 1 < NOVEL_RGB_GRID) count += binSeen[base + bi + r + 1]!;
      }
    }
  }
  for (let ri = 0; ri < NOVEL_RGB_GRID; ri++) {
    const rBase = ri << 12;
    for (let bi = 0; bi < NOVEL_RGB_GRID; bi++) {
      let count = 0;
      for (let gi = 0; gi <= r; gi++) count += pass1[rBase | (gi << 6) | bi]!;
      for (let gi = 0; gi < NOVEL_RGB_GRID; gi++) {
        if (count > 0) pass2[rBase | (gi << 6) | bi] = 1;
        if (gi - r >= 0) count -= pass1[rBase | ((gi - r) << 6) | bi]!;
        if (gi + r + 1 < NOVEL_RGB_GRID) count += pass1[rBase | ((gi + r + 1) << 6) | bi]!;
      }
    }
  }
  for (let gi = 0; gi < NOVEL_RGB_GRID; gi++) {
    for (let bi = 0; bi < NOVEL_RGB_GRID; bi++) {
      const gb = (gi << 6) | bi;
      let count = 0;
      for (let ri = 0; ri <= r; ri++) count += pass2[(ri << 12) | gb]!;
      for (let ri = 0; ri < NOVEL_RGB_GRID; ri++) {
        if (count > 0) nearRing[(ri << 12) | gb] = 1;
        if (ri - r >= 0) count -= pass2[((ri - r) << 12) | gb]!;
        if (ri + r + 1 < NOVEL_RGB_GRID) count += pass2[((ri + r + 1) << 12) | gb]!;
      }
    }
  }

  for (let ly = 0; ly < bh; ly++) {
    const gRow = (y0 + ly) * width + x0;
    const lRow = ly * bw;
    for (let lx = 0; lx < bw; lx++) {
      const o = (gRow + lx) * 4;
      if (data[o + 3]! < 128) continue;
      const bi = ((data[o]! >> NOVEL_RGB_QUANT_SHIFT) << 12)
        | ((data[o + 1]! >> NOVEL_RGB_QUANT_SHIFT) << 6)
        | (data[o + 2]! >> NOVEL_RGB_QUANT_SHIFT);
      if (!nearRing[bi]) novel[lRow + lx] = 1;
    }
  }
  return novel;
}

interface ContainedSolidBodySelection {
  readonly result: ContainedSolidBodyResult | null;
  readonly borderRejectedPixels: number;
}

function selectContainedSolidBodyFromLocal(
  local: Uint8Array,
  twinCore: Uint8Array,
  width: number,
  height: number,
  box: ScenePixelBox,
  minComponentPixels: number,
  fillEnclosedHoles: boolean,
  retryMaxPixels?: number,
): ContainedSolidBodySelection {
  const { x: x0, y: y0, width: bw, height: bh } = box;
  const { components, labels } = labelComponents(local, bw, bh, 8);
  const perim = Math.max(1, 2 * (bw + bh));
  const boxArea = bw * bh;
  const keptIds = new Set<number>();
  let adversarialRejected = 0;
  let borderRejectedPixels = 0;
  let retryId = 0;
  let retryOverlap = 0;

  for (const component of components) {
    if (component.pixels < 128) {
      adversarialRejected++;
      continue;
    }
    const fillRatio = component.pixels / Math.max(1, component.box.width * component.box.height);
    if (fillRatio < 0.45 || component.pixels < boxArea * 0.20 || component.pixels < minComponentPixels) {
      adversarialRejected++;
      continue;
    }
    let borderHits = 0;
    let twinOverlap = 0;
    for (let ly = component.box.y; ly < component.box.y + component.box.height; ly++) {
      const isEdgeY = ly === 0 || ly === bh - 1;
      const lRow = ly * bw;
      const gRow = (y0 + ly) * width + x0;
      for (let lx = component.box.x; lx < component.box.x + component.box.width; lx++) {
        if (labels[lRow + lx] !== component.id) continue;
        if (isEdgeY || lx === 0 || lx === bw - 1) borderHits++;
        if (twinCore[gRow + lx]! >= 128) twinOverlap++;
      }
    }
    const uncovered = component.pixels - twinOverlap;
    const overlapsStroke = twinOverlap >= 16 && uncovered >= Math.max(64, component.pixels * 0.25);
    const borderFailed = borderHits / perim > 0.08;
    const fits = retryMaxPixels === undefined
      ? !borderFailed && borderHits / component.pixels <= 0.05
      : borderHits === 0 && fillRatio >= 0.85 && component.pixels <= retryMaxPixels;
    if (!overlapsStroke || !fits) {
      adversarialRejected++;
      if (overlapsStroke && borderFailed) borderRejectedPixels = Math.max(borderRejectedPixels, component.pixels);
    } else if (retryMaxPixels === undefined) {
      keptIds.add(component.id);
    } else if (twinOverlap > retryOverlap) {
      retryId = component.id;
      retryOverlap = twinOverlap;
    }
  }

  // The retry's size bound applies to the whole accepted body, so keep a single component.
  if (retryOverlap > 0) keptIds.add(retryId);
  if (keptIds.size === 0) return { result: null, borderRejectedPixels };
  const keptLocal = new Uint8Array(bw * bh);
  for (let i = 0; i < keptLocal.length; i++) {
    if (keptIds.has(labels[i]!)) keptLocal[i] = 255;
  }
  if (fillEnclosedHoles) {
    // Printed letters or graphics inside an opaque badge can match a surround colour (e.g. white
    // text on a red sticker near a white backdrop); filling enclosed holes restores the full body.
    const holes = computeHolesOf(keptLocal, bw, bh);
    for (let i = 0; i < keptLocal.length; i++) {
      if (holes[i]! >= 128) keptLocal[i] = 255;
    }
  }
  const core = new Uint8Array(width * height);
  for (let ly = 0; ly < bh; ly++) {
    const lRow = ly * bw;
    const gRow = (y0 + ly) * width + x0;
    for (let lx = 0; lx < bw; lx++) {
      if (keptLocal[lRow + lx]! >= 128) core[gRow + lx] = 255;
    }
  }
  return {
    result: {
      core,
      stats: {
        reached: components.length,
        triggered: keptIds.size,
        adversarialRejected,
      },
    },
    borderRejectedPixels: 0,
  };
}

function selectContrastSolidBody(
  compCore: Uint8Array,
  twinCore: Uint8Array,
  width: number,
  height: number,
  box: ScenePixelBox,
  totalCompPixels: number,
  retryMaxPixels?: number,
): ContainedSolidBodySelection {
  const { x: x0, y: y0, width: bw, height: bh } = box;
  const local = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    const start = (y0 + y) * width + x0;
    for (let x = 0; x < bw; x++) {
      if (compCore[start + x]! >= 128) local[y * bw + x] = 1;
    }
  }
  return selectContainedSolidBodyFromLocal(local, twinCore, width, height, box, totalCompPixels * 0.40, false, retryMaxPixels);
}

function solidBodyRingPad(box: ScenePixelBox): number {
  return Math.max(8, Math.min(20, Math.round(Math.min(box.width, box.height) * 0.25)));
}

/**
 * Preserves enclosed solid mark bodies (opaque badges, stickers, price tags) when a separate
 * border-hugging seam or multi-surface background trips the whole-box flood check in
 * `extractSurroundContrastMarkMask`. Prefers surround-novel pixels (distant from every colour in
 * the seed surround ring) so seams and secondary background surfaces cannot bridge a solid mark
 * to the seed border, then falls back to enclosed `compCore` components when the mark shares a
 * colour with a distant surround surface.
 */
export function extractContainedSolidBodyCore(
  compCore: Uint8Array,
  twinCore: Uint8Array,
  width: number,
  height: number,
  box: ScenePixelBox,
  totalCompPixels: number,
  source?: RgbaImage,
  ringPad?: number,
): ContainedSolidBodyResult | null {
  if (box.width < 3 || box.height < 3 || totalCompPixels <= 0) return null;
  return selectSolidBody(compCore, twinCore, width, height, box, totalCompPixels, source, ringPad).result;
}

function selectSolidBody(
  compCore: Uint8Array,
  twinCore: Uint8Array,
  width: number,
  height: number,
  box: ScenePixelBox,
  totalCompPixels: number,
  source?: RgbaImage,
  ringPad?: number,
): { readonly result: ContainedSolidBodyResult | null; readonly novelRejected: number; readonly contrastRejected: number } {
  let novelRejected = 0;
  if (source) {
    const novelLocal = buildSurroundNovelLocalMask(source, box, ringPad ?? solidBodyRingPad(box));
    const novel = selectContainedSolidBodyFromLocal(novelLocal, twinCore, width, height, box, 128, true);
    if (novel.result) return { result: novel.result, novelRejected: 0, contrastRejected: 0 };
    novelRejected = novel.borderRejectedPixels;
  }
  const contrast = selectContrastSolidBody(compCore, twinCore, width, height, box, totalCompPixels);
  return { result: contrast.result, novelRejected, contrastRejected: contrast.borderRejectedPixels };
}

export interface SurroundContrastMarkCounters {
  executedCount: number;
  tightSeedReached: number;
  tightSeedTriggered: number;
}

/**
 * Detector-seeded mark/stroke segmentation using a `near` seed box without ever rasterising a rectangle.
 * Combines surround-ring foreground contrast with twin-rail high-pass stroke detection and <= 4 px
 * closed-envelope gap completion so low-saturation neutral, embossed/beveled, and outlined marks on
 * shaded or textured panels are grounded without flooding gradients or touching clean shams.
 */
export function extractSurroundContrastMarkMask(
  source: RgbaImage,
  seedBox: ScenePixelBox,
  counters?: SurroundContrastMarkCounters,
): { readonly mask: Uint8Array; readonly core: Uint8Array; readonly bounds: ScenePixelBox } | null {
  if (counters) counters.executedCount++;
  const { width, height, data } = source;
  const x0 = Math.max(0, seedBox.x);
  const y0 = Math.max(0, seedBox.y);
  const x1 = Math.min(width, seedBox.x + seedBox.width);
  const y1 = Math.min(height, seedBox.y + seedBox.height);
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw < 3 || bh < 3) return null;

  const box: ScenePixelBox = { x: x0, y: y0, width: bw, height: bh };
  const ringPad = solidBodyRingPad(box);
  const rx0 = Math.max(0, x0 - ringPad);
  const ry0 = Math.max(0, y0 - ringPad);
  const rx1 = Math.min(width, x1 + ringPad);
  const ry1 = Math.min(height, y1 + ringPad);
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = ry0; y < ry1; y++) {
    const row = y * width;
    for (let x = rx0; x < rx1; x++) {
      if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
      const o = (row + x) * 4;
      if (data[o + 3]! < 128) continue;
      rs.push(data[o]!);
      gs.push(data[o + 1]!);
      bs.push(data[o + 2]!);
    }
  }
  let ringSpread = 0;
  let mr = 0, mg = 0, mb = 0;
  const hasRing = rs.length >= 16;
  if (hasRing) {
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const mid = Math.floor(rs.length / 2);
    const p90 = Math.min(rs.length - 1, Math.floor(rs.length * 0.9));
    const p10 = Math.floor(rs.length * 0.1);
    mr = rs[mid]!;
    mg = gs[mid]!;
    mb = bs[mid]!;
    ringSpread = Math.max(rs[p90]! - rs[p10]!, gs[p90]! - gs[p10]!, bs[p90]! - bs[p10]!);
  }

  const rawComp = extractMarkComponentMask(source, box, 14);
  const rawTwinRail = detectNeutralOverlayStrokes(source, { box, allowChromatic: true });
  // Protect intact straight structural lines (door gaps, panel seams, frame lines) that continue cleanly
  // outside the seed box so adjacent defects are isolated without erasing the structural line or its bevel.
  const structuralLines = detectStraightStructuralLines(source, box, {
    requireTwoSidedExterior: true,
    requireIntactAcrossRoi: true,
    marginPx: 1,
  });
  const protectedLineMask = structuralLines.protectedPixels > 0 ? structuralLines.mask : null;

  const stripProtected = (inputMask: Uint8Array): { readonly mask: Uint8Array; readonly count: number } => {
    const out = inputMask.slice();
    let count = 0;
    for (let y = y0; y < y1; y++) {
      const row = y * width;
      for (let x = x0; x < x1; x++) {
        const idx = row + x;
        if (protectedLineMask && protectedLineMask[idx]! >= 128) {
          out[idx] = 0;
        } else if (out[idx]! >= 128) {
          count++;
        }
      }
    }
    return { mask: out, count };
  };

  let comp = rawComp;
  if (comp && protectedLineMask) {
    const strippedCore = stripProtected(comp.core);
    const strippedMask = stripProtected(comp.mask);
    const bounds = strippedCore.count >= 4 ? maskBoundingBox(strippedMask.mask, width, height, 128) : null;
    comp = bounds ? { mask: strippedMask.mask, core: strippedCore.mask, bounds } : null;
  }

  let twinRail = rawTwinRail;
  if (twinRail && protectedLineMask) {
    const strippedCore = stripProtected(twinRail.core);
    const strippedAlpha = stripProtected(twinRail.alpha);
    const bounds = strippedCore.count >= 4 ? maskBoundingBox(strippedAlpha.mask, width, height, 128) : null;
    twinRail = bounds ? { ...twinRail, core: strippedCore.mask, alpha: strippedAlpha.mask, bounds } : null;
  }

  const countCoreAndBorder = (core: Uint8Array): { pixels: number; borderRatio: number } => {
    let pixels = 0;
    let borderHits = 0;
    const perim = Math.max(1, 2 * (bw + bh));
    for (let y = y0; y < y1; y++) {
      const row = y * width;
      const isEdgeY = y === y0 || y === y1 - 1;
      for (let x = x0; x < x1; x++) {
        if (core[row + x]! < 128) continue;
        pixels++;
        if (isEdgeY || x === x0 || x === x1 - 1) borderHits++;
      }
    }
    return { pixels, borderRatio: borderHits / perim };
  };

  const compStats = comp ? countCoreAndBorder(comp.core) : null;
  const twinCorePixels = twinRail ? countCoreAndBorder(twinRail.core).pixels : 0;
  // A shading/gradient flood bleeds across the box perimeter while twin-rail already captures the strokes;
  // a wide solid sticker body is much larger than thin strokes and should be preserved in the union.
  const compFlooded = compStats !== null
    && ringSpread >= 12
    && compStats.borderRatio > 0.16
    && (!twinRail || twinCorePixels >= compStats.pixels * 0.4);

  const buildScopedMask = (
    rawCore: Uint8Array,
    collarPx: number,
    protectedPixels = protectedLineMask,
  ): { readonly mask: Uint8Array; readonly core: Uint8Array; readonly bounds: ScenePixelBox } | null => {
    const boxPerm = new Uint8Array(width * height);
    for (let y = y0; y < y1; y++) {
      const row = y * width;
      if (protectedPixels) {
        for (let x = x0; x < x1; x++) {
          if (protectedPixels[row + x]! < 128) boxPerm[row + x] = 255;
        }
      } else {
        boxPerm.fill(255, row + x0, row + x1);
      }
    }
    const completed = completeOverlayStrokes(data, rawCore, width, height, {
      maxGapPx: 4,
      colour: null,
      permission: boxPerm,
    });
    const core = completed.core;
    const mask = new Uint8Array(width * height);
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = y0; y < y1; y++) {
      const row = y * width;
      for (let x = x0; x < x1; x++) {
        if (core[row + x]! < 128) continue;
        for (let dy = -collarPx; dy <= collarPx; dy++) {
          const ny = y + dy;
          if (ny < y0 || ny >= y1) continue;
          const nRow = ny * width;
          for (let dx = -collarPx; dx <= collarPx; dx++) {
            const nx = x + dx;
            if (nx < x0 || nx >= x1) continue;
            if (protectedPixels && protectedPixels[nRow + nx]! >= 128) continue;
            mask[nRow + nx] = 255;
            if (nx < minX) minX = nx;
            if (nx > maxX) maxX = nx;
            if (ny < minY) minY = ny;
            if (ny > maxY) maxY = ny;
          }
        }
      }
    }
    return maxX >= 0 ? { mask, core, bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } } : null;
  };

  const retrySolidBody = (twinCore: Uint8Array, novelRejected: number, contrastRejected: number) => {
    if (counters) counters.tightSeedReached++;
    const grow = Math.min(4, Math.floor(ringPad / 2));
    const left = Math.max(0, x0 - grow);
    const top = Math.max(0, y0 - grow);
    const right = Math.min(width, x1 + grow);
    const bottom = Math.min(height, y1 + grow);
    const grownBox = { x: left, y: top, width: right - left, height: bottom - top };
    if (grownBox.width === bw && grownBox.height === bh) return null;

    const grownLines = detectStraightStructuralLines(source, grownBox, {
      requireTwoSidedExterior: true,
      requireIntactAcrossRoi: true,
      marginPx: 1,
    });
    const protectedPixels = grownLines.protectedPixels > 0 ? grownLines.mask : protectedLineMask;
    if (protectedPixels && protectedLineMask && protectedPixels !== protectedLineMask) {
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const index = y * width + x;
          if (protectedLineMask[index]! >= 128) protectedPixels[index] = 255;
        }
      }
    }

    let body: ContainedSolidBodyResult | null = null;
    if (novelRejected > 0) {
      const local = buildSurroundNovelLocalMask(source, grownBox, solidBodyRingPad(grownBox));
      if (protectedPixels) {
        for (let y = top; y < bottom; y++) {
          for (let x = left; x < right; x++) {
            if (protectedPixels[y * width + x]! >= 128) local[(y - top) * grownBox.width + x - left] = 0;
          }
        }
      }
      body = selectContainedSolidBodyFromLocal(local, twinCore, width, height, grownBox, 128, true, novelRejected * 1.15).result;
    }
    if (!body && contrastRejected > 0) {
      const grown = extractMarkComponentMask(source, grownBox, 14);
      if (grown) {
        let pixels = 0;
        for (let y = top; y < bottom; y++) {
          for (let x = left; x < right; x++) {
            const index = y * width + x;
            if (protectedPixels && protectedPixels[index]! >= 128) grown.core[index] = 0;
            if (grown.core[index]! >= 128) pixels++;
          }
        }
        body = selectContrastSolidBody(grown.core, twinCore, width, height, grownBox, pixels, contrastRejected * 1.15).result;
      }
    }
    if (!body) return null;

    // The grown box supplies evidence for the retry. The edit stays inside the original seed.
    const core = new Uint8Array(width * height);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const index = y * width + x;
        if (!protectedPixels || protectedPixels[index]! < 128) core[index] = body.core[index]!;
      }
    }
    // At a tight seed, the extra collar can overwrite product detail visible outside a rounded corner.
    const rebuilt = buildScopedMask(core, 0, protectedPixels);
    if (rebuilt && counters) counters.tightSeedTriggered++;
    return rebuilt;
  };

  if (twinRail) {
    if (!comp) {
      return { mask: twinRail.alpha, core: twinRail.core, bounds: twinRail.bounds };
    }
    if (compFlooded) {
      const solid = selectSolidBody(comp.core, twinRail.core, width, height, box, compStats!.pixels, source, ringPad);
      if (solid.result) return buildScopedMask(solid.result.core, 2);
      if (solid.novelRejected || solid.contrastRejected) {
        const retried = retrySolidBody(twinRail.core, solid.novelRejected, solid.contrastRejected);
        if (retried) return retried;
      }
      return { mask: twinRail.alpha, core: twinRail.core, bounds: twinRail.bounds };
    }
    // Combine interior surround-contrast components (which cover solid wide bodies) with twin-rail strokes.
    const mergedCore = new Uint8Array(width * height);
    for (let y = y0; y < y1; y++) {
      const row = y * width;
      for (let x = x0; x < x1; x++) {
        const idx = row + x;
        if (comp.core[idx]! >= 128 || twinRail.core[idx]! >= 128) mergedCore[idx] = 255;
      }
    }
    return buildScopedMask(mergedCore, 2);
  }

  if (comp) {
    // Reject background texture/gradient bleeding into a clean sham box when twin-rail found no strokes.
    if (compFlooded && ringSpread >= 22) return null;
    const completed = buildScopedMask(comp.core, 2);
    return completed ?? comp;
  }

  // Fallback for faint specks or translucent marks on near-flat surfaces: compare against median surround ring.
  if (!hasRing || ringSpread >= 22) return null;
  const threshold = Math.max(8, Math.min(36, Math.round(ringSpread * 0.65 + 8)));

  const local = new Uint8Array(bw * bh);
  let fgCount = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    const lrow = (y - y0) * bw;
    for (let x = x0; x < x1; x++) {
      const idx = row + x;
      if (protectedLineMask && protectedLineMask[idx]! >= 128) continue;
      const o = idx * 4;
      if (data[o + 3]! < 128) continue;
      const diff = Math.max(Math.abs(data[o]! - mr), Math.abs(data[o + 1]! - mg), Math.abs(data[o + 2]! - mb));
      if (diff >= threshold) {
        local[lrow + (x - x0)] = 1;
        fgCount++;
      }
    }
  }
  if (fgCount < 4) return null;

  const mask = new Uint8Array(width * height);
  const core = new Uint8Array(width * height);
  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      if (!local[ly * bw + lx]) continue;
      const gx = x0 + lx;
      const gy = y0 + ly;
      core[gy * width + gx] = 255;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = gy + dy;
        if (ny < y0 || ny >= y1) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx;
          if (nx < x0 || nx >= x1) continue;
          if (protectedLineMask && protectedLineMask[ny * width + nx]! >= 128) continue;
          mask[ny * width + nx] = 255;
        }
      }
    }
  }
  const bounds = maskBoundingBox(mask, width, height, 128);
  return bounds ? { mask, core, bounds } : null;
}
