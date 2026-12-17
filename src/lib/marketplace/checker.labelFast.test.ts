/**
 * Lane bs-checkerlabel: the checker labels connected components by runs (union-find over each row's spans) instead of a
 * per-pixel flood fill, and the two call sites that read only components (enclosed holes, prop-like parts) allocate no
 * label plane. Nothing may move: main's measurement (5245d30e01, verbatim apart from names, `export` and the dropped ΔE
 * test hook) is the oracle for the whole report, and main's flood fill is the oracle for the labeller. No photo is read.
 */
import { describe, expect, it } from 'vitest';

import {
  BACKDROP_LEAK_EDGE_CONTRAST_MIN, BACKDROP_LEAK_ENCLOSURE_MIN, BACKDROP_LEAK_MAX_WIDTH_FRACTION, BACKGROUND_DILATE_PX,
  checkerLabelComponentsForTest, checkerLabelCounter, checkMarketplaceImage, COMPONENT_MIN_BBOX_FRACTION, DRIFT_ERODE_PX,
  FILLED_HOLE_DELTA_E, FILLED_HOLE_MIN_BBOX_FRACTION, FRINGE_MIN_ALPHA, HALO_RING_PX, judgeProfile, type MarketplaceCheckInput,
  type MarketplaceImageMetrics, NEAR_WHITE_BACKDROP_DE, NOT_CHECKED, shadowFootprintFromDarkening, SPECK_MAX_CANVAS_FRACTION,
  SPECK_MIN_ALPHA, SPECK_MIN_CANVAS_FRACTION, VISIBLE_DELTA,
} from './checker';
import { type CieLab, deltaE2000Lab, encodeLinear, linearRgbToLab, percentileSorted, SRGB8_TO_LINEAR, srgbToLinear } from './color';
import { alphaBoundingBox } from './layout';
import {
  dilate, erode, type LabelledMask, type MaskComponent, nearestSiteIndex, siteBounds, SQUARED_DISTANCE_NO_SITE,
  squaredDistanceTransform, squaredDistanceTransformInto,
} from './morphology';
import { MARKETPLACE_PROFILES, resolveProfile } from './profiles';
import { assertPlane, assertRgba, type Rect } from './types';

// ---- main's checker measurement at 5245d30e01 (the oracle) ----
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

/** `deltaE2000Srgb8` (same primitives, same order), without the per-channel `pow`; any argument, byte or not. */
function deltaE2000Srgb8(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  return deltaE2000Lab(labOf(r1, g1, b1), labOf(r2, g2, b2));
}

const DEG = Math.PI / 180;
const POW25_7 = 6_103_515_625; // 25^7, as color.ts

/**
 * color.ts `deltaE2000Lab` with each colour's chroma `c = Math.sqrt(a * a + b * b)` passed in (the same expression, so
 * the same double) and scalar arguments. Every other line is that function's, in its order, so the value is bit-identical.
 */
function deltaE2000Parts(l1: number, a1: number, b1: number, c1: number, l2: number, a2: number, b2: number, c2: number): number {
  const meanC = (c1 + c2) / 2;
  const meanC7 = meanC ** 7;
  const g = 0.5 * (1 - Math.sqrt(meanC7 / (meanC7 + POW25_7)));

  const a1p = (1 + g) * a1;
  const a2p = (1 + g) * a2;
  const c1p = Math.sqrt(a1p * a1p + b1 * b1);
  const c2p = Math.sqrt(a2p * a2p + b2 * b2);

  const h1p = c1p === 0 ? 0 : positiveDegrees(Math.atan2(b1, a1p));
  const h2p = c2p === 0 ? 0 : positiveDegrees(Math.atan2(b2, a2p));

  const deltaLp = l2 - l1;
  const deltaCp = c2p - c1p;

  let deltahp = 0;
  if (c1p * c2p !== 0) {
    deltahp = h2p - h1p;
    if (deltahp > 180) deltahp -= 360;
    else if (deltahp < -180) deltahp += 360;
  }
  const deltaHp = 2 * Math.sqrt(c1p * c2p) * Math.sin((deltahp / 2) * DEG);

  const meanLp = (l1 + l2) / 2;
  const meanCp = (c1p + c2p) / 2;

  let meanhp = h1p + h2p;
  if (c1p * c2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) meanhp += meanhp < 360 ? 360 : -360;
    meanhp /= 2;
  }

  const t = 1
    - 0.17 * Math.cos((meanhp - 30) * DEG)
    + 0.24 * Math.cos(2 * meanhp * DEG)
    + 0.32 * Math.cos((3 * meanhp + 6) * DEG)
    - 0.2 * Math.cos((4 * meanhp - 63) * DEG);

  const deltaTheta = 30 * Math.exp(-(((meanhp - 275) / 25) ** 2));
  const meanCp7 = meanCp ** 7;
  const rc = 2 * Math.sqrt(meanCp7 / (meanCp7 + POW25_7));
  const meanLpSq = (meanLp - 50) ** 2;
  const sl = 1 + (0.015 * meanLpSq) / Math.sqrt(20 + meanLpSq);
  const sc = 1 + 0.045 * meanCp;
  const sh = 1 + 0.015 * meanCp * t;
  const rt = -Math.sin(2 * deltaTheta * DEG) * rc;

  const termL = deltaLp / sl;
  const termC = deltaCp / sc;
  const termH = deltaHp / sh;
  return Math.sqrt(termL * termL + termC * termC + termH * termH + rt * termC * termH);
}

