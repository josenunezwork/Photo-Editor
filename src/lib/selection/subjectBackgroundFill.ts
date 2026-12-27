import { encodeLinear as encodeLinearExact, linearRgbToLab, SRGB8_TO_LINEAR as SRGB8_TO_LINEAR_TABLE, srgb8ToLab } from '@/lib/marketplace/color';
import { alphaBoundingBox, planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import {
  labelComponents, nearestSiteIndex, SQUARED_DISTANCE_NO_SITE, squaredDistanceTransform, squaredDistanceTransformInto,
} from '@/lib/marketplace/morphology';
import { studioSweepContrast, sweepShadowWeight, tonedStudioSweep, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { resampleAxisWeights, resampleSourceOpaque } from '@/lib/marketplace/resample';
import type { Rect, Size } from '@/lib/marketplace/types';
import { buildRebuiltShadowField } from './groundedContactShadow';
import { islandsWithin, leaveStitches } from './backdropPatchShapes';
import { evenedLuma, keptShadowIsTorn } from './keptShadowTears';
import { photoStepsBeside } from './photoSteps';
import { solidSourceAlpha } from './sourceAlphaCoverage';
import { measureRefractiveRimProfiles, withinRefractiveRim } from './subjectMattePreparation';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and Options                           — Fill options, framed-subject input and the results both entry points return.
//   2. Encode Fast Path and Tuning Constants       — Exact pow-free sRGB encode, fast-path test hooks and the rim and shadow thresholds.
//   3. Colour, Coverage and Distance Helpers       — Hex parsing, sweep sampling, coverage boxes, near-outside bands and halo tests.
//   4. Foreground Decontamination                  — decontaminateSubjectForeground unmixes edge spill and normalizes glass transmission.
//   5. Studio Shadow Filtering and Contact Shadow  — Kept-shadow filtering, soft-edge shade carry and shadow compositing onto the background.
//   6. Enclosed Backdrop                           — findEnclosedBackdrop marks backdrop seen through gaps the outline closed over.
//   7. Background Replacement                      — replaceSubjectBackground swaps the backdrop at 1:1 with decontamination and shadow policy.
//   8. Framing                                     — wholeProductBounds and frameSubjectOnBackground centre and scale the product onto a target canvas.
//   9. Test Hooks                                  — Private frame-render helpers exposed for reference-copy tests.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ────────────────────────────────────────────────────────────────────────────

/**
 * The table held in a module binding: under vite-node (the CLI pipelines) an imported binding is a getter on the module
 * namespace, and the per-pixel loops here read it hundreds of millions of times per 12 MP photo.
 */
const SRGB8_TO_LINEAR: Float64Array = SRGB8_TO_LINEAR_TABLE;

export { buildRebuiltShadowField, type RebuiltShadowStats } from './groundedContactShadow';
export { extractGroundedContactShadowAlpha8, tightenSubjectEdgeSpill, upsampleAlpha8Bilinear } from './subjectMattePreparation';

// ── 1. Types and Options ────────────────────────────────────────────────────

export type ContactShadowPolicy = 'keep' | 'rebuild' | 'none';

export interface SubjectBackgroundFillOptions {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB8 source pixels (`width * height * 4`). */
  readonly rgba: Uint8Array;
  /** Subject matte on the source grid (`0..255`, `width * height`). */
  readonly subjectAlpha: Uint8Array;
  /** The source RGB at translucent edges is already straight foreground colour. */
  readonly sourceHasStraightAlpha?: boolean;
  /** Target sRGB8 background colour; defaults to pure white `[255, 255, 255]`. */
  readonly background?: readonly [number, number, number];
  /** Contact-shadow handling; defaults to `'keep'`. */
  readonly shadow?: ContactShadowPolicy;
  /** Optional multiplier for rebuilt contact-shadow darkening (`1` = default `0.26` peak). */
  readonly shadowStrength?: number;
  /** When true, explicit floor-shadow synthesis allows subjects standing close to the bottom frame edge. */
  readonly allowNearBottomShadow?: boolean;
  /** Optional smooth studio-sweep illumination model (working or source resolution). */
  readonly sweep?: StudioSweepField | null;
  /** The source already supplies straight foreground RGB and exact coverage. */
  readonly sourceAlphaCutout?: boolean;
  /** Enables boundary transmission for a separately verified studio-glass contour. */
  readonly refractiveTrimap?: boolean;
  /** Optional per-channel 256-entry sRGB8 tone LUTs applied to foreground product pixels only. */
  readonly toneLuts?: readonly [Uint8Array, Uint8Array, Uint8Array] | null;
  /**
   * Opt-in studio-shadow stroke filter used only by the on-device look runner to detect and suppress
   * text-like strokes inside the kept studio-sweep shadow zone. Defaults to false so Ask and other
   * callers keep their exact background-replacement pixels and shadow footprints.
   */
  readonly filterStudioShadowStrokes?: boolean;
  /** Prepare's own ask, without the stroke filter: a kept shadow in rags (`keptShadowIsTorn`) is left out. */
  readonly leaveOutTornShadow?: boolean;
  /**
   * Opt-in for the on-device look runner: read a product's body as clear glass showing the backdrop only when the
   * photo was recognised as glass (`refractiveTrimap`). Without it an opaque product the colour of its backdrop (a white
   * vase on white, a cream lamp on beige) had parts of its body repainted as backdrop, in blocks the size of the sweep
   * model's cells. Defaults to false so Ask and other callers keep their exact pixels.
   */
  readonly glassBodyOnlyWhenRecognised?: boolean;
  /**
   * The object model drew the outline, not these colours. Product in the backdrop's colour is then not counted as backdrop left in where
   * the photo steps at the outline too, and no gap is opened where the outline is sure of product.
   */
  readonly outlineFound?: boolean;
}

/** What a render found that a caller may hold the photo for. */
interface RenderFindings {
  /** True when sharp stroke-like structure (text or rules) was found inside the would-be shadow zone. */
  readonly shadowStrokeDetected?: boolean;
  /** True when the look runner asked to keep the shadow, but what could be kept was torn and was left out whole. */
  readonly shadowLeftOut?: boolean;
  /** True when the look runner's render changed pixels well inside an opaque product (it must not). */
  readonly bodyAltered?: boolean;
  /** Set when old backdrop would show at the product's edge, or in `backdropInOpenings`: how far it is from the new background, channel RMS. */
  readonly backdropAtEdge?: number;
  /** Set when openings were left as they were, since one may be a printed face, and old backdrop there would show: the grey step as strong. */
  readonly backdropInOpenings?: number;
}

export interface SubjectBackgroundFillResult extends RenderFindings {
  readonly width: number;
  readonly height: number;
  /** Opaque sRGB8 composite over the target background colour. */
  readonly rgba: Uint8Array;
  /** Effective product matte (`0..1`) on the output grid. */
  readonly alpha: Float32Array;
  /** Decontaminated straight-alpha sRGB8 foreground on the output grid. */
  readonly foreground: Uint8Array;
  /** `1` where a kept or rebuilt contact shadow darkens the background. */
  readonly shadowFootprint: Uint8Array;
}

export interface FramedSubjectInput extends SubjectBackgroundFillOptions {
  readonly targetSize: Size;
  /** Fraction of the output frame filled by the longest product axis; defaults to `0.85`. */
  readonly targetFill?: number;
  /** Saved methods render the same placement that their editable layers use. */
  readonly transform?: LayoutTransform;
  /** Attached cast-shadow pixels independently separated from the placement matte. */
  readonly castShadow?: Size & { readonly alpha: Uint8Array; readonly backdrop: readonly [number, number, number] };
  /** Preserve the opaque source interior and integrate the exact resize footprint. */
  readonly preserveFramingDetail?: boolean;
}

export interface FramedSubjectResult extends RenderFindings {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly alpha: Float32Array;
  readonly shadowFootprint: Uint8Array;
  /** The kept contact shadow of this very picture as the opacity of a black layer over the background, on the output grid. */
  readonly keptShadowAlpha?: Uint8Array;
  readonly resampledSource: Uint8Array;
  readonly transform: LayoutTransform;
  /** Full source-grid product bounds including thin/translucent parts (`alpha >= 0.12`). */
  readonly sourceBbox: Rect;
}

// ── 2. Encode Fast Path and Tuning Constants ────────────────────────────────

/**
 * `encodeLinear` without a `pow` per call: the 255 linear-light values where its rounded code steps up are found once
 * by bisection on `encodeLinear` itself, and a value is placed between them through a bucket table. Within
 * `ENCODE_GUARD` of a step the exact function decides, so the result is the same byte for every input.
 */
const ENCODE_BUCKETS = 16384, ENCODE_GUARD = 1e-12;
const ENCODE_STEPS = new Float64Array(257), ENCODE_BUCKET_CODE = new Uint8Array(ENCODE_BUCKETS + 1);
let frameFastPaths = (() => {
  ENCODE_STEPS[0] = -Infinity;
  ENCODE_STEPS[256] = Infinity;
  for (let code = 1; code < 256; code += 1) {
    let lo = code === 1 ? 0 : ENCODE_STEPS[code - 1]!, hi = 1;
    for (;;) {
      const mid = lo + (hi - lo) / 2;
      if (mid <= lo || mid >= hi) break;
      if (encodeLinearExact(mid) >= code) hi = mid; else lo = mid;
    }
    if (!(hi > ENCODE_STEPS[code - 1]!)) return false;
    ENCODE_STEPS[code] = hi;
  }
  for (let bucket = 0, code = 0; bucket <= ENCODE_BUCKETS; bucket += 1) {
    while (bucket / ENCODE_BUCKETS >= ENCODE_STEPS[code + 1]!) code += 1;
    ENCODE_BUCKET_CODE[bucket] = code;
  }
  return true;
})();
const frameFastPathsAvailable = frameFastPaths;

export function encodeLinearFrameFast(linear: number): number {
  if (!frameFastPaths) return encodeLinearExact(linear);
  if (!(linear > 0)) return 0;
  if (linear >= 1) return 255;
  let code = ENCODE_BUCKET_CODE[(linear * ENCODE_BUCKETS) | 0]!;
  while (linear >= ENCODE_STEPS[code + 1]!) code += 1;
  if (linear - ENCODE_STEPS[code]! < ENCODE_GUARD || ENCODE_STEPS[code + 1]! - linear < ENCODE_GUARD) return encodeLinearExact(linear);
  return code;
}

const encodeLinear = encodeLinearFrameFast;

/** Test hook: how many calls took each decontamination fast path (counted per call, never per pixel). */
const decontamFastPathCalls = { glassCellCache: 0, enclosedCellCache: 0, bodyStamped: 0, bodyTransformed: 0 };

/** Test hook: `false` routes every fast path in this file back to the plain computation it replaced. */
export function setFrameFastPathsForTest(enabled: boolean): void {
  frameFastPaths = enabled && frameFastPathsAvailable;
}

const ALPHA_SNAP = 1e-6;
/** Squared linear-light distance the local product and backdrop colours must differ by before a rim pixel is re-measured. */
const RIM_MIN_CONTRAST = 0.025;
/** Largest squared linear-light distance from the product-to-backdrop mix line at which a rim pixel still reads as a mix. */
const RIM_MAX_RESIDUAL = 0.004;
/**
 * The same limit as a share of the squared product-to-backdrop distance, where leftover backdrop would show plainly.
 * JPEG noise moves a pixel off the mix line in proportion to the edge it sits on, and most near white. The outermost
 * pixel gets more room: JPEG keeps colour at half resolution, so its hue there belongs to neither side.
 */
const RIM_MAX_RESIDUAL_SHARE = 0.02, RIM_OUTERMOST_RESIDUAL_SHARE = 0.08;
/**
 * Squared linear-light distance between the old backdrop and the new background below which leftover
 * backdrop on a rim is invisible: a neutral backdrop of about sRGB 246 or lighter under a white background.
 */
const RIM_MIN_BACKDROP_CHANGE = 0.02;
const SHADOW_FOOTPRINT_MIN = 0.005;

// ── 3. Colour, Coverage and Distance Helpers ────────────────────────────────

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function parseHexBackgroundColor(hex: string): [number, number, number] {
  const trimmed = hex.trim();
  if (!/^#[0-9a-fA-F]{6}$/u.test(trimmed)) {
    throw new RangeError(`Expected a 6-digit hex color (#rrggbb), received ${JSON.stringify(hex)}.`);
  }
  return [
    Number.parseInt(trimmed.slice(1, 3), 16),
    Number.parseInt(trimmed.slice(3, 5), 16),
    Number.parseInt(trimmed.slice(5, 7), 16),
  ];
}

type Rgb8 = readonly [number, number, number];
const WHITE: Rgb8 = [255, 255, 255];

/**
 * `sampleStudioSweepAt` as a function of this module, so the per-pixel loops call it directly and not through the
 * imported binding (a namespace getter under vite-node). The same operations in the same order: the same doubles.
 */
function sampleSweepAt(field: StudioSweepField, x: number, y: number, out: Float64Array): void {
  const x0 = field.x0T[x]!, x1 = field.x1T[x]!, fx = field.fxT[x]!;
  const y0 = field.y0T[y]!, y1 = field.y1T[y]!, fy = field.fyT[y]!;
  const gw = field.gw, grid = field.grid;
  const i00 = (y0 * gw + x0) * 3, i01 = (y0 * gw + x1) * 3, i10 = (y1 * gw + x0) * 3, i11 = (y1 * gw + x1) * 3;
  for (let c = 0; c < 3; c += 1) {
    out[c] = (grid[i00 + c]! * (1 - fx) + grid[i01 + c]! * fx) * (1 - fy)
      + (grid[i10 + c]! * (1 - fx) + grid[i11 + c]! * fx) * fy;
  }
}

/** Fills an RGBA8 plane with the opaque background, one 32-bit word per pixel (the same bytes on either byte order). */
function fillOpaqueBackground(out: Uint8Array, background: Rgb8): void {
  const word = new Uint32Array(new Uint8Array([background[0], background[1], background[2], 255]).buffer)[0]!;
  new Uint32Array(out.buffer, out.byteOffset, out.length >> 2).fill(word);
}

function linearBackground(background: Rgb8): readonly [number, number, number] {
  return [SRGB8_TO_LINEAR[background[0]]!, SRGB8_TO_LINEAR[background[1]]!, SRGB8_TO_LINEAR[background[2]]!];
}

/**
 * Byte coverage as `0..1`. A plain loop: `Float32Array.from(bytes, fn)` goes through the iterator
 * protocol and measured about 50 times slower on a 12 MP matte.
 */
function unitCoverage(coverage8: Uint8Array): Float32Array {
  const out = new Float32Array(coverage8.length);
  for (let i = 0; i < out.length; i += 1) out[i] = coverage8[i]! / 255;
  return out;
}

/**
 * How a source pixel compares with the modelled sweep behind it. Writes the summed linear-light
 * ratio, then the smallest and largest sRGB ratio across the three channels, into `out`.
 */
function measureAgainstSweep(rgba: Uint8Array, p: number, bPix: Float64Array, out: Float64Array): void {
  let ratioSum = 0, rMin = Infinity, rMax = -Infinity;
  for (let c = 0; c < 3; c += 1) {
    const sRatio = rgba[p + c]! / Math.max(1, bPix[c]!);
    rMin = Math.min(rMin, sRatio); rMax = Math.max(rMax, sRatio);
    const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
    ratioSum += SRGB8_TO_LINEAR[rgba[p + c]!]! / Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
  }
  out[0] = ratioSum; out[1] = rMin; out[2] = rMax;
}

/** Luma the pixel lost against the sweep (sRGB units, `0` when it is not darker). */
function lumaDropAgainstSweep(rgba: Uint8Array, p: number, bPix: Float64Array): number {
  const bLum = 0.299 * bPix[0]! + 0.587 * bPix[1]! + 0.114 * bPix[2]!;
  const pLum = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
  return bLum > pLum ? bLum - pLum : 0;
}

/**
 * Depth, in source pixels, of the rim band whose coverage is re-measured from colour. Mattes are
 * made on a working grid of at most 768 px a side and upsampled, so the band is about one and a
 * half working pixels: the matte's positional slack. On eight 1 MP shop photos a band of 2 px left
 * less backdrop and changed fewer product pixels than 3 px.
 */
function subjectRimDepth(width: number, height: number): number {
  return Math.max(2, Math.min(8, Math.min(width, height) / 500));
}

/**
 * Squared distance from each pixel inside the matte's half-coverage outline to the nearest pixel
 * outside it: `0` outside, `255` deeper than `rimDepth`. Only the band is visited, so a 12 MP matte
 * costs a scan and not a full distance transform.
 */
function subjectRimDepthSq(width: number, height: number, subjectAlpha: Uint8Array, rimDepth: number,
  subjectBox: CoverageBox): Uint8Array {
  const depthSq = new Uint8Array(width * height);
  // A pixel beside the outline lies within one pixel of the box around the covered pixels.
  const box = growBox(subjectBox, 1, width, height);
  for (let y = box.y0; y <= box.y1; y += 1) {
    for (let i = y * width + box.x0, end = y * width + box.x1; i <= end; i += 1) if (subjectAlpha[i]! >= 128) depthSq[i] = 255;
  }
  const radius = Math.floor(rimDepth), limitSq = rimDepth * rimDepth;
  for (let y = box.y0; y <= box.y1; y += 1) {
    for (let x = box.x0; x <= box.x1; x += 1) {
      const i = y * width + x;
      if (depthSq[i] !== 0) continue;
      const beside = (x > 0 && subjectAlpha[i - 1]! >= 128) || (x + 1 < width && subjectAlpha[i + 1]! >= 128)
        || (y > 0 && subjectAlpha[i - width]! >= 128) || (y + 1 < height && subjectAlpha[i + width]! >= 128);
      if (!beside) continue;
      const y0 = Math.max(0, y - radius), y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius), x1 = Math.min(width - 1, x + radius);
      for (let ny = y0; ny <= y1; ny += 1) {
        for (let nx = x0; nx <= x1; nx += 1) {
          const d = (nx - x) * (nx - x) + (ny - y) * (ny - y), j = ny * width + nx;
          if (d <= limitSq && d < depthSq[j]!) depthSq[j] = d;
        }
      }
    }
  }
  return depthSq;
}

interface CoverageBox { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }

function fullBox(width: number, height: number): CoverageBox {
  return { x0: 0, x1: width - 1, y0: 0, y1: height - 1 };
}

function growBox(box: CoverageBox, pad: number, width: number, height: number): CoverageBox {
  if (box.y0 > box.y1) return box;
  return { x0: Math.max(0, box.x0 - pad), x1: Math.min(width - 1, box.x1 + pad), y0: Math.max(0, box.y0 - pad), y1: Math.min(height - 1, box.y1 + pad) };
}

/**
 * Inclusive box around the pixels with `coverage >= threshold`, grown by `pad` and clipped to the frame. Empty
 * (`y0 > y1`) when there are none. Rows are scanned from the top and bottom, then each row in between only up to the
 * box found so far, so a product in the middle of a large photo costs little more than its own box.
 */
function coverageBounds(coverage: Uint8Array, width: number, height: number, threshold: number, pad: number): CoverageBox {
  let y0 = -1, y1 = -1;
  for (let y = 0; y < height && y0 < 0; y += 1) {
    for (let i = y * width, end = i + width; i < end; i += 1) if (coverage[i]! >= threshold) { y0 = y; break; }
  }
  if (y0 < 0) return { x0: 0, x1: -1, y0: 0, y1: -1 };
  for (let y = height - 1; y >= y0 && y1 < 0; y -= 1) {
    for (let i = y * width, end = i + width; i < end; i += 1) if (coverage[i]! >= threshold) { y1 = y; break; }
  }
  let x0 = width, x1 = -1;
  for (let y = y0; y <= y1; y += 1) {
    const row = y * width;
    for (let x = 0; x < x0; x += 1) if (coverage[row + x]! >= threshold) { x0 = x; break; }
    for (let x = width - 1; x > x1; x -= 1) if (coverage[row + x]! >= threshold) { x1 = x; break; }
  }
  return growBox({ x0, x1, y0, y1 }, pad, width, height);
}

/**
 * Inclusive box around the pixels with `distSq <= reachSq`; empty (`y0 > y1`) when there are none. Scanned the way
 * `coverageBounds` scans: rows from the top and bottom, then each row between only up to the box found so far. `within`,
 * when given, must hold every pixel with `distSq <= reachSq` (the grown box of `squaredDistanceInGrownBox`): only it is
 * scanned, and the result is the same box.
 */
function reachBounds(distSq: Int32Array | Float64Array, width: number, height: number, reachSq: number,
  within?: CoverageBox): CoverageBox {
  const { x0: wx0, x1: wx1, y0: wy0, y1: wy1 } = within ?? fullBox(width, height);
  let y0 = -1, y1 = -1;
  for (let y = wy0; y <= wy1 && y0 < 0; y += 1) {
    for (let i = y * width + wx0, end = y * width + wx1; i <= end; i += 1) if (distSq[i]! <= reachSq) { y0 = y; break; }
  }
  if (y0 < 0) return { x0: 0, x1: -1, y0: 0, y1: -1 };
  for (let y = wy1; y >= y0 && y1 < 0; y -= 1) {
    for (let i = y * width + wx0, end = y * width + wx1; i <= end; i += 1) if (distSq[i]! <= reachSq) { y1 = y; break; }
  }
  let x0 = wx1 + 1, x1 = wx0 - 1;
  for (let y = y0; y <= y1; y += 1) {
    const row = y * width;
    for (let x = wx0; x < x0; x += 1) if (distSq[row + x]! <= reachSq) { x0 = x; break; }
    for (let x = wx1; x > x1; x -= 1) if (distSq[row + x]! <= reachSq) { x1 = x; break; }
  }
  return { x0, x1, y0, y1 };
}

/**
 * Marks (`1`) each pixel with `coverage >= threshold` exactly when its squared distance to the nearest pixel below it is
 * at most `reachSq`: `squaredDistanceTransform(coverage < threshold) <= reachSq` read at those pixels (others are
 * marked too; callers test coverage first). The
 * nearest outside pixel to an inside one always touches the inside (one step back toward it is closer, so not outside),
 * so a disc stamped round each outside pixel with an inside 4-neighbour marks exactly that set. `null` when the outline
 * is so long that the stamps would cost more than the transform; the caller then runs the transform. `within`, when
 * given, must hold every pixel with `coverage >= threshold`.
 */
function nearOutsideWithin(coverage: Uint8Array, width: number, height: number, threshold: number, reachSq: number,
  within?: CoverageBox): Uint8Array | null {
  const box = within ? growBox(within, 1, width, height) : coverageBounds(coverage, width, height, threshold, 1);
  let radius = Math.floor(Math.sqrt(reachSq));
  while ((radius + 1) * (radius + 1) <= reachSq) radius += 1;
  while (radius > 0 && radius * radius > reachSq) radius -= 1;
  const half = new Int32Array(radius + 1);
  for (let dy = 0; dy <= radius; dy += 1) {
    let h = Math.floor(Math.sqrt(reachSq - dy * dy));
    while ((h + 1) * (h + 1) + dy * dy <= reachSq) h += 1;
    while (h > 0 && h * h + dy * dy > reachSq) h -= 1;
    half[dy] = h;
  }
  const n = width * height;
  const near = new Uint8Array(n);
  let stamps = 0;
  const budget = n / (2 * radius + 1);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = box.y0; y <= box.y1; y += 1) {
      for (let x = box.x0; x <= box.x1; x += 1) {
        const i = y * width + x;
        if (coverage[i]! >= threshold) continue;
        const touches = (x > 0 && coverage[i - 1]! >= threshold) || (x + 1 < width && coverage[i + 1]! >= threshold)
          || (y > 0 && coverage[i - width]! >= threshold) || (y + 1 < height && coverage[i + width]! >= threshold);
        if (!touches) continue;
        if (pass === 0) {
          if ((stamps += 1) > budget) return null;
          continue;
        }
        for (let dy = -radius; dy <= radius; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          const h = half[dy < 0 ? -dy : dy]!, row = ny * width;
          near.fill(1, row + Math.max(0, x - h), row + Math.min(width - 1, x + h) + 1);
        }
      }
    }
  }
  return near;
}

