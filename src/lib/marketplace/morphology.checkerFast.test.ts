/**
 * Lane bs-checkermorph: `nearestSiteIndex` runs on one Int32 queue, and the checker's two distance transforms run as the
 * Int32 `squaredDistanceTransformInto` on the box that can matter. Outputs must not move: main's `nearestSiteIndex` and
 * `squaredDistanceTransform` (f0ad2d2fd0) are copied below as oracles and compared byte for byte, and the checker's whole
 * report is compared with main's measurement (the bs-checkerfast oracle, itself main's code, run on the main morphology
 * copies) on synthetic product frames. No photo is read.
 */
import { describe, expect, it, vi } from 'vitest';

import { deltaE2000Srgb8, srgb8ToLab } from '@/lib/automation/agent/agentColorDifference';

import {
  BACKDROP_LEAK_EDGE_CONTRAST_MIN, BACKDROP_LEAK_ENCLOSURE_MIN, BACKDROP_LEAK_MAX_WIDTH_FRACTION, BACKGROUND_DILATE_PX,
  checkMarketplaceImage, COMPONENT_MIN_BBOX_FRACTION, DRIFT_ERODE_PX, FILLED_HOLE_DELTA_E,
  FILLED_HOLE_MIN_BBOX_FRACTION, FRINGE_MIN_ALPHA, HALO_RING_PX, judgeProfile, type MarketplaceCheckInput,
  type MarketplaceImageMetrics, NEAR_WHITE_BACKDROP_DE, NOT_CHECKED, shadowFootprintFromDarkening, SPECK_MAX_CANVAS_FRACTION,
  SPECK_MIN_ALPHA, SPECK_MIN_CANVAS_FRACTION, VISIBLE_DELTA,
} from './checker';
import { encodeLinear, percentileSorted, SRGB8_TO_LINEAR } from './color';
import { alphaBoundingBox } from './layout';
import * as morphology from './morphology';
import { dilate, erode, labelComponents, SQUARED_DISTANCE_NO_SITE } from './morphology';
import { MARKETPLACE_PROFILES, resolveProfile } from './profiles';
import type { Rect } from './types';
import { assertPlane, assertRgba } from './types';

// Counts the production checker's calls into the changed code (rule 12).
vi.mock('./morphology', async (importOriginal) => {
  const original = await importOriginal<typeof import('./morphology')>();
  return {
    ...original,
    nearestSiteIndex: vi.fn(original.nearestSiteIndex),
    squaredDistanceTransform: vi.fn(original.squaredDistanceTransform),
    squaredDistanceTransformInto: vi.fn(original.squaredDistanceTransformInto),
  };
});
const branchNearest = (...args: Parameters<typeof morphology.nearestSiteIndex>): Int32Array => vi.mocked(morphology.nearestSiteIndex).getMockImplementation()!(...args);

// ---- main's morphology at f0ad2d2fd0, verbatim apart from `export` ----
/**
 * Squared Euclidean distance from every pixel to the nearest non-zero site
 * (Felzenszwalb–Huttenlocher lower envelope). No site gives `Infinity`.
 *
 * The column input is only 0 or "no site", so the column pass is two linear sweeps (down, then up) for the nearest
 * site in the column; only the row pass needs the envelope. A column with no site carries `INF` into the row pass,
 * where every such parabola stays off the envelope inside the row once any finite value exists, so the output is
 * the same as running the envelope on both passes (morphology.exact.test.ts proves it per element).
 */
function squaredDistanceTransform(sites: Uint8Array, width: number, height: number): Float64Array {
  const INF = 1e20;
  const out = new Float64Array(width * height);
  const n = Math.max(width, height);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
  const pass = (length: number): void => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < length; q += 1) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k -= 1;
        s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k += 1; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q += 1) {
      while (z[k + 1]! < q) k += 1;
      d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
    }
  };
  // Column pass, row-major for cache order: `out` first holds the distance to the nearest site above (or at) each pixel.
  const last = new Int32Array(width).fill(-1);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) { last[x] = y; out[row + x] = 0; } else out[row + x] = last[x]! < 0 ? Infinity : y - last[x]!;
    }
  }
  last.fill(-1);
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (sites[row + x]) last[x] = y;
      const below = last[x]! < 0 ? Infinity : last[x]! - y, nearest = Math.min(out[row + x]!, below);
      out[row + x] = nearest === Infinity ? INF : nearest * nearest;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) f[x] = out[y * width + x]!;
    pass(width);
    for (let x = 0; x < width; x += 1) out[y * width + x] = d[x]! >= INF / 2 ? Infinity : d[x]!;
  }
  return out;
}

