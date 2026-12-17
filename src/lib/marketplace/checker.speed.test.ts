/**
 * Speed guard for `checkMarketplaceImage` (lane bs-checkerfast). The oracle below is main's `measureMarketplaceImage`
 * (and its helpers) at 53b642cce7, copied verbatim apart from the function name; the fast checker must give deep-equal
 * results on every synthetic cell, and its fused alpha pass must run exactly once per call.
 */
import { describe, expect, it } from 'vitest';

import { deltaE2000Srgb8, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';

import {
  BACKDROP_LEAK_EDGE_CONTRAST_MIN, BACKDROP_LEAK_ENCLOSURE_MIN, BACKDROP_LEAK_MAX_WIDTH_FRACTION, BACKGROUND_DILATE_PX,
  checkerPassCounter, checkMarketplaceImage, COMPONENT_MIN_BBOX_FRACTION, DRIFT_ERODE_PX, FILLED_HOLE_DELTA_E,
  FILLED_HOLE_MIN_BBOX_FRACTION, FRINGE_MIN_ALPHA, HALO_RING_PX, judgeProfile, type MarketplaceCheckInput,
  type MarketplaceImageMetrics, NEAR_WHITE_BACKDROP_DE, NOT_CHECKED, shadowFootprintFromDarkening, SPECK_MAX_CANVAS_FRACTION,
  SPECK_MIN_ALPHA, SPECK_MIN_CANVAS_FRACTION, VISIBLE_DELTA,
} from './checker';
import { encodeLinear, percentileSorted, SRGB8_TO_LINEAR } from './color';
import { alphaBoundingBox } from './layout';
import { dilate, erode, labelComponents, nearestSiteIndex, squaredDistanceTransform } from './morphology';
import { MARKETPLACE_PROFILES, resolveProfile } from './profiles';
import type { Rect } from './types';
import { assertPlane, assertRgba } from './types';

// Private constants of checker.ts at 53b642cce7.
const NEAREST_CORE_STEPS = 16;
const BACKDROP_LEAK_RIM_PX = 4;
const BACKDROP_LOCAL_STEPS = 64;
const BACKDROP_CHANNEL_PREFILTER = 48;
const MIN_BACKGROUND_SAMPLES = 64;

function sortedStats(values: number[]): { mean: number; p95: number } {
  if (values.length === 0) return { mean: 0, p95: 0 };
  let sum = 0;
  for (const value of values) sum += value;
  values.sort((a, b) => a - b);
  return { mean: sum / values.length, p95: percentileSorted(values, 0.95) };
}

function histogramMedian(histogram: Uint32Array, total: number): number {
  let seen = 0;
  for (let value = 0; value < 256; value += 1) {
    seen += histogram[value]!;
    if (seen * 2 >= total) return value;
  }
  return 255;
}

// ---- oracle: main's code, verbatim ----
function estimateSourceBackground(alpha: Float32Array, source: Uint8Array): readonly [number, number, number] | null {
  const histograms = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let total = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (alpha[i] !== 0 || source[i * 4 + 3] === 0) continue;
    histograms[0]![source[i * 4]!]! += 1;
    histograms[1]![source[i * 4 + 1]!]! += 1;
    histograms[2]![source[i * 4 + 2]!]! += 1;
    total += 1;
  }
  if (total < MIN_BACKGROUND_SAMPLES) return null;
  return [histogramMedian(histograms[0]!, total), histogramMedian(histograms[1]!, total), histogramMedian(histograms[2]!, total)];
}