/** Largest linear-light gain over the backdrop that still reads as a sharpening halo rather than a highlight. */
const RIM_HALO_MAX_GAIN = 1.35;
/** Largest spread of the per-channel gain: a halo brightens the backdrop's own colour. */
const RIM_HALO_MAX_SPREAD = 0.1;
/**
 * Squared linear-light backdrop-to-background distance from which a halo is visible: an off-white backdrop of
 * about sRGB 239 under white leaves a halo at the new background's own colour, a grey one a pale line.
 */
const RIM_HALO_MIN_BACKDROP_CHANGE = 0.1;

/** Levels from the backdrop within which an outline pixel reads as backdrop plus JPEG noise. */
const FLECK_LEVELS = 24;
/** Deepest fleck, in pixels from outside the outline: JPEG noise stays within its 8 px block. Deeper is a pale product. */
const FLECK_DEPTH = 6;
/** Least squared linear-light distance from the backdrop of the product behind a fleck. */
const FLECK_MIN_CONTRAST = 0.5;

/**
 * Backdrop the outline kept as flecks: pixels that read as noisy backdrop, reach in from outside, stay shallow and lie
 * against product of a plainly different colour. Marks them `1`, or `2` when deeper than the rim band, which then has to
 * be measured from the true edge behind them. Null when there are none.
 */
function findBackdropFlecks(width: number, height: number, rgba: Uint8Array, subjectAlpha: Uint8Array, sweep: StudioSweepField,
  targetLin: readonly [number, number, number], rimDepth: number, box: CoverageBox): Uint8Array | null {
  const n = width * height, step = new Uint8Array(n), bPix = new Float64Array(3), seeds: number[] = [];
  const reads = (i: number): boolean => {
    const x = i % width, y = (i - x) / width;
    sampleSweepAt(sweep, Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width)),
      Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height)), bPix);
    let change = 0;
    for (let c = 0; c < 3; c += 1) {
      if (Math.abs(rgba[i * 4 + c]! - bPix[c]!) > FLECK_LEVELS) return false;
      change += (SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[c]!)))]! - targetLin[c]!) ** 2;
    }
    return change >= RIM_HALO_MIN_BACKDROP_CHANGE;
  };
  for (let y = box.y0; y <= box.y1; y += 1) {
    // A row above or below the frame is read as this one, and a column beside it as covered: the frame is no outline.
    const row = y * width, up = y > 0 ? -width : 0, down = y + 1 < height ? width : 0;
    let before = box.x0 === 0 || subjectAlpha[row + box.x0 - 1]! >= 128, here = subjectAlpha[row + box.x0]! >= 128;
    for (let x = box.x0; x <= box.x1; x += 1) {
      const i = row + x, after = x + 1 >= width || subjectAlpha[i + 1]! >= 128;
      if (here && !(before && after && subjectAlpha[i + up]! >= 128 && subjectAlpha[i + down]! >= 128) && reads(i)) { step[i] = 1; seeds.push(i); }
      before = here; here = after;
    }
  }
  if (!seeds.length) return null;
  // Breadth first from every seed at once, so `step` is the depth a pixel lies at; a fleck is refused when any of its
  // pixels would go deeper than the limit.
  const queue = seeds.slice();
  for (let head = 0; head < queue.length; head += 1) {
    const i = queue[head]!, x = i % width, next = step[i]! + 1;
    if (next > FLECK_DEPTH + 1) continue;
    for (const j of [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, i - width, i + width < n ? i + width : -1]) {
      if (j < 0 || step[j] || subjectAlpha[j]! < 128 || !reads(j)) continue;
      step[j] = next; queue.push(j);
    }
  }
  let flecks: Uint8Array | null = null;
  const seen = new Uint8Array(n);
  for (const seed of seeds) {
    if (seen[seed]) continue;
    seen[seed] = 1;
    const fleck = [seed], product = [0, 0, 0];
    let depth = 0, touching = 0;
    for (let head = 0; head < fleck.length; head += 1) {
      const i = fleck[head]!, x = i % width;
      depth = Math.max(depth, step[i]!);
      for (const j of [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, i - width, i + width < n ? i + width : -1]) {
        if (j < 0 || seen[j] || subjectAlpha[j]! < 128) continue;
        if (step[j]) { seen[j] = 1; fleck.push(j); continue; }
        // The pixel beside a fleck is its soft edge; the product's own colour starts one further in.
        const k = Math.max(0, Math.min(n - 1, 2 * j - i)), p = (subjectAlpha[k]! >= 128 && !step[k] ? k : j) * 4;
        touching += 1;
        for (let c = 0; c < 3; c += 1) product[c]! += SRGB8_TO_LINEAR[rgba[p + c]!]!;
      }
    }
    if (depth > FLECK_DEPTH || !touching) continue;
    reads(seed);
    let contrast = 0;
    for (let c = 0; c < 3; c += 1) contrast += (product[c]! / touching - SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[c]!)))]!) ** 2;
    if (contrast < FLECK_MIN_CONTRAST) continue;
    flecks ??= new Uint8Array(n);
    for (const i of fleck) flecks[i] = depth > rimDepth ? 2 : 1;
  }
  return flecks;
}

/** True when an sRGB8 pixel is the linear backdrop brightened in its own colour, as a sharpening halo is. */
function isBackdropHalo(rgba: Uint8Array, p: number, bgLin: Float64Array): boolean {
  let gMin = Infinity, gMax = -Infinity;
  for (let c = 0; c < 3; c += 1) {
    const gain = SRGB8_TO_LINEAR[rgba[p + c]!]! / Math.max(0.02, bgLin[c]!);
    gMin = Math.min(gMin, gain); gMax = Math.max(gMax, gain);
  }
  return gMin >= 0.99 && gMax <= RIM_HALO_MAX_GAIN && gMax - gMin <= RIM_HALO_MAX_SPREAD;
}

/**
 * Squared distance to the nearest site, Int32 (4 B/px) wherever the frame's largest squared distance fits, else the
 * Float64 transform. Callers only compare it with a finite threshold, where Int32 `SQUARED_DISTANCE_NO_SITE` and
 * Float64 `Infinity` answer alike, so both give the same pixels.
 */
function squaredDistanceLean(sites: Uint8Array, width: number, height: number): Int32Array | Float64Array {
  if ((width - 1) * (width - 1) + (height - 1) * (height - 1) >= SQUARED_DISTANCE_NO_SITE) {
    return squaredDistanceTransform(sites, width, height);
  }
  return squaredDistanceTransformInto(sites, width, height, new Int32Array(width * height));
}

/** Test hook: frame renders whose nearest-site fill and kept-shadow distance ran on the grown foreground box, or not. */
const frameBoxCalls = { fillBoxed: 0, fillFull: 0, distanceBoxed: 0, distanceFull: 0 };

/** Steps the frame render's nearest-site colour fill reaches out from the foreground. */
const FRAME_FILL_STEPS = 8;
/**
 * Above this share of the frame, a grown foreground box saves too little: the pass runs on the whole frame. The boxed
 * passes work in place on the frame's own planes (no crop, no copy-back), so the box pays until it is nearly the frame.
 */
const FRAME_BOX_MAX_SHARE = 0.95;

/** The sites' box grown by `reach` and clipped to the frame, or null when it covers too much of the frame to pay. */
function grownSiteBox(sites: Uint8Array, width: number, height: number, reach: number): CoverageBox | null {
  const box = coverageBounds(sites, width, height, 1, reach);
  if (box.y0 > box.y1) return box;
  return (box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1) <= FRAME_BOX_MAX_SHARE * width * height ? box : null;
}

/**
 * `nearestSiteIndex(sites, width, height, steps)` run on the sites' box grown by `steps`: the box-grid result and the
 * box (`(y - box.y0) * boxWidth + (x - box.x0)`, site indices on the box grid), or null when the box does not pay.
 * Every pixel the breadth-first fill claims is within `steps` chessboard steps of a site, so in the box; sites keep
 * their row-major order there and stay `steps` from every box edge that is not a frame edge, so each pixel gets the
 * site the whole-frame fill gives it. Outside the box the whole-frame result is −1. The sites are read in place from
 * the frame plane; the fill is `nearestSiteIndex` on the box grid, step for step (same seeds, order and neighbours).
 */
function nearestSiteInBox(sites: Uint8Array, width: number, height: number, steps: number)
  : { readonly nearest: Int32Array; readonly box: CoverageBox } | null {
  const box = grownSiteBox(sites, width, height, steps);
  if (!box) return null;
  if (box.y0 > box.y1) return { nearest: new Int32Array(0), box };
  const { x0, y0 } = box, bw = box.x1 - x0 + 1, bh = box.y1 - y0 + 1;
  const nearest = new Int32Array(bw * bh).fill(-1);
  let frontier: number[] = [];
  // Only a site with a non-site 8-neighbour in the box can claim anything (as in `nearestSiteIndex`).
  for (let y = 0; y < bh; y += 1) {
    const row = (y + y0) * width + x0;
    const top = y > 0 ? -width : 0, bottom = y < bh - 1 ? width : 0;
    for (let x = 0; x < bw; x += 1) {
      const i = row + x;
      if (!sites[i]) continue;
      const j = y * bw + x;
      nearest[j] = j;
      const left = x > 0 ? -1 : 0, right = x < bw - 1 ? 1 : 0;
      if (!sites[i + top + left] || !sites[i + top] || !sites[i + top + right] || !sites[i + left]
        || !sites[i + right] || !sites[i + bottom + left] || !sites[i + bottom] || !sites[i + bottom + right]) frontier.push(j);
    }
  }
  for (let step = 0; step < steps && frontier.length; step += 1) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % bw, y = (i - x) / bw;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
          const j = ny * bw + nx;
          if (nearest[j] === -1) { nearest[j] = nearest[i]!; next.push(j); }
        }
      }
    }
    frontier = next;
  }
  return { nearest, box };
}

/**
 * `squaredDistanceLean(sites, width, height)` for a caller that reads it only through `distSq <= threshold` with
 * `threshold <= reach²`, and the box it was worked out on, or null when the sites' box grown by `reach` does not pay or
 * the frame is not Int32-eligible. The transform runs in place on that box of the frame-sized output (the
 * `squaredDistanceTransformInto` passes with the box as their grid): every site is in it, so values inside are exact
 * (the exact squared distance to the nearest site). A pixel outside is more than `reach` chessboard steps from every
 * site, so more than `reach` away, and gets `SQUARED_DISTANCE_NO_SITE`, which answers every such comparison as its
 * true value does.
 */