function positiveDegrees(radians: number): number {
  const degrees = radians / DEG;
  return degrees >= 0 ? degrees : degrees + 360;
}

const LAB_MEMO_BITS = 17;

/** Exact ΔE evaluations and Lab conversions the checker ran, for the speed guard (rule 12). */
const checkerColourCounter = { deltaE: 0, labConversions: 0 };

/**
 * One checker run's colour difference. A product frame has far fewer distinct colours than ΔE pairs (a 2000 px studio
 * frame: ~160k colours, ~1M pairs), so each byte colour's Lab and chroma are kept in a direct-mapped memo; a slot is
 * reused only when its full 24-bit key matches, so every value is the one `labOf` gives. Non-byte arguments (a
 * caller-supplied background) skip the memo.
 */
class ColourDifference {
  private readonly keys = new Int32Array(1 << LAB_MEMO_BITS).fill(-1);
  private readonly lab = new Float64Array(4 << LAB_MEMO_BITS);

  /** Offset of the byte colour's (L*, a*, b*, C*ab) in `lab`, valid until the next call. */
  private slot(r: number, g: number, b: number): number {
    const key = (r << 16) | (g << 8) | b, slot = Math.imul(key, 0x9e3779b1) >>> (32 - LAB_MEMO_BITS), o = slot * 4;
    if (this.keys[slot] !== key) {
      checkerColourCounter.labConversions += 1;
      const { l, a, b: bb } = labOf(r, g, b);
      this.keys[slot] = key;
      this.lab[o] = l; this.lab[o + 1] = a; this.lab[o + 2] = bb; this.lab[o + 3] = Math.sqrt(a * a + bb * bb);
    }
    return o;
  }

  /** `labOf(r, g, b)` for a byte colour, read from the memo. */
  labOf(r: number, g: number, b: number): CieLab {
    const o = this.slot(r, g, b), v = this.lab;
    return { l: v[o]!, a: v[o + 1]!, b: v[o + 2]! };
  }

  /** `deltaE2000Srgb8`, bit for bit. */
  deltaE(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
    if (r1 !== (r1 & 255) || g1 !== (g1 & 255) || b1 !== (b1 & 255) || r2 !== (r2 & 255) || g2 !== (g2 & 255) || b2 !== (b2 & 255)) {
      checkerColourCounter.deltaE += 1;
      return deltaE2000Srgb8(r1, g1, b1, r2, g2, b2);
    }
    return this.byteDeltaE(r1, g1, b1, r2, g2, b2);
  }