/** Computes every metric once; profile-independent. */
function oracleMeasure(input: Omit<MarketplaceCheckInput, 'profiles'>): MarketplaceImageMetrics {
  const { output, alpha, resampledSource: source } = input;
  assertRgba(output, 'Output');
  assertPlane(alpha, output, 'Alpha');
  if (source.length !== alpha.length * 4) throw new RangeError('Resampled source must be RGBA on the output grid.');
  const { width: W, height: H } = output, N = W * H, out = output.data;
  const footprint = input.shadowFootprint ?? new Uint8Array(N);
  assertPlane(footprint, output, 'Shadow footprint');

  // Background: canvas minus dilate(alpha > 0) minus the shadow footprint.
  const anyAlpha = new Uint8Array(N), half = new Uint8Array(N), opaque = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) {
    const a = alpha[i]!;
    anyAlpha[i] = a > 0 ? 1 : 0;
    half[i] = a >= 0.5 ? 1 : 0;
    opaque[i] = a === 1 ? 1 : 0;
  }
  const near = dilate(anyAlpha, W, H, BACKGROUND_DILATE_PX);
  let bgChecked = 0, bgExact = 0, bgMin = 255;
  let footprintPixels = 0, maxDarkening = 0;
  for (let i = 0; i < N; i += 1) {
    const p = i * 4, low = Math.min(out[p]!, out[p + 1]!, out[p + 2]!);
    if (footprint[i]) {
      footprintPixels += 1;
      maxDarkening = Math.max(maxDarkening, 1 - low / 255);
      continue;
    }
    if (near[i]) continue;
    bgChecked += 1;
    if (low === 255) bgExact += 1;
    if (low < bgMin) bgMin = low;
  }

  // Geometry.
  // Approved placement uses the same thin-part contour as wholeProductBounds on rounded alpha8.
  const bbox = alphaBoundingBox(alpha, output, input.expectedCentre ? 30.5 / 255 : 0.5);
  let alphaMass = 0;
  for (let i = 0; i < N; i += 1) alphaMass += alpha[i]!;
  const fillLongest = bbox ? Math.max(bbox.width / W, bbox.height / H) : 0;
  const centreOffset = bbox
    ? { x: (bbox.x + bbox.width / 2) / W - 0.5, y: (bbox.y + bbox.height / 2) / H - 0.5 }
    : { x: 0, y: 0 };
  const bboxArea = bbox ? bbox.width * bbox.height : 0;

  // Edge: outer halo ring and inner fringe band, each against the nearest core colour.
  const distance = squaredDistanceTransform(half, W, H);
  let hasOpaque = false;
  for (let i = 0; i < N && !hasOpaque; i += 1) hasOpaque = opaque[i] === 1;
  const nearest = nearestSiteIndex(hasOpaque ? opaque : half, W, H, NEAREST_CORE_STEPS);
  const ringMin = HALO_RING_PX[0] ** 2, ringMax = HALO_RING_PX[1] ** 2;
  const residuals: number[] = [], darkenings: number[] = [], fringes: number[] = [];
  for (let i = 0; i < N; i += 1) {
    const a = alpha[i]!, p = i * 4;
    const d = distance[i]!;
    if (d >= ringMin && d <= ringMax && !footprint[i]) {
      const lab = srgb8ToLab(out[p]!, out[p + 1]!, out[p + 2]!);
      darkenings.push(Math.max(0, 100 - lab.l) + Math.hypot(lab.a, lab.b));
      const n = nearest[i]!;
      if (n >= 0) {
        const q = n * 4, white = 1 - a;
        residuals.push(deltaE2000Srgb8(
          out[p]!, out[p + 1]!, out[p + 2]!,
          encodeLinear(a * SRGB8_TO_LINEAR[out[q]!]! + white),
          encodeLinear(a * SRGB8_TO_LINEAR[out[q + 1]!]! + white),
          encodeLinear(a * SRGB8_TO_LINEAR[out[q + 2]!]! + white),
        ));
      }
    }
    if (a > 0 && a < 1 && a >= FRINGE_MIN_ALPHA) {
      const n = nearest[i]!;
      if (n < 0 || n === i) continue;
      const q = n * 4, white = 1 - a;
      const unmix = (c: number): number => encodeLinear((SRGB8_TO_LINEAR[out[p + c]!]! - white) / a);
      fringes.push(deltaE2000Srgb8(unmix(0), unmix(1), unmix(2), out[q]!, out[q + 1]!, out[q + 2]!));
    }
  }
  const halo = sortedStats(residuals), dark = sortedStats(darkenings), fringe = sortedStats(fringes);

  // Holes: real ones (enclosed background) and ones the mask may have closed.
  const notHalf = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) notHalf[i] = half[i] ? 0 : 1;
  let enclosedCount = 0, enclosedArea = 0;
  for (const part of labelComponents(notHalf, W, H, 4).components) {
    if (part.touchesFrame) continue;
    enclosedCount += 1; enclosedArea += part.pixels;
  }
  const sourceBackground = input.sourceBackground === undefined ? estimateSourceBackground(alpha, source) : input.sourceBackground;
  let suspectedCount = 0, suspectedArea = 0;
  if (sourceBackground && bbox) {
    const [br, bg, bb] = sourceBackground;
    const cache = new Map<number, boolean>();
    const backgroundLike = new Uint8Array(N);
    for (let i = 0; i < N; i += 1) {
      if (!half[i] || source[i * 4 + 3] === 0) continue;
      const r = source[i * 4]!, g = source[i * 4 + 1]!, b = source[i * 4 + 2]!, key = (r << 16) | (g << 8) | b;
      let like = cache.get(key);
      if (like === undefined) { like = deltaE2000Srgb8(r, g, b, br, bg, bb) <= FILLED_HOLE_DELTA_E; cache.set(key, like); }
      if (like) backgroundLike[i] = 1;
    }
    const subjectEdge = dilate(notHalf, W, H, 1);
    const { labels, components } = labelComponents(backgroundLike, W, H, 8);
    const touchesEdge = new Uint8Array(components.length + 1);
    for (let i = 0; i < N; i += 1) if (labels[i] && subjectEdge[i]) touchesEdge[labels[i]!] = 1;
    const minArea = FILLED_HOLE_MIN_BBOX_FRACTION * bboxArea;
    for (const part of components) {
      if (part.touchesFrame || touchesEdge[part.id] || part.pixels < minArea) continue;
      suspectedCount += 1; suspectedArea += part.pixels;
    }
  }

  const backdropLeaks = measureBackdropLeaks(input, half, near, sourceBackground, bbox);
  const backdropVisible = sourceBackground !== null
    && deltaE2000Srgb8(sourceBackground[0], sourceBackground[1], sourceBackground[2], 255, 255, 255) > NEAR_WHITE_BACKDROP_DE;

  // Prop-like separate parts.
  const minPart = COMPONENT_MIN_BBOX_FRACTION * bboxArea;
  const components = bbox ? labelComponents(half, W, H, 8).components.filter((part) => part.pixels >= minPart).length : 0;

  // Stray specks: detached inked parts below the prop-like size.
  let speckCount = 0, speckArea = 0;
  if (bbox) {
    const ink = new Uint8Array(N);
    for (let i = 0; i < N; i += 1) ink[i] = alpha[i]! >= SPECK_MIN_ALPHA ? 1 : 0;
    const { labels, components: parts } = labelComponents(ink, W, H, 8);
    const visible = new Uint8Array(parts.length + 1);
    for (let i = 0; i < N; i += 1) {
      if (!labels[i] || visible[labels[i]!]) continue;
      if (255 - Math.min(out[i * 4]!, out[i * 4 + 1]!, out[i * 4 + 2]!) > VISIBLE_DELTA) visible[labels[i]!] = 1;
    }
    const minSpeck = SPECK_MIN_CANVAS_FRACTION * N, maxSpeck = SPECK_MAX_CANVAS_FRACTION * N;
    for (const part of parts) {
      if (part.pixels >= minPart || part.pixels < minSpeck || part.pixels > maxSpeck || !visible[part.id]) continue;
      speckCount += 1; speckArea += part.pixels;
    }
  }

  // Subject presence: opaque pixels, and how many of them are visibly not the white canvas.
  let opaquePixels = 0, visiblePixels = 0, productPixels = 0;
  for (let i = 0; i < N; i += 1) {
    if (!half[i]) continue;
    opaquePixels += 1;
    if (source[i * 4 + 3] !== 0) productPixels += 1;
    const p = i * 4;
    if (255 - Math.min(out[p]!, out[p + 1]!, out[p + 2]!) > VISIBLE_DELTA) visiblePixels += 1;
  }

  // Drift over the eroded core.
  const core = erode(opaque, W, H, DRIFT_ERODE_PX);
  let corePixels = 0, changed = 0;
  const nonZero: number[] = [];
  for (let i = 0; i < N; i += 1) {
    if (!core[i]) continue;
    const p = i * 4;
    if (source[p + 3] === 0) continue;
    corePixels += 1;
    if (out[p] === source[p] && out[p + 1] === source[p + 1] && out[p + 2] === source[p + 2]) continue;
    changed += 1;
    nonZero.push(deltaE2000Srgb8(out[p]!, out[p + 1]!, out[p + 2]!, source[p]!, source[p + 1]!, source[p + 2]!));
  }
  nonZero.sort((a, b) => a - b);
  const zeros = corePixels - nonZero.length;
  const driftAt = (q: number): number => {
    if (corePixels === 0) return 0;
    const rank = Math.min(corePixels - 1, Math.max(0, Math.ceil(q * corePixels) - 1));
    return rank < zeros ? 0 : nonZero[rank - zeros]!;
  };

  return {
    width: W,
    height: H,
    aspect: W / H,
    longestSide: Math.max(W, H),
    bgCheckedPixels: bgChecked,
    bgExact255Fraction: bgChecked ? bgExact / bgChecked : 0,
    bgMinChannel: bgChecked ? bgMin : 0,
    bgNon255Count: bgChecked - bgExact,
    bbox,
    fillLongest,
    fillArea: alphaMass / N,
    centreOffset,
    groundline: bbox ? (bbox.y + bbox.height) / H : null,
    haloOuter: { ringPixels: darkenings.length, residualMean: halo.mean, residualP95: halo.p95, darkeningMean: dark.mean, darkeningP95: dark.p95 },
    fringeInner: { bandPixels: fringes.length, mean: fringe.mean, p95: fringe.p95 },
    enclosedBackgroundComponents: { count: enclosedCount, area: enclosedArea },
    suspectedFilledHoles: { count: suspectedCount, area: suspectedArea, backdropVisible, sourceBackground },
    backdropLeaks,
    specks: { count: speckCount, area: speckArea },
    drift: {
      corePixels, changedPixels: changed, p99: driftAt(0.99), max: nonZero.length ? nonZero[nonZero.length - 1]! : 0,
      productPixels, coreCoverage: productPixels ? corePixels / productPixels : 0,
    },
    subject: { opaquePixels, opaqueShare: opaquePixels / N, visibleFraction: opaquePixels ? visiblePixels / opaquePixels : 0 },
    source: input.subject ?? null,
    components,
    shadow: { footprintPixels, footprintFraction: footprintPixels / N, maxDarkening },
  };
}

