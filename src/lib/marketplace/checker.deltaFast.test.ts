/**
 * Lane bs-checkerde: the checker's colour difference keeps each byte colour's Lab in a per-run memo, evaluates CIEDE2000
 * from scalars, and computes drift ΔE only for pixels whose upper bound can reach the p99/max. Nothing may move: main's
 * measurement (c4b0524e47, verbatim apart from names and `export`) is the oracle for the whole report, and the ΔE value is
 * compared bit for bit with color.ts. No photo is read.
 */
import { describe, expect, it } from 'vitest';

import {
  BACKDROP_LEAK_EDGE_CONTRAST_MIN, BACKDROP_LEAK_ENCLOSURE_MIN, BACKDROP_LEAK_MAX_WIDTH_FRACTION, BACKGROUND_DILATE_PX,
  checkerColourCounter, checkerDeltaE2000ForTest, checkMarketplaceImage, COMPONENT_MIN_BBOX_FRACTION, DRIFT_ERODE_PX,
  FILLED_HOLE_DELTA_E, FILLED_HOLE_MIN_BBOX_FRACTION, FRINGE_MIN_ALPHA, HALO_RING_PX, judgeProfile, type MarketplaceCheckInput,
  type MarketplaceImageMetrics, NEAR_WHITE_BACKDROP_DE, NOT_CHECKED, shadowFootprintFromDarkening, SPECK_MAX_CANVAS_FRACTION,
  SPECK_MIN_ALPHA, SPECK_MIN_CANVAS_FRACTION, VISIBLE_DELTA,
} from './checker';
import { type CieLab, deltaE2000Lab, deltaE2000Srgb8 as colorDeltaE2000Srgb8, encodeLinear, linearRgbToLab, percentileSorted, SRGB8_TO_LINEAR, srgbToLinear } from './color';
import { alphaBoundingBox } from './layout';
import {
  dilate, erode, type LabelledMask, type MaskComponent, nearestSiteIndex, siteBounds, SQUARED_DISTANCE_NO_SITE,
  squaredDistanceTransform, squaredDistanceTransformInto,
} from './morphology';
import { MARKETPLACE_PROFILES, resolveProfile } from './profiles';
import { assertPlane, assertRgba, type Rect } from './types';

// ---- main's checker measurement at c4b0524e47 (the oracle) ----
const NEAREST_CORE_STEPS = 16;
const BACKDROP_LEAK_RIM_PX = 4;
const BACKDROP_LOCAL_STEPS = 64;
const BACKDROP_CHANNEL_PREFILTER = 48;
const MIN_BACKGROUND_SAMPLES = 64;

/**
 * Linear light of an sRGB code exactly as `srgb8ToLab` computes it (`srgbToLinear(v / 255)`), through the shared table
 * for bytes: `SRGB8_TO_LINEAR[v]` is that same double, so only the `pow` is skipped.
 */
function linearOf(v: number): number {
  return v === (v & 255) ? SRGB8_TO_LINEAR[v]! : srgbToLinear(v / 255);
}

/** `srgb8ToLab` (agentColorDifference re-exports color.ts), without the per-channel `pow`. */
function labOf(r: number, g: number, b: number): CieLab {
  return linearRgbToLab(linearOf(r), linearOf(g), linearOf(b));
}

/** `deltaE2000Srgb8` (same primitives, same order), without the per-channel `pow`. */
function deltaE2000Srgb8(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  return deltaE2000Lab(labOf(r1, g1, b1), labOf(r2, g2, b2));
}

const PAIR_CACHE_BITS = 18;

/**
 * `deltaE2000Srgb8` for byte pairs behind a direct-mapped memo: a slot is reused only when its full 48-bit pair key
 * matches, so every value returned is the one the formula gives. Product photos repeat pairs heavily (flat panels, the
 * same JPEG error on the same colour); a miss costs one compare and two stores.
 */
function pairDeltaE(): (r1: number, g1: number, b1: number, r2: number, g2: number, b2: number) => number {
  const size = 1 << PAIR_CACHE_BITS, mask = size - 1;
  const keys = new Float64Array(size).fill(-1), values = new Float64Array(size);
  return (r1, g1, b1, r2, g2, b2) => {
    const first = (r1 << 16) | (g1 << 8) | b1, second = (r2 << 16) | (g2 << 8) | b2;
    const key = first * 16777216 + second, slot = (Math.imul(first, 0x9e3779b1) ^ Math.imul(second, 0x85ebca77)) >>> (32 - PAIR_CACHE_BITS) & mask;
    if (keys[slot] === key) return values[slot]!;
    const value = deltaE2000Srgb8(r1, g1, b1, r2, g2, b2);
    keys[slot] = key; values[slot] = value;
    return value;
  };
}