function squaredDistanceInGrownBox(sites: Uint8Array, width: number, height: number, reach: number)
  : { readonly distSq: Int32Array; readonly box: CoverageBox } | null {
  if ((width - 1) * (width - 1) + (height - 1) * (height - 1) >= SQUARED_DISTANCE_NO_SITE) return null;
  const box = grownSiteBox(sites, width, height, reach);
  if (!box) return null;
  const NO_SITE = SQUARED_DISTANCE_NO_SITE;
  const out = new Int32Array(width * height);
  if (box.y0 > box.y1) return { distSq: out.fill(NO_SITE), box };
  const { x0, x1, y0, y1 } = box, bw = x1 - x0 + 1;
  // Outside the box: no site within reach.
  out.fill(NO_SITE, 0, y0 * width);
  out.fill(NO_SITE, (y1 + 1) * width);
  for (let y = y0; y <= y1; y += 1) {
    out.fill(NO_SITE, y * width, y * width + x0);
    out.fill(NO_SITE, y * width + x1 + 1, (y + 1) * width);
  }
  // Column pass: `out` first holds the distance (not squared) to the nearest site above in the box, `NO_SITE` when none.
  const last = new Int32Array(bw).fill(-1);
  for (let y = y0; y <= y1; y += 1) {
    const row = y * width + x0;
    for (let x = 0; x < bw; x += 1) {
      if (sites[row + x]) { last[x] = y; out[row + x] = 0; } else { const l = last[x]!; out[row + x] = l < 0 ? NO_SITE : y - l; }
    }
  }
  last.fill(-1);
  for (let y = y1; y >= y0; y -= 1) {
    const row = y * width + x0;
    for (let x = 0; x < bw; x += 1) {
      const i = row + x;
      if (sites[i]) { last[x] = y; out[i] = 0; continue; }
      const above = out[i]!, l = last[x]!;
      const nearest = l < 0 ? above : (l - y < above ? l - y : above);
      if (nearest !== NO_SITE) out[i] = nearest * nearest;
    }
  }
  // Row pass on the box columns (`q` box-relative): the lower envelope of the columns that have a site.
  const v = new Int32Array(bw), fv = new Int32Array(bw), h = new Int32Array(bw), z = new Float64Array(bw + 1);
  for (let y = y0; y <= y1; y += 1) {
    const row = y * width + x0;
    let k = -1;
    for (let q = 0; q < bw; q += 1) {
      const c = out[row + q]!;
      if (c === NO_SITE) continue;
      const hq = c + q * q;
      if (k < 0) { k = 0; v[0] = q; fv[0] = c; h[0] = hq; z[0] = -Infinity; continue; }
      let s = (hq - h[k]!) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) { k -= 1; s = (hq - h[k]!) / (2 * q - 2 * v[k]!); }
      k += 1; v[k] = q; fv[k] = c; h[k] = hq; z[k] = s;
    }
    if (k < 0) continue;
    z[k + 1] = Infinity;
    let q = 0;
    for (let j = 0; j <= k && q < bw; j += 1) {
      const vj = v[j]!, fj = fv[j]!, bound = z[j + 1]!, end = bound >= bw - 1 ? bw - 1 : Math.floor(bound);
      for (; q <= end; q += 1) { const dq = q - vj; out[row + q] = dq * dq + fj; }
    }
  }
  return { distSq: out, box };
}

/** `squaredDistanceInGrownBox` without its box. */
function squaredDistanceInBox(sites: Uint8Array, width: number, height: number, reach: number): Int32Array | null {
  return squaredDistanceInGrownBox(sites, width, height, reach)?.distSq ?? null;
}

// ── 4. Foreground Decontamination ───────────────────────────────────────────

const COMPASS_DIRS = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
] as const;

/** A body pixel moved at least this many levels in a channel, over more than this share of the body, was repainted. */
const BODY_ALTERED_LEVELS = 16, BODY_ALTERED_SHARE = 0.005;

/** Nearer the old backdrop than this share of the way to the product reads as backdrop; fainter than this, nobody sees it. */
const EDGE_BACKDROP_SHARE = 0.35, EDGE_BACKDROP_MIN_VISIBLE = 20;
/** A whole opening shows at far less (CIELAB): 247 on white passes, 246 does not. The least reads as over 8 grey levels, a Look's usual limit. */
const OPENING_BACKDROP_MIN_VISIBLE = 3, GREY_LEVELS_PER_LAB = 2.8;
/** With no product beside it to compare, only a pixel this close to the old backdrop (CIELAB) counts as backdrop. */
const EDGE_BACKDROP_ALONE = 20;
/** A long line further than this from the old backdrop (mean CIELAB distance) is a lit edge of the product. */
const EDGE_BACKDROP_OWN_TONE = 24;
/** A floating bit this near the old backdrop (mean CIELAB distance) is backdrop and may be cleared; any other may be a pale part. */
const EDGE_BACKDROP_CLEAR = 10;
/** Visible leftover, as a share of the outline's length: the smallest blob that shows, and the total a person notices. */
const EDGE_BACKDROP_MIN_BLOB = 0.0005, EDGE_BACKDROP_MAX_SHARE = 0.0025;

/** Side of the tiles the product's colour is summed in; a window is read as the tiles it touches. */
const PRODUCT_TILE = 8;

/** Reads the product's summed colour and its lightest tone (CIELAB distance to the backdrop) around a pixel. */
function productNear(width: number, height: number, rgba: Uint8Array, sweep: StudioSweepField, inside: (i: number) => boolean) {
  const tw = Math.ceil(width / PRODUCT_TILE), bPix = new Float64Array(3);
  const tiles = new Map<number, readonly [number, number, number, number, number]>();
  const read = (t: number) => {
    const known = tiles.get(t);
    if (known) return known;
    const tx = t % tw * PRODUCT_TILE, ty = Math.floor(t / tw) * PRODUCT_TILE;
    sampleSweepAt(sweep, Math.min(sweep.width - 1, Math.floor((tx + PRODUCT_TILE / 2) * sweep.width / width)),
      Math.min(sweep.height - 1, Math.floor((ty + PRODUCT_TILE / 2) * sweep.height / height)), bPix);
    const old = srgb8ToLab(bPix[0]!, bPix[1]!, bPix[2]!);
    let n = 0, l = 0, a = 0, b = 0, lightest = Infinity;
    for (let y = ty; y < Math.min(height, ty + PRODUCT_TILE); y += 1) for (let x = tx; x < Math.min(width, tx + PRODUCT_TILE); x += 1) {
      const i = y * width + x;
      if (!inside(i)) continue;
      const lab = srgb8ToLab(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!);
      n += 1; l += lab.l; a += lab.a; b += lab.b;
      lightest = Math.min(lightest, Math.hypot(lab.l - old.l, lab.a - old.a, lab.b - old.b));
    }
    const tile = [n, l, a, b, lightest] as const;
    tiles.set(t, tile);
    return tile;
  };
  return (x: number, y: number, reach: number) => {
    let product = 0, l = 0, a = 0, b = 0, lightest = Infinity;
    for (let ty = Math.floor(Math.max(0, y - reach) / PRODUCT_TILE); ty <= Math.floor(Math.min(height - 1, y + reach) / PRODUCT_TILE); ty += 1) {
      for (let tx = Math.floor(Math.max(0, x - reach) / PRODUCT_TILE); tx <= Math.floor(Math.min(width - 1, x + reach) / PRODUCT_TILE); tx += 1) {
        const tile = read(ty * tw + tx);
        product += tile[0]; l += tile[1]; a += tile[2]; b += tile[3]; lightest = Math.min(lightest, tile[4]);
      }
    }
    return { product, l, a, b, lightest };
  };
}

type Lab = ReturnType<typeof srgb8ToLab>;
const apart = (p: Lab, q: Lab) => Math.hypot(p.l - q.l, p.a - q.a, p.b - q.b);

/** How deep leftover backdrop is looked for: twice the rim band. */
const edgeBackdropBand = (width: number, height: number) => Math.min(15, 2 * subjectRimDepth(width, height));

/** Clears a blob and its faint surround when no pixel next to it is more than half covered; otherwise changes nothing. */
function clearFloating(blob: readonly number[], width: number, height: number, alpha: Float32Array): boolean {
  const own = new Set(blob), around = new Set<number>(blob);
  for (const i of blob) {
    const x = i % width, y = (i - x) / width;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
        const j = ny * width + nx;
        if (!own.has(j) && alpha[j]! > 0.5) return false;
        around.add(j);
      }
    }
  }
  for (const i of around) alpha[i] = 0;
  return true;
}

/**
 * How far old backdrop left at the product's edge stands out on the new background (channel RMS), or 0 when a person
 * would not see it. A leftover pixel counts only where it shows on the new background, so nothing counts on the old
 * backdrop's own colour. How much it counts is read as if drawn on black (a studio sweep is never dark), by the smaller of
 * its CIELAB distances to that and to the product behind it: the same leftovers get the same answer on every background
 * they show on, mid-grey as well as black. Light tones that also occur just behind the edge (ridged trim) are the product's own, and so is a
 * long light line plainly off the old backdrop's colour (a lit metal edge). A blank plate that may be a gap counts whole.
 * A small bit in the old backdrop's own colour that touches no product is taken out of `alpha` instead of counted: it belongs to nothing.
 */
function clearAndMeasureEdgeBackdrop(width: number, height: number, rgba: Uint8Array, subjectAlpha: Uint8Array, foreground: Uint8Array,
  alpha: Float32Array, sweep: StudioSweepField, targetLin: ArrayLike<number>, box: CoverageBox,
  patches: Uint8Array | null, depth: Uint8Array | null, found = false): number {
  const target = linearRgbToLab(targetLin[0]!, targetLin[1]!, targetLin[2]!);
  const band = edgeBackdropBand(width, height), bandSq = band * band, reach = Math.ceil(band) + 1;
  const depthSq = depth ?? subjectRimDepthSq(width, height, subjectAlpha, band, box);
  let outline = 0;
  const weight = new Map<number, number>(), distance = new Map<number, number>(), unseen = new Set<number>();
  const behind = productNear(width, height, rgba, sweep, i => subjectAlpha[i] === 255 && depthSq[i]! > bandSq);
  const black = linearRgbToLab(0, 0, 0);
  const plates = patches?.includes(PATCH_UNSURE) ? patches : null;
  let unsure = 0, unsureCount = 0, square = 0;
  const out = new Float64Array(3), bPix = new Float64Array(3);
  for (let y = box.y0; y <= box.y1; y += 1) for (let x = box.x0; x <= box.x1; x += 1) {
    const i = y * width + x;
    // Most pixels lie deep inside and are ruled out by this one read.
    if (depthSq[i]! > bandSq && !(plates && plates[i] === PATCH_UNSURE)) continue;
    if (subjectAlpha[i] === 0) continue;
    const plate = !!plates && plates[i] === PATCH_UNSURE;
    if (subjectAlpha[i]! >= 128 && (x === 0 || x === width - 1 || y === 0 || y === height - 1 || subjectAlpha[i - 1]! < 128
      || subjectAlpha[i + 1]! < 128 || subjectAlpha[i - width]! < 128 || subjectAlpha[i + width]! < 128)) outline += 1;
    const a = alpha[i]!;
    if (a < 0.25) continue;
    const drawnOn = (c: number, under: number) => SRGB8_TO_LINEAR[foreground[i * 4 + c]!]! * a + (1 - a) * under;
    const visibleHere = () => {
      for (let c = 0; c < 3; c += 1) out[c] = drawnOn(c, targetLin[c]!);
      return apart(linearRgbToLab(out[0]!, out[1]!, out[2]!), target);
    };
    if (plate) {
      const visible = visibleHere();
      if (visible < EDGE_BACKDROP_MIN_VISIBLE) continue;
      unsure += visible / 100; unsureCount += 1;
      for (let c = 0; c < 3; c += 1) square += (encodeLinear(out[c]!) - encodeLinear(targetLin[c]!)) ** 2;
      continue;
    }
    const drawn = linearRgbToLab(drawnOn(0, 0), drawnOn(1, 0), drawnOn(2, 0));
    sampleSweepAt(sweep, Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width)),
      Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height)), bPix);
    const old = srgb8ToLab(bPix[0]!, bPix[1]!, bPix[2]!), toOld = apart(drawn, old);
    if (toOld > 100 * EDGE_BACKDROP_SHARE) continue;
    const { product, l, a: pa, b: pb, lightest } = behind(x, y, reach);
    let toProduct = 100;
    if (product) {
      toProduct = apart(drawn, { l: l / product, a: pa / product, b: pb / product });
      if (toProduct < EDGE_BACKDROP_MIN_VISIBLE || toOld > EDGE_BACKDROP_SHARE * (toOld + toProduct) || toOld > 0.6 * lightest) continue;
    } else if (toOld > EDGE_BACKDROP_ALONE) continue;
    weight.set(i, Math.min(apart(drawn, black), toProduct) / 100);
    distance.set(i, toOld);
    if (visibleHere() < EDGE_BACKDROP_MIN_VISIBLE) unseen.add(i);
  }
  let seen = unsure, count = unsureCount * 3;
  for (const seed of weight.keys()) {
    if (!weight.has(seed)) continue;
    const blob: number[] = [seed];
    let sum = weight.get(seed)!, shown = unseen.has(seed) ? 0 : sum, tone = 0, x0 = width, x1 = 0, y0 = height, y1 = 0;
    weight.delete(seed);
    for (let head = 0; head < blob.length; head += 1) {
      const x = blob[head]! % width, y = (blob[head]! - x) / width;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      // A gap of up to two pixels does not end a blob, so a lit edge with breaks in it still measures as one line.
      for (let dy = -3; dy <= 3; dy += 1) for (let dx = -3; dx <= 3; dx += 1) {
        const nx = x + dx, j = (y + dy) * width + nx, w = nx < 0 || nx >= width ? undefined : weight.get(j);
        if (w !== undefined) { sum += w; shown += unseen.has(j) ? 0 : w; blob.push(j); weight.delete(j); }
      }
    }
    for (const i of blob) tone += distance.get(i)! / blob.length;
    if (sum < outline * EDGE_BACKDROP_MIN_BLOB || (tone > EDGE_BACKDROP_OWN_TONE && Math.max(x1 - x0, y1 - y0) >= 4 * band)) continue;
    if (tone <= EDGE_BACKDROP_CLEAR && sum <= outline * EDGE_BACKDROP_MAX_SHARE && clearFloating(blob, width, height, alpha)) continue;
    if (found && photoStepsBeside(blob, { width, height, rgba }, subjectAlpha)) continue;
    // Shape is read from the whole blob: where part of a lit edge does not show, the rest is still a lit edge.
    seen += shown;
    for (const i of blob) if (!unseen.has(i)) for (let c = 0; c < 3; c += 1) {
      const a = alpha[i]!, drawn = encodeLinear(SRGB8_TO_LINEAR[foreground[i * 4 + c]!]! * a + (1 - a) * targetLin[c]!);
      square += (drawn - encodeLinear(targetLin[c]!)) ** 2;
      count += 1;
    }
  }
  return seen > outline * EDGE_BACKDROP_MAX_SHARE ? Math.sqrt(square / count) : 0;
}

/**
 * Takes recognised gaps out of the matte where the new background differs from the old one, so a gap's rim is measured
 * and unmixed like the outline's. Elsewhere the gap already shows the new background and the matte stays as it is.
 */
function openGaps(width: number, height: number, rgba: Uint8Array, subjectAlpha: Uint8Array, alpha: Float32Array, foreground: Uint8Array,
  gaps: Uint8Array, glassModified: Uint8Array | null, sweep: StudioSweepField, targetLin: readonly [number, number, number]): Uint8Array {
  if (!gaps.includes(PATCH_GAP)) return subjectAlpha;
  const out = subjectAlpha.slice(), bPix = new Float64Array(3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (gaps[i] !== PATCH_GAP && gaps[i] !== GAP_EDGE) continue;
    sampleSweepAt(sweep, Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width)),
      Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height)), bPix);
    let change = 0;
    for (let c = 0; c < 3; c += 1) change += (SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[c]!)))]! - targetLin[c]!) ** 2;
    if (change < RIM_HALO_MIN_BACKDROP_CHANGE) continue;
    if (gaps[i] === PATCH_GAP) { out[i] = 0; alpha[i] = 0; continue; }
    // The soft edge around the gap goes back to the photo's own pixels, for the rim step to unmix.
    for (let c = 0; c < 3; c += 1) foreground[i * 4 + c] = rgba[i * 4 + c]!;
    if (glassModified) glassModified[i] = 0;
  }
  return out;
}

/**
 * Unmixes background colour spill across soft cutout edges in linear light and normalizes
 * pure backdrop transmission inside clear glass when a studio-sweep model is available.
 */