/**
 * Backdrop left in thin structures (see `MarketplaceImageMetrics.backdropLeaks`).
 * The backdrop colour is the source colour of the nearest clear background
 * pixel (outside the 2 px exclusion), so a cluttered or graded backdrop is
 * compared locally; pixels farther than `BACKDROP_LOCAL_STEPS` use the global
 * estimate. Fully enclosed regions are left to `suspectedFilledHoles`.
 */
function measureBackdropLeaks(
  input: Omit<MarketplaceCheckInput, 'profiles'>,
  half: Uint8Array,
  near: Uint8Array,
  globalBackground: readonly [number, number, number] | null,
  bbox: Rect | null,
): MarketplaceImageMetrics['backdropLeaks'] {
  const none = { count: 0, area: 0, maxEnclosure: 0, widestPx: 0 };
  if (!bbox) return none;
  const { output, resampledSource: source } = input;
  const { width: W, height: H } = output, N = W * H, out = output.data;
  const clear = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) clear[i] = !near[i] && source[i * 4 + 3] !== 0 ? 1 : 0;
  const nearestClear = nearestSiteIndex(clear, W, H, BACKDROP_LOCAL_STEPS);
  const candidate = new Uint8Array(N);
  const like = new Map<number, boolean>(), whiteish = new Map<number, boolean>();
  for (let i = 0; i < N; i += 1) {
    const p = i * 4;
    if (!half[i] || source[p + 3] === 0) continue;
    if (255 - Math.min(out[p]!, out[p + 1]!, out[p + 2]!) <= VISIBLE_DELTA) continue;
    const n = nearestClear[i]!;
    let br: number, bg: number, bb: number;
    if (n >= 0) { br = source[n * 4]!; bg = source[n * 4 + 1]!; bb = source[n * 4 + 2]!; }
    else if (globalBackground) [br, bg, bb] = globalBackground;
    else continue;
    const r = source[p]!, g = source[p + 1]!, b = source[p + 2]!;
    if (Math.max(Math.abs(r - br), Math.abs(g - bg), Math.abs(b - bb)) > BACKDROP_CHANNEL_PREFILTER) continue;
    const backdrop = (br << 16) | (bg << 8) | bb;
    let white = whiteish.get(backdrop);
    if (white === undefined) { white = deltaE2000Srgb8(br, bg, bb, 255, 255, 255) <= NEAR_WHITE_BACKDROP_DE; whiteish.set(backdrop, white); }
    if (white) continue;
    const key = ((r << 16) | (g << 8) | b) * 16777216 + backdrop;
    let match = like.get(key);
    if (match === undefined) { match = deltaE2000Srgb8(r, g, b, br, bg, bb) <= FILLED_HOLE_DELTA_E; like.set(key, match); }
    if (match) candidate[i] = 1;
  }
  const { labels, components } = labelComponents(candidate, W, H, 8);
  if (components.length === 0) return none;
  const productSide = new Float64Array(components.length + 1), allSides = new Float64Array(components.length + 1);
  const opensOut = new Uint8Array(components.length + 1), radius2 = new Float64Array(components.length + 1);
  const notCandidate = new Uint8Array(N);
  for (let i = 0; i < N; i += 1) notCandidate[i] = candidate[i] ? 0 : 1;
  const inscribed = squaredDistanceTransform(notCandidate, W, H);
  for (let i = 0; i < N; i += 1) {
    const id = labels[i]!;
    if (!id) continue;
    if (inscribed[i]! > radius2[id]!) radius2[id] = inscribed[i]!;
    const x = i % W, y = (i - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx, ny = y + dy;
      const inside = nx >= 0 && ny >= 0 && nx < W && ny < H;
      const j = ny * W + nx;
      if (inside && labels[j] === id) continue;
      allSides[id] += 1;
      if (inside && half[j]) productSide[id] += 1;
      else opensOut[id] = 1;
    }
  }
  // Edge contrast: mean source colour of each region against the product pixels within
  // BACKDROP_LEAK_RIM_PX around it. A gap between strands meets the strands at a sharp edge;
  // shading that happens to match a dark backdrop fades into the product around it.
  const rim = nearestSiteIndex(candidate, W, H, BACKDROP_LEAK_RIM_PX);
  const sums = new Float64Array((components.length + 1) * 8);
  for (let i = 0; i < N; i += 1) {
    const p = i * 4;
    if (labels[i]) { const o = labels[i]! * 8; sums[o] += source[p]!; sums[o + 1] += source[p + 1]!; sums[o + 2] += source[p + 2]!; sums[o + 3] += 1; continue; }
    const n = rim[i]!;
    if (n < 0 || !half[i] || source[p + 3] === 0) continue;
    const o = labels[n]! * 8; sums[o + 4] += source[p]!; sums[o + 5] += source[p + 1]!; sums[o + 6] += source[p + 2]!; sums[o + 7] += 1;
  }
  const edgeContrast = (id: number): number => {
    const o = id * 8;
    if (!sums[o + 3] || !sums[o + 7]) return 0;
    const c = (k: number, n: number): number => Math.round(sums[o + k]! / sums[o + n]!);
    return deltaE2000Srgb8(c(0, 3), c(1, 3), c(2, 3), c(4, 7), c(5, 7), c(6, 7));
  };
  const minArea = FILLED_HOLE_MIN_BBOX_FRACTION * bbox.width * bbox.height;
  const maxWidth = BACKDROP_LEAK_MAX_WIDTH_FRACTION * Math.max(bbox.width, bbox.height);
  let count = 0, area = 0, maxEnclosure = 0, widestPx = 0;
  for (const part of components) {
    if (!opensOut[part.id] || part.pixels < minArea) continue;
    const width = 2 * Math.sqrt(radius2[part.id]!);
    if (width > maxWidth) continue;
    const enclosure = productSide[part.id]! / allSides[part.id]!;
    if (enclosure < BACKDROP_LEAK_ENCLOSURE_MIN) continue;
    const contrast = edgeContrast(part.id);
    if (contrast < BACKDROP_LEAK_EDGE_CONTRAST_MIN) continue;
    count += 1; area += part.pixels; maxEnclosure = Math.max(maxEnclosure, enclosure); widestPx = Math.max(widestPx, width);
  }
  return { count, area, maxEnclosure, widestPx };
}