  /**
   * An upper bound on `byteDeltaE` without its trigonometry. In `deltaE2000Parts`' names, ΔE00² = x² + y² + z² + RT·y·z
   * with x = ΔL'/SL, y = ΔC'/SC, z = ΔH'/SH. x and y are computed here as there (same G, a', C', SL, SC). For z:
   * ΔH'² = 4·C1'·C2'·sin²(Δh'/2) = |(a1', b1) − (a2', b2)|² − ΔC'² (law of cosines; ΔH' = 0 = that difference when a
   * chroma is 0), and SH = 1 + 0.015·C̄'·T with T ≥ 0.362 for every hue (its four cosines' minimum; 0.35 is used), so
   * z² ≤ that difference over (1 + 0.00525·C̄')². |RT| ≤ 2 bounds the cross term by 2·|y|·|z|. Slack covers the rounding
   * of the subtraction and of either side.
   */
  byteDeltaEBound(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
    const v = this.lab;
    let o = this.slot(r1, g1, b1);
    const l1 = v[o]!, a1 = v[o + 1]!, bb1 = v[o + 2]!, c1 = v[o + 3]!;
    o = this.slot(r2, g2, b2);
    const l2 = v[o]!, a2 = v[o + 1]!, bb2 = v[o + 2]!, c2 = v[o + 3]!;
    const meanC = (c1 + c2) / 2;
    const meanC7 = meanC ** 7;
    const g = 0.5 * (1 - Math.sqrt(meanC7 / (meanC7 + POW25_7)));
    const a1p = (1 + g) * a1, a2p = (1 + g) * a2;
    const c1p = Math.sqrt(a1p * a1p + bb1 * bb1), c2p = Math.sqrt(a2p * a2p + bb2 * bb2);
    const meanCp = (c1p + c2p) / 2, deltaCp = c2p - c1p;
    const meanLpSq = ((l1 + l2) / 2 - 50) ** 2;
    const sl = 1 + (0.015 * meanLpSq) / Math.sqrt(20 + meanLpSq);
    const sc = 1 + 0.045 * meanCp, shLow = 1 + 0.015 * 0.35 * meanCp;
    const da = a2p - a1p, db = bb2 - bb1, chord = da * da + db * db;
    const hueSq = Math.max(0, chord - deltaCp * deltaCp) + 1e-12 * (meanCp * meanCp * 4 + chord) + 1e-18;
    const x = (l2 - l1) / sl, y = deltaCp / sc, z = Math.sqrt(hueSq) / shLow;
    const bound = Math.sqrt(x * x + y * y + z * z + 2 * Math.abs(y) * z) * (1 + 1e-6) + 1e-9;
    return bound === bound ? bound : Infinity;
  }

  /** `deltaE` for arguments known to be bytes. */
  byteDeltaE(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
    checkerColourCounter.deltaE += 1;
    const v = this.lab;
    // The first colour is read out before the second lookup, which may take the same slot.
    let o = this.slot(r1, g1, b1);
    const l1 = v[o]!, a1 = v[o + 1]!, bb1 = v[o + 2]!, c1 = v[o + 3]!;
    o = this.slot(r2, g2, b2);
    return deltaE2000Parts(l1, a1, bb1, c1, v[o]!, v[o + 1]!, v[o + 2]!, v[o + 3]!);
  }
}

type ColourPairFn = (r1: number, g1: number, b1: number, r2: number, g2: number, b2: number) => number;


const PAIR_CACHE_BITS = 18;

/**
 * `deltaE2000Srgb8` for byte pairs behind a direct-mapped memo: a slot is reused only when its full 48-bit pair key
 * matches, so every value returned is the one the formula gives. Product photos repeat pairs heavily (flat panels, the
 * same JPEG error on the same colour); a miss costs one compare and two stores.
 */