export function decontaminateSubjectForeground(input: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectAlpha: Uint8Array;
  readonly background?: readonly [number, number, number];
  readonly sweep?: StudioSweepField | null;
  readonly sourceAlphaCutout?: boolean;
  readonly refractiveTrimap?: boolean;
  readonly toneLuts?: readonly [Uint8Array, Uint8Array, Uint8Array] | null;
  readonly sourceHasStraightAlpha?: boolean;
  readonly preserveOpaqueInterior?: boolean;
  readonly glassBodyOnlyWhenRecognised?: boolean;
  /** Only `backdropAtEdge` is wanted: the steps after it are left out. */
  readonly edgeOnly?: boolean;
  readonly outlineFound?: boolean;
}): { foreground: Uint8Array; alpha: Float32Array; glassModified?: Uint8Array | null; bodyAltered?: boolean; backdropAtEdge?: number; backdropInOpenings?: number } {
  const { width, height, rgba, sweep = null, toneLuts = null, refractiveTrimap = false } = input;
  let subjectAlpha = input.subjectAlpha;
  const n = width * height;
  if (rgba.length !== n * 4 || subjectAlpha.length !== n) {
    throw new RangeError('Source RGBA and subjectAlpha dimensions do not match.');
  }
  if (input.sourceAlphaCutout) {
    const foreground = rgba.slice();
    const alpha = unitCoverage(subjectAlpha.map(solidSourceAlpha));
    if (toneLuts) {
      for (let i = 0; i < foreground.length; i += 4) {
        foreground[i] = toneLuts[0][foreground[i]!]!;
        foreground[i + 1] = toneLuts[1][foreground[i + 1]!]!;
        foreground[i + 2] = toneLuts[2][foreground[i + 2]!]!;
      }
    }
    return { foreground, alpha };
  }
  const normalizeGlass = sweep && !input.preserveOpaqueInterior;
  const edgeWidth = Math.max(2, Math.min(10, Math.round(Math.min(width, height) / 400)));
  // The enclosed-backdrop search reads only the source, so it runs before any output plane exists: its working
  // planes (two of them Int32) are gone before the foreground, coverage and glass planes are made.
  // Every per-pixel pass below skips uncovered pixels first, so the fast path visits only the box around the subject.
  const subjectBox = frameFastPaths ? coverageBounds(subjectAlpha, width, height, 1, 0) : fullBox(width, height);
  const background = input.background ?? WHITE;
  const enclosedBackdrop = normalizeGlass && input.glassBodyOnlyWhenRecognised && !refractiveTrimap
    ? searchEnclosedBackdrop({ width, height, rgba, subjectAlpha, sweep, reach: Math.max(3, edgeWidth), subjectBox, outlineFound: input.outlineFound,
        shows: studioSweepContrast(sweep, background, EDGE_BACKDROP_MIN_VISIBLE) > 0 }) : null;
  const targetLin = linearBackground(background);
  const backdropInOpenings = !enclosedBackdrop?.includes(PATCH_DOUBT) || !sweep ? 0
    : GREY_LEVELS_PER_LAB * studioSweepContrast(tonedStudioSweep(sweep, toneLuts), background, OPENING_BACKDROP_MIN_VISIBLE, { width, height, holds: i => enclosedBackdrop[i] === PATCH_DOUBT });
  const measuresEdge = !!sweep && !!input.glassBodyOnlyWhenRecognised && !refractiveTrimap && !input.sourceHasStraightAlpha
    && studioSweepContrast(sweep, background, EDGE_BACKDROP_MIN_VISIBLE) > 0;
  if (input.edgeOnly && !measuresEdge) return { foreground: rgba, alpha: new Float32Array(0), backdropAtEdge: backdropInOpenings };
  const foreground = rgba.slice();
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const sa = subjectAlpha[i]!;
    if (sa === 0) {
      foreground[i * 4 + 3] = 255;
      continue;
    }
    const raw = sa / 255;
    alpha[i] = raw < ALPHA_SNAP ? 0 : raw > 1 - ALPHA_SNAP ? 1 : raw;
    foreground[i * 4 + 3] = 255;
  }

  const search = Math.max(3, Math.min(10, Math.round(Math.min(width, height) / 450)));
  const bPix = new Float64Array(3), bgArr = new Float64Array(3);
  let interiorMatte: Int32Array | Float64Array | null = null;
  if (input.preserveOpaqueInterior) {
    const outside = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (subjectAlpha[i]! < 128) outside[i] = 1;
    interiorMatte = squaredDistanceLean(outside, width, height);
  }
  if (interiorMatte) {
    for (let i = 0; i < n; i++) if (interiorMatte[i]! > edgeWidth * edgeWidth) alpha[i] = 1;
  }

  // Normalize neutral backdrop transmission inside clear-glass containers when a verified sweep exists,
  // while leaving opaque labels, caps, dark refractive rims and coloured surfaces untouched.
  // `glassModified` marks every pixel this changes (exactly where the blend factor is above 0); the Float32 factor
  // is made only for the passes that read its value, the refractive rim test (`=== 1`) and the tone-curve blend.
  const glassModified = normalizeGlass ? new Uint8Array(n) : null;
  let glassFactor = normalizeGlass && (toneLuts || refractiveTrimap) ? new Float32Array(n) : null;
  // For the look runner only recognised gaps can change here, so a product without one is not read at all.
  const gapsOnly = !!input.glassBodyOnlyWhenRecognised && !refractiveTrimap;
  if (sweep && glassModified && !(gapsOnly && !enclosedBackdrop)) {
    const sxScale = sweep.width / width, syScale = sweep.height / height;
    const rim = refractiveTrimap ? measureRefractiveRimProfiles(width, height, subjectAlpha) : null;
    const bLin = new Float64Array(3);
    // Fast path: the sweep sample and its clamped linear value depend only on the sweep cell, so each cell is sampled
    // once per sweep row (the same calls, so the same doubles) and only rows and columns holding the subject are read.
    const fast = frameFastPaths;
    const cellRow = fast ? new Int32Array(sweep.width).fill(-1) : null;
    const cellB = fast ? new Float64Array(sweep.width * 3) : null, cellLin = fast ? new Float64Array(sweep.width * 3) : null;
    if (fast) decontamFastPathCalls.glassCellCache += 1;
    for (let y = fast ? subjectBox.y0 : 0, yEnd = fast ? subjectBox.y1 : height - 1; y <= yEnd; y += 1) {
      const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * syScale));
      for (let x = fast ? subjectBox.x0 : 0, xEnd = fast ? subjectBox.x1 : width - 1; x <= xEnd; x += 1) {
        const i = y * width + x;
        const sa = subjectAlpha[i]!;
        if (!sa || (gapsOnly && !isGap(enclosedBackdrop![i]))) continue;
        const boundary = rim !== null && withinRefractiveRim(rim, x, y);
        if (sa < 200 && !boundary) continue;
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sxScale));
        if (cellRow && cellB && cellLin) {
          const k = wx * 3;
          if (cellRow[wx] !== wy) {
            cellRow[wx] = wy;
            sampleSweepAt(sweep, wx, wy, bPix);
            for (let c = 0; c < 3; c += 1) {
              cellB[k + c] = bPix[c]!;
              cellLin[k + c] = Math.max(0.05, SRGB8_TO_LINEAR[Math.max(1, Math.min(255, Math.round(bPix[c]!)))]!);
            }
          }
          bPix[0] = cellB[k]!; bPix[1] = cellB[k + 1]!; bPix[2] = cellB[k + 2]!;
          bLin[0] = cellLin[k]!; bLin[1] = cellLin[k + 1]!; bLin[2] = cellLin[k + 2]!;
        } else {
          sampleSweepAt(sweep, wx, wy, bPix);
          for (let c = 0; c < 3; c += 1) {
            const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
            bLin[c] = Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
          }
        }
        const p = i * 4;
        let srgbDiff = 0, rMax = 0, rMin = Infinity;
        for (let c = 0; c < 3; c += 1) {
          const lPix = SRGB8_TO_LINEAR[rgba[p + c]!]!;
          srgbDiff = Math.max(srgbDiff, Math.abs(rgba[p + c]! - bPix[c]!));
          const ratio = lPix / bLin[c]!;
          rMax = Math.max(rMax, ratio);
          rMin = Math.min(rMin, ratio);
        }
        const relChroma = rMax - rMin;
        if (rim && rMax > 1.025) continue;
        if (boundary && srgbDiff <= sweep.sweepThreshold + 12 && relChroma <= 0.075 && rMin >= 1 - 0.45 * alpha[i]!) {
          const a = alpha[i]!;
          // The rim sample already mixes covered glass with uncovered sweep. Solve that mix once
          // before the compositor applies coverage against the new backdrop.
          for (let c = 0; c < 3; c++) {
            const ratio = SRGB8_TO_LINEAR[rgba[p + c]!]! / bLin[c]!;
            const transmission = Math.min(1, 1 + (ratio - 1) / a);
            foreground[p + c] = encodeLinear(transmission * targetLin[c]!);
          }
          if (glassFactor) glassFactor[i] = 1;
          glassModified[i] = 1;
        } else if (sa >= 200 && srgbDiff <= sweep.sweepThreshold + 24 && relChroma <= 0.075 && rMin >= 0.62) {
          const glassBlend = (1 - smoothstep(sweep.sweepThreshold, sweep.sweepThreshold + 24, srgbDiff))
            * (1 - smoothstep(0.04, 0.075, relChroma));
          if (glassBlend > 0.015) {
            if (glassFactor) glassFactor[i] = glassBlend;
            glassModified[i] = 1;
            for (let c = 0; c < 3; c += 1) {
              const lPix = SRGB8_TO_LINEAR[rgba[p + c]!]!;
              const transmitted = Math.min(1, (lPix / bLin[c]!) * targetLin[c]!);
              const mixed = lPix * (1 - glassBlend) + transmitted * glassBlend;
              foreground[p + c] = encodeLinear(mixed);
            }
          }
        }
      }
    }
  }

  // A matte is placed on a coarser grid than the photo, so its outline can sit a pixel or two outside
  // the real edge. Those pixels are opaque in the matte yet hold backdrop: unseen where the new
  // background matches the old one, a pale stepped rim where it does not (a grey backdrop made white).
  // There, coverage in the rim band is re-measured from colour before the unmix. It is only ever
  // lowered, so a shadow or reflection outside the matte cannot be pulled in.
  let reach = search;
  let rimLowered: Uint8Array | null = null;
  // One depth plane serves the rim and the leftover measure, which looks deeper; a depth past the rim band reads as past it either way.
  let edgeDepthSq: Uint8Array | null = null;
  if (!interiorMatte && !refractiveTrimap) {
    const rimDepth = subjectRimDepth(width, height), rimLimitSq = rimDepth * rimDepth;
    const flecks = sweep && !input.sourceHasStraightAlpha
      ? findBackdropFlecks(width, height, rgba, subjectAlpha, sweep, targetLin, rimDepth, subjectBox) : null;
    if (flecks) {
      subjectAlpha = subjectAlpha.slice();
      for (let i = 0; i < n; i += 1) if (flecks[i]) { alpha[i] = 0; if (flecks[i] === 2) subjectAlpha[i] = 0; }
      rimLowered = flecks;
    }
    if (enclosedBackdrop && sweep) subjectAlpha = openGaps(width, height, rgba, subjectAlpha, alpha, foreground, enclosedBackdrop, glassModified, sweep, targetLin);
    reach = search + Math.ceil(rimDepth);
    const depthSq = subjectRimDepthSq(width, height, subjectAlpha, measuresEdge ? edgeBackdropBand(width, height) : rimDepth, subjectBox);
    if (measuresEdge) edgeDepthSq = depthSq;
    const rim: number[] = [], measured: number[] = [];
    for (let y = subjectBox.y0; y <= subjectBox.y1; y += 1) {
      for (let x = subjectBox.x0; x <= subjectBox.x1; x += 1) {
        const i = y * width + x;
        if (subjectAlpha[i] === 0 || depthSq[i]! > rimLimitSq) continue;
        if (input.sourceHasStraightAlpha && rgba[i * 4 + 3]! < 255) continue;
        // Clear glass keeps its rim; only a halo, which reads as glass to the sweep normalisation above, is re-measured.
        const glass = glassModified !== null && glassModified[i] === 1;
        const slot = rim.push(i) - 1;
        measured[slot] = alpha[i]!;
        // The product colour comes from behind the band and the backdrop colour from outside the matte.
        let core = -1, bestCore = Infinity, bg = -1, bestBg = Infinity, bgDir = 0, middle = -1, middleDepth = depthSq[i]!;
        for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
          const [ux, uy] = COMPASS_DIRS[dIdx]!;
          const stepSq = ux * ux + uy * uy;
          for (let step = 1; step <= reach; step += 1) {
            const d = step * step * stepSq;
            if (d >= bestCore && d >= bestBg) break;
            const nx = x + ux * step, ny = y + uy * step;
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
            const j = ny * width + nx, sa = subjectAlpha[j]!;
            if (sa === 255 && depthSq[j]! > rimLimitSq) { if (d < bestCore) { bestCore = d; core = j; } }
            else if (sa === 255 && d <= rimLimitSq && depthSq[j]! > middleDepth) { middleDepth = depthSq[j]!; middle = j; }
            else if (sa === 0 && d < bestBg) { bestBg = d; bg = j; bgDir = dIdx; }
          }
        }
        // A leg or rail thinner than two rims has no pixel behind the band; its own middle is the product colour.
        const thin = core < 0;
        if (thin) core = middle;
        if (core < 0 || (bg < 0 && !sweep)) continue;
        // The first pixel outside a matte is often itself a blend; read the backdrop up to two pixels further out.
        for (let extra = 0; bg >= 0 && extra < 2; extra += 1) {
          const nx = bg % width + COMPASS_DIRS[bgDir]![0], ny = Math.floor(bg / width) + COMPASS_DIRS[bgDir]![1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height || subjectAlpha[ny * width + nx] !== 0) break;
          bg = ny * width + nx;
        }
        if (sweep) {
          const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
          const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
          sampleSweepAt(sweep, wx, wy, bPix);
          for (let c = 0; c < 3; c += 1) bgArr[c] = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[c]!)))]!;
        } else {
          for (let c = 0; c < 3; c += 1) bgArr[c] = SRGB8_TO_LINEAR[rgba[bg * 4 + c]!]!;
        }
        let projection = 0, contrast = 0, residual = 0, visible = 0;
        for (let c = 0; c < 3; c += 1) {
          const direction = SRGB8_TO_LINEAR[rgba[core * 4 + c]!]! - bgArr[c]!;
          const observed = SRGB8_TO_LINEAR[rgba[i * 4 + c]!]! - bgArr[c]!;
          contrast += direction * direction;
          projection += observed * direction;
          residual += observed * observed;
          visible += (bgArr[c]! - targetLin[c]!) ** 2;
        }
        // Backdrop left on a rim cannot be seen against a new background of the same colour, and
        // those photos keep the matte's coverage exactly.
        if (visible <= RIM_MIN_BACKDROP_CHANGE || (thin && visible < RIM_HALO_MIN_BACKDROP_CHANGE)) continue;
        // A sharpened photo rings: just outside a dark product the backdrop is brighter than itself.
        // That halo is the backdrop, so it gets no coverage, however far it sits off the mix line.
        if (visible >= RIM_HALO_MIN_BACKDROP_CHANGE && contrast > RIM_MIN_CONTRAST && projection < 0 && isBackdropHalo(rgba, i * 4, bgArr)) {
          measured[slot] = 0;
          continue;
        }
        if (glass) continue;
        // Only a pixel that reads as a mix of the local product and backdrop colours is re-measured;
        // a rim with a colour of its own (a highlight, a label edge) keeps the matte's coverage.
        const limit = visible >= RIM_HALO_MIN_BACKDROP_CHANGE ? Math.max(RIM_MAX_RESIDUAL, (depthSq[i] === 1 ? RIM_OUTERMOST_RESIDUAL_SHARE : RIM_MAX_RESIDUAL_SHARE) * contrast) : RIM_MAX_RESIDUAL;
        if (contrast <= RIM_MIN_CONTRAST || residual - projection * projection / contrast >= limit) continue;
        measured[slot] = Math.min(measured[slot]!, Math.max(0, Math.min(1, projection / contrast)));
      }
    }
    // From the outside in: a pixel inside the outline may be as clear as its clearest neighbour nearer
    // the backdrop and no clearer, so a light bevel behind an opaque edge is never read as backdrop.
    const order = rim.map((_, slot) => slot).sort((a, b) => depthSq[rim[a]!]! - depthSq[rim[b]!]!);
    for (const slot of order) {
      const i = rim[slot]!, depth = depthSq[i]!;
      let floor = 0;
      if (depth > 0) {
        floor = 1;
        const x = i % width, y = (i - x) / width;
        for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
          const nx = x + COMPASS_DIRS[dIdx]![0], ny = y + COMPASS_DIRS[dIdx]![1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const j = ny * width + nx;
          // A neighbour the matte itself drew soft says nothing about backdrop; one outside the outline or re-measured does.
          if (depthSq[j]! < depth && alpha[j]! < floor && (depthSq[j] === 0 || (rimLowered !== null && rimLowered[j] === 1))) floor = alpha[j]!;
        }
      }
      const a = Math.max(measured[slot]!, floor);
      if (a < alpha[i]!) {
        alpha[i] = a < ALPHA_SNAP ? 0 : a;
        (rimLowered ??= new Uint8Array(n))[i] = 1;
      }
    }
  }

  for (let y = subjectBox.y0; y <= subjectBox.y1; y += 1) {
    for (let x = subjectBox.x0; x <= subjectBox.x1; x += 1) {
      const i = y * width + x;
      const saCenter = subjectAlpha[i]!;
      const lowered = rimLowered !== null && rimLowered[i] === 1;
      if (saCenter === 0 || (interiorMatte ? interiorMatte[i]! > edgeWidth * edgeWidth : saCenter === 255 && !lowered)) continue;
      if (input.sourceHasStraightAlpha && rgba[i * 4 + 3]! < 255) continue;
      if (refractiveTrimap && glassFactor?.[i] === 1) continue;
      let a = alpha[i]!;
      if (a <= 0) continue;
      let nearestCore = -1, bestCoreDist = Infinity;
      let nearestBg = -1, bestBgDist = Infinity;
      for (let dIdx = 0; dIdx < COMPASS_DIRS.length; dIdx += 1) {
        const [ux, uy] = COMPASS_DIRS[dIdx]!;
        const stepSq = ux * ux + uy * uy;
        // A re-measured rim pixel sits deeper in the matte, so its backdrop sample is further away.
        for (let step = 1, steps = lowered ? reach : search; step <= steps; step += 1) {
          const d = step * step * stepSq;
          if (d >= bestCoreDist && d >= bestBgDist) break;
          const nx = x + ux * step, ny = y + uy * step;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
          const j = ny * width + nx, sa = subjectAlpha[j]!;
          if ((interiorMatte ? interiorMatte[j]! > edgeWidth * edgeWidth : sa === 255 && !(rimLowered !== null && rimLowered[j] === 1)) && d < bestCoreDist) { bestCoreDist = d; nearestCore = j; }
          else if (sa === 0 && d < bestBgDist) { bestBgDist = d; nearestBg = j; }
        }
      }
      let bgLin0 = targetLin[0], bgLin1 = targetLin[1], bgLin2 = targetLin[2];
      if (sweep) {
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
        const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
        sampleSweepAt(sweep, wx, wy, bPix);
        bgLin0 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[0]!)))]!;
        bgLin1 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[1]!)))]!;
        bgLin2 = SRGB8_TO_LINEAR[Math.max(0, Math.min(255, Math.round(bPix[2]!)))]!;
      } else if (nearestBg >= 0) {
        const bp = nearestBg * 4;
        bgLin0 = SRGB8_TO_LINEAR[rgba[bp]!]!;
        bgLin1 = SRGB8_TO_LINEAR[rgba[bp + 1]!]!;
        bgLin2 = SRGB8_TO_LINEAR[rgba[bp + 2]!]!;
      }
      const p = i * 4;
      bgArr[0] = bgLin0; bgArr[1] = bgLin1; bgArr[2] = bgLin2;
      if (interiorMatte && nearestCore >= 0 && nearestBg >= 0) {
        let projection = 0, contrast = 0, residual = 0;
        for (let c = 0; c < 3; c++) {
          const direction = SRGB8_TO_LINEAR[rgba[nearestCore * 4 + c]!]! - bgArr[c]!;
          const observed = SRGB8_TO_LINEAR[rgba[p + c]!]! - bgArr[c]!;
          contrast += direction * direction;
          projection += observed * direction;
          residual += observed * observed;
        }
        const coverage = Math.max(0, Math.min(1, projection / contrast));
        // Infer coverage only when the observed edge resembles a mix of the
        // local foreground and backdrop. Leave independent rim colours alone.
        if (contrast > 0.025 && residual - projection * projection / contrast < 0.004 && coverage < a) {
          a = coverage;
          alpha[i] = a;
        }
      }
      if (a === 0 || a >= 1) continue;
      const denom = Math.max(a, 0.08);
      const lowAlphaWeight = Math.max(0, Math.min(1, a / 0.28));
      for (let c = 0; c < 3; c += 1) {
        const pixLin = SRGB8_TO_LINEAR[rgba[p + c]!]!;
        let fgLin = Math.max(0, Math.min(1, (pixLin - (1 - a) * bgArr[c]!) / denom));
        if (nearestCore >= 0 && lowAlphaWeight < 1) {
          const coreLin = SRGB8_TO_LINEAR[foreground[nearestCore * 4 + c]!]!;
          fgLin = lowAlphaWeight * fgLin + (1 - lowAlphaWeight) * coreLin;
        }
        foreground[p + c] = encodeLinear(fgLin);
      }
    }
  }

  const backdropAtEdge = Math.max(backdropInOpenings, measuresEdge
    ? clearAndMeasureEdgeBackdrop(width, height, rgba, subjectAlpha, foreground, alpha, sweep, targetLin, subjectBox, enclosedBackdrop, edgeDepthSq, input.outlineFound) : 0);

  if (input.edgeOnly) return { foreground, alpha, backdropAtEdge };

  if (toneLuts) {
    const [lutR, lutG, lutB] = toneLuts;
    for (let i = 0; i < n; i += 1) {
      if (alpha[i]! <= 0) continue;
      const p = i * 4;
      const gf = glassFactor ? glassFactor[i]! : 0;
      if (gf <= 0) {
        foreground[p] = lutR[foreground[p]!]!;
        foreground[p + 1] = lutG[foreground[p + 1]!]!;
        foreground[p + 2] = lutB[foreground[p + 2]!]!;
      } else if (gf < 0.999) {
        const w = 1 - gf;
        foreground[p] = Math.round(foreground[p]! * gf + lutR[foreground[p]!]! * w);
        foreground[p + 1] = Math.round(foreground[p + 1]! * gf + lutG[foreground[p + 1]!]! * w);
        foreground[p + 2] = Math.round(foreground[p + 2]! * gf + lutB[foreground[p + 2]!]! * w);
      }
    }
  }

  glassFactor = null; // Released before the body check's distance plane.

  // Whatever the cause, an opaque product's body must leave this step as it entered: the same pixels, through the
  // tone curves at most. Measured only for the look runner, well inside the matte so edge unmixing does not count.
  let bodyAltered = false;
  if (input.glassBodyOnlyWhenRecognised && !refractiveTrimap) {
    const reach = Math.max(6, 2 * edgeWidth) ** 2;
    // Fast path: the body is what lies further than `reach` from the outline, so discs stamped along the outline
    // find it without a whole-frame distance transform (and its 4 B/px plane).
    const near = frameFastPaths ? nearOutsideWithin(subjectAlpha, width, height, 250, reach, subjectBox) : null;
    if (near) decontamFastPathCalls.bodyStamped += 1; else if (frameFastPaths) decontamFastPathCalls.bodyTransformed += 1;
    let depth: Int32Array | Float64Array | null = null;
    if (!near) {
      const outside = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) if (subjectAlpha[i]! < 250) outside[i] = 1;
      depth = squaredDistanceLean(outside, width, height);
    }
    let body = 0, altered = 0;
    // Outside the subject box every pixel is uncovered, so outside the body.
    for (let y = subjectBox.y0; y <= subjectBox.y1; y += 1) for (let i = y * width + subjectBox.x0, end = y * width + subjectBox.x1; i <= end; i += 1) {
      if ((near ? subjectAlpha[i]! < 250 || near[i] === 1 : depth![i]! <= reach) || isGap(enclosedBackdrop?.[i])) continue;
      body += 1;
      for (let c = 0; c < 3; c += 1) {
        const expected = toneLuts ? toneLuts[c]![rgba[i * 4 + c]!]! : rgba[i * 4 + c]!;
        if (Math.abs(foreground[i * 4 + c]! - expected) >= BODY_ALTERED_LEVELS) { altered += 1; break; }
      }
    }
    bodyAltered = body > 0 && altered > body * BODY_ALTERED_SHARE;
  }
  return { foreground, alpha, glassModified, ...(bodyAltered ? { bodyAltered: true } : {}), ...(backdropAtEdge ? { backdropAtEdge } : {}),
    ...(backdropInOpenings ? { backdropInOpenings } : {}) };
}