// ---- end of oracle ----

function oracleCheck(input: MarketplaceCheckInput) {
  const metrics = oracleMeasure(input);
  const context = { shadowPresetId: input.shadowPresetId, layoutMode: input.layoutMode, expectedCentre: input.expectedCentre };
  return { metrics, verdicts: input.profiles.map((profile) => judgeProfile(metrics, profile, context)), notChecked: NOT_CHECKED };
}

interface CellOptions {
  readonly width: number;
  readonly height: number;
  /** Source backdrop colour (outside the matte). */
  readonly backdrop?: readonly [number, number, number];
  /** Output background where the matte is clear (255 = exact white). */
  readonly canvas?: number;
  /** Ellipse centre and radii in canvas fractions. */
  readonly ellipse?: readonly [number, number, number, number] | null;
  readonly colour?: readonly [number, number, number];
  /** Byte noise added to the output, standing in for JPEG error (0 = lossless). */
  readonly noise?: number;
  readonly textStrokes?: boolean;
  /** An enclosed region of the product whose source is the backdrop colour (a filled hole). */
  readonly filledHole?: boolean;
  /** Thin backdrop-coloured slots opening onto the outline (backdrop leaks). */
  readonly slots?: boolean;
  readonly specks?: boolean;
  readonly secondPart?: boolean;
  /** A real hole in the matte (enclosed background). */
  readonly matteHole?: boolean;
  readonly shadow?: boolean;
  /** Source alpha byte 0 outside this inset share of the frame. */
  readonly sourceInset?: number;
  readonly seed?: number;
}