function pairDeltaE(colours: ColourDifference): ColourPairFn {
  const size = 1 << PAIR_CACHE_BITS, mask = size - 1;
  const keys = new Float64Array(size).fill(-1), values = new Float64Array(size);
  return (r1, g1, b1, r2, g2, b2) => {
    const first = (r1 << 16) | (g1 << 8) | b1, second = (r2 << 16) | (g2 << 8) | b2;
    const key = first * 16777216 + second, slot = (Math.imul(first, 0x9e3779b1) ^ Math.imul(second, 0x85ebca77)) >>> (32 - PAIR_CACHE_BITS) & mask;
    if (keys[slot] === key) return values[slot]!;
    const value = colours.byteDeltaE(r1, g1, b1, r2, g2, b2);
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
function mainLabelComponents(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8, stack: Int32Array): LabelledMask {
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
  const colours = new ColourDifference();
  const edgeDeltaE = pairDeltaE(colours);
  for (let i = 0; i < N; i += 1) {
    const a = alpha[i]!, p = i * 4;
    const d = distance[i]!;
    if (d >= ringMin && d <= ringMax && !footprint[i]) {
      const lab = colours.labOf(out[p]!, out[p + 1]!, out[p + 2]!);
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
  for (const part of mainLabelComponents(notHalf, W, H, 4, stack).components) {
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
      if (like === undefined) { like = colours.deltaE(r, g, b, br, bg, bb) <= FILLED_HOLE_DELTA_E; cache.set(key, like); }
      if (like) backgroundLike[i] = 1;
    }
    const { labels, components } = mainLabelComponents(backgroundLike, W, H, 8, stack);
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

  const backdropLeaks = measureBackdropLeaks(input, half, near, sourceBackground, bbox, stack, plane, colours);
  const backdropVisible = sourceBackground !== null
    && colours.deltaE(sourceBackground[0], sourceBackground[1], sourceBackground[2], 255, 255, 255) > NEAR_WHITE_BACKDROP_DE;

  // Prop-like separate parts.
  const minPart = COMPONENT_MIN_BBOX_FRACTION * bboxArea;
  const components = bbox ? mainLabelComponents(half, W, H, 8, stack).components.filter((part) => part.pixels >= minPart).length : 0;

  // Stray specks: detached inked parts below the prop-like size.
  let speckCount = 0, speckArea = 0;
  if (bbox) {
    const { labels, components: parts } = mainLabelComponents(ink, W, H, 8, stack);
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
  let corePixels = 0, changed = 0;
  // `stack` is free again (labelComponents is done): it holds the changed pixels' offsets.
  for (let i = 0; i < N; i += 1) {
    if (!core[i]) continue;
    const p = i * 4;
    if (source[p + 3] === 0) continue;
    corePixels += 1;
    if (out[p] === source[p] && out[p + 1] === source[p + 1] && out[p + 2] === source[p + 2]) continue;
    stack[changed] = p;
    changed += 1;
  }
  const driftTail = measureDriftTail(colours, out, source, stack, changed, corePixels);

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
      corePixels, changedPixels: changed, p99: driftTail.p99, max: driftTail.max,
      productPixels, coreCoverage: productPixels ? corePixels / productPixels : 0,
    },
    subject: { opaquePixels, opaqueShare: opaquePixels / N, visibleFraction: opaquePixels ? visiblePixels / opaquePixels : 0 },
    source: input.subject ?? null,
    components,
    shadow: { footprintPixels, footprintFraction: footprintPixels / N, maxDarkening },
  };
}

/**
 * Drift p99 (rank `ceil(0.99·core) − 1` over the core, unchanged pixels counting as 0) and max, as sorting every
 * changed pixel's ΔE would give them, while computing ΔE only where it can reach the top. Each changed pixel gets an
 * upper bound (`byteDeltaEBound`). Round one computes ΔE for the pixels with the largest bounds; the `need`-th largest of
 * those values, `floor`, is at most the `need`-th largest of all. Round two computes ΔE wherever the bound is ≥ `floor`:
 * every value that is ≥ `floor`, so every one of the `need` largest, is among them, and those are the values read.
 */
function measureDriftTail(
  colours: ColourDifference, out: Uint8Array | Uint8ClampedArray, source: Uint8Array,
  pixels: Int32Array, changed: number, corePixels: number,
): { p99: number; max: number } {
  if (changed === 0) return { p99: 0, max: 0 };
  const zeros = corePixels - changed;
  const rank = Math.min(corePixels - 1, Math.max(0, Math.ceil(0.99 * corePixels) - 1));
  // How many of the largest values are read: the max, and the p99 when it is not one of the zeros.
  const need = rank < zeros ? 1 : changed - (rank - zeros);
  const bound = new Float64Array(changed);
  let top = 0;
  for (let k = 0; k < changed; k += 1) {
    const p = pixels[k]!;
    const u = colours.byteDeltaEBound(out[p]!, out[p + 1]!, out[p + 2]!, source[p]!, source[p + 1]!, source[p + 2]!);
    bound[k] = u;
    if (u > top) top = u;
  }
  const exact = new Float64Array(changed).fill(-1);
  let nan = false;
  const valuesFrom = (least: number): number[] => {
    const values: number[] = [];
    for (let k = 0; k < changed; k += 1) {
      if (!(bound[k]! >= least)) continue;
      if (exact[k]! < 0) {
        const p = pixels[k]!;
        exact[k] = colours.byteDeltaE(out[p]!, out[p + 1]!, out[p + 2]!, source[p]!, source[p + 1]!, source[p + 2]!);
      }
      if (exact[k] !== exact[k]) nan = true;
      values.push(exact[k]!);
    }
    return values;
  };
  // Round one: about twice `need` of the largest bounds, picked through a histogram of the bounds.
  let floor = -Infinity;
  if (top < Infinity) {
    const BINS = 1024, histogram = new Uint32Array(BINS), target = 2 * need + 256;
    for (let k = 0; k < changed; k += 1) histogram[Math.min(BINS - 1, Math.floor((bound[k]! / top) * BINS))] += 1;
    let bin = BINS - 1;
    for (let count = histogram[bin]!; bin > 0 && count < target; count += histogram[bin]!) bin -= 1;
    if (bin > 0) {
      const first = valuesFrom((bin / BINS) * top);
      if (!nan && first.length >= need) floor = Float64Array.from(first).sort()[first.length - need]!;
    }
  }
  const picked = nan ? valuesFrom(-Infinity) : valuesFrom(floor);
  if (nan && picked.length < changed) {
    // A NaN keeps the comparator sort's placement, over every value in pixel order.
    const all = sortAscending(valuesFrom(-Infinity), true);
    return { p99: rank < zeros ? 0 : all[rank - zeros]!, max: all[changed - 1]! };
  }
  const sorted = sortAscending(picked, nan);
  return { p99: rank < zeros ? 0 : sorted[sorted.length - need]!, max: sorted[sorted.length - 1]! };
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
  colours: ColourDifference,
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
    if (white === undefined) { white = colours.deltaE(br, bg, bb, 255, 255, 255) <= NEAR_WHITE_BACKDROP_DE; whiteish.set(backdrop, white); }
    if (white) continue;
    const key = ((r << 16) | (g << 8) | b) * 16777216 + backdrop;
    let match = like.get(key);
    if (match === undefined) { match = colours.deltaE(r, g, b, br, bg, bb) <= FILLED_HOLE_DELTA_E; like.set(key, match); }
    if (match) candidate[i] = 1;
  }
  const { labels, components } = mainLabelComponents(candidate, W, H, 8, stack);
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
    return colours.deltaE(c(0, 3), c(1, 3), c(2, 3), c(4, 7), c(5, 7), c(6, 7));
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

// Frames as bs-checkerde's checker.deltaFast.test.ts builds them.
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

/** `base` with alpha set where `paint` returns 1 (a dark opaque pixel) or 0 (white canvas); `null` keeps the pixel. */
function painted(base: MarketplaceCheckInput, paint: (x: number, y: number, a: number) => 0 | 1 | null): MarketplaceCheckInput {
  const { width: W, height: H, data } = base.output;
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = y * W + x, v = paint(x, y, base.alpha[i]!);
    if (v === null) continue;
    base.alpha[i] = v;
    data[i * 4] = v ? 40 : 255; data[i * 4 + 1] = v ? 30 : 255; data[i * 4 + 2] = v ? 20 : 255;
  }
  return base;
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
  // Added for the labeller: every call site sees many components, a frame-spanning one, and diagonal-only contact.
  'many tiny components: 2x2 specks on a 9 px grid': () => painted(frame({ W: 400, H: 380, seed: 5 }), (x, y, a) => (a === 0 && x % 9 < 2 && y % 9 < 2 ? 1 : null)),
  'one component touching all four edges: a frame-wide cross': () => painted(frame({ W: 300, H: 280, slots: true }), (x, y) => (Math.abs(x - 150) < 6 || Math.abs(y - 140) < 6 ? 1 : null)),
  'checkerboards: outside the product and inside it (4- vs 8-connectivity)': () => painted(frame({ W: 320, H: 300, slots: true, hole: true }), (x, y) =>
    (x >= 10 && x < 70 && y >= 20 && y < 90) || (x >= 140 && x < 180 && y >= 120 && y < 160) ? ((x + y) & 1 ? 1 : 0) : null),
};

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Masks for the direct labeller comparison: random densities, every degenerate shape, merges, diagonals, the frame. */
function masks(): { name: string; W: number; H: number; mask: Uint8Array }[] {
  const list: { name: string; W: number; H: number; mask: Uint8Array }[] = [];
  const add = (name: string, W: number, H: number, on: (x: number, y: number) => boolean): void => {
    const mask = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) mask[y * W + x] = on(x, y) ? 1 : 0;
    list.push({ name, W, H, mask });
  };
  const rand = seeded(20261211);
  for (const [W, H] of [[1, 1], [1, 57], [57, 1], [2, 2], [3, 2], [31, 17], [64, 64], [200, 150]] as const) {
    for (const density of [0.05, 0.3, 0.5, 0.7, 0.95]) add(`random ${W}x${H} @${density}`, W, H, () => rand() < density);
  }
  add('empty 40x30', 40, 30, () => false);
  add('full 40x30', 40, 30, () => true);
  add('checkerboard 41x37', 41, 37, (x, y) => ((x + y) & 1) === 1);
  add('checkerboard 41x37, other phase', 41, 37, (x, y) => ((x + y) & 1) === 0);
  add('many tiny components', 90, 70, (x, y) => x % 4 === 1 && y % 3 === 1);
  add('cross touching all four edges', 50, 40, (x, y) => x === 25 || y === 20);
  add('U merged on its last row (later run joins two earlier components)', 30, 20, (x, y) => (y < 19 && (x === 3 || x === 25)) || (y === 19 && x >= 3 && x <= 25));
  add('W: three arms joined below, then a diagonal step', 30, 20, (x, y) => (x % 10 === 2 && y < 15) || (y === 15 && x >= 2 && x <= 22) || (x === 23 + (y - 16) && y > 15));
  add('diagonal staircase', 25, 25, (x, y) => x === y || x === 24 - y);
  add('spiral', 33, 33, (x, y) => {
    const r = Math.max(Math.abs(x - 16), Math.abs(y - 16));
    return r % 2 === 0 && !(x === 16 + r - 1 && y < 16);
  });
  return list;
}

describe('checker labeller (bs-checkerlabel)', () => {
  it('labels and components match main\'s flood fill on every mask, 4- and 8-connected', () => {
    let compared = 0;
    for (const { name, W, H, mask } of masks()) {
      for (const connectivity of [4, 8] as const) {
        const want = mainLabelComponents(mask, W, H, connectivity, new Int32Array(W * H));
        const got = checkerLabelComponentsForTest(mask, W, H, connectivity);
        if (got.components.length !== want.components.length || !got.labels.every((v, i) => v === want.labels[i])) expect([name, connectivity, got]).toStrictEqual([name, connectivity, want]);
        expect(got).toStrictEqual(want);
        compared += 1;
      }
    }
    expect(compared).toBe(2 * (8 * 5 + 10));
  });

  for (const [name, make] of Object.entries(FRAMES)) {
    it(`report is deep-equal to main's on: ${name}`, () => {
      const input = make();
      expect(checkMarketplaceImage(input)).toStrictEqual(mainCheck(input));
    });
  }

  it('the added frames reach many components, a frame-spanning one and diagonal contact', () => {
    const specks = mainMeasure(FRAMES['many tiny components: 2x2 specks on a 9 px grid']!());
    expect(specks.specks.count).toBeGreaterThan(100);
    const cross = mainMeasure(FRAMES['one component touching all four edges: a frame-wide cross']!());
    expect(cross.components).toBeGreaterThanOrEqual(1);
    const board = mainMeasure(FRAMES['checkerboards: outside the product and inside it (4- vs 8-connectivity)']!());
    // Inside the product every background square of the board is its own enclosed 4-connected hole.
    expect(board.enclosedBackgroundComponents.count).toBeGreaterThan(300);
  });

  it('on a 2000 px product frame every call site runs the run labeller and only three write a label plane (rule 12)', () => {
    const input = frame({ W: 2000, H: 2000, shadow: true, margin: 0.04, slots: true, hole: true, noise: 2 });
    checkerLabelCounter.labelPlanes = 0; checkerLabelCounter.componentsOnly = 0;
    const got = checkMarketplaceImage(input);
    // Planes: filled-hole candidates, backdrop-leak candidates, ink. Components only: enclosed holes, prop-like parts.
    expect(checkerLabelCounter).toStrictEqual({ labelPlanes: 3, componentsOnly: 2 });
    expect(got).toStrictEqual(mainCheck(input));
    checkerLabelCounter.labelPlanes = 0; checkerLabelCounter.componentsOnly = 0;
    checkMarketplaceImage(FRAMES['no matte']!());
    expect(checkerLabelCounter).toStrictEqual({ labelPlanes: 0, componentsOnly: 1 });
  });
});