/**
 * The `backdropAtEdge` a full render of these pixels reports, without making the picture. A reduced draft cannot stand in
 * for it: leftovers a pixel or two wide blend away in the reduction. Costs nothing where old backdrop would not show.
 */
export function measureBackdropAtEdge(input: Omit<Parameters<typeof decontaminateSubjectForeground>[0], 'edgeOnly'>): number {
  const { sweep, toneLuts, background = WHITE } = input;
  if (!sweep || !(studioSweepContrast(sweep, background, EDGE_BACKDROP_MIN_VISIBLE)
    || studioSweepContrast(tonedStudioSweep(sweep, toneLuts), background, OPENING_BACKDROP_MIN_VISIBLE))) return 0;
  return decontaminateSubjectForeground({ ...input, edgeOnly: true }).backdropAtEdge ?? 0;
}

// ── 5. Studio Shadow Filtering and Contact Shadow ───────────────────────────

/**
 * Filters a candidate studio-sweep darkening field so only genuine smooth contact shadows survive:
 * (a) connected to the product silhouette through continuous darkening,
 * (b) excludes text-like stroke darkening (glyph-sized components aligned along a horizontal baseline) outside
 *     the product silhouette and outside grounded refractive glass regions, reporting via `shadowStrokeDetected`,
 * (c) below or beside the product, never above `productTop`,
 * (d) never modifies any pixel inside the product silhouette (`alpha > 0`) or its glass/refractive trimap.
 *
 * On-device limit: grey captions that touch the product silhouette or survive through the foreground matte are not
 * detected here; the review step is the check for those, and an engine-written capability is the planned route.
 *
 * Precondition: `darkening` is zero wherever `distSq > maxReach²` (both callers fade it to exactly 0 at `maxReach`).
 * Every pass then works inside the reach box (the pixels with `distSq <= maxReach²`), and the connected flood inside
 * that box grown by one so a faint matte pixel just outside it still seeds an edge shadow pixel.
 */
function filterKeptStudioShadowField(input: {
  readonly darkening: Float32Array;
  readonly srgbDrop: Float32Array;
  readonly alpha: Float32Array;
  readonly distSq: Int32Array | Float64Array;
  readonly maxReach: number;
  readonly productTop: number;
  readonly productBottom: number;
  readonly refractiveTrimap?: boolean;
  readonly width: number;
  readonly height: number;
  /** `reachBounds(distSq, width, height, maxReach²)` when the caller already has it. */
  readonly reach?: CoverageBox;
}): { readonly shadowStrokeDetected: boolean } {
  const { darkening, srgbDrop, alpha, distSq, maxReach, productTop, productBottom, refractiveTrimap = false, width, height } = input;
  const maxReachSq = maxReach * maxReach;
  const ridgeRadius = Math.max(7, Math.min(18, Math.round(Math.max(width, height) * 0.016)));
  // In a grounded studio-glass shot, refractive caustics sit in the foot band (bottom 10% and below) and are not text.
  const refractiveGroundTop = refractiveTrimap
    ? Math.floor(productTop + Math.max(0, productBottom - productTop) * 0.90)
    : height;
  const reach = input.reach ?? reachBounds(distSq, width, height, maxReachSq);
  if (reach.y0 > reach.y1) return { shadowStrokeDetected: false };
  const { x0: bx0, x1: bx1, y0: by0, y1: by1 } = reach;
  const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;

  // 1) Detect sharp bidirectional stroke structure strictly outside the product silhouette (`alpha === 0`).
  // The stroke mask covers the reach box only (`(y - by0) * bw + (x - bx0)`).
  const strokeMask = new Uint8Array(bw * bh);
  let anyStroke = false;
  for (let y = by0; y <= by1; y += 1) {
    if (refractiveTrimap && y >= refractiveGroundTop) continue;
    const row = y * width;
    for (let x = bx0; x <= bx1; x += 1) {
      const i = row + x;
      if (alpha[i]! > 0 || distSq[i]! <= 2 || distSq[i]! > maxReachSq) continue;
      const d0 = srgbDrop[i]!;
      if (d0 < 14) continue;

      let maxStep = 0;
      const sy0 = Math.max(0, y - 1), sy1 = Math.min(height - 1, y + 1);
      const sx0 = Math.max(0, x - 1), sx1 = Math.min(width - 1, x + 1);
      for (let ny = sy0; ny <= sy1; ny += 1) {
        const nrow = ny * width;
        for (let nx = sx0; nx <= sx1; nx += 1) {
          const ni = nrow + nx;
          if (alpha[ni]! > 0) continue;
          const v = srgbDrop[ni]!;
          if (nx + 1 < width && alpha[ni + 1]! === 0) {
            const s = Math.abs(v - srgbDrop[ni + 1]!);
            if (s > maxStep) maxStep = s;
          }
          if (ny + 1 < height && alpha[ni + width]! === 0) {
            const s = Math.abs(v - srgbDrop[ni + width]!);
            if (s > maxStep) maxStep = s;
          }
        }
      }
      if (maxStep < 10) continue;

      let minL = d0, minR = d0;
      for (let dx = 1; dx <= ridgeRadius && x - dx >= 0; dx += 1) {
        const ni = row + x - dx;
        if (alpha[ni]! > 0) break;
        if (srgbDrop[ni]! < minL) minL = srgbDrop[ni]!;
      }
      for (let dx = 1; dx <= ridgeRadius && x + dx < width; dx += 1) {
        const ni = row + x + dx;
        if (alpha[ni]! > 0) break;
        if (srgbDrop[ni]! < minR) minR = srgbDrop[ni]!;
      }
      let isStroke = d0 - minL >= 12 && d0 - minR >= 12;
      if (!isStroke) {
        let minU = d0, minD = d0;
        for (let dy = 1; dy <= ridgeRadius && y - dy >= 0; dy += 1) {
          const ni = (y - dy) * width + x;
          if (alpha[ni]! > 0) break;
          if (srgbDrop[ni]! < minU) minU = srgbDrop[ni]!;
        }
        for (let dy = 1; dy <= ridgeRadius && y + dy < height; dy += 1) {
          const ni = (y + dy) * width + x;
          if (alpha[ni]! > 0) break;
          if (srgbDrop[ni]! < minD) minD = srgbDrop[ni]!;
        }
        isStroke = d0 - minU >= 12 && d0 - minD >= 12;
      }
      if (isStroke) {
        strokeMask[(y - by0) * bw + x - bx0] = 1;
        anyStroke = true;
      }
    }
  }

  let shadowStrokeDetected = false;
  if (anyStroke) {
    // Box-relative labels: raster order and connectivity match the full frame (the mask is empty outside the box),
    // and the glyph tests below use only sizes and coordinate differences.
    const labeled = labelComponents(strokeMask, bw, bh, 8);
    const longest = Math.max(width, height);
    const minGlyphH = Math.max(5, Math.min(14, Math.round(longest * 0.012)));
    const maxGlyphH = Math.max(36, Math.round(longest * 0.15));
    const minGlyphPx = Math.max(8, Math.round(minGlyphH * 1.5));
    // Restrict to glyph-sized components so scattered 2×2 dust specks or vertical glass contours are never mistaken for text.
    const glyphs = labeled.components.filter(c =>
      c.pixels >= minGlyphPx
      && c.box.height >= minGlyphH && c.box.height <= maxGlyphH
      && c.box.width >= 2 && c.box.width <= maxGlyphH * 3
      && c.box.height / Math.max(1, c.box.width) <= 8
      && c.box.width / Math.max(1, c.box.height) <= 10,
    );
    const textLikeIds = new Set<number>();
    const minRowPx = Math.max(28, minGlyphPx * 3);
    for (const seed of glyphs) {
      const seedMidY = seed.box.y + seed.box.height * 0.5;
      const seedBotY = seed.box.y + seed.box.height;
      const rowPeers = glyphs.filter(g => {
        const tol = Math.max(4, Math.round(Math.max(seed.box.height, g.box.height) * 0.45));
        const gMidY = g.box.y + g.box.height * 0.5;
        const gBotY = g.box.y + g.box.height;
        const aligned = Math.abs(gMidY - seedMidY) <= tol || Math.abs(gBotY - seedBotY) <= tol;
        const similarHeight = Math.max(seed.box.height, g.box.height) <= Math.min(seed.box.height, g.box.height) * 2.2;
        return aligned && similarHeight;
      }).sort((a, b) => a.box.x - b.box.x);
      if (rowPeers.length < 3) continue;
      let run: typeof rowPeers = [rowPeers[0]!];
      const commitRun = (items: typeof rowPeers) => {
        if (items.length < 3) return;
        const totalPx = items.reduce((sum, item) => sum + item.pixels, 0);
        if (totalPx >= minRowPx) {
          for (const item of items) textLikeIds.add(item.id);
        }
      };
      for (let k = 1; k < rowPeers.length; k += 1) {
        const prev = run[run.length - 1]!;
        const curr = rowPeers[k]!;
        const maxGap = Math.max(24, Math.round(Math.max(prev.box.height, curr.box.height) * 3.5));
        const gap = curr.box.x - (prev.box.x + prev.box.width);
        if (gap <= maxGap) {
          run.push(curr);
        } else {
          commitRun(run);
          run = [curr];
        }
      }
      commitRun(run);
    }
    if (textLikeIds.size > 0) {
      shadowStrokeDetected = true;
      for (let y = by0; y <= by1; y += 1) {
        for (let x = bx0; x <= bx1; x += 1) {
          if (!textLikeIds.has(labeled.labels[(y - by0) * bw + x - bx0]!)) continue;
          const y0 = Math.max(0, y - 2), y1 = Math.min(height - 1, y + 2);
          const x0 = Math.max(0, x - 2), x1 = Math.min(width - 1, x + 2);
          for (let ny = y0; ny <= y1; ny += 1) {
            const nrow = ny * width;
            for (let nx = x0; nx <= x1; nx += 1) {
              if (alpha[nrow + nx]! === 0) darkening[nrow + nx] = 0;
            }
          }
        }
      }
    }
  }

  // 2) Never copy shadow darkening above the product's top (while leaving silhouette pixels untouched).
  // Darkening outside the reach box is already zero (precondition); the text pass above only zeroes.
  const topCutoff = Math.max(0, Math.floor(productTop));
  for (let y = by0; y <= Math.min(by1, topCutoff - 1); y += 1) {
    for (let i = y * width + bx0, end = y * width + bx1; i <= end; i += 1) {
      if (alpha[i]! === 0) darkening[i] = 0;
    }
  }

  // 3) Retain only darkening connected to the product silhouette through continuous darkening; never alter `alpha > 0`.
  // The flood runs on the reach box grown by one (`(y - fy0) * fw + (x - fx0)`): a seed farther out has no darkened
  // neighbour, so it reaches nothing.
  const fx0 = Math.max(0, bx0 - 1), fx1 = Math.min(width - 1, bx1 + 1);
  const fy0 = Math.max(topCutoff, by0 - 1), fy1 = Math.min(height - 1, by1 + 1);
  if (fy0 <= fy1) {
    const fw = fx1 - fx0 + 1;
    const connected = new Uint8Array(fw * (fy1 - fy0 + 1));
    const queue = new Int32Array(connected.length);
    let head = 0, tail = 0;
    for (let y = fy0; y <= fy1; y += 1) {
      const row = y * width, frow = (y - fy0) * fw - fx0;
      for (let x = fx0; x <= fx1; x += 1) {
        if (alpha[row + x]! > 0) {
          connected[frow + x] = 1;
          queue[tail++] = frow + x;
        }
      }
    }
    while (head < tail) {
      const cur = queue[head++]!;
      const lx = cur % fw;
      const ly = (cur - lx) / fw;
      const y0 = Math.max(0, ly - 1), y1 = Math.min(fy1 - fy0, ly + 1);
      const x0 = Math.max(0, lx - 1), x1 = Math.min(fw - 1, lx + 1);
      for (let ny = y0; ny <= y1; ny += 1) {
        const lrow = ny * fw, frameRow = (ny + fy0) * width + fx0;
        for (let nx = x0; nx <= x1; nx += 1) {
          if (!connected[lrow + nx] && darkening[frameRow + nx]! > 0) {
            connected[lrow + nx] = 1;
            queue[tail++] = lrow + nx;
          }
        }
      }
    }
    for (let y = Math.max(fy0, by0); y <= by1; y += 1) {
      const row = y * width, frow = (y - fy0) * fw - fx0;
      for (let x = bx0; x <= bx1; x += 1) {
        if (!connected[frow + x] && alpha[row + x]! === 0) darkening[row + x] = 0;
      }
    }
  }

  return { shadowStrokeDetected };
}

/**
 * How much of a kept pixel's darkening is shade. The on-device look runner (which opts in with the stroke
 * filter) takes tinted and bounce-lit shade softly; every other caller keeps the hard neutral test and its
 * exact pixels.
 */
function keptShadeWeight(rgba: Uint8Array, p: number, bPix: Float64Array, rMin: number, rMax: number, soft: boolean): number {
  if (soft) return sweepShadowWeight(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, bPix);
  return rMax > 1.02 || rMin < 0.45 || rMax - rMin > 0.055 ? 0 : 1;
}