/** A deterministic synthetic product composite (no photo is read). */
function cell(options: CellOptions): MarketplaceCheckInput {
  const { width: W, height: H } = options, N = W * H;
  const backdrop = options.backdrop ?? [236, 232, 226], colour = options.colour ?? [170, 60, 50];
  const alpha = new Float32Array(N), source = new Uint8Array(N * 4), output = new Uint8Array(N * 4), darkening = new Float32Array(N);
  let s = (options.seed ?? 1) >>> 0;
  const rand = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const [ex, ey, erx, ery] = options.ellipse === undefined ? [0.5, 0.48, 0.3, 0.36] : options.ellipse ?? [0, 0, 0, 0];
  const cx = ex * W, cy = ey * H, rx = Math.max(1e-9, erx * W), ry = Math.max(1e-9, ery * H);
  const inset = options.sourceInset ?? 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x, p = i * 4;
      const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry, r = Math.sqrt(dx * dx + dy * dy);
      let a = options.ellipse === null ? 0 : Math.max(0, Math.min(1, (1 - r) * Math.min(rx, ry) / 1.5 + 0.5));
      let rgb: readonly number[] = [colour[0] * (0.6 + 0.4 * (1 - dy) / 2), colour[1] + 40 * dx, colour[2] + 20 * Math.sin(x * 0.3)];
      if (options.textStrokes && r < 0.7 && Math.abs(dy) < 0.15 && x % 7 < 2) rgb = [28, 28, 30];
      if (options.filledHole && Math.abs(dx) < 0.12 && Math.abs(dy - 0.2) < 0.12) rgb = backdrop;
      if (options.slots && r < 1.05 && r > 0.7) {
        // Twelve radial slots about 2.4 px wide, from the outline inwards.
        const theta = Math.atan2(y + 0.5 - cy, x + 0.5 - cx), step = Math.PI / 6;
        const off = theta - Math.round(theta / step) * step;
        if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) * Math.abs(Math.sin(off)) < 1.2) { rgb = backdrop; a = 1; }
      }
      if (options.matteHole && Math.abs(dx + 0.3) < 0.08 && Math.abs(dy + 0.3) < 0.08) a = 0;
      if (options.secondPart && Math.abs(x - W * 0.08) < W * 0.05 && Math.abs(y - H * 0.88) < H * 0.05) { a = 1; rgb = [40, 90, 160]; }
      if (options.specks && ((Math.abs(x - W * 0.9) < 1.5 && Math.abs(y - H * 0.1) < 1.5) || (Math.abs(x - W * 0.1) < 1 && Math.abs(y - H * 0.12) < 1))) { a = 1; rgb = [20, 20, 20]; }
      alpha[i] = a;
      const src = a > 0 ? rgb.map((v) => Math.max(0, Math.min(255, Math.round(v)))) : backdrop;
      const inSource = x >= inset * W && x < (1 - inset) * W && y >= inset * H && y < (1 - inset) * H;
      source[p] = src[0]!; source[p + 1] = src[1]!; source[p + 2] = src[2]!; source[p + 3] = inSource ? 255 : 0;
      if (options.shadow) {
        const sx = (x - cx) / (rx * 1.1), sy = (y - (cy + ry)) / Math.max(2, H * 0.03), sd = sx * sx + sy * sy;
        darkening[i] = sd < 1 && a < 1 ? 0.2 * (1 - sd) : 0;
      }
      const base = (options.canvas ?? 255) / 255 * (1 - darkening[i]!);
      for (let c = 0; c < 3; c += 1) {
        const lin = a * SRGB8_TO_LINEAR[src[c]!]! + (1 - a) * SRGB8_TO_LINEAR[Math.round(base * 255)]!;
        const noise = options.noise ? Math.round((rand() - 0.5) * 2 * options.noise) : 0;
        output[p + c] = Math.max(0, Math.min(255, encodeLinear(lin) + (a > 0 ? noise : 0)));
      }
      output[p + 3] = 255;
    }
  }
  return {
    output: { width: W, height: H, data: output }, alpha, resampledSource: source,
    shadowFootprint: options.shadow ? shadowFootprintFromDarkening(darkening) : null,
    shadowPresetId: options.shadow ? 'contact-soft' : undefined,
    profiles: [MARKETPLACE_PROFILES['amazon-main'], resolveProfile('shopify')],
  };
}