/**
 * Index of a nearby site for every pixel within `maxSteps` 8-connected steps
 * of the site set (−1 elsewhere). Breadth-first from all sites at once, so the
 * site reached is a chessboard-nearest one, ties broken by scan order.
 */
function nearestSiteIndex(sites: Uint8Array, width: number, height: number, maxSteps: number): Int32Array {
  const nearest = new Int32Array(sites.length).fill(-1);
  let frontier: number[] = [];
  // Only a site with a non-site 8-neighbour in the frame can claim anything: every neighbour of any other site is a
  // site, already claimed. Leaving those out of the first frontier skips no-op visits and keeps scan order, so every
  // pixel gets the same index (morphology.exact.test.ts compares it element-wise with the all-sites seed).
  for (let i = 0; i < sites.length; i += 1) if (sites[i]) nearest[i] = i;
  for (let y = 0; y < height; y += 1) {
    const top = y > 0 ? -width : 0, bottom = y < height - 1 ? width : 0;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!sites[i]) continue;
      const left = x > 0 ? -1 : 0, right = x < width - 1 ? 1 : 0;
      if (!sites[i + top + left] || !sites[i + top] || !sites[i + top + right] || !sites[i + left]
        || !sites[i + right] || !sites[i + bottom + left] || !sites[i + bottom] || !sites[i + bottom + right]) frontier.push(i);
    }
  }
  for (let step = 0; step < maxSteps && frontier.length; step += 1) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (nearest[j] === -1) { nearest[j] = nearest[i]!; next.push(j); }
        }
      }
    }
    frontier = next;
  }
  return nearest;
}
// ---- end of main's morphology ----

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

interface Frame { W: number; H: number; sweep?: readonly [number, number, number]; shadow?: boolean; margin?: number; slots?: boolean; bar?: boolean; hole?: boolean; noise?: number; seed?: number; ellipse?: readonly [number, number, number, number] | null }
function frame(o: Frame): MarketplaceCheckInput {
  const { W, H } = o, N = W * H;
  const alpha = new Float32Array(N), source = new Uint8Array(N * 4), output = new Uint8Array(N * 4), dark = new Float32Array(N);
  let s = (o.seed ?? 7) >>> 0;
  const rand = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const sweep = o.sweep ?? [238, 236, 232];
  const [ex, ey, erx, ery] = o.ellipse === undefined ? [0.5, 0.47, 0.28, 0.36] : o.ellipse ?? [0, 0, 0, 0];
  const cx = ex * W, cy = ey * H, rx = Math.max(1e-9, erx * W), ry = Math.max(1e-9, ery * H), m = o.margin ?? 0;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, p = i * 4;
    const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry, r = Math.sqrt(dx * dx + dy * dy);
    let a = o.ellipse === null ? 0 : Math.max(0, Math.min(1, (1 - r) * Math.min(rx, ry) / 1.5 + 0.5));
    const g = 1 - 0.08 * y / H;
    const bd = [sweep[0] * g, sweep[1] * g, sweep[2] * g].map((v) => Math.round(v));
    let rgb = [150 + 40 * dx, 70 + 30 * dy, 60 + 20 * Math.sin(x * 0.05)];
    if (o.hole && Math.abs(dx) < 0.1 && Math.abs(dy - 0.2) < 0.1) rgb = bd;
    if (o.slots && r < 1.05 && r > 0.75) {
      const th = Math.atan2(y + 0.5 - cy, x + 0.5 - cx), st = Math.PI / 8, off = th - Math.round(th / st) * st;
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) * Math.abs(Math.sin(off)) < 1.6) { rgb = bd; a = 1; }
    }
    // An axis-aligned backdrop-coloured bar from the top of the outline inwards: a leak that fills its own bounds.
    if (o.bar && Math.abs(x + 0.5 - cx) < 2 && y + 0.5 > cy - ry - 2 && y + 0.5 < cy) { rgb = bd; a = 1; }
    alpha[i] = a;
    const src = (a > 0 ? rgb : bd).map((v) => Math.max(0, Math.min(255, Math.round(v))));
    const inSrc = x >= m * W && x < (1 - m) * W && y >= m * H && y < (1 - m) * H;
    source[p] = src[0]!; source[p + 1] = src[1]!; source[p + 2] = src[2]!; source[p + 3] = inSrc ? 255 : 0;
    if (o.shadow) { const sx = (x - cx) / (rx * 1.15), sy = (y - (cy + ry)) / Math.max(2, H * 0.04), sd = sx * sx + sy * sy; dark[i] = sd < 1 && a < 1 ? 0.25 * (1 - sd) : 0; }
    const base = (1 - dark[i]!);
    for (let c = 0; c < 3; c += 1) {
      const lin = a * SRGB8_TO_LINEAR[src[c]!]! + (1 - a) * SRGB8_TO_LINEAR[Math.round(base * 255)]!;
      const n = o.noise && a > 0 ? Math.round((rand() - 0.5) * 2 * o.noise) : 0;
      output[p + c] = Math.max(0, Math.min(255, encodeLinear(lin) + n));
    }
    output[p + 3] = 255;
  }
  return { output: { width: W, height: H, data: output }, alpha, resampledSource: source,
    shadowFootprint: o.shadow ? shadowFootprintFromDarkening(dark) : null, shadowPresetId: o.shadow ? 'contact-soft' : undefined,
    profiles: [MARKETPLACE_PROFILES['amazon-main'], resolveProfile('shopify')] };
}