/**
 * `values.sort((a, b) => a - b)` as a typed array: the numeric typed sort gives the same ascending order for every
 * non-NaN value (no -0 can arise here: each value is a square root or a sum of non-negative terms). A NaN keeps the
 * comparator sort, whose placement of it the typed sort would not reproduce.
 */
function sortAscending(values: number[], hasNaN: boolean): ArrayLike<number> {
  if (hasNaN) return values.sort((a, b) => a - b);
  return Float64Array.from(values).sort();
}

/** Times the fused per-pixel alpha pass ran; a test reads it to prove one pass per measure call. */
const checkerPassCounter = { alphaPlanes: 0 };

/**
 * `labelComponents` (pixelOps/connectedComponents) with a typed stack and unrolled neighbours. Labels are assigned in
 * scan order of each component's first pixel and every pixel of a component gets its label whatever order the fill
 * visits it in, so `labels`, the component order and each component's pixels, box and frame contact are the same.
 */
function labelComponents(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8, stack: Int32Array): LabelledMask {
  const N = width * height, labels = new Int32Array(N), components: MaskComponent[] = [];
  const lastX = width - 1, lastY = height - 1, eight = connectivity === 8;
  let next = 0;
  for (let start = 0; start < N; start += 1) {
    if (!mask[start] || labels[start]) continue;
    next += 1; labels[start] = next;
    let sp = 0;
    stack[sp++] = start;
    let count = 0, minX = width, minY = height, maxX = -1, maxY = -1, touchesFrame = false;
    while (sp > 0) {
      const i = stack[--sp]!, y = (i / width) | 0, x = i - y * width;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const left = x > 0, right = x < lastX, up = y > 0, down = y < lastY;
      if (!left || !up || !right || !down) touchesFrame = true;
      let j: number;
      if (left) { j = i - 1; if (mask[j] && !labels[j]) { labels[j] = next; stack[sp++] = j; } }
      if (right) { j = i + 1; if (mask[j] && !labels[j]) { labels[j] = next; stack[sp++] = j; } }
      if (up) {
        j = i - width; if (mask[j] && !labels[j]) { labels[j] = next; stack[sp++] = j; }
        if (eight) {
          if (left) { j = i - width - 1; if (mask[j] && !labels[j]) { labels[j] = next; stack[sp++] = j; } }
          if (right) { j = i - width + 1; if (mask[j] && !labels[j]) { labels[j] = next; stack[sp++] = j; } }
        }
      }
      if (down) {
        j = i + width; if (mask[j] && !labels[j]) { labels[j] = next; stack[sp++] = j; }
        if (eight) {
          if (left) { j = i + width - 1; if (mask[j] && !labels[j]) { labels[j] = next; stack[sp++] = j; } }
          if (right) { j = i + width + 1; if (mask[j] && !labels[j]) { labels[j] = next; stack[sp++] = j; } }
        }
      }
    }
    components.push({ id: next, pixels: count, box: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, touchesFrame });
  }
  return { labels, components };
}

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

/**
 * `squaredDistanceTransform` of the sites (`mask` non-zero, or zero when `invert` is 1), exact on the `mask` non-zero
 * pixels' bounds grown by `margin`, written into `plane` as Int32 (`SQUARED_DISTANCE_NO_SITE` where the Float64
 * transform gives `Infinity`); outside that box `plane` holds `SQUARED_DISTANCE_NO_SITE`. Callers read only pixels in
 * the box or ones whose true value exceeds `margin`². With `invert` 0 every site is in the box, so values in it are the
 * frame transform's. A frame too large for Int32 squared distances takes the Float64 transform of the whole frame.
 */