const CELLS: Record<string, CellOptions> = {
  'pure white background': { width: 160, height: 160 },
  'off-white canvas': { width: 160, height: 140, canvas: 250 },
  'dark backdrop, filled hole, slots, specks, second part, matte hole, shadow, noise': {
    width: 240, height: 220, backdrop: [24, 22, 20], filledHole: true, slots: true, specks: true, secondPart: true, matteHole: true, shadow: true, noise: 3, textStrokes: true,
  },
  'coloured backdrop with a filled hole and slots': { width: 200, height: 200, backdrop: [60, 120, 70], colour: [200, 180, 40], filledHole: true, slots: true },
  'touches the left edge': { width: 120, height: 120, ellipse: [0.1, 0.5, 0.3, 0.3] },
  'touches the right edge': { width: 120, height: 120, ellipse: [0.92, 0.5, 0.3, 0.3] },
  'touches the top edge': { width: 120, height: 120, ellipse: [0.5, 0.05, 0.3, 0.3] },
  'touches the bottom edge': { width: 120, height: 120, ellipse: [0.5, 0.97, 0.3, 0.3], shadow: true },
  'transparent (no matte)': { width: 90, height: 70, ellipse: null },
  'small product': { width: 140, height: 140, ellipse: [0.5, 0.5, 0.04, 0.05] },
  'oversized product': { width: 120, height: 100, ellipse: [0.5, 0.5, 0.9, 0.9], noise: 2 },
  'text-like strokes with noise': { width: 180, height: 180, textStrokes: true, noise: 4, seed: 9 },
  'source inset (alpha byte 0 at the frame)': { width: 150, height: 150, sourceInset: 0.1, noise: 2 },
  '1xN': { width: 1, height: 64, ellipse: [0.5, 0.5, 2, 0.3] },
  'Nx1': { width: 64, height: 1, ellipse: [0.5, 0.5, 0.3, 2] },
  '1x1': { width: 1, height: 1, ellipse: [0.5, 0.5, 3, 3] },
  'larger noisy product (JPEG-like error)': { width: 600, height: 560, noise: 3, textStrokes: true, filledHole: true, backdrop: [90, 80, 70], seed: 4 },
};