/** Synthetic masks for the byte-equal comparisons. */
function masks(): { name: string; mask: Uint8Array; width: number; height: number }[] {
  const out: { name: string; mask: Uint8Array; width: number; height: number }[] = [];
  const W = 97, H = 83;
  out.push({ name: 'empty', mask: new Uint8Array(W * H), width: W, height: H });
  out.push({ name: 'full', mask: new Uint8Array(W * H).fill(1), width: W, height: H });
  const one = new Uint8Array(W * H); one[40 * W + 51] = 1;
  out.push({ name: 'one pixel', mask: one, width: W, height: H });
  const corner = new Uint8Array(W * H); corner[0] = 1; corner[W * H - 1] = 1;
  out.push({ name: 'two corners', mask: corner, width: W, height: H });
  const ring = new Uint8Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const r = Math.hypot(x - 48, y - 41); if (r > 20 && r < 26) ring[y * W + x] = 1; }
  out.push({ name: 'ring', mask: ring, width: W, height: H });
  for (const [seed, density] of [[3, 0.02], [5, 0.3], [8, 0.7]] as const) {
    let s = seed >>> 0;
    const rand = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    const noise = new Uint8Array(W * H);
    for (let i = 0; i < noise.length; i += 1) noise[i] = rand() < density ? 1 : 0;
    out.push({ name: `noise ${density.toString()}`, mask: noise, width: W, height: H });
  }
  const line = new Uint8Array(301); line[17] = 1; line[200] = 1; line[201] = 1;
  out.push({ name: '1xN', mask: line, width: 1, height: 301 }, { name: 'Nx1', mask: line, width: 301, height: 1 });
  out.push({ name: '1x1 site', mask: new Uint8Array([1]), width: 1, height: 1 }, { name: '1x1 empty', mask: new Uint8Array(1), width: 1, height: 1 });
  const product = frame({ W: 2000, H: 2000, shadow: true, margin: 0.04, slots: true, hole: true, noise: 2 });
  const half = new Uint8Array(2000 * 2000), clear = new Uint8Array(2000 * 2000);
  const near = dilate(Uint8Array.from(product.alpha, (a) => (a > 0 ? 1 : 0)), 2000, 2000, BACKGROUND_DILATE_PX);
  for (let i = 0; i < half.length; i += 1) {
    half[i] = product.alpha[i]! >= 0.5 ? 1 : 0;
    clear[i] = !near[i] && product.resampledSource[i * 4 + 3] !== 0 ? 1 : 0;
  }
  out.push({ name: '2000x2000 product (half)', mask: half, width: 2000, height: 2000 }, { name: '2000x2000 product (clear backdrop)', mask: clear, width: 2000, height: 2000 });
  return out;
}

function firstDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return -2;
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

const FRAMES: Record<string, Frame> = {
  'white sweep, product, cast shadow': { W: 420, H: 400, shadow: true },
  'transparent margins, slots, filled hole': { W: 380, H: 360, margin: 0.06, slots: true, hole: true, noise: 2 },
  'dark sweep, slots, noise': { W: 360, H: 340, sweep: [40, 36, 30], slots: true, noise: 3, seed: 3 },
  'coloured sweep, hole, shadow, margins': { W: 300, H: 320, sweep: [70, 120, 80], hole: true, shadow: true, margin: 0.1 },
  'product touching the frame': { W: 240, H: 260, ellipse: [0.5, 0.5, 0.55, 0.6], slots: true },
  'small product': { W: 300, H: 300, ellipse: [0.3, 0.7, 0.05, 0.06], shadow: true },
  'no matte': { W: 120, H: 90, ellipse: null },
  'dark sweep, one straight bar leak': { W: 260, H: 300, sweep: [40, 36, 30], bar: true },
  '1000 px product, shadow, margins, slots, hole': { W: 1000, H: 1000, shadow: true, margin: 0.04, slots: true, hole: true, noise: 2 },
};