/** Passes of one pixel each: the soft band of a framed matte is one to two output pixels deep. */
const SOFT_EDGE_SHADE_PASSES = 2;
/** Squared distance from the half-coverage outline within which the outline's own pixels are filled. */
const SOFT_EDGE_SHADE_BAND_SQ = 6.25;
/** Pixels outward along one direction that must all be shaded: a real shadow is wider than the edge's mix ring. */
const SOFT_EDGE_SHADE_REACH = 4;

/**
 * A kept shadow is measured from the photo, and the pixels along the matte's outline mix product into
 * the backdrop, so they never read as shade: with the soft edge and any rim coverage lowered to show
 * the new background, a light, torn line where the product meets its shadow. Carry the shade from the
 * outside in across that band, one pixel per pass, never from a pixel the matte covers more.
 */
function carryShadeUnderSoftEdge(darkening: Float32Array, alpha: Float32Array, distSq: Int32Array | Float64Array | Float32Array,
  width: number, height: number, within?: CoverageBox): void {
  // Only pixels with `distSq <= SOFT_EDGE_SHADE_BAND_SQ` change, so `within` (when given) must hold all of them.
  const { x0: wx0, x1: wx1, y0: wy0, y1: wy1 } = within ?? fullBox(width, height);
  for (let pass = 0; pass < SOFT_EDGE_SHADE_PASSES; pass += 1) {
    const before = darkening.slice();
    for (let y = wy0; y <= wy1; y += 1) {
      for (let x = wx0; x <= wx1; x += 1) {
        const i = y * width + x, a = alpha[i]!;
        if (a >= 0.999 || distSq[i]! > SOFT_EDGE_SHADE_BAND_SQ) continue;
        let shade = before[i]!;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx, j = ny * width + nx;
            if (nx < 0 || nx >= width || alpha[j]! > a) continue;
            // Only shade that reaches on outward, not the one- or two-pixel ring where the product's own edge mixes in.
            let reach = before[j]!;
            for (let step = 2; step <= SOFT_EDGE_SHADE_REACH && reach > shade; step += 1) {
              const fx = x + dx * step, fy = y + dy * step;
              reach = fx < 0 || fx >= width || fy < 0 || fy >= height ? 0 : Math.min(reach, before[fy * width + fx]!);
            }
            if (reach > shade) shade = reach;
          }
        }
        darkening[i] = shade;
      }
    }
  }
}

/** How far from the outline, as a share of the product's longer side, a gap in its contact shade is closed. */
const CONTACT_SHADE_SHARE = 0.02;

/**
 * Right at the contact a shadow is too dark, or too full of the product's own colour, to read as shade: left unshaded, that
 * gap shows as a white seam between the product and its shadow. So the kept shade just outside goes on inward to the
 * outline, by as much as the photo itself is dark there: never darker than the shade beside it, and a spot that is light in
 * the photo stays light.
 */
function carryShadeToContact(darkening: Float32Array, seenLuma: Float32Array, alpha: Float32Array, distSq: Int32Array | Float64Array | Float32Array,
  reach: number, width: number, height: number, within: CoverageBox): void {
  const { x0, x1, y0, y1 } = within, band: number[] = [];
  for (let y = Math.max(1, y0); y <= Math.min(height - 2, y1); y += 1) for (let x = Math.max(1, x0); x <= Math.min(width - 2, x1); x += 1) {
    const i = y * width + x;
    if (alpha[i]! < 0.5 && seenLuma[i]! > 0 && distSq[i]! <= reach * reach) band.push(i);
  }
  band.sort((a, b) => distSq[b]! - distSq[a]! || a - b);
  for (const i of band) {
    let sum = 0, count = 0;
    for (let dy = -width; dy <= width; dy += width) for (let j = i + dy - 1; j <= i + dy + 1; j += 1) {
      if (distSq[j]! <= distSq[i]!) continue;
      sum += darkening[j]! * Math.min(1, seenLuma[i]! / Math.max(1, seenLuma[j]!)); count += 1;
    }
    if (count) darkening[i] = Math.max(darkening[i]!, sum / count);
  }
}

function applyShadowToBackground(
  rgba: Uint8Array,
  alpha: Float32Array,
  foreground: Uint8Array,
  darkening: Float32Array,
  background: readonly [number, number, number],
  width: number,
  height: number,
  allowNearBottom = false,
  castDarkening?: Uint8Array,
  within?: CoverageBox, opacity?: Uint8Array,
): Uint8Array {
  const n = width * height;
  const footprint = new Uint8Array(n);
  const bgLin = linearBackground(background);
  const borderFade = Math.max(8, Math.round(Math.min(width, height) * 0.045));
  // `within` (when given) must hold every pixel with darkening or cast darkening above zero.
  const { x0: wx0, x1: wx1, y0: wy0, y1: wy1 } = within ?? fullBox(width, height);

  for (let y = wy0; y <= wy1; y += 1) {
    const topFade = smoothstep(borderFade * 0.6, borderFade * 1.5, y);
    const fadeY = allowNearBottom ? topFade
      : Math.min(topFade, smoothstep(borderFade * 0.6, borderFade * 1.5, height - 1 - y));
    for (let x = wx0; x <= wx1; x += 1) {
      const i = y * width + x;
      const rawDark = darkening[i]!;
      const cast = castDarkening ? Math.max(castDarkening[i * 3]!, castDarkening[i * 3 + 1]!, castDarkening[i * 3 + 2]!) / 255 : 0;
      if (Math.max(rawDark, cast) <= 0 || alpha[i]! >= 0.999) continue;
      const fadeX = Math.min(smoothstep(borderFade * 0.6, borderFade * 1.5, x), smoothstep(borderFade * 0.6, borderFade * 1.5, width - 1 - x));
      const d = rawDark * fadeX * fadeY;
      if (Math.max(d, cast) <= SHADOW_FOOTPRINT_MIN) continue;
      footprint[i] = 1;
      if (opacity) opacity[i] = Math.round(d * 255);
      const a = alpha[i]!, p = i * 4;
      for (let c = 0; c < 3; c += 1) {
        const fgLin = SRGB8_TO_LINEAR[foreground[p + c]!]!;
        const channelDrop = castDarkening?.[i * 3 + c] ?? 0;
        const shadowedBg = bgLin[c]! * (1 - Math.max(d, channelDrop / 255));
        rgba[p + c] = encodeLinear(a * fgLin + (1 - a) * shadowedBg);
      }
    }
  }
  return footprint;
}

/** Darkens the existing floor where it meets the subject, leaving the rest of the source intact. */
export function addSubjectContactShadow(
  width: number, height: number, rgba: Uint8Array, subjectAlpha: Uint8Array, strength: number,
): Uint8Array {
  const darkening = buildRebuiltShadowField(unitCoverage(subjectAlpha), width, height, strength, true);
  const output = rgba.slice();
  for (let i = 0; i < darkening.length; i += 1) {
    const dark = darkening[i]!;
    if (dark <= SHADOW_FOOTPRINT_MIN) continue;
    const offset = i * 4;
    for (let channel = 0; channel < 3; channel += 1) {
      output[offset + channel] = encodeLinear(SRGB8_TO_LINEAR[rgba[offset + channel]!]! * (1 - dark));
    }
  }
  return output;
}

// ── 6. Enclosed Backdrop ────────────────────────────────────────────────────

/**
 * From this coverage the object model is sure of product. Over real gaps it hardly ever is, however narrow (drawn racks with gaps of 6 to
 * 40 px: 0 to 7 % of their pixels); over stone, knit and glaze in the backdrop's colour it always was.
 */
const FOUND_SURE = 250;
/** Share of a patch's surround that must be product, clearly unlike the backdrop, for the patch to be a see-through gap. */
const ENCLOSED_BACKDROP_CONTRAST = 0.75;
/** Share of a patch's surround that may lie outside the outline before it stops counting as enclosed. */
const ENCLOSED_BACKDROP_OPEN = 0.1;
/** A lone blank rectangle smaller than this share of the product may be a plate; a larger one is a gap. */
const PLATE_MAX_SHARE = 0.01;
/** Least thickness of a plate in pixels, and least area over (longest row x longest column): a disc measures 0.79. */
const PLATE_MIN_THICKNESS = 5, PLATE_MIN_FILL = 0.9;
/** Largest share of a plate's outline that may have another opening within the plate's own thickness (a rack has all). */
const PLATE_MAX_NEIGHBOUR = 0.1;
/** Lettering inside a patch: its largest piece against the patch's thickness, in pixels, and its share of the area. */
const PRINT_MIN_PIECE = 0.25, PRINT_MIN_PIECE_PX = 5, PRINT_MIN_AREA = 0.04;
/** Lettering on a card that noise broke into fragments stands at least this much further from the backdrop than the product. */
const PRINT_INK_STEP = 40;
/**
 * A product nearly as pale as the backdrop breaks into bright flecks that look like small gaps. A fleck still has that
 * pale product beside it where a gap's soft edge has ended: this share of the pixels just inside its ring. A few are
 * glints; more than this share of the product means its small gaps cannot be told from itself.
 */
const PALE_FLECK_BESIDE = 0.3, PALE_FLECK_MAX_SHARE = 0.001;
/** Verdicts on a patch of backdrop colour: part of the product, a small gap, a gap to open, a blank plate or an opening with things in it that may be a gap. */
const PATCH_PRODUCT = 0, PATCH_SMALL_GAP = 1, PATCH_GAP = 2, PATCH_UNSURE = 3, GAP_EDGE = 4, PATCH_DOUBT = 5;
/** What `readCard` found of a patch; 0 is not read yet. */
const CARD_READ = 1, CARD_PRINTED = 2;
const isGap = (found: number | undefined) => !!found && found !== PATCH_UNSURE && found !== PATCH_DOUBT;

interface BackdropPatches {
  readonly w: number; readonly h: number; readonly threshold: number; readonly productArea: number; readonly reach: number;
  /** Colour distance from the backdrop; 255 outside the matte. */
  readonly diff: Uint8Array;
  readonly label: Int32Array; readonly dist: Uint8Array;
  /** Every labelled pixel, `tail` of them, and each patch's first one in reading order. */
  readonly queue: Int32Array; readonly tail: number; readonly seeds: readonly number[];
  readonly ring: Uint32Array; readonly open: Uint32Array; readonly product: Uint32Array; readonly size: Uint32Array;
}

/**
 * Decides what each ringed patch is. Colour cannot: a white plate matches a white backdrop as closely as a gap does.
 * Lettering makes it a printed surface, also where noise broke the surface into fragments. A lone blank rectangle stays
 * unsure. Everything else is a gap, dust in it included, except the small ones of a product as pale as the backdrop.
 */
function judgeBackdropPatches(p: BackdropPatches): Uint8Array {
  const { w, h, threshold, productArea, reach, diff, label, dist, queue, tail, seeds, ring, open, product, size } = p;
  const count = size.length, verdict = new Uint8Array(count), ringed = new Uint8Array(count);
  const beside = new Uint32Array(count), pale = new Uint32Array(count), filled = new Uint8Array(count);
  const tone = new Float64Array(count), cards = new Uint8Array(count), inCard = new Uint8Array(w * h);
  const x0 = new Int32Array(count).fill(w), x1 = new Int32Array(count), y0 = new Int32Array(count).fill(h), y1 = new Int32Array(count);
  for (let k = 0; k < tail; k += 1) {
    const i = queue[k]!, l = label[i]!, x = i % w, y = (i - x) / w;
    if (dist[i] === 0) { x0[l] = Math.min(x0[l]!, x); x1[l] = Math.max(x1[l]!, x); y0[l] = Math.min(y0[l]!, y); y1[l] = Math.max(y1[l]!, y); }
    else if (dist[i] === reach && diff[i] !== 255) tone[l] = tone[l]! + diff[i]!;
    else if (dist[i] === reach - 1 && diff[i] !== 255) { beside[l] = beside[l]! + 1; if (diff[i]! <= threshold + 12) pale[l] = pale[l]! + 1; }
  }
  for (let l = 1; l < count; l += 1) {
    const inside = ring[l]! - open[l]!;
    tone[l] = inside ? tone[l]! / inside : 0;
    if (!ring[l] || open[l]! > ring[l]! * ENCLOSED_BACKDROP_OPEN) continue;
    ringed[l] = product[l]! >= ring[l]! * ENCLOSED_BACKDROP_CONTRAST ? 2 : tone[l]! >= threshold + 12 ? 1 : 0;
  }
  let flecks = 0, doubt = false;
  for (let l = 1; l < count; l += 1) {
    if (!ringed[l] || cards[l] === CARD_PRINTED) continue;
    const box = { x0: x0[l]!, x1: x1[l]!, y0: y0[l]!, y1: y1[l]! };
    const thickness = Math.min(box.x1 - box.x0, box.y1 - box.y0) + 1, small = size[l]! < productArea * PLATE_MAX_SHARE;
    if (ringed[l] === 1 && (!small || thickness < PLATE_MIN_THICKNESS)) continue;
    // An earlier patch took this one whole, with what it lies in: maybe the hole of a letter too small to count as lettering. Then no
    // patch that took something in is surely a gap. One already read goes on: its size is among the flecks, which decide other gaps.
    if (small && !cards[l] && label[seeds[l]!] !== l) { doubt = true; continue; }
    if (small && !cards[l] && readCard(p, l, tone[l]!, cards, inCard)) continue;
    const { pixels, largest } = islandsWithin(w, box, i => label[i] === l && dist[i] === 0);
    if (largest >= Math.max(PRINT_MIN_PIECE_PX, thickness * PRINT_MIN_PIECE) && pixels.length >= (size[l]! + pixels.length) * PRINT_MIN_AREA) continue;
    for (const i of pixels) { label[i] = l; dist[i] = 0; filled[l] = 1; }
    verdict[l] = small && thickness >= PLATE_MIN_THICKNESS && loneRectangle(p, l, box, thickness) ? PATCH_UNSURE
      : ringed[l] === 2 ? (small ? PATCH_SMALL_GAP : PATCH_GAP) : PATCH_PRODUCT;
  }
  for (let l = 1; l < count; l += 1) if (cards[l] === CARD_PRINTED) verdict[l] = PATCH_PRODUCT; else if (doubt && filled[l]) verdict[l] = PATCH_DOUBT;
  for (let l = 1; l < count; l += 1) if (verdict[l] === PATCH_SMALL_GAP && pale[l]! >= beside[l]! * PALE_FLECK_BESIDE) flecks += size[l]!;
  if (flecks > productArea * PALE_FLECK_MAX_SHARE) for (let l = 1; l < count; l += 1) if (verdict[l] === PATCH_SMALL_GAP) verdict[l] = PATCH_PRODUCT;
  return verdict;
}

/**
 * Reads a patch together with everything paler than halfway to the product around it: JPEG noise breaks a small card
 * into fragments, and this joins them again. True, and its patches marked, when ink darker than the product lies inside.
 * Every patch it reaches is marked as read, so a noisy surface of thousands of fragments is read once. `inCard` is an
 * all-zero plane lent for the walk and handed back so.
 */
function readCard({ w, h, productArea, diff, label, dist, seeds }: BackdropPatches, l: number, tone: number, cards: Uint8Array, inCard: Uint8Array): boolean {
  const limit = productArea * PLATE_MAX_SHARE, card = [seeds[l]!], box = { x0: w, x1: 0, y0: h, y1: 0 };
  inCard[seeds[l]!] = 1;
  const mark = (verdict: number) => {
    for (const i of card) { inCard[i] = 0; if (label[i] && dist[i] === 0) cards[label[i]!] = Math.max(cards[label[i]!]!, verdict); }
    return verdict === CARD_PRINTED;
  };
  for (let head = 0; head < card.length; head += 1) {
    const i = card[head]!, x = i % w, y = (i - x) / w;
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
    if (card.length > limit) return mark(CARD_READ);
    for (let d = 0; d < COMPASS_DIRS.length; d += 1) {
      const dx = COMPASS_DIRS[d]![0], dy = COMPASS_DIRS[d]![1], j = i + dx + dy * w;
      if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && !inCard[j] && diff[j]! <= tone / 2) { inCard[j] = 1; card.push(j); }
    }
  }
  if (Math.min(box.x1 - box.x0, box.y1 - box.y0) + 1 < 2 * PRINT_MIN_PIECE_PX) return mark(CARD_READ);
  const { pixels, largest } = islandsWithin(w, box, i => inCard[i] === 1);
  let ink = 0;
  for (const i of pixels) if (diff[i]! >= tone + PRINT_INK_STEP) ink += 1;
  return mark(largest < PRINT_MIN_PIECE_PX || ink < (card.length + pixels.length) * PRINT_MIN_AREA ? CARD_READ : CARD_PRINTED);
}

/** Whether a patch fills its rectangle (skewed ones too) and has no other opening within its own thickness. */
function loneRectangle({ w, h, threshold, diff, label, dist }: BackdropPatches, l: number, box: CoverageBox, thickness: number): boolean {
  const columns = new Uint32Array(box.x1 - box.x0 + 1), rows = new Uint32Array(box.y1 - box.y0 + 1);
  const own = (i: number) => label[i] === l && dist[i] === 0;
  let area = 0, sides = 0, near = 0;
  for (let y = box.y0; y <= box.y1; y += 1) for (let x = box.x0; x <= box.x1; x += 1) {
    const i = y * w + x;
    if (!own(i)) continue;
    area += 1; columns[x - box.x0] = columns[x - box.x0]! + 1; rows[y - box.y0] = rows[y - box.y0]! + 1;
    for (let d = 0; d < 4; d += 1) {
      const [dx, dy] = COMPASS_DIRS[d]!;
      if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h && own(i + dx + dy * w)) continue;
      sides += 1;
      for (let k = 2; k <= thickness + 2; k += 1) {
        const nx = x + dx * k, ny = y + dy * k, j = ny * w + nx;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h || diff[j] === 255 || (diff[j]! <= threshold && !own(j))) { near += 1; break; }
      }
    }
  }
  const longest = (line: Uint32Array) => line.reduce((most, value) => Math.max(most, value), 0);
  const across = longest(rows), down = longest(columns);
  return area >= PLATE_MIN_FILL * across * down && area >= PLATE_MIN_THICKNESS * Math.max(across, down) && near <= sides * PLATE_MAX_NEIGHBOUR;
}