function squaredDistanceInBox(mask: Uint8Array, invert: 0 | 1, W: number, H: number, margin: number, plane: Int32Array): Int32Array | Float64Array {
  const box = siteBounds(mask, W, H, margin);
  if ((W - 1) * (W - 1) + (H - 1) * (H - 1) >= SQUARED_DISTANCE_NO_SITE) {
    if (!invert) return squaredDistanceTransform(mask, W, H);
    const sites = new Uint8Array(W * H);
    for (let i = 0; i < sites.length; i += 1) sites[i] = mask[i] ? 0 : 1;
    return squaredDistanceTransform(sites, W, H);
  }
  plane.fill(SQUARED_DISTANCE_NO_SITE, 0, W * H);
  if (!box) return plane;
  const { x: bx, y: by, width: bw, height: bh } = box;
  const sites = new Uint8Array(bw * bh), cropped = new Int32Array(bw * bh);
  for (let y = 0; y < bh; y += 1) {
    const from = (by + y) * W + bx, to = y * bw;
    for (let x = 0; x < bw; x += 1) sites[to + x] = (mask[from + x] ? 1 : 0) ^ invert;
  }
  squaredDistanceTransformInto(sites, bw, bh, cropped);
  for (let y = 0; y < bh; y += 1) plane.set(cropped.subarray(y * bw, (y + 1) * bw), (by + y) * W + bx);
  return plane;
}