/**
 * Random blobby mattes with backdrop-coloured patches: every neighbour direction, diagonal-only contacts, mid alphas and
 * frame contact occur, which the shaped cells above do not reach on purpose.
 */
function randomCell(width: number, height: number, seed: number, density?: number): MarketplaceCheckInput {
  const N = width * height, alpha = new Float32Array(N), source = new Uint8Array(N * 4), output = new Uint8Array(N * 4);
  let s = seed >>> 0;
  const rand = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const backdrop = [30 + Math.floor(rand() * 60), 40, 50];
  const levels = [0, 0, 0.25, 0.3, 0.5, 0.6, 1, 1, 1];
  for (let i = 0; i < N; i += 1) {
    const x = i % width, y = (i - x) / width;
    const centre = Math.hypot(x / width - 0.5, y / height - 0.5) < 0.38;
    if (density !== undefined) alpha[i] = rand() < density ? levels[2 + Math.floor(rand() * (levels.length - 2))]! : 0;
    else alpha[i] = centre ? (rand() < 0.85 ? 1 : levels[Math.floor(rand() * levels.length)]!) : (rand() < 0.04 ? levels[Math.floor(rand() * levels.length)]! : 0);
    const like = rand() < 0.25;
    const rgb = like ? backdrop : [Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256)];
    const p = i * 4;
    source[p] = rgb[0]!; source[p + 1] = rgb[1]!; source[p + 2] = rgb[2]!; source[p + 3] = rand() < 0.97 ? 255 : 0;
    for (let c = 0; c < 3; c += 1) {
      const lin = alpha[i]! * SRGB8_TO_LINEAR[rgb[c]!]! + (1 - alpha[i]!);
      output[p + c] = Math.max(0, Math.min(255, encodeLinear(lin) + (rand() < 0.5 ? Math.floor(rand() * 5) - 2 : 0)));
    }
    output[p + 3] = 255;
  }
  return { output: { width, height, data: output }, alpha, resampledSource: source, profiles: [MARKETPLACE_PROFILES['amazon-main']] };
}