/**
 * Finds backdrop seen through a gap the outline closed over: a mug's handle, the loop of a strap. Such a patch
 * matches the measured backdrop closely and is ringed by product that plainly does not. A pale product on a pale
 * backdrop fails the second test (its surround is nearly the backdrop colour too), so its body is never marked.
 * Labels, name plates and other printed patches of the backdrop's colour are not gaps (`judgeBackdropPatches`).
 */
export function findEnclosedBackdrop(input: Parameters<typeof searchEnclosedBackdrop>[0]): Uint8Array | null {
  const found = searchEnclosedBackdrop(input);
  let any = false;
  if (found) for (let i = 0; i < found.length; i += 1) { if (isGap(found[i])) any = true; else found[i] = 0; }
  return any ? found : null;
}

/** The search itself: a gap to open and the soft edge around it, a small gap with its edge, and plates that may be gaps. */
function searchEnclosedBackdrop(input: {
  readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray;
  readonly subjectAlpha: Uint8Array; readonly sweep: StudioSweepField; readonly reach: number;
  /** A box holding every pixel with `subjectAlpha > 0` (found here when absent). */
  readonly subjectBox?: CoverageBox;
  /** The backdrop would show on the new background: a grey knit's stitches are then no gaps (`leaveStitches`). */
  readonly shows?: boolean;
  readonly outlineFound?: boolean;
}): Uint8Array | null {
  const { width, height, rgba, subjectAlpha, sweep, reach } = input;
  // Fast path: a patch is seeded only where the matte is at least 200, so only the subject's box is measured and seeded.
  const box = !frameFastPaths ? fullBox(width, height) : input.subjectBox ?? coverageBounds(subjectAlpha, width, height, 200, 0);
  // Every plane covers the box grown by `reach` (`(y - wy0) * ww + (x - wx0)`): patches lie inside the box and the walk
  // stops `reach` steps out, so it never leaves the grown box, and a step on its edge (a frame edge, or `reach` out)
  // pushes nothing a full-frame plane would have.
  const work = growBox(box, reach, width, height);
  if (work.y0 > work.y1) return null;
  const wx0 = work.x0, wy0 = work.y0, ww = work.x1 - work.x0 + 1, wn = ww * (work.y1 - work.y0 + 1);
  const diff = new Uint8Array(wn).fill(255), label = new Int32Array(wn), dist = new Uint8Array(wn).fill(255);
  const threshold = sweep.sweepThreshold;
  const { gw, grid, x0T, x1T, fxT } = sweep;
  const sxScale = sweep.width / width, syScale = sweep.height / height;
  // The sweep is sampled as `sampleStudioSweepAt` does, with the same products in the same order, but the row's grid
  // rows and weights are read once per row.
  // Fast path: a sweep cell's colour is computed once per sweep row (by the same expression) and reused.
  const cellRow = frameFastPaths ? new Int32Array(sweep.width).fill(-1) : null, cellB = new Float64Array(frameFastPaths ? sweep.width * 3 : 0);
  let productArea = 0;
  if (cellRow) decontamFastPathCalls.enclosedCellCache += 1;
  for (let y = box.y0; y <= box.y1; y += 1) {
    const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * syScale));
    const y0 = sweep.y0T[wy]!, y1 = sweep.y1T[wy]!, fy = sweep.fyT[wy]!, gy = 1 - fy;
    const row = y * width, workRow = (y - wy0) * ww - wx0;
    for (let x = box.x0; x <= box.x1; x += 1) {
      const i = row + x;
      if (subjectAlpha[i]! < 200) continue;
      productArea += 1;
      const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sxScale));
      let d = 0;
      if (cellRow) {
        const k = wx * 3;
        if (cellRow[wx] !== wy) {
          cellRow[wx] = wy;
          const x0 = x0T[wx]!, x1 = x1T[wx]!, fx = fxT[wx]!, gx = 1 - fx;
          const i00 = (y0 * gw + x0) * 3, i01 = (y0 * gw + x1) * 3, i10 = (y1 * gw + x0) * 3, i11 = (y1 * gw + x1) * 3;
          for (let c = 0; c < 3; c += 1) {
            cellB[k + c] = (grid[i00 + c]! * gx + grid[i01 + c]! * fx) * gy + (grid[i10 + c]! * gx + grid[i11 + c]! * fx) * fy;
          }
        }
        const p = i * 4;
        d = Math.max(d, Math.abs(rgba[p]! - cellB[k]!));
        d = Math.max(d, Math.abs(rgba[p + 1]! - cellB[k + 1]!));
        d = Math.max(d, Math.abs(rgba[p + 2]! - cellB[k + 2]!));
      } else {
        const x0 = x0T[wx]!, x1 = x1T[wx]!, fx = fxT[wx]!, gx = 1 - fx;
        const i00 = (y0 * gw + x0) * 3, i01 = (y0 * gw + x1) * 3, i10 = (y1 * gw + x0) * 3, i11 = (y1 * gw + x1) * 3;
        for (let c = 0; c < 3; c += 1) {
          const b = (grid[i00 + c]! * gx + grid[i01 + c]! * fx) * gy + (grid[i10 + c]! * gx + grid[i11 + c]! * fx) * fy;
          d = Math.max(d, Math.abs(rgba[i * 4 + c]! - b));
        }
      }
      diff[workRow + x] = Math.min(254, Math.round(d));
    }
  }
  // Label each close-matching patch, then walk outward `reach` pixels carrying the label, past the soft edge.
  // One Int32 plane holds both the visit queue (from the front) and the flood's stack (from the back): a pixel is on
  // at most one of them, so they never meet. Neighbours go left, right, up, down, the order labels and steps rely on.
  const queue = new Int32Array(wn), seeds = [0];
  let tail = 0, top = wn, labels = 0;
  for (let y = box.y0; y <= box.y1; y += 1) {
    for (let seed = (y - wy0) * ww + box.x0 - wx0, end = seed + box.x1 - box.x0; seed <= end; seed += 1) {
      if (label[seed] || diff[seed]! > threshold) continue;
      labels = label[seed] = seeds.push(seed) - 1;
      queue[--top] = seed;
      while (top < wn) {
        const i = queue[top++]!;
        dist[i] = 0;
        queue[tail++] = i;
        const x = i % ww;
        if (x > 0 && !label[i - 1] && diff[i - 1]! <= threshold) { label[i - 1] = labels; queue[--top] = i - 1; }
        if (x < ww - 1 && !label[i + 1] && diff[i + 1]! <= threshold) { label[i + 1] = labels; queue[--top] = i + 1; }
        if (i >= ww && !label[i - ww] && diff[i - ww]! <= threshold) { label[i - ww] = labels; queue[--top] = i - ww; }
        if (i + ww < wn && !label[i + ww] && diff[i + ww]! <= threshold) { label[i + ww] = labels; queue[--top] = i + ww; }
      }
    }
  }
  if (!labels) return null;
  const ring = new Uint32Array(labels + 1), open = new Uint32Array(labels + 1), product = new Uint32Array(labels + 1), size = new Uint32Array(labels + 1);
  for (let head = 0; head < tail; head += 1) {
    const i = queue[head]!, step = dist[i]!;
    if (step === 0) size[label[i]!]! += 1;
    if (step === reach) {
      ring[label[i]!]! += 1;
      if (diff[i] === 255) open[label[i]!]! += 1;
      else if (diff[i]! > sweep.sweepThreshold + 24) product[label[i]!]! += 1;
      continue;
    }
    const x = i % ww, l = label[i]!, next = step + 1;
    if (x > 0 && dist[i - 1] === 255) { dist[i - 1] = next; label[i - 1] = l; queue[tail++] = i - 1; }
    if (x < ww - 1 && dist[i + 1] === 255) { dist[i + 1] = next; label[i + 1] = l; queue[tail++] = i + 1; }
    if (i >= ww && dist[i - ww] === 255) { dist[i - ww] = next; label[i - ww] = l; queue[tail++] = i - ww; }
    if (i + ww < wn && dist[i + ww] === 255) { dist[i + ww] = next; label[i + ww] = l; queue[tail++] = i + ww; }
  }
  const verdict = judgeBackdropPatches({ w: ww, h: wn / ww, threshold, productArea, reach, diff, label, dist, queue, tail, seeds, ring, open, product, size });
  if (input.shows) leaveStitches(verdict, size, PATCH_SMALL_GAP, PATCH_PRODUCT);
  if (input.outlineFound) {
    const sure = new Int32Array(labels + 1);
    for (let i = 0; i < wn; i += 1) if (dist[i] === 0) sure[label[i]!]! += subjectAlpha[(Math.floor(i / ww) + wy0) * width + i % ww + wx0]! >= FOUND_SURE ? 1 : -1;
    for (let l = 1; l <= labels; l += 1) if (sure[l]! > 0) verdict[l] = PATCH_PRODUCT;
  }
  let enclosed = null as Uint8Array | null;
  for (let i = 0; i < wn; i += 1) {
    const l = label[i]!;
    if (!l || dist[i] === 255 || !verdict[l] || (dist[i] && !isGap(verdict[l]))) continue;
    enclosed ??= new Uint8Array(width * height);
    const x = i % ww;
    enclosed[(i - x) / ww * width + wy0 * width + wx0 + x] = dist[i] && verdict[l] === PATCH_GAP ? GAP_EDGE : verdict[l]!;
  }
  return enclosed;
}

// ── 7. Background Replacement ───────────────────────────────────────────────

/**
 * Replaces the background behind a subject matte at 1:1 resolution with edge decontamination
 * and configurable contact-shadow preservation or synthesis. Shared by Ask and batch stages.
 */
export function replaceSubjectBackground(options: SubjectBackgroundFillOptions): SubjectBackgroundFillResult {
  const { width, height, rgba, subjectAlpha, shadow = 'keep', sweep = null, toneLuts = null } = options;
  const background = options.background ?? WHITE;
  const n = width * height;
  const { foreground, alpha, bodyAltered, backdropAtEdge } = decontaminateSubjectForeground({ width, height, rgba, subjectAlpha, background, sweep, toneLuts,
    refractiveTrimap: options.refractiveTrimap, sourceHasStraightAlpha: options.sourceHasStraightAlpha,
    sourceAlphaCutout: options.sourceAlphaCutout, glassBodyOnlyWhenRecognised: options.glassBodyOnlyWhenRecognised, outlineFound: options.outlineFound });
  const bgLin = linearBackground(background);
  const out = new Uint8Array(n * 4);

  for (let i = 0; i < n; i += 1) {
    const a = alpha[i]!, p = i * 4;
    out[p + 3] = 255;
    if (a === 0) {
      out[p] = background[0]; out[p + 1] = background[1]; out[p + 2] = background[2];
    } else if (a === 1) {
      out[p] = foreground[p]!; out[p + 1] = foreground[p + 1]!; out[p + 2] = foreground[p + 2]!;
    } else {
      out[p] = encodeLinear(a * SRGB8_TO_LINEAR[foreground[p]!]! + (1 - a) * bgLin[0]);
      out[p + 1] = encodeLinear(a * SRGB8_TO_LINEAR[foreground[p + 1]!]! + (1 - a) * bgLin[1]);
      out[p + 2] = encodeLinear(a * SRGB8_TO_LINEAR[foreground[p + 2]!]! + (1 - a) * bgLin[2]);
    }
  }

  let footprint: Uint8Array = new Uint8Array(n);
  let shadowStrokeDetected = false;
  if (shadow === 'rebuild') {
    const darkening = buildRebuiltShadowField(alpha, width, height, options.shadowStrength, options.allowNearBottomShadow === true);
    footprint = applyShadowToBackground(out, alpha, foreground, darkening, background, width, height, options.allowNearBottomShadow);
  } else if (shadow === 'keep' && sweep) {
    const filterStrokes = options.filterStudioShadowStrokes === true;
    const half = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) if (subjectAlpha[i]! >= 128) half[i] = 1;
    const distSq = squaredDistanceLean(half, width, height);
    const bbox = alphaBoundingBox(subjectAlpha, { width, height }, 30);
    const maxReach = bbox ? Math.max(8, Math.round(Math.max(bbox.width, bbox.height) * 0.065)) : 24;
    const darkening = new Float32Array(n);
    const srgbDrop = filterStrokes ? new Float32Array(n) : null;
    const bPix = new Float64Array(3), measured = new Float64Array(3);
    const deadband = Math.max(0.018, (sweep.noiseSigma * 2.0) / 255);
    // Darkening is written only where `d <= maxReach` (maxReach and distSq are integers, so `distSq <= maxReach²`):
    // the fast path walks that reach box only, here and in the shade carry and compositing below.
    const reach = frameFastPaths ? reachBounds(distSq, width, height, maxReach * maxReach) : undefined;
    const { x0: rx0, x1: rx1, y0: ry0, y1: ry1 } = reach ?? fullBox(width, height);
    for (let y = ry0; y <= ry1; y += 1) {
      const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / height));
      for (let x = rx0; x <= rx1; x += 1) {
        const i = y * width + x;
        if (alpha[i]! >= 0.5) continue;
        const d = Math.sqrt(distSq[i]!);
        if (d > maxReach) continue;
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / width));
        const wi = wy * sweep.width + wx;
        if (!filterStrokes && !sweep.sweepShadow[wi]) continue;
        sampleSweepAt(sweep, wx, wy, bPix);
        const p = i * 4;
        measureAgainstSweep(rgba, p, bPix, measured);
        const ratioSum = measured[0]!, rMin = measured[1]!, rMax = measured[2]!;
        if (srgbDrop && rMax <= 1.02 && rMax - rMin <= 0.08) srgbDrop[i] = lumaDropAgainstSweep(rgba, p, bPix);
        // The look runner also keeps shade outside the neutral sweep-shadow region (a tinted floor's deeper hue,
        // bounce light off the product); its stroke filter keeps only shade connected to the product.
        if (!sweep.sweepShadow[wi] && !filterStrokes) continue;
        // Shade keeps only its darkening: a tinted floor's deeper hue is never carried onto the new background.
        const shade = keptShadeWeight(rgba, p, bPix, rMin, rMax, filterStrokes);
        if (shade === 0) continue;
        const rawDrop = Math.max(0, 1 - ratioSum / 3);
        const reachFade = 1 - smoothstep(maxReach * 0.45, maxReach, d);
        const cleanFade = smoothstep(deadband, deadband * 2.8, rawDrop);
        darkening[i] = rawDrop * reachFade * cleanFade * (1 - alpha[i]!) * shade;
      }
    }
    if (srgbDrop) {
      const filtered = filterKeptStudioShadowField({
        darkening,
        srgbDrop,
        alpha,
        distSq,
        maxReach,
        productTop: bbox ? bbox.y : 0,
        productBottom: bbox ? bbox.y + bbox.height : height,
        refractiveTrimap: options.refractiveTrimap,
        width,
        height,
        ...(reach ? { reach } : {}),
      });
      shadowStrokeDetected = filtered.shadowStrokeDetected;
    }
    if (filterStrokes) carryShadeUnderSoftEdge(darkening, alpha, distSq, width, height, reach);
    footprint = applyShadowToBackground(out, alpha, foreground, darkening, background, width, height, false, undefined, reach);
  }
  return {
    width,
    height,
    rgba: out,
    alpha,
    foreground,
    shadowFootprint: footprint,
    ...(shadowStrokeDetected ? { shadowStrokeDetected: true } : {}),
    ...(bodyAltered ? { bodyAltered: true } : {}),
    ...(backdropAtEdge ? { backdropAtEdge } : {}),
  };
}

// ── 8. Framing ──────────────────────────────────────────────────────────────

/**
 * Measures full product extent including thin parts (`alpha >= 0.12`, such as laces, straps and glass rims)
 * so centring and scaling at `targetFill` never clips fine extremities.
 */