/** Computes every metric once; profile-independent. */
function mainMeasure(input: Omit<MarketplaceCheckInput, 'profiles'>): MarketplaceImageMetrics {
  const { output, alpha, resampledSource: source } = input;
  assertRgba(output, 'Output');
  assertPlane(alpha, output, 'Alpha');
  if (source.length !== alpha.length * 4) throw new RangeError('Resampled source must be RGBA on the output grid.');
  const { width: W, height: H } = output, N = W * H, out = output.data;
  const footprint = input.shadowFootprint ?? new Uint8Array(N);
  assertPlane(footprint, output, 'Shadow footprint');

  // One pass over alpha for every plane and count built from it (and the subject counts, which read `half`).
  checkerPassCounter.alphaPlanes += 1;
  const anyAlpha = new Uint8Array(N), half = new Uint8Array(N), opaque = new Uint8Array(N);
  const notHalf = new Uint8Array(N), ink = new Uint8Array(N);
  let alphaMass = 0, hasOpaque = false;
  let opaquePixels = 0, visiblePixels = 0, productPixels = 0;
  for (let i = 0; i < N; i += 1) {
    const a = alpha[i]!;
    alphaMass += a;
    if (a > 0) anyAlpha[i] = 1;
    if (a >= SPECK_MIN_ALPHA) ink[i] = 1;
    if (a === 1) { opaque[i] = 1; hasOpaque = true; }
    if (!(a >= 0.5)) { notHalf[i] = 1; continue; }
    half[i] = 1;
    // Subject presence: opaque pixels, and how many of them are visibly not the white canvas.
    opaquePixels += 1;
    const p = i * 4;
    if (source[p + 3] !== 0) productPixels += 1;
    if (255 - Math.min(out[p]!, out[p + 1]!, out[p + 2]!) > VISIBLE_DELTA) visiblePixels += 1;
  }
  const stack = new Int32Array(N);

  // Background: canvas minus dilate(alpha > 0) minus the shadow footprint.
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
  const fillLongest = bbox ? Math.max(bbox.width / W, bbox.height / H) : 0;
  const centreOffset = bbox
    ? { x: (bbox.x + bbox.width / 2) / W - 0.5, y: (bbox.y + bbox.height / 2) / H - 0.5 }
    : { x: 0, y: 0 };
  const bboxArea = bbox ? bbox.width * bbox.height : 0;

  // Edge: outer halo ring and inner fringe band, each against the nearest core colour.
  // Only d <= ringMax is read, and every pixel with that is within HALO_RING_PX[1] of a site on both axes.
  const plane = new Int32Array(N);
  const distance = squaredDistanceInBox(half, 0, W, H, HALO_RING_PX[1], plane);
  const nearest = nearestSiteIndex(hasOpaque ? opaque : half, W, H, NEAREST_CORE_STEPS);
  const ringMin = HALO_RING_PX[0] ** 2, ringMax = HALO_RING_PX[1] ** 2;
  const residuals: number[] = [], darkenings: number[] = [], fringes: number[] = [];
  // Every argument below is a byte (`encodeLinear` rounds and clamps), as the pair memo needs.
  const edgeDeltaE = pairDeltaE();
  for (let i = 0; i < N; i += 1) {
    const a = alpha[i]!, p = i * 4;
    const d = distance[i]!;
    if (d >= ringMin && d <= ringMax && !footprint[i]) {
      const lab = labOf(out[p]!, out[p + 1]!, out[p + 2]!);
      darkenings.push(Math.max(0, 100 - lab.l) + Math.hypot(lab.a, lab.b));
      const n = nearest[i]!;
      if (n >= 0) {
        const q = n * 4, white = 1 - a;
        residuals.push(edgeDeltaE(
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
      fringes.push(edgeDeltaE(unmix(0), unmix(1), unmix(2), out[q]!, out[q + 1]!, out[q + 2]!));
    }
  }
  const halo = sortedStats(residuals), dark = sortedStats(darkenings), fringe = sortedStats(fringes);

  // Holes: real ones (enclosed background) and ones the mask may have closed.
  let enclosedCount = 0, enclosedArea = 0;
  for (const part of labelComponents(notHalf, W, H, 4, stack).components) {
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
    const { labels, components } = labelComponents(backgroundLike, W, H, 8, stack);
    const touchesEdge = new Uint8Array(components.length + 1);
    // `dilate(notHalf, 1)` at a labelled pixel: radius 1 reaches the pixel itself (never notHalf: it is in `half`) and its
    // in-frame 4-neighbours, so only labelled pixels are looked at instead of dilating the whole background.
    for (let i = 0; i < N; i += 1) {
      const id = labels[i]!;
      if (!id || touchesEdge[id]) continue;
      const x = i % W;
      if ((x > 0 && notHalf[i - 1]) || (x < W - 1 && notHalf[i + 1]) || (i >= W && notHalf[i - W]) || (i + W < N && notHalf[i + W])) touchesEdge[id] = 1;
    }
    const minArea = FILLED_HOLE_MIN_BBOX_FRACTION * bboxArea;
    for (const part of components) {
      if (part.touchesFrame || touchesEdge[part.id] || part.pixels < minArea) continue;
      suspectedCount += 1; suspectedArea += part.pixels;
    }
  }

  const backdropLeaks = measureBackdropLeaks(input, half, near, sourceBackground, bbox, stack, plane);
  const backdropVisible = sourceBackground !== null
    && deltaE2000Srgb8(sourceBackground[0], sourceBackground[1], sourceBackground[2], 255, 255, 255) > NEAR_WHITE_BACKDROP_DE;

  // Prop-like separate parts.
  const minPart = COMPONENT_MIN_BBOX_FRACTION * bboxArea;
  const components = bbox ? labelComponents(half, W, H, 8, stack).components.filter((part) => part.pixels >= minPart).length : 0;

  // Stray specks: detached inked parts below the prop-like size.
  let speckCount = 0, speckArea = 0;
  if (bbox) {
    const { labels, components: parts } = labelComponents(ink, W, H, 8, stack);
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

  // Drift over the eroded core.
  const core = erode(opaque, W, H, DRIFT_ERODE_PX);
  let corePixels = 0, changed = 0, driftNaN = false;
  const nonZeroValues: number[] = [], driftDeltaE = pairDeltaE();
  for (let i = 0; i < N; i += 1) {
    if (!core[i]) continue;
    const p = i * 4;
    if (source[p + 3] === 0) continue;
    corePixels += 1;
    if (out[p] === source[p] && out[p + 1] === source[p + 1] && out[p + 2] === source[p + 2]) continue;
    changed += 1;
    const value = driftDeltaE(out[p]!, out[p + 1]!, out[p + 2]!, source[p]!, source[p + 1]!, source[p + 2]!);
    if (value !== value) driftNaN = true;
    nonZeroValues.push(value);
  }
  const nonZero = sortAscending(nonZeroValues, driftNaN);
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
  stack: Int32Array,
  plane: Int32Array,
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
  const { labels, components } = labelComponents(candidate, W, H, 8, stack);
  if (components.length === 0) return none;
  const productSide = new Float64Array(components.length + 1), allSides = new Float64Array(components.length + 1);
  const opensOut = new Uint8Array(components.length + 1), radius2 = new Float64Array(components.length + 1);
  // Squared distance to the nearest non-candidate pixel, read only at candidates (the `plane` of the halo pass is free
  // again). A candidate's nearest non-candidate lies in the candidates' bounds grown by one: clamping a farther one onto
  // that ring keeps it in the frame and off the candidates, and no coordinate difference grows.
  const inscribed = squaredDistanceInBox(candidate, 1, W, H, 1, plane);
  for (let i = 0; i < N; i += 1) {
    const id = labels[i]!;
    if (!id) continue;
    const d = inscribed[i] === SQUARED_DISTANCE_NO_SITE ? Infinity : inscribed[i]!;
    if (d > radius2[id]!) radius2[id] = d;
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

function mainCheck(input: MarketplaceCheckInput) {
  const metrics = mainMeasure(input);
  const context = { shadowPresetId: input.shadowPresetId, layoutMode: input.layoutMode, expectedCentre: input.expectedCentre };
  return { metrics, verdicts: input.profiles.map((profile) => judgeProfile(metrics, profile, context)), notChecked: NOT_CHECKED };
}
// ---- end of main's copy ----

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


/** A noisy-colour control: every product pixel a random colour, output and source differing by large random amounts. */
function noisyColours(W: number, H: number, seed: number): MarketplaceCheckInput {
  const input = frame({ W, H, slots: true, seed });
  let s = seed >>> 0;
  const rand = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const out = input.output.data, source = input.resampledSource;
  for (let i = 0; i < W * H; i += 1) {
    if (input.alpha[i]! < 1) continue;
    for (let c = 0; c < 3; c += 1) {
      const v = Math.floor(rand() * 256);
      source[i * 4 + c] = v;
      out[i * 4 + c] = rand() < 0.3 ? v : Math.floor(rand() * 256);
    }
  }
  return input;
}

const FRAMES: Record<string, () => MarketplaceCheckInput> = {
  'flat: white sweep, flat product, cast shadow': () => frame({ W: 420, H: 400, shadow: true }),
  'gradient + noise: transparent margins, slots, filled hole': () => frame({ W: 380, H: 360, margin: 0.06, slots: true, hole: true, noise: 2 }),
  'noisy: dark sweep, slots, noise 3': () => frame({ W: 360, H: 340, sweep: [40, 36, 30], slots: true, noise: 3, seed: 3 }),
  'transparent: coloured sweep, hole, shadow, wide margins': () => frame({ W: 300, H: 320, sweep: [70, 120, 80], hole: true, shadow: true, margin: 0.1 }),
  '1xN': () => frame({ W: 1, H: 157, ellipse: [0.5, 0.5, 0.9, 0.4], noise: 4 }),
  'tiny': () => frame({ W: 7, H: 5, ellipse: [0.5, 0.5, 0.4, 0.4], noise: 6 }),
  'backdrop leak: dark sweep, one straight bar': () => frame({ W: 260, H: 300, sweep: [40, 36, 30], bar: true }),
  'halo: product touching the frame, slots, noise 8': () => frame({ W: 240, H: 260, ellipse: [0.5, 0.5, 0.55, 0.6], slots: true, noise: 8 }),
  'no matte': () => frame({ W: 120, H: 90, ellipse: null }),
  'noisy-colour control': () => noisyColours(200, 180, 11),
  'caller-supplied non-byte background': () => ({ ...frame({ W: 200, H: 200, hole: true, noise: 2 }), sourceBackground: [237.4, 236, 300] as const }),
  '1000 px product, shadow, margins, slots, hole, noise': () => frame({ W: 1000, H: 1000, shadow: true, margin: 0.04, slots: true, hole: true, noise: 2 }),
};

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
}

describe('checker colour difference (bs-checkerde)', () => {
  it('deltaE2000Srgb8 is bit-identical to color.ts on 1e5 seeded pairs, near pairs and the 8 corners (one shared memo)', () => {
    const branch = checkerDeltaE2000ForTest();
    const rand = seeded(20261211);
    let checked = 0;
    const same = (r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): void => {
      const want = colorDeltaE2000Srgb8(r1, g1, b1, r2, g2, b2), got = branch.deltaE(r1, g1, b1, r2, g2, b2);
      if (!Object.is(got, want)) expect([r1, g1, b1, r2, g2, b2, got]).toEqual([r1, g1, b1, r2, g2, b2, want]);
      expect(branch.bound(r1, g1, b1, r2, g2, b2)).toBeGreaterThanOrEqual(got);
      checked += 1;
    };
    for (let k = 0; k < 100_000; k += 1) {
      const x = rand(), y = rand();
      same(x & 255, (x >>> 8) & 255, (x >>> 16) & 255, y & 255, (y >>> 8) & 255, (y >>> 16) & 255);
    }
    // Near pairs (the drift case) and grey/blue hues, where the hue terms and RT matter most.
    for (let k = 0; k < 50_000; k += 1) {
      const x = rand(), d = rand(), c = (v: number, j: number): number => Math.max(0, Math.min(255, v + ((d >>> (j * 3)) & 7) - 3));
      const r = x & 255, g = k % 3 === 0 ? r : (x >>> 8) & 255, b = k % 5 === 0 ? 255 : (x >>> 16) & 255;
      same(r, g, b, c(r, 0), c(g, 1), c(b, 2));
    }
    const corners = [0, 255];
    for (const r1 of corners) for (const g1 of corners) for (const b1 of corners) for (const r2 of corners) for (const g2 of corners) for (const b2 of corners) same(r1, g1, b1, r2, g2, b2);
    expect(checked).toBe(150_064);
  });

  it('non-byte arguments skip the memo and still match color.ts', () => {
    const branch = checkerDeltaE2000ForTest();
    const cases: [number, number, number, number, number, number][] = [[237.4, 236, 300, 255, 255, 255], [-3, 12.5, 0.25, 12, 12, 13], [Number.NaN, 0, 0, 0, 0, 0]];
    for (const [r1, g1, b1, r2, g2, b2] of cases) {
      expect(Object.is(branch.deltaE(r1, g1, b1, r2, g2, b2), colorDeltaE2000Srgb8(r1, g1, b1, r2, g2, b2))).toBe(true);
    }
    // A fractional colour must not be served the memo slot of the byte it truncates to.
    expect(Object.is(branch.deltaE(237, 236, 255, 255, 255, 255), colorDeltaE2000Srgb8(237, 236, 255, 255, 255, 255))).toBe(true);
    expect(Object.is(branch.deltaE(237.4, 236, 255, 255, 255, 255), colorDeltaE2000Srgb8(237.4, 236, 255, 255, 255, 255))).toBe(true);
  });

  for (const [name, make] of Object.entries(FRAMES)) {
    it(`report is deep-equal to main's on: ${name}`, () => {
      const input = make();
      expect(checkMarketplaceImage(input)).toStrictEqual(mainCheck(input));
    });
  }

  it('the frames reach drift, halo, fringe, leaks and filled holes', () => {
    const product = mainMeasure(FRAMES['gradient + noise: transparent margins, slots, filled hole']!());
    expect(product.drift.changedPixels).toBeGreaterThan(1000);
    expect(product.drift.p99).toBeGreaterThan(0);
    expect(product.backdropLeaks.count + product.suspectedFilledHoles.count).toBeGreaterThan(0);
    const dark = mainMeasure(FRAMES['noisy: dark sweep, slots, noise 3']!());
    expect(dark.haloOuter.ringPixels).toBeGreaterThan(0);
    expect(dark.fringeInner.bandPixels).toBeGreaterThan(0);
    expect(dark.backdropLeaks.count).toBeGreaterThan(0);
    expect(mainMeasure(FRAMES['backdrop leak: dark sweep, one straight bar']!()).backdropLeaks.count).toBe(1);
    // p99 falls on a changed pixel in the noisy control, and on an unchanged one (0) in the flat frame.
    expect(mainMeasure(FRAMES['noisy-colour control']!()).drift.p99).toBeGreaterThan(10);
    expect(mainMeasure(FRAMES['flat: white sweep, flat product, cast shadow']!()).drift.p99).toBe(0);
  });

  it('on a 2000 px product frame the checker evaluates ΔE at most 0.2x as often as main (rule 12: the production checker runs the memo)', () => {
    const input = frame({ W: 2000, H: 2000, shadow: true, margin: 0.04, slots: true, hole: true, noise: 2 });
    checkerColourCounter.deltaE = 0; checkerColourCounter.labConversions = 0;
    const got = checkMarketplaceImage(input);
    // Main evaluates ΔE once per drift pixel whose pair is not memoised (> 0.95M here) and converts two colours per ΔE.
    const changed = got.metrics.drift.changedPixels;
    console.info(`2000 px: ${changed} changed core pixels, ${checkerColourCounter.deltaE} exact ΔE, ${checkerColourCounter.labConversions} Lab conversions`);
    expect(changed).toBeGreaterThan(1_000_000);
    expect(checkerColourCounter.deltaE).toBeGreaterThan(0);
    expect(checkerColourCounter.deltaE).toBeLessThan(0.2 * changed);
    expect(checkerColourCounter.labConversions).toBeLessThan(0.5 * changed);
    expect(got).toStrictEqual(mainCheck(input));
  });
});