/**
 * A product square holding a backdrop-coloured patch (a filled-hole candidate) and one clear matte pixel touching the
 * patch from a single side: whether the patch counts as a suspected hole turns on that one 4-neighbour.
 */
function pinholeCell(side: 'above' | 'below' | 'left' | 'right'): MarketplaceCheckInput {
  const W = 60, H = 60, N = W * H, backdrop = [40, 60, 90];
  const alpha = new Float32Array(N), source = new Uint8Array(N * 4), output = new Uint8Array(N * 4);
  const hole = { above: [30, 25], below: [30, 36], left: [25, 30], right: [36, 30] }[side];
  for (let i = 0; i < N; i += 1) {
    const x = i % W, y = (i - x) / W;
    const product = x >= 12 && x < 48 && y >= 12 && y < 48 && !(x === hole[0] && y === hole[1]);
    const patch = x >= 26 && x < 36 && y >= 26 && y < 36;
    alpha[i] = product ? 1 : 0;
    const rgb = product && !patch ? [200, 150, 30] : backdrop;
    const p = i * 4;
    source[p] = rgb[0]!; source[p + 1] = rgb[1]!; source[p + 2] = rgb[2]!; source[p + 3] = 255;
    output[p] = product ? rgb[0]! : 255; output[p + 1] = product ? rgb[1]! : 255; output[p + 2] = product ? rgb[2]! : 255; output[p + 3] = 255;
  }
  return { output: { width: W, height: H, data: output }, alpha, resampledSource: source, profiles: [MARKETPLACE_PROFILES['amazon-main']] };
}

describe('checkMarketplaceImage fast path (bs-checkerfast)', () => {
  it("matches main's checker where a filled-hole candidate meets the matte through one side only", () => {
    for (const side of ['above', 'below', 'left', 'right'] as const) {
      const input = pinholeCell(side);
      const expected = oracleCheck(input);
      // The one clear pixel touches the patch, so main does not count it as a suspected hole.
      expect(expected.metrics.suspectedFilledHoles.count, side).toBe(0);
      expect(checkMarketplaceImage(input), side).toStrictEqual(expected);
    }
  });

  it("matches main's checker exactly on random blobby cells", () => {
    for (let seed = 1; seed <= 24; seed += 1) {
      const input = randomCell(24 + (seed % 5) * 9, 20 + (seed % 3) * 13, seed);
      expect(checkMarketplaceImage(input), `seed ${seed.toString()}`).toStrictEqual(oracleCheck(input));
    }
    // Sparse cells: many small parts, diagonal-only contacts, holes touching one frame side, specks in range.
    for (const [seed, density] of [[31, 0.3], [32, 0.45], [33, 0.55], [34, 0.62], [35, 0.7]] as const) {
      const input = randomCell(150 + seed - 31, 140, seed, density);
      expect(checkMarketplaceImage(input), `sparse seed ${seed.toString()}`).toStrictEqual(oracleCheck(input));
    }
    // One large random cell: tens of thousands of distinct colour pairs, so the drift and edge memos see slot collisions.
    const large = randomCell(700, 700, 99);
    expect(checkMarketplaceImage(large)).toStrictEqual(oracleCheck(large));
  });

  for (const [name, options] of Object.entries(CELLS)) {
    it(`matches main's checker exactly: ${name}`, () => {
      const input = cell(options);
      const before = checkerPassCounter.alphaPlanes;
      const fast = checkMarketplaceImage(input);
      // Rule 12: the fused alpha pass ran, and ran once for this call.
      expect(checkerPassCounter.alphaPlanes - before).toBe(1);
      expect(fast).toStrictEqual(oracleCheck(input));
    });
  }

  it('exercises the paths it changed: suspected holes, leaks, specks, components, enclosed holes and drift', () => {
    const dark = oracleMeasure(cell(CELLS['dark backdrop, filled hole, slots, specks, second part, matte hole, shadow, noise']!));
    expect(dark.suspectedFilledHoles.count).toBeGreaterThan(0);
    expect(dark.backdropLeaks.count).toBeGreaterThan(0);
    expect(dark.specks.count).toBeGreaterThan(0);
    expect(dark.components).toBeGreaterThan(1);
    expect(dark.enclosedBackgroundComponents.count).toBeGreaterThan(0);
    expect(dark.drift.changedPixels).toBeGreaterThan(1000);
    expect(dark.shadow.footprintPixels).toBeGreaterThan(0);
    const transparent = oracleMeasure(cell(CELLS['transparent (no matte)']!));
    expect(transparent.bbox).toBeNull();
  });
});