export function wholeProductBounds(subjectAlpha: Uint8Array, size: Size): Rect | null {
  const { width, height } = size;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (subjectAlpha[row + x]! >= 31) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Centres and scales the whole decontaminated product onto `targetSize` at `targetFill` (default 85%)
 * in linear light over `background`, preserving or rebuilding soft contact shadow without cropping.
 */
export function frameSubjectOnBackground(input: FramedSubjectInput, includeResampledSource: false): Omit<FramedSubjectResult, 'resampledSource'>;
export function frameSubjectOnBackground(input: FramedSubjectInput): FramedSubjectResult;
export function frameSubjectOnBackground(input: FramedSubjectInput, includeResampledSource = true): Omit<FramedSubjectResult, 'resampledSource'> & Partial<Pick<FramedSubjectResult, 'resampledSource'>> {
  const { width: sw, height: sh, rgba, subjectAlpha, targetSize, shadow = 'keep', sweep = null } = input;
  const background = input.background ?? WHITE;
  const targetFill = input.targetFill ?? 0.85;
  const sourceSize = { width: sw, height: sh };
  const sourceBbox = wholeProductBounds(subjectAlpha, sourceSize);
  if (!sourceBbox) throw new Error('empty-matte: the cutout found no product pixels');

  const transform = input.transform ?? planLayout(
    sourceBbox,
    sourceSize,
    { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: targetFill }, exportCanvas: targetSize },
    { mode: 'centre', canvas: targetSize, targetFill },
  );

  const { foreground: sourceFg, alpha: sourceAlpha, glassModified, ...findings } = decontaminateSubjectForeground({
    width: sw, height: sh, rgba, subjectAlpha, background, sweep, toneLuts: input.toneLuts ?? null,
    sourceHasStraightAlpha: input.sourceHasStraightAlpha,
    sourceAlphaCutout: input.sourceAlphaCutout,
    refractiveTrimap: input.refractiveTrimap,
    preserveOpaqueInterior: input.preserveFramingDetail,
    glassBodyOnlyWhenRecognised: input.glassBodyOnlyWhenRecognised,
    outlineFound: input.outlineFound,
  });

  const { width: dw, height: dh } = targetSize;
  const dn = dw * dh;
  const outRgba = new Uint8Array(dn * 4);
  fillOpaqueBackground(outRgba, background);
  const outAlpha = new Float32Array(dn);
  // Both planes start as the opaque backdrop.
  const outFg = outRgba.slice();
  // The threshold planes are filled as the resample writes each covered pixel: `hasFg` for the edge colour fill and
  // `half` for the kept shadow's distance field. Both read the stored Float32 alpha, as the separate passes did.
  const keepShadow = shadow === 'keep' && !!(sweep || input.castShadow);
  const hasFg = new Uint8Array(dn);
  const half = keepShadow ? new Uint8Array(dn) : null;

  const bgLin = linearBackground(background);
  const xw = resampleAxisWeights(dw, sw, transform.scale, transform.translateX, input.preserveFramingDetail);
  const yw = resampleAxisWeights(dh, sh, transform.scale, transform.translateY, input.preserveFramingDetail);

  if (xw.hi >= 0 && yw.hi >= 0) {
    const columns = xw.hi - xw.lo + 1, xLo = xw.lo, yLo = yw.lo;
    const xWeights = xw.weights, xOffset = xw.offset, xStart = xw.start, xCount = xw.count;
    const yWeights = yw.weights, yOffset = yw.offset, yStart = yw.start, yCount = yw.count;
    const rowColour = new Float64Array(columns * 3), rowAlpha = new Float64Array(columns);
    // First and last column (from `xLo`) of each source row that holds a covered pixel. Columns outside that span add
    // nothing (the loop below skips `a === 0`), so they are not visited.
    const sourceRows = yw.hi - yLo + 1;
    const spanFirst = new Int32Array(sourceRows), spanLast = new Int32Array(sourceRows);
    for (let r = 0; r < sourceRows; r += 1) {
      const rowBase = (yLo + r) * sw + xLo;
      let first = 0, last = columns - 1;
      while (first < columns && sourceAlpha[rowBase + first]! === 0) first += 1;
      while (last > first && sourceAlpha[rowBase + last]! === 0) last -= 1;
      spanFirst[r] = first; spanLast[r] = first < columns ? last : -1;
    }
    // Columns the last row accumulation wrote; only those are cleared, the rest are still zero.
    let touchedLo = 0, touchedHi = columns - 1;
    for (let dy = 0; dy < dh; dy += 1) {
      const ny = yCount[dy]!;
      if (ny === 0) continue;
      if (touchedHi >= touchedLo) {
        rowColour.fill(0, touchedLo * 3, (touchedHi + 1) * 3);
        rowAlpha.fill(0, touchedLo, touchedHi + 1);
      }
      touchedLo = columns; touchedHi = -1;
      const yBase = yOffset[dy]!, y0 = yStart[dy]!;
      for (let k = 0; k < ny; k += 1) {
        const wy = yWeights[yBase + k]!, sy = y0 + k;
        const first = spanFirst[sy - yLo]!, last = spanLast[sy - yLo]!;
        if (last < first) continue;
        if (first < touchedLo) touchedLo = first;
        if (last > touchedHi) touchedHi = last;
        const rowBase = sy * sw + xLo;
        for (let c = first; c <= last; c += 1) {
          const si = rowBase + c, a = sourceAlpha[si]!;
          if (a === 0) continue;
          const wa = wy * a, p = si * 4;
          rowAlpha[c]! += wa;
          rowColour[c * 3]! += wa * SRGB8_TO_LINEAR[sourceFg[p]!]!;
          rowColour[c * 3 + 1]! += wa * SRGB8_TO_LINEAR[sourceFg[p + 1]!]!;
          rowColour[c * 3 + 2]! += wa * SRGB8_TO_LINEAR[sourceFg[p + 2]!]!;
        }
      }
      // No covered source pixel under this output row: every sum below is zero and no pixel is written.
      if (touchedHi < touchedLo) continue;
      const outRow = dy * dw;
      for (let dx = 0; dx < dw; dx += 1) {
        const nx = xCount[dx]!;
        if (nx === 0) continue;
        const c0 = xStart[dx]! - xLo;
        if (c0 > touchedHi || c0 + nx - 1 < touchedLo) continue;
        const xBase = xOffset[dx]!;
        let rawA = 0, r = 0, g = 0, b = 0;
        for (let k = 0; k < nx; k += 1) {
          const wx = xWeights[xBase + k]!, c = c0 + k;
          rawA += wx * rowAlpha[c]!;
          r += wx * rowColour[c * 3]!;
          g += wx * rowColour[c * 3 + 1]!;
          b += wx * rowColour[c * 3 + 2]!;
        }
        const a = rawA < ALPHA_SNAP ? 0 : rawA > 1 - ALPHA_SNAP ? 1 : rawA;
        if (a === 0) continue;
        const di = outRow + dx, p = di * 4;
        outAlpha[di] = a;
        const stored = outAlpha[di]!;
        if (stored >= 0.5) hasFg[di] = 1;
        if (half && stored >= 0.25) half[di] = 1;
        if (a === 1 && frameFastPaths) {
          // Opaque: `r + (1 - 1) * bg` is `r` and `min(1, r / 1)` encodes as `r` does, so both planes take one code.
          outRgba[p] = outFg[p] = encodeLinear(r);
          outRgba[p + 1] = outFg[p + 1] = encodeLinear(g);
          outRgba[p + 2] = outFg[p + 2] = encodeLinear(b);
          continue;
        }
        outRgba[p] = encodeLinear(r + (1 - a) * bgLin[0]);
        outRgba[p + 1] = encodeLinear(g + (1 - a) * bgLin[1]);
        outRgba[p + 2] = encodeLinear(b + (1 - a) * bgLin[2]);
        outFg[p] = encodeLinear(Math.min(1, r / a));
        outFg[p + 1] = encodeLinear(Math.min(1, g / a));
        outFg[p + 2] = encodeLinear(Math.min(1, b / a));
      }
    }
  }

  // Fill nearest core foreground colour outside `a > 0` so edge-shadow blending never mixes background twice.
  // Fast path: the fill runs on the foreground box grown by its reach (`nearestSiteInBox`); pixels outside get no site.
  const boxedFill = frameFastPaths ? nearestSiteInBox(hasFg, dw, dh, FRAME_FILL_STEPS) : null;
  if (boxedFill) frameBoxCalls.fillBoxed += 1; else frameBoxCalls.fillFull += 1;
  const { nearest, box: fillBox } = boxedFill ?? { nearest: nearestSiteIndex(hasFg, dw, dh, FRAME_FILL_STEPS), box: fullBox(dw, dh) };
  const { x0: fx0, y0: fy0 } = fillBox, fw = fillBox.x1 - fx0 + 1;
  for (let y = fy0; y <= fillBox.y1; y += 1) {
    for (let x = fx0; x <= fillBox.x1; x += 1) {
      const i = y * dw + x, site = nearest[(y - fy0) * fw + x - fx0]!;
      if (outAlpha[i]! > 0 && outAlpha[i]! < 0.2 && site >= 0) {
        const sx = site % fw, q = (((site - sx) / fw + fy0) * dw + sx + fx0) * 4, p = i * 4;
        outFg[p] = outFg[q]!; outFg[p + 1] = outFg[q + 1]!; outFg[p + 2] = outFg[q + 2]!;
      }
    }
  }

  let shadowFootprint: Uint8Array = new Uint8Array(dn);
  let shadowStrokeDetected = false, shadowLeftOut = false, keptShadowAlpha: Uint8Array | undefined;
  if (shadow === 'rebuild') {
    const darkening = buildRebuiltShadowField(outAlpha, dw, dh, input.shadowStrength, input.allowNearBottomShadow === true);
    shadowFootprint = applyShadowToBackground(outRgba, outAlpha, outFg, darkening, background, dw, dh, input.allowNearBottomShadow);
  } else if (half) {
    const filterStrokes = !!sweep && input.filterStudioShadowStrokes === true;
    const placedLongest = Math.max(
      transform.placedBox.right - transform.placedBox.left,
      transform.placedBox.bottom - transform.placedBox.top,
    );
    const maxReach = Math.max(8, Math.round(placedLongest * 0.065));
    const cast = input.castShadow;
    // Fast path without a cast shadow (it reads distances past maxReach): every reader below compares distSq with
    // maxReach² or less, so the transform runs on the `half` box grown by maxReach (`squaredDistanceInBox`).
    const boxedDist = frameFastPaths && !cast ? squaredDistanceInGrownBox(half, dw, dh, maxReach) : null;
    if (boxedDist) frameBoxCalls.distanceBoxed += 1; else frameBoxCalls.distanceFull += 1;
    const distSq = boxedDist ? boxedDist.distSq : squaredDistanceLean(half, dw, dh);
    const darkening = new Float32Array(dn);
    const castDarkening = cast ? new Uint8Array(dn * 3) : null;
    const srgbDrop = filterStrokes ? new Float32Array(dn) : null;
    const seenLuma = filterStrokes ? new Float32Array(dn) : null;
    const bPix = new Float64Array(3), measured = new Float64Array(3);
    const deadband = Math.max(0.018, ((sweep?.noiseSigma ?? 0) * 2.0) / 255);
    if (cast) bPix.set(cast.backdrop);
    const alphaCut = cast ? 0.999 : 0.5;

    // The source column under each output column, and the sweep-model and cast-matte columns under that, are the same
    // on every row: work them out once.
    const sourceColumn = new Int32Array(dw), sweepColumn = new Int32Array(dw), castColumn = new Int32Array(dw);
    for (let dx = 0; dx < dw; dx += 1) {
      const sx = Math.round((dx + 0.5 - transform.translateX) / transform.scale - 0.5);
      sourceColumn[dx] = sx;
      if (sx < 0 || sx >= sw) continue;
      if (sweep) sweepColumn[dx] = Math.min(sweep.width - 1, Math.floor((sx + 0.5) * sweep.width / sw));
      if (cast) castColumn[dx] = Math.floor((sx + 0.5) * cast.width / sw);
    }
    const sweepShadowCells = sweep ? sweep.sweepShadow : null, sweepWidth = sweep ? sweep.width : 0;
    // Without a cast shadow, darkening and srgbDrop are written only where `d <= maxReach` (integers, so
    // `distSq <= maxReach²`): the fast path walks that reach box only, here and in the shade carry and compositing below.
    // The grown box holds every such pixel, so only it is scanned.
    const reach = frameFastPaths && !cast ? reachBounds(distSq, dw, dh, maxReach * maxReach, boxedDist?.box) : undefined;
    const { x0: rx0, x1: rx1, y0: ry0, y1: ry1 } = reach ?? fullBox(dw, dh);

    for (let dy = ry0; dy <= ry1; dy += 1) {
      const sy = Math.round((dy + 0.5 - transform.translateY) / transform.scale - 0.5);
      if (sy < 0 || sy >= sh) continue;
      // A glass wall can carry sweep tint right up to the foot. Ease in the grounded
      // shadow there so its upper edge cannot create a straight line across the sweep.
      const grounding = input.refractiveTrimap
        ? smoothstep(0.92, 1, (sy - sourceBbox.y) / sourceBbox.height) : 1;
      if (grounding === 0) continue;
      const wy = sweep ? Math.min(sweep.height - 1, Math.floor((sy + 0.5) * sweep.height / sh)) : 0;
      const sweepRow = wy * sweepWidth;
      const castRow = cast ? Math.floor((sy + 0.5) * cast.height / sh) * cast.width : 0;
      const sourceRow = sy * sw, outRow = dy * dw;
      for (let dx = rx0; dx <= rx1; dx += 1) {
        const di = outRow + dx;
        if (outAlpha[di]! >= alphaCut) continue;
        const d = Math.sqrt(distSq[di]!);
        if (d > maxReach && !cast) continue;
        const sx = sourceColumn[dx]!;
        if (sx < 0 || sx >= sw) continue;
        const wx = sweepColumn[dx]!;
        const isSweepShadow = sweepShadowCells?.[sweepRow + wx];
        const castCoverage = cast ? cast.alpha[castRow + castColumn[dx]!]! / 255 : 0;
        if (d > maxReach && !castCoverage) continue;
        if (!filterStrokes && !isSweepShadow && !castCoverage) continue;
        if (sweep) sampleSweepAt(sweep, wx, wy, bPix);
        const sp = (sourceRow + sx) * 4;
        measureAgainstSweep(rgba, sp, bPix, measured);
        const ratioSum = measured[0]!, rMin = measured[1]!, rMax = measured[2]!;
        if (srgbDrop && seenLuma) {
          const drop = lumaDropAgainstSweep(rgba, sp, bPix);
          seenLuma[di] = drop;
          if (rMax <= 1.02 && rMax - rMin <= 0.08) srgbDrop[di] = drop;
        }
        const rawDrop = Math.max(0, 1 - ratioSum / 3);
        const cleanFade = smoothstep(deadband, deadband * 2.8, rawDrop);
        if (castDarkening && castCoverage) {
          for (let c = 0; c < 3; c += 1) {
            const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
            const transmission = SRGB8_TO_LINEAR[rgba[sp + c]!]! / Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
            castDarkening[di * 3 + c] = Math.round(255 * Math.max(0, 1 - transmission) * cleanFade * castCoverage);
          }
        }
        if (outAlpha[di]! >= 0.5 || (!isSweepShadow && !filterStrokes)) continue;
        const shade = keptShadeWeight(rgba, sp, bPix, rMin, rMax, filterStrokes);
        if (shade === 0) continue;
        const reachFade = 1 - smoothstep(maxReach * 0.45, maxReach, d);
        darkening[di] = rawDrop * reachFade * cleanFade * grounding * (1 - outAlpha[di]!) * shade;
      }
    }
    if (srgbDrop) {
      const filter = (drop: Float32Array) => filterKeptStudioShadowField({
        darkening,
        srgbDrop: drop,
        alpha: outAlpha,
        distSq,
        maxReach,
        productTop: transform.placedBox.top,
        productBottom: transform.placedBox.bottom,
        refractiveTrimap: input.refractiveTrimap,
        width: dw,
        height: dh,
        ...(reach ? { reach } : {}),
      }).shadowStrokeDetected;
      shadowStrokeDetected = filter(srgbDrop);
      if (sweep && !cast && keptShadowIsTorn(input, sweep, frameRenderHelpersForTest)) {
        shadowLeftOut = true;
        // Tinted shade read as no shade above, so the rims of its patches look like pen strokes, and so does paper grain
        // in deep shade. Read all of the shade, grain evened out, before holding the photo for text: only lettering is left.
        if (shadowStrokeDetected) shadowStrokeDetected = filter(evenedLuma(seenLuma!, outAlpha, dw, dh, reach ?? fullBox(dw, dh)));
        darkening.fill(0);
      }
    } else if (sweep && !cast && input.leaveOutTornShadow && keptShadowIsTorn(input, sweep, frameRenderHelpersForTest, true)) {
      shadowLeftOut = true;
      darkening.fill(0);
    }
    if (seenLuma && !cast && !shadowLeftOut && !input.refractiveTrimap) {
      carryShadeToContact(darkening, seenLuma, outAlpha, distSq, Math.max(3, Math.round(placedLongest * CONTACT_SHADE_SHARE)), dw, dh, reach ?? fullBox(dw, dh));
    }
    if (filterStrokes) carryShadeUnderSoftEdge(darkening, outAlpha, distSq, dw, dh, reach);
    if (!cast) keptShadowAlpha = new Uint8Array(dn);
    shadowFootprint = applyShadowToBackground(outRgba, outAlpha, outFg, darkening, background, dw, dh, false,
      castDarkening ?? undefined, reach, keptShadowAlpha);
  }

  const result = {
    width: dw,
    height: dh,
    rgba: outRgba,
    alpha: outAlpha,
    shadowFootprint, ...(keptShadowAlpha ? { keptShadowAlpha } : {}),
    ...(shadowStrokeDetected ? { shadowStrokeDetected: true } : {}),
    ...(shadowLeftOut ? { shadowLeftOut: true } : {}),
    ...findings,
    transform,
    sourceBbox,
  };
  if (!includeResampledSource) return result;

  let sourceForResample = rgba;
  if (input.toneLuts || glassModified) {
    const [lutR, lutG, lutB] = input.toneLuts ?? [null, null, null];
    const toned = rgba.slice();
    for (let i = 0; i < sw * sh; i += 1) {
      const p = i * 4;
      if (glassModified && glassModified[i]) {
        toned[p] = sourceFg[p]!;
        toned[p + 1] = sourceFg[p + 1]!;
        toned[p + 2] = sourceFg[p + 2]!;
      } else if (lutR && lutG && lutB) {
        toned[p] = lutR[toned[p]!]!;
        toned[p + 1] = lutG[toned[p + 1]!]!;
        toned[p + 2] = lutB[toned[p + 2]!]!;
      }
    }
    sourceForResample = toned;
  }
  const resampledSource = resampleSourceOpaque({ width: sw, height: sh, data: sourceForResample }, transform, 'tent');
  return { ...result, resampledSource };
}

// ── 9. Test Hooks ───────────────────────────────────────────────────────────

/** The private helpers the frame render calls, for `keptShadowIsTorn` and so a test can hold a reference copy of the render itself. */
export const frameRenderHelpersForTest = {
  applyShadowToBackground, carryShadeUnderSoftEdge, filterKeptStudioShadowField, keptShadeWeight, lumaDropAgainstSweep,
  findBackdropFlecks, judgeBackdropPatches, measureAgainstSweep, openGaps, sampleSweepAt, squaredDistanceLean, decontamFastPathCalls, coverageBounds, nearOutsideWithin,
  frameBoxCalls, nearestSiteInBox, squaredDistanceInBox, squaredDistanceInGrownBox, reachBounds,
} as const;