describe('morphology for the checker (bs-checkermorph)', () => {
  it("nearestSiteIndex is byte-equal to main's at step limits 1, 64 and unbounded", () => {
    let claimed = 0;
    for (const { name, mask, width, height } of masks()) {
      for (const steps of [1, 64, Infinity]) {
        if (width * height > 1e6 && steps === Infinity) continue; // Unbounded on 4 MP is covered by the 64-step run's frontier.
        const got = branchNearest(mask, width, height, steps), want = nearestSiteIndex(mask, width, height, steps);
        expect(firstDiff(got, want), `${name} steps ${steps.toString()}`).toBe(-1);
        for (let i = 0; i < got.length; i += 1) if (got[i] !== -1 && !mask[i]) claimed += 1;
      }
    }
    expect(claimed).toBeGreaterThan(1e6);
  });

  it("squaredDistanceTransform and the Int32 variant are byte-equal to main's transform", () => {
    for (const { name, mask, width, height } of masks()) {
      const want = squaredDistanceTransform(mask, width, height);
      expect(firstDiff(morphology.squaredDistanceTransform(mask, width, height), want), name).toBe(-1);
      const into = morphology.squaredDistanceTransformInto(mask, width, height, new Int32Array(width * height));
      expect(firstDiff(Array.from(into, (v) => (v === SQUARED_DISTANCE_NO_SITE ? Infinity : v)), want), `${name} (Int32)`).toBe(-1);
    }
  });

  for (const [name, options] of Object.entries(FRAMES)) {
    it(`checkMarketplaceImage's report is deep-equal to main's: ${name}`, () => {
      const input = frame(options);
      const into = vi.mocked(morphology.squaredDistanceTransformInto), f64 = vi.mocked(morphology.squaredDistanceTransform), nearest = vi.mocked(morphology.nearestSiteIndex);
      into.mockClear(); f64.mockClear(); nearest.mockClear();
      const got = checkMarketplaceImage(input);
      // Rule 12: the checker reached the Int32 transform (on a box, never the Float64 one) and the queue BFS.
      expect(f64).not.toHaveBeenCalled();
      expect(nearest.mock.calls.length).toBeGreaterThanOrEqual(1);
      if (options.ellipse !== null) {
        expect(into.mock.calls.length).toBeGreaterThanOrEqual(1);
        expect(into.mock.calls[0]![1] * into.mock.calls[0]![2]).toBeLessThanOrEqual(options.W * options.H);
      }
      expect(got).toStrictEqual(oracleCheck(input));
    });
  }

  it('the frames reach the leak path, the halo ring and the fringe band', () => {
    const m = oracleMeasure(frame(FRAMES['transparent margins, slots, filled hole']!));
    expect(m.backdropLeaks.count + m.suspectedFilledHoles.count).toBeGreaterThan(0);
    const dark = oracleMeasure(frame(FRAMES['dark sweep, slots, noise']!));
    expect(dark.backdropLeaks.count).toBeGreaterThan(0);
    expect(dark.haloOuter.ringPixels).toBeGreaterThan(0);
    expect(dark.haloOuter.residualP95).toBeGreaterThan(0);
    expect(dark.fringeInner.bandPixels).toBeGreaterThan(0);
    // The bar's nearest non-candidate pixels lie outside its own bounds, so the inscribed transform's box must grow by one.
    expect(oracleMeasure(frame(FRAMES['dark sweep, one straight bar leak']!)).backdropLeaks.count).toBe(1);
  });

  it("nearestSiteIndex on a 2000 px backdrop is faster than main's (median of 5, interleaved)", () => {
    const { mask, width, height } = masks().find((m) => m.name === '2000x2000 product (clear backdrop)')!;
    const branch: number[] = [], main: number[] = [];
    for (let k = 0; k < 6; k += 1) {
      let t = performance.now(); nearestSiteIndex(mask, width, height, 64); main.push(performance.now() - t);
      t = performance.now(); branchNearest(mask, width, height, 64); branch.push(performance.now() - t);
    }
    const median = (v: number[]): number => v.slice(1).sort((a, b) => a - b)[2]!;
    console.info(`nearestSiteIndex(clear, 64) at 2000 px: main ${median(main).toFixed(1)} ms, branch ${median(branch).toFixed(1)} ms`);
    expect(median(branch)).toBeLessThan(0.85 * median(main));
  });
});
