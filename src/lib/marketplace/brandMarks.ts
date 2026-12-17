import { encodeLinear, SRGB8_TO_LINEAR } from './color';
import { cutoutBorderStatistics } from './cutoutDetails';
import { dilate, erode, labelComponents, squaredDistanceTransform, type MaskComponent } from './morphology';
import { estimateStudioSweepField, sampleStudioSweepAt } from './plainBackgroundCutout';

/**
 * Brand marks learned from a set of catalogue photos, with no model and no network.
 *
 * A mark is only ever a small graphic that several DIFFERENT products share at the same corner of the frame. A
 * set of photos votes: a candidate seen on fewer than `minimumWitnesses` distinct products (near-identical photos
 * count once) is never a mark, so lettering on one product ("234", "JOE", a hardware plate) cannot become one.
 * Candidates must also be detached from everything that enters the corner window from inside the frame, so a
 * product leg or a wide product reaching the corner never seeds a template.
 *
 * Overlay text (a stamp or caption laid over a product) is reported separately and is advice only: the caller
 * decides what a finding means. Nothing here edits pixels.
 *
 * On-device scope and limits: the finder handles shared corner logos learned from the input set, repeated
 * frame-relative overlays across at least three different product silhouettes, crimson horizontal overlay text,
 * clipped captions at the frame edge, and detached fragments in the rendered result. It does not detect one-off
 * promo text in arbitrary colours or angles, grey captions that touch the product or its shadow, or very pale
 * near-white detached objects (such as RGB 245 on white) outside an approved mark; two touching items also read
 * as one product in `consolidateSubjectMatte`. The review step is the check for those, and an engine-written
 * capability is the planned route.
 */

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Contracts and Rules                         — Public raster, template, finding types and shared detection rules.
//   2. Corner Windows and Patch Comparison         — Corner backdrop sampling, canonical patch agreement, and detached candidates.
//   3. Repeated Frame Overlays                     — Frame-relative repeated overlay learning across distinct product silhouettes.
//   4. Streaming Learner and Corner Lookup         — Order-independent streaming corner mark clustering and single-photo matching.
//   5. Template Verification and Mask Derivation   — Source-pixel template verification, ink derivation, and product protection.
//   6. Single-Photo Text, Edge and Fragment Checks — Overlay text, detached margin-text leave-out, frame-edge captions, and rendered detached fragment checks.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Contracts and Rules ───────────────────────────────────────────────────

export type BrandMarkCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface BrandMarkRaster {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface BrandMarkBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface BrandMarkScaleAnchor {
  readonly widthFraction: number;
  readonly heightFraction: number;
  readonly insetXFraction: number;
  readonly insetYFraction: number;
  readonly count: number;
}

/** One learned mark. The patch is the mark resampled to a fixed grid, so one template covers every photo size. */
export interface BrandMarkTemplate {
  readonly id: string;
  readonly corner: BrandMarkCorner;
  /** Distinct products that carry the mark; never below the set's `minimumWitnesses`. */
  readonly witnesses: number;
  /** Photos that carry it, near-duplicates included. */
  readonly members: number;
  /** `BRAND_MARK_PATCH.width × BRAND_MARK_PATCH.height` sRGB pixels; alpha is how far each differs from the backdrop. */
  readonly patchRgba: Uint8Array;
  readonly patchInk: Uint8Array;
  readonly scaleAnchors: readonly BrandMarkScaleAnchor[];
  /** The largest original crop of the mark, for showing it to a person. Opaque sRGB. */
  readonly sample: BrandMarkRaster;
}

export type RepeatedOverlaySpace = 'frame';

/**
 * One colour- and angle-agnostic overlay learned because identical stroke shape repeats at the same canonical
 * position relative to the frame across at least `minimumWitnesses` different product silhouettes, with constant
 * ink colour while the product colours under it vary or partly outside the product's silhouette.
 * Matching photos are sent to Need a check as overlay text and are never erased.
 */
export interface RepeatedOverlayTemplate {
  readonly id: string;
  readonly space: RepeatedOverlaySpace;
  readonly witnesses: number;
  readonly members: number;
  readonly boxFraction: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly patchWidth: number;
  readonly patchHeight: number;
  /** `patchWidth × patchHeight` median sRGB pixels; alpha is 255 on repeating stroke cells, 0 elsewhere. */
  readonly patchRgba: Uint8Array;
  /** `patchWidth × patchHeight`, 255 on repeating stroke cells, 0 elsewhere. */
  readonly patchMask: Uint8Array;
}

export interface BrandMarkSet {
  readonly templates: readonly BrandMarkTemplate[];
  /** Repeated non-corner overlays learned across genuinely different products; sent to Need a check, never erased. */
  readonly overlayTemplates?: readonly RepeatedOverlayTemplate[];
  /** How many photos the set was learned from. */
  readonly photos: number;
  /** Distinct products seen across those photos (near-identical shots count once). */
  readonly distinctPhotos?: number;
  /** Photos that could not be read or decoded during learning; counted explicitly instead of silently skipped. */
  readonly unreadablePhotos?: number;
}

export interface BrandMarkFinding {
  readonly template: string;
  readonly corner: BrandMarkCorner;
  /** Matched template placement before 2-px antialias fringe growth; re-verified against `templatePatchRgba` at run time. */
  readonly templateBox: BrandMarkBox;
  readonly templatePatchRgba: Uint8Array;
  readonly templatePatchInk: Uint8Array;
  /** Bounding box of `ink` in source pixels. */
  readonly box: BrandMarkBox;
  /** `box.width × box.height`, 255 on pixels explained by the template plus a 2-px antialias fringe, 0 elsewhere. */
  readonly ink: Uint8Array;
  /** Plain backdrop around the mark, with no touching product and no unexplained ink inside `templateBox`. */
  readonly onPlainBackground: boolean;
  /** Something other than backdrop comes within one pixel of the mark: it is reported, never masked. */
  readonly touchesProduct: boolean;
  /** Non-background ink remains inside `templateBox` outside the template's strokes and 2-px fringe. */
  readonly hasUnexplainedInk: boolean;
  /** Pixels between the mark and the nearest non-backdrop pixel within 32 px; 999 when none is that close. */
  readonly gapToProduct: number;
  /** 0.5 at the weakest accepted match, 1 at a perfect one. */
  readonly confidence: number;
  readonly backgroundRgb: readonly [number, number, number];
}

export type OverlayTextKind =
  | 'diagonal-stamp'
  | 'cross-boundary-text'
  | 'in-bounds-coloured-text'
  | 'outlined-caption'
  | 'margin-text'
  | 'repeated-overlay';

/** Advice only. `high` means the measured false-positive rate on the owner's photos and ten camera photos was zero. */
export interface OverlayTextFinding {
  readonly confidence: 'high' | 'low';
  readonly kinds: readonly OverlayTextKind[];
  readonly boxes: readonly BrandMarkBox[];
}

export const BRAND_MARK_PATCH = Object.freeze({ width: 96, height: 32 });

/**
 * Thresholds measured on the owner's 122 catalogue photos (two mark designs at five sizes) and ten camera photos:
 * 107 of 109 marks found, no false positives. Changing one changes what counts as a mark.
 */
export const BRAND_MARK_RULES = Object.freeze({
  minimumWitnesses: 3,
  /** Corner window searched, as a share of the frame. */
  cornerWidth: 0.34, cornerHeight: 0.16,
  /** Ink is a pixel at least this far (0..255, any channel) from the corner's backdrop. */
  inkDistance: 20,
  /** A mark's own size and inset, as shares of the frame. */
  minimumWidth: 0.06, maximumWidth: 0.33, minimumHeight: 0.02, maximumHeight: 0.14, maximumInset: 0.08,
  /** Same-template agreement while learning, and the stricter one for a single photo. */
  learnCorrelation: 0.78, learnDifference: 32, matchCorrelation: 0.82, matchDifference: 28,
  /** Mean absolute difference of two 16 × 16 centre thumbnails below which two photos show the same product. */
  duplicateDifference: 3.5,
  /** Share of the inward probe and of the frame border that must be backdrop for the mark to be on plain ground. */
  plainRing: 0.65, plainFrame: 0.55,
  /** A gap to other ink at or below this many pixels (adjacent or overlapping, with no background pixel between) counts as touching. */
  touchingGap: 1,
  /**
   * Maximum per-axis document-pixel offset searched when verifying a learned logo template on a full-size source.
   * A template learned at 768 px cannot locate itself more precisely than ±1 px at full size; shifts of 2 px or more stay held.
   */
  alignmentSearchRadiusPx: 1,
  /** Minimum fraction of the learned template's ink cells whose own ink must be present at a verified offset. */
  minExpectedInkCoverage: 0.95,
  /** Minimum fraction of the learned template's high-contrast stroke cells whose stroke must be present at a verified offset. */
  minExpectedStrongInkCoverage: 0.97,
  /** Maximum contiguous missing high-contrast stroke cells (in 96 × 32 template space) allowed before refusing a re-lettered badge. */
  maxMissingStrongInkComponentCells: 12,
});

// ── 2. Corner Windows and Patch Comparison ───────────────────────────────────

const PW = BRAND_MARK_PATCH.width, PH = BRAND_MARK_PATCH.height;
const CORNERS: readonly BrandMarkCorner[] = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
const right = (corner: BrandMarkCorner) => corner.endsWith('right');
const bottom = (corner: BrandMarkCorner) => corner.startsWith('bottom');
const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[sorted.length >> 1]! : 0;
};
const channelDistance = (rgba: Uint8Array, p: number, rgb: readonly number[]) =>
  Math.max(Math.abs(rgba[p]! - rgb[0]!), Math.abs(rgba[p + 1]! - rgb[1]!), Math.abs(rgba[p + 2]! - rgb[2]!));
const luminance = (rgba: Uint8Array, p: number) => 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;

function cornerWindow(width: number, height: number, corner: BrandMarkCorner): BrandMarkBox {
  const w = Math.max(24, Math.round(width * BRAND_MARK_RULES.cornerWidth)), h = Math.max(16, Math.round(height * BRAND_MARK_RULES.cornerHeight));
  return { x: right(corner) ? width - w : 0, y: bottom(corner) ? height - h : 0, width: w, height: h };
}

/** A coarse thumbnail of the photo's centre, where the product is, to count near-identical photos once. */
function centreFingerprint(image: BrandMarkRaster): Uint8Array {
  const out = new Uint8Array(16 * 16 * 3);
  const x0 = Math.floor(image.width * 0.15), x1 = Math.ceil(image.width * 0.85);
  const y0 = Math.floor(image.height * 0.15), y1 = Math.ceil(image.height * 0.78);
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
  for (let gy = 0; gy < 16; gy++) {
    const sy0 = y0 + Math.floor(gy * bh / 16), sy1 = Math.max(sy0 + 1, y0 + Math.floor((gy + 1) * bh / 16));
    for (let gx = 0; gx < 16; gx++) {
      const sx0 = x0 + Math.floor(gx * bw / 16), sx1 = Math.max(sx0 + 1, x0 + Math.floor((gx + 1) * bw / 16));
      let r = 0, g = 0, b = 0, n = 0;
      const stepY = Math.max(1, Math.floor((sy1 - sy0) / 4)), stepX = Math.max(1, Math.floor((sx1 - sx0) / 4));
      for (let y = sy0; y < sy1; y += stepY) for (let x = sx0; x < sx1; x += stepX) {
        const p = (y * image.width + x) * 4;
        r += image.rgba[p]!; g += image.rgba[p + 1]!; b += image.rgba[p + 2]!; n++;
      }
      const o = (gy * 16 + gx) * 3;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

function sameProduct(a: Uint8Array, b: Uint8Array): boolean {
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference += Math.abs(a[i]! - b[i]!);
  return difference / a.length < BRAND_MARK_RULES.duplicateDifference;
}

/**
 * A pixel is the backdrop seen under smooth lighting falloff when it equals the backdrop colour times one brightness
 * factor: falloff darkens all three channels together, while a different surface changes their balance.
 */
function matchesBackdropUnderFalloff(r: number, g: number, b: number, backdrop: readonly number[]): boolean {
  const k = (r + g + b) / Math.max(1, backdrop[0]! + backdrop[1]! + backdrop[2]!);
  if (k < 0.8 || k > 1.1) return false;
  return Math.max(Math.abs(r - k * backdrop[0]!), Math.abs(g - k * backdrop[1]!), Math.abs(b - k * backdrop[2]!)) <= 8;
}

/** Share of a pixel run that is smooth: within 6 of its running mean on every channel, so falloff passes and texture does not. */
function smoothRunShare(run: readonly number[]): number {
  const n = run.length / 3;
  if (n < 3) return 0;
  const win = Math.max(2, Math.min(16, Math.round(n / 24)));
  let smooth = 0;
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - win), hi = Math.min(n - 1, i + win);
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let j = lo; j <= hi; j++) sum += run[j * 3 + c]!;
      worst = Math.max(worst, Math.abs(run[i * 3 + c]! - sum / (hi - lo + 1)));
    }
    if (worst <= 6) smooth++;
  }
  return smooth / n;
}

interface MeasuredFrameBackdrop { readonly rgb: readonly [number, number, number]; readonly uniform: boolean }
const measuredFrameBackdrops = new WeakMap<Uint8Array, MeasuredFrameBackdrop>();

/**
 * The photo's backdrop measured along its whole one-pixel frame border: the border's median colour, and whether at
 * least 72% of the border is that one colour under smooth lighting falloff (a product or shadow may touch the rest).
 * Tinted studio paper (beige, light grey) measures uniform; wood, rooms and pasted cards do not.
 */
function measuredFrameBackdrop(image: BrandMarkRaster): MeasuredFrameBackdrop {
  const cached = measuredFrameBackdrops.get(image.rgba);
  if (cached) return cached;
  const { width, height, rgba } = image;
  const ring: number[] = [];
  for (let x = 0; x < width; x++) ring.push(x);
  for (let y = 1; y < height - 1; y++) ring.push(y * width + width - 1);
  for (let x = width - 1; x >= 0; x--) ring.push((height - 1) * width + x);
  for (let y = height - 2; y >= 1; y--) ring.push(y * width);
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let opaque = true;
  for (const i of ring) {
    if (rgba[i * 4 + 3]! < 240) { opaque = false; break; }
    for (let c = 0; c < 3; c++) hist[c]![rgba[i * 4 + c]!]!++;
  }
  const rgb = hist.map(h => {
    let sum = 0;
    for (let v = 0; v < 256; v++) { sum += h[v]!; if (sum * 2 >= ring.length) return v; }
    return 255;
  }) as [number, number, number];
  let measured: MeasuredFrameBackdrop = { rgb, uniform: false };
  if (opaque && Math.min(...rgb) >= 150) {
    const run: number[] = [];
    for (const i of ring) run.push(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!);
    let matched = 0;
    for (const i of ring) if (matchesBackdropUnderFalloff(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!, rgb)) matched++;
    measured = { rgb, uniform: matched / ring.length >= 0.72 && smoothRunShare(run) >= 0.72 };
  }
  measuredFrameBackdrops.set(image.rgba, measured);
  return measured;
}

interface CornerBackdrop {
  readonly rgb: [number, number, number];
  readonly plain: boolean;
  /**
   * True when the corner was judged plain from the frame's measured backdrop (tinted paper or lighting falloff) rather
   * than as near-white paper. Checks that compare against white then compare against this backdrop instead.
   */
  readonly measured?: true;
}

/** The backdrop along the corner's two outer frame edges; transparent or busy edges mean no mark can be judged. */
function cornerBackdrop(image: BrandMarkRaster, window: BrandMarkBox, corner: BrandMarkCorner): CornerBackdrop {
  const channels: number[][] = [[], [], []];
  const runs: number[][] = [];
  const outerY = bottom(corner) ? [image.height - 1, Math.max(0, image.height - 2)] : [0, Math.min(image.height - 1, 1)];
  const outerX = right(corner) ? [image.width - 1, Math.max(0, image.width - 2)] : [0, Math.min(image.width - 1, 1)];
  const take = (x: number, y: number, run: number[]) => {
    const p = (y * image.width + x) * 4;
    if (image.rgba[p + 3]! < 240) return false;
    for (let c = 0; c < 3; c++) { channels[c]!.push(image.rgba[p + c]!); run.push(image.rgba[p + c]!); }
    return true;
  };
  for (const y of outerY) {
    const run: number[] = []; runs.push(run);
    for (let x = window.x; x < window.x + window.width; x++) if (!take(x, y, run)) return { rgb: [255, 255, 255], plain: false };
  }
  for (const x of outerX) {
    const run: number[] = []; runs.push(run);
    for (let y = window.y; y < window.y + window.height; y++) if (!take(x, y, run)) return { rgb: [255, 255, 255], plain: false };
  }
  for (const values of channels) values.sort((a, b) => a - b);
  const spread = Math.max(...channels.map(v => (v[Math.floor(v.length * 0.85)] ?? 255) - (v[Math.floor(v.length * 0.15)] ?? 0)));
  const rgb = channels.map(v => v[v.length >> 1] ?? 255) as [number, number, number];
  if (spread <= 10 && Math.min(...rgb) >= 180 && Math.max(...rgb) - Math.min(...rgb) <= 30) return { rgb, plain: true };
  // Not near-white paper with flat light. It is still plain when the frame measures one uniform backdrop and these
  // corner edges are that backdrop under smooth falloff: the same evidence, measured instead of assumed to be white.
  const frame = measuredFrameBackdrop(image);
  if (!frame.uniform) return { rgb, plain: false };
  let matched = 0, total = 0;
  for (const run of runs) {
    for (let i = 0; i < run.length; i += 3) {
      total++;
      if (matchesBackdropUnderFalloff(run[i]!, run[i + 1]!, run[i + 2]!, frame.rgb)) matched++;
    }
  }
  const plain = matched / Math.max(1, total) >= 0.85 && runs.every(run => smoothRunShare(run) >= 0.85);
  return plain ? { rgb, plain, measured: true } : { rgb, plain: false };
}

function canonicalPatch(image: BrandMarkRaster, box: BrandMarkBox): Uint8Array {
  return resampleImageBoxRgba(image, box, PW, PH);
}

function resampleImageBoxRgba(image: BrandMarkRaster, box: BrandMarkBox, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh * 4);
  const probe = brandMarkResampleProbe;
  if (box.width === dw && box.height === dh) {
    for (let cy = 0; cy < dh; cy++) {
      const sy = box.y + cy;
      const srcStart = (sy * image.width + box.x) * 4;
      const dstStart = cy * dw * 4;
      for (let cx = 0; cx < dw; cx++) {
        const sp = srcStart + cx * 4;
        const dp = dstStart + cx * 4;
        out[dp] = image.rgba[sp]!;
        out[dp + 1] = image.rgba[sp + 1]!;
        out[dp + 2] = image.rgba[sp + 2]!;
        out[dp + 3] = 255;
      }
    }
    probe.work += 3 * dw * dh;
    return out;
  }
  for (let cy = 0; cy < dh; cy++) {
    const iy0 = Math.max(0, Math.floor(box.y + cy * box.height / dh));
    const iy1 = Math.min(image.height, Math.max(iy0 + 1, Math.ceil(box.y + (cy + 1) * box.height / dh)));
    for (let cx = 0; cx < dw; cx++) {
      const ix0 = Math.max(0, Math.floor(box.x + cx * box.width / dw));
      const ix1 = Math.min(image.width, Math.max(ix0 + 1, Math.ceil(box.x + (cx + 1) * box.width / dw)));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = iy0; y < iy1; y++) for (let x = ix0; x < ix1; x++) {
        const p = (y * image.width + x) * 4;
        r += image.rgba[p]!; g += image.rgba[p + 1]!; b += image.rgba[p + 2]!; n++;
      }
      probe.work += 3 * n;
      const o = (cy * dw + cx) * 4;
      out[o] = Math.round(r / n); out[o + 1] = Math.round(g / n); out[o + 2] = Math.round(b / n); out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * Work counters for the scoped resample memo; only the patch-cache test reads them. `work` counts channel samples
 * read (direct sums, summed-area lookups and table builds alike); `disabled` lets that test run main's direct path.
 */
const brandMarkResampleProbe = {
  work: 0, memoHits: 0, tableCells: 0, tableBuilds: 0, frameHits: 0, disabled: false,
  /** Whole-frame foreground labellings computed (`frameForegroundParts` misses). */
  frameLabellings: 0,
  /** Top-level calls that ran inside a registered photo scope instead of a fresh per-call one. */
  photoScopeCalls: 0,
  /** Lets the photo-scope test run main's one-scope-per-call path. */
  photoDisabled: false,
  /** When set, every whole-frame labelling is logged with its raster and whether a photo scope kept it. */
  frameLog: null as { readonly rgba: Uint8Array; readonly key: string; readonly photo: boolean }[] | null,
};

interface ResampleScope {
  readonly image: BrandMarkRaster;
  readonly patches: Map<string, Uint8Array>;
  readonly frameParts: Map<string, FrameForegroundParts>;
  /** A full search (findBrandMark) resamples hundreds of boxes, so it builds the table at its first eligible patch. */
  eagerTable: boolean;
  /** Direct-path samples spent so far; the summed-area table is built once they exceed its own cost. */
  directWork: number;
  table: Float64Array | Uint32Array | null;
}

let resampleScope = null as ResampleScope | null;

/**
 * Photo scopes open around several top-level calls on one photo, keyed by its rgba buffer. `resampleScope` is only set
 * inside one synchronous call, so no await can see it; a call finds a photo scope only through its own buffer (and
 * the same size), so an interleaved second photo or a cleaned copy never reads another photo's entries.
 */
const photoScopes = new Map<Uint8Array, ResampleScope>();

/**
 * Runs `run` with a resample memo for `image`. The photo's pixels are only read inside one search, so a patch for the
 * same box and size is the same bytes every time, and box sums can come from a summed-area table of the photo:
 * integer sums, so every average and its rounding are exactly the direct loop's. Nested calls on the same photo share
 * the outer memo; a different raster bypasses it. Inside `withBrandMarkPhotoScope` on this raster, the photo's memo is
 * used instead of a fresh one.
 */
function withResampleScope<T>(image: BrandMarkRaster, run: () => T, eagerTable = false): T {
  if (resampleScope || brandMarkResampleProbe.disabled) return run();
  const photo = photoScopes.get(image.rgba);
  if (photo && photo.image.width === image.width && photo.image.height === image.height) {
    brandMarkResampleProbe.photoScopeCalls++;
    if (eagerTable) photo.eagerTable = true;
    resampleScope = photo;
  } else {
    resampleScope = { image, patches: new Map(), frameParts: new Map(), eagerTable, directWork: 0, table: null };
  }
  try {
    return run();
  } finally {
    resampleScope = null;
  }
}

/**
 * Runs `run` (sync or async) with one resample memo and frame labelling cache shared by every top-level call
 * (findBrandMark, verifyBrandMarkTemplateOnSource, matchReplacementMarkOnSource) on `photo` until it settles. The
 * caller promises not to write `photo.rgba` meanwhile. Calls on any other raster get their own per-call scope; a
 * nested scope on the same buffer reuses the outer one. Dropped in `finally`, also on throw.
 */
export async function withBrandMarkPhotoScope<T>(photo: BrandMarkRaster, run: () => Promise<T> | T): Promise<T> {
  if (brandMarkResampleProbe.disabled || brandMarkResampleProbe.photoDisabled || photoScopes.has(photo.rgba)) return await run();
  const image = { width: photo.width, height: photo.height, rgba: photo.rgba };
  photoScopes.set(photo.rgba, { image, patches: new Map(), frameParts: new Map(), eagerTable: false, directWork: 0, table: null });
  try {
    return await run();
  } finally {
    photoScopes.delete(photo.rgba);
  }
}

/** Interleaved RGB summed-area table with a zero first row and column: entry (y, x) sums pixels [0, y) × [0, x). */
function buildSummedAreaTable(image: BrandMarkRaster, wide = 255 * image.width * image.height > 0xffffffff): Float64Array | Uint32Array {
  const { width, height, rgba } = image;
  const stride = (width + 1) * 3;
  // Uint32 holds every sum when 255 × pixels fits; larger photos keep exact integers in Float64.
  const table = wide ? new Float64Array(stride * (height + 1)) : new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    let r = 0, g = 0, b = 0;
    const row = (y + 1) * stride, above = y * stride;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!;
      const t = row + (x + 1) * 3, u = above + (x + 1) * 3;
      table[t] = table[u]! + r; table[t + 1] = table[u + 1]! + g; table[t + 2] = table[u + 2]! + b;
    }
  }
  brandMarkResampleProbe.work += 3 * width * height;
  brandMarkResampleProbe.tableBuilds++;
  return table;
}

/** `resampleImageBoxRgba` with the same cell bounds and rounding, summing each cell from the table. */
function resampleFromTable(image: BrandMarkRaster, table: Float64Array | Uint32Array, box: BrandMarkBox, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh * 4);
  const stride = (image.width + 1) * 3;
  // Column bounds are the same for every row of cells: the direct loop's expressions, evaluated once per column.
  const xs0 = new Int32Array(dw), xs1 = new Int32Array(dw);
  for (let cx = 0; cx < dw; cx++) {
    const ix0 = Math.max(0, Math.floor(box.x + cx * box.width / dw));
    xs0[cx] = ix0;
    xs1[cx] = Math.min(image.width, Math.max(ix0 + 1, Math.ceil(box.x + (cx + 1) * box.width / dw)));
  }
  for (let cy = 0; cy < dh; cy++) {
    const iy0 = Math.max(0, Math.floor(box.y + cy * box.height / dh));
    const iy1 = Math.min(image.height, Math.max(iy0 + 1, Math.ceil(box.y + (cy + 1) * box.height / dh)));
    const top = iy0 * stride, bottomRow = iy1 * stride;
    for (let cx = 0; cx < dw; cx++) {
      const ix0 = xs0[cx]!, ix1 = xs1[cx]!;
      const o = (cy * dw + cx) * 4;
      out[o + 3] = 255;
      // An empty cell divides 0 by 0 in the direct loop; NaN stores as 0, which `out` already holds.
      if (ix1 <= ix0 || iy1 <= iy0) continue;
      const n = (ix1 - ix0) * (iy1 - iy0);
      const a = top + ix0 * 3, b = top + ix1 * 3, c = bottomRow + ix0 * 3, d = bottomRow + ix1 * 3;
      out[o] = Math.round((table[d]! - table[b]! - table[c]! + table[a]!) / n);
      out[o + 1] = Math.round((table[d + 1]! - table[b + 1]! - table[c + 1]! + table[a + 1]!) / n);
      out[o + 2] = Math.round((table[d + 2]! - table[b + 2]! - table[c + 2]! + table[a + 2]!) / n);
    }
  }
  brandMarkResampleProbe.work += 12 * dw * dh;
  brandMarkResampleProbe.tableCells += dw * dh;
  return out;
}

/**
 * The photo patch for a template comparison. Inside a scope on this photo it is memoised (callers only read it) and,
 * once the search has spent a table's worth of direct sums, read from the summed-area table.
 */
function photoPatch(image: BrandMarkRaster, box: BrandMarkBox, dw: number, dh: number): Uint8Array {
  const scope = resampleScope;
  if (!scope || scope.image.rgba !== image.rgba || scope.image.width !== image.width || scope.image.height !== image.height) {
    return resampleImageBoxRgba(image, box, dw, dh);
  }
  const key = `${box.x},${box.y},${box.width},${box.height},${dw},${dh}`;
  const cached = scope.patches.get(key);
  if (cached) { brandMarkResampleProbe.memoHits++; return cached; }
  let patch: Uint8Array;
  // Both paths give the same bytes; take the table only where its four corner reads per cell beat the direct sum
  // (about the box plus one overlap row and column per cell), and build it once the search has paid for it.
  const tableCheaper = 12 * dw * dh < 3 * (box.width + dw) * (box.height + dh);
  if ((box.width === dw && box.height === dh) || !tableCheaper) {
    patch = resampleImageBoxRgba(image, box, dw, dh);
  } else {
    if (!scope.table && (scope.eagerTable || scope.directWork >= 3 * image.width * image.height)) scope.table = buildSummedAreaTable(image);
    if (scope.table) {
      patch = resampleFromTable(image, scope.table, box, dw, dh);
    } else {
      const before = brandMarkResampleProbe.work;
      patch = resampleImageBoxRgba(image, box, dw, dh);
      scope.directWork += brandMarkResampleProbe.work - before;
    }
  }
  scope.patches.set(key, patch);
  return patch;
}

function resamplePatchRgba(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src;
  return resampleImageBoxRgba({ width: sw, height: sh, rgba: src }, { x: 0, y: 0, width: sw, height: sh }, dw, dh);
}

/** Gentle separable 3-tap blur matching downscaled thumbnail / JPEG 4:2:0 softness when matching small photos. */
function blurPatchRgba(src: Uint8Array, w: number, h: number, sideWeight = 0.18): Uint8Array {
  const centerWeight = 1 - 2 * sideWeight;
  const tmp = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const xl = Math.max(0, x - 1), xr = Math.min(w - 1, x + 1);
      const pl = (y * w + xl) * 4, pc = (y * w + x) * 4, pr = (y * w + xr) * 4;
      for (let c = 0; c < 3; c++) {
        tmp[pc + c] = Math.round(sideWeight * src[pl + c]! + centerWeight * src[pc + c]! + sideWeight * src[pr + c]!);
      }
      tmp[pc + 3] = 255;
    }
  }
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const yt = Math.max(0, y - 1), yb = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const pt = (yt * w + x) * 4, pc = (y * w + x) * 4, pb = (yb * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        out[pc + c] = Math.round(sideWeight * tmp[pt + c]! + centerWeight * tmp[pc + c]! + sideWeight * tmp[pb + c]!);
      }
      out[pc + 3] = 255;
    }
  }
  return out;
}

function gridAgreement(a: Uint8Array, b: Uint8Array, w: number, h: number): { correlation: number; difference: number } {
  const count = w * h;
  // Grids are at most a patch (`prepareTemplateForBoxSize` caps them at `PW × PH`); luminances replay as in patchAgreement.
  const lumA = count <= PW * PH ? agreementLumA : new Float64Array(count), lumB = count <= PW * PH ? agreementLumB : new Float64Array(count);
  let meanA = 0, meanB = 0, difference = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const la = luminance(a, p), lb = luminance(b, p);
    lumA[i] = la; lumB[i] = lb;
    meanA += la;
    meanB += lb;
    difference += (Math.abs(a[p]! - b[p]!) + Math.abs(a[p + 1]! - b[p + 1]!) + Math.abs(a[p + 2]! - b[p + 2]!)) / 3;
  }
  meanA /= count;
  meanB /= count;
  let num = 0, denA = 0, denB = 0;
  for (let i = 0; i < count; i++) {
    const da = lumA[i]! - meanA;
    const db = lumB[i]! - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const denominator = Math.sqrt(denA * denB);
  return { correlation: denominator > 1e-3 ? num / denominator : 0, difference: difference / count };
}

interface ScaleResampledTemplate {
  readonly tw: number;
  readonly th: number;
  readonly down: Uint8Array;
  readonly blurred: Uint8Array;
}

function prepareTemplateForBoxSize(templatePatchRgba: Uint8Array, bw: number, bh: number): ScaleResampledTemplate | null {
  if (bw >= PW && bh >= PH) return null;
  const tw = Math.max(8, Math.min(PW, bw));
  const th = Math.max(4, Math.min(PH, bh));
  const down = resamplePatchRgba(templatePatchRgba, PW, PH, tw, th);
  const blurred = blurPatchRgba(down, tw, th, 0.18);
  return { tw, th, down, blurred };
}

function pickBetterAgreement(
  a: { correlation: number; difference: number },
  b: { correlation: number; difference: number },
): { correlation: number; difference: number } {
  const maxDiff = BRAND_MARK_RULES.matchDifference;
  const aOk = a.difference <= maxDiff;
  const bOk = b.difference <= maxDiff;
  if (aOk !== bOk) return aOk ? a : b;
  return b.correlation > a.correlation ? b : a;
}

/**
 * Compares a `96 × 32` template against `image[box]`. For photos whose mark box is smaller than `96 × 32`,
 * also compares against the template resampled down to the photo's own scale (raw and gently blur-tolerant) so a
 * crisp high-resolution template still matches blurry small photos accurately.
 */
function patchAgreementForBox(
  templatePatchRgba: Uint8Array,
  image: BrandMarkRaster,
  box: BrandMarkBox,
  precomputed?: ScaleResampledTemplate | null,
): { correlation: number; difference: number } {
  let best = patchAgreement(templatePatchRgba, photoPatch(image, box, PW, PH), 0, 0);
  const scaled = precomputed !== undefined ? precomputed : prepareTemplateForBoxSize(templatePatchRgba, box.width, box.height);
  if (!scaled) return best;
  const photoAtScale = photoPatch(image, box, scaled.tw, scaled.th);
  best = pickBetterAgreement(best, gridAgreement(scaled.down, photoAtScale, scaled.tw, scaled.th));
  best = pickBetterAgreement(best, gridAgreement(scaled.blurred, photoAtScale, scaled.tw, scaled.th));
  return best;
}

/** Counts patch comparisons so the assembly scaling test can measure work; production code never reads it. */
const brandMarkAssemblyProbe = { patchAgreementCalls: 0 };

/** Scratch luminances for `patchAgreement` (never re-entered), sized for a whole patch. */
const agreementLumA = new Float64Array(PW * PH), agreementLumB = new Float64Array(PW * PH);

/** Luminance correlation and mean colour difference of two patches, with `b` shifted by `(dx, dy)` patch pixels. */
function patchAgreement(a: Uint8Array, b: Uint8Array, dx = 0, dy = 0): { correlation: number; difference: number } {
  brandMarkAssemblyProbe.patchAgreementCalls++;
  const x0 = Math.max(0, dx), x1 = Math.min(PW, PW + dx), y0 = Math.max(0, dy), y1 = Math.min(PH, PH + dy);
  const count = (x1 - x0) * (y1 - y0);
  // Each luminance is computed once and replayed in the same order, so both passes see exactly the same values.
  const lumA = agreementLumA, lumB = agreementLumB;
  let meanA = 0, meanB = 0, difference = 0, k = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const pa = (y * PW + x) * 4, pb = ((y - dy) * PW + x - dx) * 4;
    const la = luminance(a, pa), lb = luminance(b, pb);
    lumA[k] = la; lumB[k++] = lb;
    meanA += la; meanB += lb;
    difference += (Math.abs(a[pa]! - b[pb]!) + Math.abs(a[pa + 1]! - b[pb + 1]!) + Math.abs(a[pa + 2]! - b[pb + 2]!)) / 3;
  }
  meanA /= count; meanB /= count;
  let num = 0, denA = 0, denB = 0;
  for (let i = 0; i < k; i++) {
    const da = lumA[i]! - meanA, db = lumB[i]! - meanB;
    num += da * db; denA += da * da; denB += db * db;
  }
  const denominator = Math.sqrt(denA * denB);
  return { correlation: denominator > 1e-3 ? num / denominator : 0, difference: difference / count };
}

/** Small shifts let one design merge across photo sizes whose crops differ by a pixel or two. */
function shiftedAgreement(a: Uint8Array, b: Uint8Array) {
  let best = patchAgreement(a, b);
  if (best.correlation >= 0.92) return best;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -3; dx <= 3; dx++) {
    if (!dx && !dy) continue;
    const next = patchAgreement(a, b, dx, dy);
    if (next.correlation > best.correlation) best = next;
  }
  return best;
}

interface Candidate {
  readonly photo: number;
  readonly corner: BrandMarkCorner;
  readonly box: BrandMarkBox;
  readonly widthFraction: number;
  readonly heightFraction: number;
  readonly insetXFraction: number;
  readonly insetYFraction: number;
  readonly patch: Uint8Array;
  readonly backdrop: [number, number, number];
  readonly sample?: BrandMarkRaster;
}

/** Ink in a corner window that touches neither inward edge of the window, sized and placed like a corner mark. */
function detachedCornerCandidate(image: BrandMarkRaster, photo: number, corner: BrandMarkCorner): Candidate | null {
  if (image.width < 120 || image.height < 120 || image.rgba.length !== image.width * image.height * 4) return null;
  const R = BRAND_MARK_RULES;
  const window = cornerWindow(image.width, image.height, corner);
  const { rgb: backdrop, plain } = cornerBackdrop(image, window, corner);
  if (!plain) return null;
  const mask = new Uint8Array(window.width * window.height);
  for (let y = 0; y < window.height; y++) for (let x = 0; x < window.width; x++) {
    if (channelDistance(image.rgba, ((window.y + y) * image.width + window.x + x) * 4, backdrop) > R.inkDistance) mask[y * window.width + x] = 1;
  }
  const closed = erode(dilate(mask, window.width, window.height, 2), window.width, window.height, 1);
  const detached = labelComponents(closed, window.width, window.height, 8).components.filter(c => c.pixels >= 12
    && !(right(corner) ? c.box.x <= 1 : c.box.x + c.box.width >= window.width - 1)
    && !(bottom(corner) ? c.box.y <= 1 : c.box.y + c.box.height >= window.height - 1));
  let minX = window.width, minY = window.height, maxX = -1, maxY = -1;
  for (const c of detached) {
    const cx = window.x + c.box.x, cy = window.y + c.box.y;
    const insetX = right(corner) ? image.width - cx - c.box.width : cx, insetY = bottom(corner) ? image.height - cy - c.box.height : cy;
    if (insetX > image.width * 0.28 || insetY > image.height * 0.11) continue;
    minX = Math.min(minX, c.box.x); minY = Math.min(minY, c.box.y);
    maxX = Math.max(maxX, c.box.x + c.box.width - 1); maxY = Math.max(maxY, c.box.y + c.box.height - 1);
  }
  if (maxX < 0) return null;
  let tMinX = maxX, tMinY = maxY, tMaxX = minX, tMaxY = minY, ink = 0;
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) if (mask[y * window.width + x]) {
    tMinX = Math.min(tMinX, x); tMaxX = Math.max(tMaxX, x); tMinY = Math.min(tMinY, y); tMaxY = Math.max(tMaxY, y); ink++;
  }
  const bw = tMaxX - tMinX + 1, bh = tMaxY - tMinY + 1;
  if (ink < 20 || bw < 16 || bh < 8) return null;
  const widthFraction = bw / image.width, heightFraction = bh / image.height;
  if (widthFraction < R.minimumWidth || widthFraction > R.maximumWidth || heightFraction < R.minimumHeight || heightFraction > R.maximumHeight || bw < bh * 1.3) return null;
  const box = { x: window.x + tMinX, y: window.y + tMinY, width: bw, height: bh };
  const insetX = right(corner) ? image.width - box.x - box.width : box.x, insetY = bottom(corner) ? image.height - box.y - box.height : box.y;
  if (insetX / image.width > R.maximumInset || insetY / image.height > R.maximumInset) return null;
  return { photo, corner, box, widthFraction, heightFraction, insetXFraction: insetX / image.width, insetYFraction: insetY / image.height,
    patch: canonicalPatch(image, box), backdrop };
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const diff = a[i]! - b[i]!;
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
}

/** Stable 128-bit pixel digest over geometry and every RGBA byte so greedy learning steps never depend on input order. */
function rasterDigestKey(image: BrandMarkRaster): string {
  let h0 = (0x811c9dc5 ^ image.width) >>> 0;
  let h1 = (0x01000193 ^ image.height) >>> 0;
  let h2 = (0x9e3779b9 ^ image.rgba.length) >>> 0;
  let h3 = 0x85ebca6b;
  const rgba = image.rgba;
  const n4 = rgba.length & ~3;
  for (let i = 0; i < n4; i += 4) {
    const word = (rgba[i]! | (rgba[i + 1]! << 8) | (rgba[i + 2]! << 16) | (rgba[i + 3]! << 24)) >>> 0;
    h0 = Math.imul(h0 ^ word, 0x01000193) >>> 0;
    h1 = Math.imul(h1 ^ ((word >>> 11) | (word << 21)), 0x85ebca6b) >>> 0;
    h2 = Math.imul(h2 ^ (word + i), 0xc2b2ae35) >>> 0;
    h3 = Math.imul(h3 ^ h0, 0x27d4eb2f) >>> 0;
  }
  for (let i = n4; i < rgba.length; i++) {
    h0 = Math.imul(h0 ^ rgba[i]!, 0x01000193) >>> 0;
    h3 = Math.imul(h3 ^ (rgba[i]! + i), 0x27d4eb2f) >>> 0;
  }
  const hex = (v: number) => v.toString(16).padStart(8, '0');
  return `${hex(h0)}${hex(h1)}${hex(h2)}${hex(h3)}`;
}

export const BRAND_MARK_LEARN_MAX_EDGE = 768;

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** Downscales a large photo to a bounded working raster for corner brand-mark learning. */
export function downscaleForBrandMarkLearning(
  image: BrandMarkRaster,
  maxEdge = BRAND_MARK_LEARN_MAX_EDGE,
): BrandMarkRaster {
  const longest = Math.max(image.width, image.height);
  if (longest <= maxEdge || image.width < 1 || image.height < 1 || image.rgba.length !== image.width * image.height * 4) {
    return image;
  }
  const scale = maxEdge / longest;
  const dw = Math.max(1, Math.round(image.width * scale));
  const dh = Math.max(1, Math.round(image.height * scale));
  const sw = image.width, sh = image.height, src = image.rgba;
  // Same box per output pixel as the per-pixel loop this replaced ([x0, x1) x [y0, y1); neighbouring boxes may share a
  // source row or column), walked row by row with the column spans computed once. Sums stay integers, so
  // `Math.round(sum / count)` sees exactly the values the per-pixel loop saw.
  const xs0 = new Int32Array(dw), xs1 = new Int32Array(dw);
  let maxSpan = 0;
  for (let x = 0; x < dw; x++) {
    const x0 = Math.floor(x * sw / dw);
    const x1 = Math.max(x0 + 1, Math.ceil((x + 1) * sw / dw));
    xs0[x] = x0;
    xs1[x] = x1;
    maxSpan = Math.max(maxSpan, x1 - x0);
  }
  let maxRows = 0;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * sh / dh);
    maxRows = Math.max(maxRows, Math.max(y0 + 1, Math.ceil((y + 1) * sh / dh)) - y0);
  }
  // Where the buffer allows it (little-endian, 4-byte aligned) and a box holds at most 256 pixels, one 32-bit load per
  // pixel carries red+blue and green+alpha in two 16-bit lanes each; 256 x 255 fits a lane, so no lane carries over.
  const packed = LITTLE_ENDIAN && src.byteOffset % 4 === 0 && maxSpan * maxRows <= 256;
  const words = packed ? new Uint32Array(src.buffer, src.byteOffset, sw * sh) : null;
  const acc = new Float64Array(dw * (packed ? 2 : 4));
  const rgba = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * sh / dh);
    const y1 = Math.max(y0 + 1, Math.ceil((y + 1) * sh / dh));
    acc.fill(0);
    const rows = y1 - y0;
    if (words) {
      for (let sy = y0; sy < y1; sy++) {
        const rowStart = sy * sw;
        for (let x = 0; x < dw; x++) {
          let rb = 0, ga = 0;
          for (let k = rowStart + xs0[x]!, end = rowStart + xs1[x]!; k < end; k++) {
            const v = words[k]!;
            rb += v & 0x00ff00ff;
            ga += (v >>> 8) & 0x00ff00ff;
          }
          acc[2 * x] += rb;
          acc[2 * x + 1] += ga;
        }
      }
      for (let x = 0; x < dw; x++) {
        const count = (xs1[x]! - xs0[x]!) * rows;
        const rb = acc[2 * x]!, ga = acc[2 * x + 1]!;
        const o = (y * dw + x) * 4;
        rgba[o] = Math.round((rb & 0xffff) / count);
        rgba[o + 1] = Math.round((ga & 0xffff) / count);
        rgba[o + 2] = Math.round((rb >>> 16) / count);
        rgba[o + 3] = Math.round((ga >>> 16) / count);
      }
      continue;
    }
    for (let sy = y0; sy < y1; sy++) {
      const rowStart = sy * sw * 4;
      for (let x = 0; x < dw; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let k = rowStart + xs0[x]! * 4, end = rowStart + xs1[x]! * 4; k < end; k += 4) {
          r += src[k]!;
          g += src[k + 1]!;
          b += src[k + 2]!;
          a += src[k + 3]!;
        }
        const o = x * 4;
        acc[o] += r; acc[o + 1] += g; acc[o + 2] += b; acc[o + 3] += a;
      }
    }
    for (let x = 0; x < dw; x++) {
      const count = (xs1[x]! - xs0[x]!) * rows;
      const i = x * 4;
      const o = (y * dw + x) * 4;
      rgba[o] = Math.round(acc[i]! / count);
      rgba[o + 1] = Math.round(acc[i + 1]! / count);
      rgba[o + 2] = Math.round(acc[i + 2]! / count);
      rgba[o + 3] = Math.round(acc[i + 3]! / count);
    }
  }
  return { width: dw, height: dh, rgba };
}

function cropOpaqueSample(image: BrandMarkRaster, box: BrandMarkBox): BrandMarkRaster {
  const sample = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const s = ((box.y + y) * image.width + box.x + x) * 4;
      const d = (y * box.width + x) * 4;
      sample[d] = image.rgba[s]!;
      sample[d + 1] = image.rgba[s + 1]!;
      sample[d + 2] = image.rgba[s + 2]!;
      sample[d + 3] = 255;
    }
  }
  return { width: box.width, height: box.height, rgba: sample };
}

// ── 3. Repeated Frame Overlays ───────────────────────────────────────────────

const OVERLAY_GRID = 84;
const SILHOUETTE_NORM = 24;

interface OverlaySilhouette {
  /** Hole-filled product mask on the `OVERLAY_GRID × OVERLAY_GRID` frame grid (excluding corner marks). */
  readonly frameMask: Uint8Array;
  /** Binary product mask cropped to the product bounding box and resampled to `24 × 24`. */
  readonly normMask: Uint8Array;
  /** Width / height aspect ratio of the product bounding box. */
  readonly aspect: number;
}

interface OverlayPhotoGrid {
  readonly frameRgb: Uint8Array;
  readonly frameContrast: Uint8Array;
  readonly bgRgb: readonly [number, number, number];
  readonly silhouette: OverlaySilhouette | null;
}

function resampleRgbGrid(image: BrandMarkRaster, box: BrandMarkBox, grid: number): Uint8Array {
  const out = new Uint8Array(grid * grid * 3);
  const { width: w, height: h, rgba } = image;
  for (let gy = 0; gy < grid; gy++) {
    const sy0 = Math.max(0, Math.min(h - 1, box.y + Math.floor((gy * box.height) / grid)));
    const sy1 = Math.max(sy0 + 1, Math.min(h, box.y + Math.ceil(((gy + 1) * box.height) / grid)));
    for (let gx = 0; gx < grid; gx++) {
      const sx0 = Math.max(0, Math.min(w - 1, box.x + Math.floor((gx * box.width) / grid)));
      const sx1 = Math.max(sx0 + 1, Math.min(w, box.x + Math.ceil(((gx + 1) * box.width) / grid)));
      let r = 0, g = 0, b = 0, count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const p = (sy * w + sx) * 4;
          r += rgba[p]!;
          g += rgba[p + 1]!;
          b += rgba[p + 2]!;
          count++;
        }
      }
      const o = (gy * grid + gx) * 3;
      const inv = 1 / Math.max(1, count);
      out[o] = Math.round(r * inv);
      out[o + 1] = Math.round(g * inv);
      out[o + 2] = Math.round(b * inv);
    }
  }
  return out;
}

function computeGridContrast(rgb: Uint8Array, grid: number): Uint8Array {
  const out = new Uint8Array(grid * grid);
  for (let y = 0; y < grid; y++) {
    const y0 = Math.max(0, y - 1), y1 = Math.min(grid - 1, y + 1);
    for (let x = 0; x < grid; x++) {
      const x0 = Math.max(0, x - 1), x1 = Math.min(grid - 1, x + 1);
      const p = (y * grid + x) * 3;
      const r0 = rgb[p]!, g0 = rgb[p + 1]!, b0 = rgb[p + 2]!;
      let best = 0;
      for (let ny = y0; ny <= y1; ny++) {
        for (let nx = x0; nx <= x1; nx++) {
          if (nx === x && ny === y) continue;
          const q = (ny * grid + nx) * 3;
          const d = Math.max(Math.abs(r0 - rgb[q]!), Math.abs(g0 - rgb[q + 1]!), Math.abs(b0 - rgb[q + 2]!));
          if (d > best) best = d;
        }
      }
      out[y * grid + x] = best;
    }
  }
  return out;
}

function estimateGridBorderBg(frameRgb: Uint8Array): readonly [number, number, number] {
  const G = OVERLAY_GRID;
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let x = 0; x < G; x++) {
    for (const y of [0, G - 1]) {
      const p = (y * G + x) * 3;
      rs.push(frameRgb[p]!); gs.push(frameRgb[p + 1]!); bs.push(frameRgb[p + 2]!);
    }
  }
  for (let y = 1; y < G - 1; y++) {
    for (const x of [0, G - 1]) {
      const p = (y * G + x) * 3;
      rs.push(frameRgb[p]!); gs.push(frameRgb[p + 1]!); bs.push(frameRgb[p + 2]!);
    }
  }
  return [Math.round(median(rs)), Math.round(median(gs)), Math.round(median(bs))];
}

function buildOverlaySilhouette(
  image: BrandMarkRaster,
  frameRgb: Uint8Array,
  bg: readonly [number, number, number],
  cornerBoxes: readonly BrandMarkBox[],
): OverlaySilhouette | null {
  const G = OVERLAY_GRID;

  const fg = new Uint8Array(G * G);
  for (let y = 0; y < G; y++) {
    const sy = Math.min(image.height - 1, Math.floor(((y + 0.5) * image.height) / G));
    for (let x = 0; x < G; x++) {
      const sx = Math.min(image.width - 1, Math.floor(((x + 0.5) * image.width) / G));
      let inCorner = false;
      for (const cb of cornerBoxes) {
        if (sx >= cb.x - 2 && sx < cb.x + cb.width + 2 && sy >= cb.y - 2 && sy < cb.y + cb.height + 2) {
          inCorner = true;
          break;
        }
      }
      if (inCorner) continue;
      const p = (y * G + x) * 3;
      const d = Math.max(Math.abs(frameRgb[p]! - bg[0]), Math.abs(frameRgb[p + 1]! - bg[1]), Math.abs(frameRgb[p + 2]! - bg[2]));
      if (d > 22) fg[y * G + x] = 1;
    }
  }

  // Keep significant foreground components, then fill enclosed interior holes (such as perforated vents or
  // louvre openings inside a locker body) so interior product hardware counts as inside the product silhouette.
  const labeled = labelComponents(fg, G, G, 8);
  const comps = [...labeled.components].sort((a, b) => b.pixels - a.pixels);
  if (!comps.length || comps[0]!.pixels < Math.max(12, G * G * 0.015)) return null;
  const maxPx = comps[0]!.pixels;
  const keepIds = new Set(comps.filter(c => c.pixels >= maxPx * 0.05).map(c => c.id));
  const rawMask = new Uint8Array(G * G);
  for (let i = 0; i < G * G; i++) if (keepIds.has(labeled.labels[i]!)) rawMask[i] = 1;

  // Flood-fill background from the frame border (4-connected) so any enclosed interior hole becomes 1.
  const exterior = new Uint8Array(G * G);
  const queue = new Int32Array(G * G);
  let head = 0, tail = 0;
  const push = (idx: number) => {
    if (!rawMask[idx] && !exterior[idx]) {
      exterior[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < G; x++) { push(x); push((G - 1) * G + x); }
  for (let y = 1; y < G - 1; y++) { push(y * G); push(y * G + G - 1); }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % G, cy = (cur - cx) / G;
    if (cx > 0) push(cur - 1);
    if (cx + 1 < G) push(cur + 1);
    if (cy > 0) push(cur - G);
    if (cy + 1 < G) push(cur + G);
  }
  const frameMask = new Uint8Array(G * G);
  let x0 = G, y0 = G, x1 = -1, y1 = -1;
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const i = y * G + x;
      if (!exterior[i]) {
        frameMask[i] = 1;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) return null;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  if (bw < 6 || bh < 6) return null;

  const normMask = new Uint8Array(SILHOUETTE_NORM * SILHOUETTE_NORM);
  for (let ny = 0; ny < SILHOUETTE_NORM; ny++) {
    const gy = Math.min(y1, y0 + Math.floor(((ny + 0.5) * bh) / SILHOUETTE_NORM));
    for (let nx = 0; nx < SILHOUETTE_NORM; nx++) {
      const gx = Math.min(x1, x0 + Math.floor(((nx + 0.5) * bw) / SILHOUETTE_NORM));
      normMask[ny * SILHOUETTE_NORM + nx] = frameMask[gy * G + gx]!;
    }
  }
  return { frameMask, normMask, aspect: bw / bh };
}

function binaryMaskIoU(a: Uint8Array, b: Uint8Array): number {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i]! > 0, bv = b[i]! > 0;
    if (av && bv) inter++;
    if (av || bv) union++;
  }
  return union > 0 ? inter / union : 1;
}

function sameProductSilhouette(a: OverlaySilhouette | null, b: OverlaySilhouette | null): boolean {
  if (!a || !b) return true;
  if (binaryMaskIoU(a.frameMask, b.frameMask) >= 0.78) return true;
  if (Math.abs(Math.log(a.aspect / b.aspect)) <= 0.17 && binaryMaskIoU(a.normMask, b.normMask) >= 0.78) return true;
  return false;
}

function buildOverlayPhotoGrid(image: BrandMarkRaster, cornerBoxes: readonly BrandMarkBox[] = []): OverlayPhotoGrid {
  const frameRgb = resampleRgbGrid(image, { x: 0, y: 0, width: image.width, height: image.height }, OVERLAY_GRID);
  const frameContrast = computeGridContrast(frameRgb, OVERLAY_GRID);
  const bgRgb = estimateGridBorderBg(frameRgb);
  const silhouette = buildOverlaySilhouette(image, frameRgb, bgRgb, cornerBoxes);
  return { frameRgb, frameContrast, bgRgb, silhouette };
}

function scoreOverlayPatchOnGrid(
  gridRgb: Uint8Array,
  gridContrast: Uint8Array,
  gridSize: number,
  bx: number,
  by: number,
  patchWidth: number,
  patchHeight: number,
  patchRgba: Uint8Array,
  patchMask: Uint8Array,
  rgbTol: number,
  contrastFloor: number,
): { readonly colorMatch: number; readonly contrastMatch: number; readonly edgeCorr: number } {
  let maskCount = 0, colorHits = 0, contrastHits = 0;
  let sumM = 0, sumD = 0, sumMM = 0, sumDD = 0, sumMD = 0;
  const bgRs: number[] = [], bgGs: number[] = [], bgBs: number[] = [];
  const total = patchWidth * patchHeight;
  for (let py = 0; py < patchHeight; py++) {
    const gy = by + py;
    if (gy < 0 || gy >= gridSize) return { colorMatch: 0, contrastMatch: 0, edgeCorr: 0 };
    for (let px = 0; px < patchWidth; px++) {
      const gx = bx + px;
      if (gx < 0 || gx >= gridSize) return { colorMatch: 0, contrastMatch: 0, edgeCorr: 0 };
      const pi = py * patchWidth + px;
      if (patchMask[pi]! > 0) {
        maskCount++;
      } else {
        const gp = (gy * gridSize + gx) * 3;
        bgRs.push(gridRgb[gp]!);
        bgGs.push(gridRgb[gp + 1]!);
        bgBs.push(gridRgb[gp + 2]!);
      }
    }
  }
  if (maskCount < 10 || bgRs.length < 4) return { colorMatch: 0, contrastMatch: 0, edgeCorr: 0 };
  const globalBgR = median(bgRs), globalBgG = median(bgGs), globalBgB = median(bgBs);

  for (let py = 0; py < patchHeight; py++) {
    const gy = by + py;
    for (let px = 0; px < patchWidth; px++) {
      const gx = bx + px;
      const pi = py * patchWidth + px;
      const gi = gy * gridSize + gx;
      const gp = gi * 3;
      const r = gridRgb[gp]!, g = gridRgb[gp + 1]!, b = gridRgb[gp + 2]!;
      const m = patchMask[pi]! > 0 ? 1 : 0;
      // Measure contrast against the immediate 3x3 non-stroke (m=0) neighborhood (expanding to 5x5 only when needed)
      // so overlays crossing a product/background boundary stay crisp without mixing distant product edges.
      let nr = 0, ng = 0, nb = 0, nc = 0;
      for (const rad of [1, 2]) {
        const wy0 = Math.max(0, py - rad), wy1 = Math.min(patchHeight - 1, py + rad);
        const wx0 = Math.max(0, px - rad), wx1 = Math.min(patchWidth - 1, px + rad);
        for (let wy = wy0; wy <= wy1; wy++) {
          for (let wx = wx0; wx <= wx1; wx++) {
            if (wx === px && wy === py) continue;
            if (patchMask[wy * patchWidth + wx]! > 0) continue;
            const np = ((by + wy) * gridSize + (bx + wx)) * 3;
            nr += gridRgb[np]!; ng += gridRgb[np + 1]!; nb += gridRgb[np + 2]!;
            nc++;
          }
        }
        if (nc > 0) break;
      }
      const bgR = nc > 0 ? nr / nc : globalBgR;
      const bgG = nc > 0 ? ng / nc : globalBgG;
      const bgB = nc > 0 ? nb / nc : globalBgB;
      if (m) {
        const pp = pi * 4;
        const refR = patchRgba[pp]!, refG = patchRgba[pp + 1]!, refB = patchRgba[pp + 2]!;
        let colorDist = Math.max(Math.abs(r - refR), Math.abs(g - refG), Math.abs(b - refB));
        const dr = refR - bgR, dg = refG - bgG, db = refB - bgB;
        const lenSq = dr * dr + dg * dg + db * db;
        if (lenSq >= 100) {
          const t = Math.max(0.35, Math.min(1.35, ((r - bgR) * dr + (g - bgG) * dg + (b - bgB) * db) / lenSq));
          const segDist = Math.max(
            Math.abs(r - (bgR + t * dr)),
            Math.abs(g - (bgG + t * dg)),
            Math.abs(b - (bgB + t * db)),
          );
          if (segDist < colorDist) colorDist = segDist;
        }
        if (colorDist <= rgbTol) colorHits++;
        if (gridContrast[gi]! >= contrastFloor) contrastHits++;
      }
      const deltaBg = Math.max(Math.abs(r - bgR), Math.abs(g - bgG), Math.abs(b - bgB));
      sumM += m;
      sumD += deltaBg;
      sumMM += m * m;
      sumDD += deltaBg * deltaBg;
      sumMD += m * deltaBg;
    }
  }
  const meanM = sumM / total, meanD = sumD / total;
  const varM = Math.max(0, sumMM / total - meanM * meanM);
  const varD = Math.max(0, sumDD / total - meanD * meanD);
  const denom = Math.sqrt(varM * varD);
  const edgeCorr = denom > 1e-6 ? (sumMD / total - meanM * meanD) / denom : 0;
  return {
    colorMatch: colorHits / maskCount,
    contrastMatch: contrastHits / maskCount,
    edgeCorr,
  };
}

function hasMultiStrokeStructure(mask: Uint8Array, width: number, height: number): boolean {
  let multiRunRows = 0, multiRunCols = 0;
  let maxRowRuns = 0, maxColRuns = 0;
  for (let y = 0; y < height; y++) {
    let runs = 0, inRun = false;
    for (let x = 0; x < width; x++) {
      const on = mask[y * width + x]! > 0;
      if (on && !inRun) { runs++; inRun = true; }
      else if (!on) inRun = false;
    }
    if (runs > maxRowRuns) maxRowRuns = runs;
    if (runs >= 3) multiRunRows++;
  }
  for (let x = 0; x < width; x++) {
    let runs = 0, inRun = false;
    for (let y = 0; y < height; y++) {
      const on = mask[y * width + x]! > 0;
      if (on && !inRun) { runs++; inRun = true; }
      else if (!on) inRun = false;
    }
    if (runs > maxColRuns) maxColRuns = runs;
    if (runs >= 3) multiRunCols++;
  }
  // A straight product border has at most 1 stroke run across its cross-section; real text/stamps/banners
  // produce >=3 distinct stroke crossings along rows or columns over multiple scanlines.
  return (maxRowRuns >= 3 && multiRunRows >= 2) || (maxColRuns >= 3 && multiRunCols >= 2);
}

function learnRepeatedOverlays(
  grids: readonly OverlayPhotoGrid[],
  fingerprints: readonly Uint8Array[],
  cornerTemplates: readonly BrandMarkTemplate[],
  minimumWitnesses: number,
): RepeatedOverlayTemplate[] {
  const G = OVERLAY_GRID;
  const N = grids.length;
  if (N < minimumWitnesses) return [];
  const space: RepeatedOverlaySpace = 'frame';
  const excluded = new Uint8Array(G * G);
  // Never re-detect learned corner brand marks as repeated overlays.
  for (const t of cornerTemplates) {
    for (const a of t.scaleAnchors) {
      const bw = Math.ceil(a.widthFraction * G) + 3;
      const bh = Math.ceil(a.heightFraction * G) + 3;
      const ix = Math.floor(a.insetXFraction * G);
      const iy = Math.floor(a.insetYFraction * G);
      const rx0 = t.corner.endsWith('left') ? Math.max(0, ix - 3) : Math.max(0, G - ix - bw);
      const ry0 = t.corner.startsWith('top') ? Math.max(0, iy - 3) : Math.max(0, G - iy - bh);
      for (let y = ry0; y < Math.min(G, ry0 + bh + 3); y++) {
        for (let x = rx0; x < Math.min(G, rx0 + bw + 3); x++) excluded[y * G + x] = 1;
      }
    }
  }

  const activeRgbs: readonly Uint8Array[] = grids.map(g => g.frameRgb);
  const activeContrasts: readonly Uint8Array[] = grids.map(g => g.frameContrast);
  const agreeMasks: Uint8Array[] = Array.from({ length: N }, () => new Uint8Array(G * G));
  const agreeCounts = new Int32Array(N);

  // Per-pixel colour-agnostic voting among photos with strong local stroke contrast at the same frame coordinate.
  const activeIdx: number[] = [];
  for (let i = 0; i < G * G; i++) {
    if (excluded[i]) continue;
    activeIdx.length = 0;
    for (let k = 0; k < N; k++) {
      if (activeContrasts[k]![i]! < 19) continue;
      // Plain backdrop cells outside the product silhouette adjacent to dark banner text have high neighbour contrast
      // and agree across photos (white == white), but are empty backdrop rather than overlay ink strokes.
      const sil = grids[k]!.silhouette;
      if (sil && sil.frameMask[i] === 0) {
        const bg = grids[k]!.bgRgb;
        const rgb = activeRgbs[k]!;
        if (Math.max(Math.abs(rgb[i * 3]! - bg[0]), Math.abs(rgb[i * 3 + 1]! - bg[1]), Math.abs(rgb[i * 3 + 2]! - bg[2])) <= 18) {
          continue;
        }
      }
      activeIdx.push(k);
    }
    if (activeIdx.length < minimumWitnesses) continue;
    const p3 = i * 3;
    for (let a = 0; a < activeIdx.length; a++) {
      const ka = activeIdx[a]!;
      const rgbA = activeRgbs[ka]!;
      const ra = rgbA[p3]!, ga = rgbA[p3 + 1]!, ba = rgbA[p3 + 2]!;
      let near = 1;
      for (let b = 0; b < activeIdx.length; b++) {
        if (a === b) continue;
        const kb = activeIdx[b]!;
        const rgbB = activeRgbs[kb]!;
        if (Math.abs(ra - rgbB[p3]!) <= 40 && Math.abs(ga - rgbB[p3 + 1]!) <= 40 && Math.abs(ba - rgbB[p3 + 2]!) <= 40) {
          near++;
          if (near >= minimumWitnesses) break;
        }
      }
      if (near >= minimumWitnesses) {
        agreeMasks[ka]![i] = 1;
        agreeCounts[ka]!++;
      }
    }
  }

  const testedBoxes: BrandMarkBox[] = [];
  const learned: RepeatedOverlayTemplate[] = [];

  for (let k = 0; k < N; k++) {
    if (agreeCounts[k]! < 18) continue;
    const rgbK = activeRgbs[k]!;
    const maskK = agreeMasks[k]!;
    const grouped = dilate(maskK, G, G, 2);
    const labeled = labelComponents(grouped, G, G, 8);
    for (const comp of labeled.components) {
      let x0 = G, y0 = G, x1 = -1, y1 = -1, rawStroke = 0;
      for (let y = comp.box.y; y < comp.box.y + comp.box.height; y++) {
        for (let x = comp.box.x; x < comp.box.x + comp.box.width; x++) {
          if (labeled.labels[y * G + x] !== comp.id || !maskK[y * G + x]) continue;
          rawStroke++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
      if (rawStroke < 18 || x1 < x0 || y1 < y0) continue;
      const bx = Math.max(0, x0 - 2), by = Math.max(0, y0 - 2);
      const bw = Math.min(G - bx, x1 - bx + 3), bh = Math.min(G - by, y1 - by + 3);
      const areaFrac = (bw * bh) / (G * G);
      if (bw < 6 || bh < 4 || areaFrac < 0.006 || areaFrac > 0.55) continue;
      const box: BrandMarkBox = { x: bx, y: by, width: bw, height: bh };

      const dup = testedBoxes.some(tb => {
        const ix0 = Math.max(tb.x, box.x), iy0 = Math.max(tb.y, box.y);
        const ix1 = Math.min(tb.x + tb.width, box.x + box.width), iy1 = Math.min(tb.y + tb.height, box.y + box.height);
        if (ix1 <= ix0 || iy1 <= iy0) return false;
        const inter = (ix1 - ix0) * (iy1 - iy0);
        const union = tb.width * tb.height + box.width * box.height - inter;
        return inter / Math.max(1, union) >= 0.45;
      });
      if (dup) continue;
      testedBoxes.push(box);

      const seedRgba = new Uint8Array(bw * bh * 4);
      const seedMask = new Uint8Array(bw * bh);
      for (let py = 0; py < bh; py++) {
        for (let px = 0; px < bw; px++) {
          const gi = (by + py) * G + (bx + px);
          const pi = py * bw + px;
          seedRgba[pi * 4] = rgbK[gi * 3]!;
          seedRgba[pi * 4 + 1] = rgbK[gi * 3 + 1]!;
          seedRgba[pi * 4 + 2] = rgbK[gi * 3 + 2]!;
          if (maskK[gi]) {
            seedMask[pi] = 255;
            seedRgba[pi * 4 + 3] = 255;
          }
        }
      }
      if (!hasMultiStrokeStructure(seedMask, bw, bh)) continue;

      const matchedMembers: number[] = [];
      for (let m = 0; m < N; m++) {
        const score = scoreOverlayPatchOnGrid(activeRgbs[m]!, activeContrasts[m]!, G, bx, by, bw, bh, seedRgba, seedMask, 44, 14);
        if (score.colorMatch >= 0.66 && score.contrastMatch >= 0.58 && score.edgeCorr >= 0.52) {
          matchedMembers.push(m);
        }
      }
      if (matchedMembers.length < minimumWitnesses) continue;

      // Refine template RGB and stroke mask from the median across all matched photos.
      const patchRgba = new Uint8Array(bw * bh * 4);
      const patchMask = new Uint8Array(bw * bh);
      let refinedStrokes = 0;
      const tplInkRs: number[] = [], tplInkGs: number[] = [], tplInkBs: number[] = [];
      for (let py = 0; py < bh; py++) {
        for (let px = 0; px < bw; px++) {
          const gi = (by + py) * G + (bx + px);
          const pi = py * bw + px;
          const rs: number[] = [], gs: number[] = [], bs: number[] = [];
          for (const m of matchedMembers) {
            const rgbM = activeRgbs[m]!;
            rs.push(rgbM[gi * 3]!); gs.push(rgbM[gi * 3 + 1]!); bs.push(rgbM[gi * 3 + 2]!);
          }
          const mr = Math.round(median(rs)), mg = Math.round(median(gs)), mb = Math.round(median(bs));
          patchRgba[pi * 4] = mr;
          patchRgba[pi * 4 + 1] = mg;
          patchRgba[pi * 4 + 2] = mb;
          if (!seedMask[pi]) continue;
          let agreed = 0;
          for (const m of matchedMembers) {
            const rgbM = activeRgbs[m]!, conM = activeContrasts[m]!;
            if (conM[gi]! >= 14 && Math.abs(rgbM[gi * 3]! - mr) <= 46 && Math.abs(rgbM[gi * 3 + 1]! - mg) <= 46 && Math.abs(rgbM[gi * 3 + 2]! - mb) <= 46) {
              agreed++;
            }
          }
          if (agreed >= Math.max(minimumWitnesses, Math.ceil(matchedMembers.length * 0.60))) {
            patchMask[pi] = 255;
            patchRgba[pi * 4 + 3] = 255;
            refinedStrokes++;
            tplInkRs.push(mr); tplInkGs.push(mg); tplInkBs.push(mb);
          }
        }
      }
      if (refinedStrokes < 18 || refinedStrokes / (bw * bh) > 0.80 || !hasMultiStrokeStructure(patchMask, bw, bh)) continue;

      // Require >= minimumWitnesses genuinely DIFFERENT product silhouettes: the same model in multiple colours
      // counts as one silhouette, preventing vents, handles, locks, number plates, and louvres from firing.
      const prodParent = Int32Array.from({ length: matchedMembers.length }, (_, idx) => idx);
      const findProd = (x: number): number => { while (prodParent[x] !== x) { prodParent[x] = prodParent[prodParent[x]!]!; x = prodParent[x]!; } return x; };
      for (let i = 0; i < matchedMembers.length; i++) {
        for (let j = i + 1; j < matchedMembers.length; j++) {
          if (findProd(i) === findProd(j)) continue;
          const mi = matchedMembers[i]!, mj = matchedMembers[j]!;
          if (sameProduct(fingerprints[mi]!, fingerprints[mj]!) || sameProductSilhouette(grids[mi]!.silhouette, grids[mj]!.silhouette)) {
            prodParent[findProd(j)] = findProd(i);
          }
        }
      }
      const groupMembers = new Map<number, number[]>();
      for (let i = 0; i < matchedMembers.length; i++) {
        const root = findProd(i);
        groupMembers.set(root, [...(groupMembers.get(root) ?? []), matchedMembers[i]!]);
      }
      if (groupMembers.size < minimumWitnesses) continue;

      // An overlay is ink that does not belong to any one product: require constant ink colour across
      // >= minimumWitnesses distinct silhouettes AND either (a) it lies partly outside the product silhouette
      // or (b) the product colours immediately underneath it vary across those silhouettes.
      const tplInkRgb: readonly [number, number, number] = [
        Math.round(median(tplInkRs)),
        Math.round(median(tplInkGs)),
        Math.round(median(tplInkBs)),
      ];
      interface WitnessColorProfile {
        readonly underRgb: readonly [number, number, number];
        readonly outsideShare: number;
      }
      const constantInkWitnesses: WitnessColorProfile[] = [];
      for (const members of groupMembers.values()) {
        // Pick the member in this silhouette group that best matches the constant ink colour (deterministic order).
        let picked: WitnessColorProfile | null = null;
        for (const m of members) {
          const rgbM = activeRgbs[m]!;
          const silM = grids[m]!.silhouette;
          const iRs: number[] = [], iGs: number[] = [], iBs: number[] = [];
          const uRs: number[] = [], uGs: number[] = [], uBs: number[] = [];
          let outsideCount = 0;
          for (let py = 0; py < bh; py++) {
            for (let px = 0; px < bw; px++) {
              const gi = (by + py) * G + (bx + px);
              const pi = py * bw + px;
              const p3 = gi * 3;
              if (patchMask[pi]! > 0) {
                iRs.push(rgbM[p3]!); iGs.push(rgbM[p3 + 1]!); iBs.push(rgbM[p3 + 2]!);
                if (silM && silM.frameMask[gi] === 0) outsideCount++;
              } else {
                uRs.push(rgbM[p3]!); uGs.push(rgbM[p3 + 1]!); uBs.push(rgbM[p3 + 2]!);
              }
            }
          }
          if (!iRs.length || !uRs.length) continue;
          const inkRgb: readonly [number, number, number] = [Math.round(median(iRs)), Math.round(median(iGs)), Math.round(median(iBs))];
          const inkDelta = Math.max(
            Math.abs(inkRgb[0] - tplInkRgb[0]),
            Math.abs(inkRgb[1] - tplInkRgb[1]),
            Math.abs(inkRgb[2] - tplInkRgb[2]),
          );
          if (inkDelta > 36) continue;
          const underRgb: readonly [number, number, number] = [Math.round(median(uRs)), Math.round(median(uGs)), Math.round(median(uBs))];
          const outsideShare = outsideCount / iRs.length;
          if (!picked || outsideShare > picked.outsideShare) {
            picked = { underRgb, outsideShare };
          }
        }
        if (picked) constantInkWitnesses.push(picked);
      }
      if (constantInkWitnesses.length < minimumWitnesses) continue;

      const outsideWitnesses = constantInkWitnesses.filter(w => w.outsideShare >= 0.15).length;
      let underColoursVary = false;
      if (outsideWitnesses < minimumWitnesses) {
        const colParent = Int32Array.from({ length: constantInkWitnesses.length }, (_, idx) => idx);
        const findCol = (x: number): number => { while (colParent[x] !== x) { colParent[x] = colParent[colParent[x]!]!; x = colParent[x]!; } return x; };
        for (let i = 0; i < constantInkWitnesses.length; i++) {
          for (let j = i + 1; j < constantInkWitnesses.length; j++) {
            const a = constantInkWitnesses[i]!.underRgb;
            const b = constantInkWitnesses[j]!.underRgb;
            const d = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
            if (d < 28) colParent[findCol(j)] = findCol(i);
          }
        }
        const distinctUnderColours = new Set(Array.from({ length: constantInkWitnesses.length }, (_, idx) => findCol(idx))).size;
        underColoursVary = distinctUnderColours >= minimumWitnesses;
      }
      if (outsideWitnesses < minimumWitnesses && !underColoursVary) continue;

      learned.push({
        id: '',
        space,
        witnesses: constantInkWitnesses.length,
        members: matchedMembers.length,
        boxFraction: { x: bx / G, y: by / G, width: bw / G, height: bh / G },
        patchWidth: bw,
        patchHeight: bh,
        patchRgba,
        patchMask,
      });
    }
  }

  learned.sort((a, b) => (b.witnesses - a.witnesses) || (b.members - a.members) || compareBytes(a.patchRgba, b.patchRgba));
  return learned.slice(0, 8).map((t, i) => ({ ...t, id: `overlay-${i + 1}-${t.space}` }));
}

/**
 * Verifies learned set-level repeated overlays on one photo using frame-relative colour, stroke-contrast, and
 * gradient-shape correlation (search shifts within ±2 grid cells). Overlays are sent to Need a check and never erased.
 */
export function findRepeatedOverlay(
  image: BrandMarkRaster,
  set: BrandMarkSet,
  _excludeMarkBox?: BrandMarkBox | null,
): OverlayTextFinding | null {
  const templates = set.overlayTemplates;
  if (!templates?.length || image.width < 48 || image.height < 48 || image.rgba.length !== image.width * image.height * 4) {
    return null;
  }
  const G = OVERLAY_GRID;
  const frameRgb = resampleRgbGrid(image, { x: 0, y: 0, width: image.width, height: image.height }, G);
  const frameContrast = computeGridContrast(frameRgb, G);

  const boxes: BrandMarkBox[] = [];
  for (const tpl of templates) {
    const bx0 = Math.round(tpl.boxFraction.x * G);
    const by0 = Math.round(tpl.boxFraction.y * G);
    let bestScore = -1, bestDx = 0, bestDy = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const s = scoreOverlayPatchOnGrid(
          frameRgb, frameContrast, G, bx0 + dx, by0 + dy, tpl.patchWidth, tpl.patchHeight, tpl.patchRgba, tpl.patchMask, 48, 12,
        );
        if (s.colorMatch >= 0.62 && s.contrastMatch >= 0.52 && s.edgeCorr >= 0.45) {
          const combined = s.edgeCorr + s.colorMatch;
          if (combined > bestScore) {
            bestScore = combined;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
    }
    if (bestScore > 0) {
      const fx = Math.max(0, (bx0 + bestDx) / G);
      const fy = Math.max(0, (by0 + bestDy) / G);
      const x = Math.max(0, Math.floor(fx * image.width));
      const y = Math.max(0, Math.floor(fy * image.height));
      const width = Math.min(image.width - x, Math.max(1, Math.ceil(tpl.boxFraction.width * image.width)));
      const height = Math.min(image.height - y, Math.max(1, Math.ceil(tpl.boxFraction.height * image.height)));
      boxes.push({ x, y, width, height });
    }
  }
  return boxes.length ? { confidence: 'high', kinds: ['repeated-overlay'], boxes } : null;
}

// ── 4. Streaming Learner and Corner Lookup ───────────────────────────────────

export interface BrandMarkLearner {
  /** Processes one decoded photo, extracts only compact corner candidates and centre fingerprint, and drops the source raster. */
  add(image: BrandMarkRaster): void;
  /** Total pixel-buffer bytes currently retained across all added photos (fingerprints, canonical patches, and small mark crops). */
  retainedBytes(): number;
  /** Finishes order-independent clustering and witness counting across all added photos. */
  finish(): BrandMarkSet;
}

export interface BrandMarkPhotoSummary {
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly fingerprint: Uint8Array;
  readonly candidates: readonly Omit<Candidate, 'photo'>[];
  readonly overlayGrid: OverlayPhotoGrid;
}

/** Extracts the compact, structured-cloneable inputs used to learn a set's repeating marks. */
export function summarizePhotoForBrandMarks(
  image: BrandMarkRaster, maxEdge: number | null = BRAND_MARK_LEARN_MAX_EDGE,
): BrandMarkPhotoSummary {
  const working = maxEdge !== null ? downscaleForBrandMarkLearning(image, maxEdge) : image;
  const key = rasterDigestKey(working);
  const fingerprint = centreFingerprint(working);
  const found: Omit<Candidate, 'photo'>[] = [];
  for (const corner of CORNERS) {
    const c = detachedCornerCandidate(working, 0, corner);
    if (c) {
      const { photo: _ignored, ...rest } = c;
      found.push({ ...rest, sample: cropOpaqueSample(working, c.box) });
    }
  }
  const overlayGrid = buildOverlayPhotoGrid(working, found.map(c => c.box));
  return { key, width: working.width, height: working.height, fingerprint, candidates: found, overlayGrid };
}

/**
 * Streaming brand-mark learner that processes one photo at a time from a bounded downscaled copy so large
 * catalogues (for example fifty 48 MP photos) keep peak memory flat instead of retaining every decoded raster.
 */
export function createBrandMarkLearner(
  options: { readonly minimumWitnesses?: number; readonly maxEdge?: number | null } = {},
): BrandMarkLearner {
  const entries: BrandMarkPhotoSummary[] = [];
  const maxEdge = options.maxEdge === undefined ? BRAND_MARK_LEARN_MAX_EDGE : options.maxEdge;
  return {
    add(image) { entries.push(summarizePhotoForBrandMarks(image, maxEdge)); },
    retainedBytes() {
      let bytes = 0;
      for (const e of entries) {
        bytes += e.fingerprint.byteLength + e.overlayGrid.frameRgb.byteLength + e.overlayGrid.frameContrast.byteLength
          + (e.overlayGrid.silhouette ? e.overlayGrid.silhouette.frameMask.byteLength + e.overlayGrid.silhouette.normMask.byteLength : 0);
        for (const c of e.candidates) {
          bytes += c.patch.byteLength + (c.sample?.rgba.byteLength ?? 0);
        }
      }
      return bytes;
    },
    finish() { return assembleBrandMarkSetFromSummaries(entries, options); },
  };
}

/**
 * Counts connected components of `sameProduct` over `photos` (indices into `fingerprints`), exactly as comparing
 * every pair would. Two fingerprints' byte sums differ by no more than their summed absolute difference, so once
 * the sorted sums are too far apart for `sameProduct` to pass, the remaining pairs are never compared.
 */
function countSameProductComponents(
  fingerprints: readonly Uint8Array[], byteSums: Float64Array, photos: readonly number[],
): number {
  const n = photos.length;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  const length = n ? fingerprints[photos[0]!]!.length : 0;
  const uniform = length > 0 && photos.every(p => fingerprints[p]!.length === length);
  if (!uniform) {
    // Unequal lengths make `sameProduct` order-dependent and void the bound: compare every pair as before.
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (find(i) !== find(j) && sameProduct(fingerprints[photos[i]!]!, fingerprints[photos[j]!]!)) parent[find(j)] = find(i);
      }
    }
  } else {
    const order = Array.from({ length: n }, (_, i) => i)
      .sort((a, b) => (byteSums[photos[a]!]! - byteSums[photos[b]!]!) || (a - b));
    for (let s = 0; s < n; s++) {
      const i = order[s]!;
      for (let t = s + 1; t < n; t++) {
        const j = order[t]!;
        if (!((byteSums[photos[j]!]! - byteSums[photos[i]!]!) / length < BRAND_MARK_RULES.duplicateDifference)) break;
        if (find(i) !== find(j) && sameProduct(fingerprints[photos[i]!]!, fingerprints[photos[j]!]!)) parent[find(j)] = find(i);
      }
    }
  }
  let components = 0;
  for (let i = 0; i < n; i++) if (find(i) === i) components++;
  return components;
}

/** Groups byte-identical patches: `classOf[i]` indexes `representatives`, numbered in order of first appearance. */
function classifyIdenticalPatches(patches: readonly Uint8Array[]): { readonly classOf: Int32Array; readonly representatives: readonly Uint8Array[] } {
  const classOf = new Int32Array(patches.length);
  const representatives: Uint8Array[] = [];
  const byHash = new Map<number, number[]>();
  patches.forEach((patch, i) => {
    let hash = 0x811c9dc5 ^ patch.length;
    for (let k = 0; k < patch.length; k++) hash = Math.imul(hash ^ patch[k]!, 0x01000193);
    const bucket = byHash.get(hash);
    const known = bucket?.find(cls => compareBytes(representatives[cls]!, patch) === 0);
    if (known !== undefined) { classOf[i] = known; return; }
    classOf[i] = representatives.length;
    representatives.push(patch);
    if (bucket) bucket.push(classOf[i]!); else byHash.set(hash, [classOf[i]!]);
  });
  return { classOf, representatives };
}

/** Per-channel summed-area table of one canonical patch, or null when the patch is not `PW × PH` RGBA. */
function patchChannelTable(patch: Uint8Array): Float64Array | null {
  if (patch.length !== PW * PH * 4) return null;
  const stride = PW + 1;
  const table = new Float64Array(stride * (PH + 1) * 3);
  for (let y = 0; y < PH; y++) {
    for (let x = 0; x < PW; x++) {
      for (let c = 0; c < 3; c++) {
        const at = ((y + 1) * stride + x + 1) * 3 + c;
        table[at] = patch[(y * PW + x) * 4 + c]! + table[at - 3]! + table[at - stride * 3]! - table[at - stride * 3 - 3]!;
      }
    }
  }
  return table;
}

const channelRectSum = (table: Float64Array, c: number, x0: number, y0: number, x1: number, y1: number) => {
  const stride = PW + 1;
  return table[(y1 * stride + x1) * 3 + c]! - table[(y0 * stride + x1) * 3 + c]! - table[(y1 * stride + x0) * 3 + c]! + table[(y0 * stride + x0) * 3 + c]!;
};

/**
 * True only when `shiftedAgreement(a, b)` cannot meet `learnDifference`: at every shift it may pick, the mean colour
 * difference is at least the gap between the two overlaps' mean colours, and that gap already exceeds the limit.
 * The margin covers floating-point rounding in `patchAgreement`'s running sum, so no passing pair is ever skipped.
 */
function learnDifferenceRulesOut(tableA: Float64Array | null, tableB: Float64Array | null): boolean {
  if (!tableA || !tableB) return false;
  const limit = BRAND_MARK_RULES.learnDifference + 1e-6;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const x0 = Math.max(0, dx), x1 = Math.min(PW, PW + dx), y0 = Math.max(0, dy), y1 = Math.min(PH, PH + dy);
      let gap = 0;
      for (let c = 0; c < 3; c++) {
        gap += Math.abs(channelRectSum(tableA, c, x0, y0, x1, y1) - channelRectSum(tableB, c, x0 - dx, y0 - dy, x1 - dx, y1 - dy));
      }
      if (gap / (3 * (x1 - x0) * (y1 - y0)) <= limit) return false;
    }
  }
  return true;
}

/** Test-only access to the private helpers the assembly reference test replays; production code never reads it. */
export const brandMarkAssemblyTestHooks = Object.freeze({
  probe: brandMarkAssemblyProbe,
  resampleProbe: brandMarkResampleProbe,
  photoScopeCount: () => photoScopes.size,
  resampleImageBoxRgba, buildSummedAreaTable, resampleFromTable,
  sameProduct, shiftedAgreement, patchAgreement, patchAgreementForBox, median, compareBytes, channelDistance, learnRepeatedOverlays,
});

/** Assembles exactly the same set from summaries regardless of input order. */
export function assembleBrandMarkSetFromSummaries(
  entries: readonly BrandMarkPhotoSummary[], options: { readonly minimumWitnesses?: number } = {},
): BrandMarkSet {
  const minimumWitnesses = Math.max(BRAND_MARK_RULES.minimumWitnesses, options.minimumWitnesses ?? BRAND_MARK_RULES.minimumWitnesses);
  const ordered = [...entries].sort((a, b) =>
    a.key.localeCompare(b.key)
    || (a.width - b.width)
    || (a.height - b.height)
    || compareBytes(a.fingerprint, b.fingerprint),
  );
  const fingerprints = ordered.map(entry => entry.fingerprint);
  const fingerprintSums = Float64Array.from(fingerprints, f => f.reduce((sum, v) => sum + v, 0));
  // Count distinct products across the whole set so callers know when fewer than `minimumWitnesses` distinct photos were seen.
  const distinctPhotos = countSameProductComponents(fingerprints, fingerprintSums, fingerprints.map((_, i) => i));
  if (entries.length < minimumWitnesses || distinctPhotos < minimumWitnesses) {
    return { templates: [], photos: entries.length, distinctPhotos };
  }
  const candidates: Candidate[] = [];
  ordered.forEach((entry, i) => {
    for (const c of entry.candidates) candidates.push({ ...c, photo: i });
  });
  const parent = Int32Array.from({ length: candidates.length }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  // Components do not depend on visiting order, so pairs are visited per corner. The verdict depends only on the two
  // patches' bytes (in i < j order), so byte-identical patches share one comparison.
  const patchClasses = classifyIdenticalPatches(candidates.map(c => c.patch));
  const classTables = patchClasses.representatives.map(patchChannelTable);
  const classCount = patchClasses.representatives.length;
  const verdicts = new Map<number, boolean>();
  const byCorner = new Map<BrandMarkCorner, number[]>();
  candidates.forEach((c, i) => { const list = byCorner.get(c.corner); if (list) list.push(i); else byCorner.set(c.corner, [i]); });
  for (const indices of byCorner.values()) {
    for (let a = 0; a < indices.length; a++) for (let b = a + 1; b < indices.length; b++) {
      const i = indices[a]!, j = indices[b]!;
      if (find(i) === find(j)) continue;
      const ci = patchClasses.classOf[i]!, cj = patchClasses.classOf[j]!;
      const key = ci * classCount + cj;
      let pass = verdicts.get(key);
      if (pass === undefined) {
        if (learnDifferenceRulesOut(classTables[ci]!, classTables[cj]!)) pass = false;
        else {
          const agreement = shiftedAgreement(patchClasses.representatives[ci]!, patchClasses.representatives[cj]!);
          pass = agreement.correlation >= BRAND_MARK_RULES.learnCorrelation && agreement.difference <= BRAND_MARK_RULES.learnDifference;
        }
        verdicts.set(key, pass);
      }
      if (pass) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, Candidate[]>();
  candidates.forEach((c, i) => { const root = find(i); groups.set(root, [...(groups.get(root) ?? []), c]); });
  const templates: BrandMarkTemplate[] = [];
  const countDistinctProducts = (items: readonly Candidate[]): number =>
    countSameProductComponents(fingerprints, fingerprintSums, items.map(m => m.photo));
  const buildClusterTemplate = (
    items: readonly Candidate[],
    corner: BrandMarkCorner,
    witnesses: number,
    memberCount: number,
    scaleAnchors: readonly BrandMarkScaleAnchor[],
  ): BrandMarkTemplate | null => {
    // Align each member patch within ±1 px to the cluster medoid so 1-px crop jitter never smears the median.
    // Unshifted correlation is bit-for-bit symmetric, so each pair of distinct patches is compared once; byte-identical
    // patches share a class, and members of one class have identical sums, so the first one still wins ties.
    const { classOf, representatives } = classifyIdenticalPatches(items.map(m => m.patch));
    const classes = representatives.length;
    const triangle = (x: number, y: number) => (x <= y ? x * classes - (x * (x - 1)) / 2 + (y - x) : y * classes - (y * (y - 1)) / 2 + (x - y));
    let medoid = items[0]!;
    let medoidClass = classOf[0]!;
    let correlations = null as Float64Array | null;
    if (items.length > 2) {
      correlations = new Float64Array((classes * (classes + 1)) / 2);
      for (let x = 0; x < classes; x++) {
        for (let y = x; y < classes; y++) correlations[triangle(x, y)] = patchAgreement(representatives[x]!, representatives[y]!, 0, 0).correlation;
      }
      const classSums = new Float64Array(classes).fill(Number.NaN);
      let bestSum = -Infinity;
      items.forEach((a, i) => {
        const cls = classOf[i]!;
        if (Number.isNaN(classSums[cls]!)) {
          let sum = 0;
          for (let k = 0; k < items.length; k++) sum += correlations![triangle(cls, classOf[k]!)]!;
          classSums[cls] = sum;
        }
        if (classSums[cls]! > bestSum) { bestSum = classSums[cls]!; medoid = a; medoidClass = cls; }
      });
    }
    const shifts = new Map<number, { readonly dx: number; readonly dy: number }>();
    const aligned = items.map((m, i) => {
      const cls = classOf[i]!;
      let shift = shifts.get(cls);
      if (!shift) {
        const base = correlations ? correlations[triangle(medoidClass, cls)]! : patchAgreement(medoid.patch, m.patch, 0, 0).correlation;
        let bestDx = 0, bestDy = 0, bestCorr = base;
        if (base < 0.96) {
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const c = patchAgreement(medoid.patch, m.patch, dx, dy).correlation;
              if (c > bestCorr + 0.015) { bestCorr = c; bestDx = dx; bestDy = dy; }
            }
          }
        }
        shift = { dx: bestDx, dy: bestDy };
        shifts.set(cls, shift);
      }
      return { m, dx: shift.dx, dy: shift.dy };
    });
    const patchRgba = new Uint8Array(PW * PH * 4);
    for (let py = 0; py < PH; py++) {
      for (let px = 0; px < PW; px++) {
        const p = py * PW + px;
        for (let c = 0; c < 3; c++) {
          patchRgba[p * 4 + c] = Math.round(median(aligned.map(({ m, dx, dy }) => {
            const sx = px - dx, sy = py - dy;
            return sx >= 0 && sx < PW && sy >= 0 && sy < PH ? m.patch[(sy * PW + sx) * 4 + c]! : m.backdrop[c]!;
          })));
        }
      }
    }
    const derived = deriveBrandMarkTemplateInk(patchRgba);
    if (!derived.ok) return null;
    const patchInk = derived.derivedInk;
    for (let p = 0; p < PW * PH; p++) {
      if (!patchInk[p]) {
        patchRgba[p * 4 + 3] = 0;
        continue;
      }
      const difference = channelDistance(patchRgba, p * 4, derived.patchBg);
      patchRgba[p * 4 + 3] = Math.min(255, Math.max(1, Math.round((difference - 8) * 255 / 48)));
    }
    if (!validateBrandMarkTemplatePatch(patchRgba, patchInk).ok) return null;
    const best = items.reduce((a, b) => {
      const areaDiff = b.box.width * b.box.height - a.box.width * a.box.height;
      return areaDiff > 0 ? b : areaDiff < 0 ? a : b.photo < a.photo ? b : a;
    });
    const sample = best.sample!;
    return {
      id: '',
      corner,
      witnesses,
      members: memberCount,
      patchRgba,
      patchInk,
      scaleAnchors,
      sample: { width: sample.width, height: sample.height, rgba: sample.rgba.slice() },
    };
  };
  const itemResolutionScale = (m: Candidate) => Math.sqrt(m.box.width * m.box.height);
  const partitionScaleBands = (items: readonly Candidate[]): Candidate[][] => {
    const sorted = [...items].sort((a, b) => (itemResolutionScale(b) - itemResolutionScale(a)) || (a.photo - b.photo));
    const bands: Candidate[][] = [];
    for (const item of sorted) {
      const s = itemResolutionScale(item);
      const current = bands.at(-1);
      if (current && s >= itemResolutionScale(current[0]!) * 0.72) {
        current.push(item);
      } else {
        bands.push([item]);
      }
    }
    return bands;
  };
  const pickSharpestWitnessBand = (bands: readonly (readonly Candidate[])[]): { readonly items: readonly Candidate[]; readonly usedBands: number } => {
    for (let i = 0; i < bands.length; i++) {
      if (countDistinctProducts(bands[i]!) >= minimumWitnesses) {
        return { items: bands[i]!, usedBands: i + 1 };
      }
    }
    const merged: Candidate[] = [];
    for (let i = 0; i < bands.length; i++) {
      merged.push(...bands[i]!);
      if (countDistinctProducts(merged) >= minimumWitnesses) {
        return { items: merged, usedBands: i + 1 };
      }
    }
    return { items: merged, usedBands: bands.length };
  };
  const sampleAgreementWithTemplate = (templatePatchRgba: Uint8Array, m: Candidate): number => {
    if (!m.sample) return patchAgreement(templatePatchRgba, m.patch, 0, 0).correlation;
    return patchAgreementForBox(
      templatePatchRgba,
      m.sample,
      { x: 0, y: 0, width: m.sample.width, height: m.sample.height },
    ).correlation;
  };
  for (const members of groups.values()) {
    // Transitive connected components over `sameProduct` keep witness counting independent of member order.
    const distinctCount = countDistinctProducts(members);
    if (distinctCount < minimumWitnesses) continue;
    const clusters: { w: number[]; h: number[]; ix: number[]; iy: number[]; items: Candidate[] }[] = [];
    for (const m of members) {
      const hit = clusters.find(c => Math.abs(median(c.w) - m.widthFraction) <= 0.018 && Math.abs(median(c.h) - m.heightFraction) <= 0.012);
      if (hit) { hit.w.push(m.widthFraction); hit.h.push(m.heightFraction); hit.ix.push(m.insetXFraction); hit.iy.push(m.insetYFraction); hit.items.push(m); }
      else clusters.push({ w: [m.widthFraction], h: [m.heightFraction], ix: [m.insetXFraction], iy: [m.insetYFraction], items: [m] });
    }
    clusters.sort((a, b) => (b.items.length - a.items.length) || (median(b.w) - median(a.w)) || (median(b.h) - median(a.h)) || (median(a.ix) - median(b.ix)) || (median(a.iy) - median(b.iy)));
    const anchorOf = (items: readonly Candidate[]): BrandMarkScaleAnchor => ({
      widthFraction: median(items.map(m => m.widthFraction)),
      heightFraction: median(items.map(m => m.heightFraction)),
      insetXFraction: median(items.map(m => m.insetXFraction)),
      insetYFraction: median(items.map(m => m.insetYFraction)),
      count: items.length,
    });
    const allAnchors = clusters.map(c => anchorOf(c.items));
    // Never average across very different source resolutions (for example 320 px thumbnails mixed with 1000 px
    // photos): build the primary template from the sharpest resolution band that meets `minimumWitnesses`.
    const primaryBands = partitionScaleBands(clusters[0]!.items);
    const primaryPick = pickSharpestWitnessBand(primaryBands);
    const sharpAnchor = anchorOf(primaryPick.items);
    const sameAnchor = (a: BrandMarkScaleAnchor, b: BrandMarkScaleAnchor) =>
      Math.abs(a.widthFraction - b.widthFraction) <= 0.003
      && Math.abs(a.heightFraction - b.heightFraction) <= 0.003
      && Math.abs(a.insetXFraction - b.insetXFraction) <= 0.003
      && Math.abs(a.insetYFraction - b.insetYFraction) <= 0.003;
    const primaryAnchors = allAnchors.some(a => sameAnchor(a, sharpAnchor))
      ? allAnchors
      : [sharpAnchor, ...allAnchors];
    const primary = buildClusterTemplate(primaryPick.items, members[0]!.corner, distinctCount, members.length, primaryAnchors);
    if (!primary) continue;
    templates.push(primary);
    // If a lower-resolution band inside the primary fractional-size cluster still diverges from the sharp primary
    // template even after scale-matched comparison, keep a dedicated band template so small photos stay matched.
    for (let bi = primaryPick.usedBands; bi < primaryBands.length; bi++) {
      const band = primaryBands[bi]!;
      const bandWitnesses = countDistinctProducts(band);
      if (bandWitnesses < minimumWitnesses) continue;
      const medianAgree = median(band.map(m => sampleAgreementWithTemplate(primary.patchRgba, m)));
      if (medianAgree >= 0.92) continue;
      const sub = buildClusterTemplate(band, members[0]!.corner, bandWitnesses, band.length, [anchorOf(band)]);
      if (sub) templates.push(sub);
    }
    // When a secondary size/resolution tier has its own >= minimumWitnesses distinct products and its aspect or
    // resampling shifts relative to the primary tier, emit a dedicated template so adding high-res photos never
    // degrades matching on a smaller-resolution tier.
    for (let ci = 1; ci < clusters.length; ci++) {
      const cluster = clusters[ci]!;
      const clusterWitnesses = countDistinctProducts(cluster.items);
      if (clusterWitnesses < minimumWitnesses) continue;
      const medianAgree = median(cluster.items.map(m => sampleAgreementWithTemplate(primary.patchRgba, m)));
      if (medianAgree >= 0.94) continue;
      const clusterBands = partitionScaleBands(cluster.items);
      const clusterPick = pickSharpestWitnessBand(clusterBands);
      const sub = buildClusterTemplate(clusterPick.items, members[0]!.corner, clusterWitnesses, cluster.items.length, [allAnchors[ci]!]);
      if (sub) templates.push(sub);
    }
  }
  templates.sort((a, b) => (b.witnesses - a.witnesses) || (b.members - a.members) || a.corner.localeCompare(b.corner) || compareBytes(a.patchRgba, b.patchRgba));
  const namedTemplates = templates.map((t, i) => ({ ...t, id: `mark-${i + 1}-${t.corner}` }));
  const overlayTemplates = learnRepeatedOverlays(
    ordered.map(e => e.overlayGrid),
    fingerprints,
    namedTemplates,
    minimumWitnesses,
  );
  return {
    templates: namedTemplates,
    ...(overlayTemplates.length ? { overlayTemplates } : {}),
    photos: entries.length,
    distinctPhotos,
  };
}

/** Learns the marks a set of photos share. Fewer photos than `minimumWitnesses` can never yield one. */
export function learnBrandMarks(
  images: readonly BrandMarkRaster[],
  options: { readonly minimumWitnesses?: number; readonly maxEdge?: number | null } = {},
): BrandMarkSet {
  const learner = createBrandMarkLearner({ ...options, maxEdge: options.maxEdge ?? null });
  for (const image of images) learner.add(image);
  return learner.finish();
}

/** Proposes geometry for a single-photo review without granting the batch runner's template match. */
export function proposeDetachedCornerMarks(
  image: BrandMarkRaster,
): readonly { readonly corner: BrandMarkCorner; readonly box: BrandMarkBox; readonly backgroundRgb: readonly [number, number, number] }[] {
  return CORNERS.flatMap(corner => {
    const candidate = detachedCornerCandidate(image, 0, corner);
    return candidate ? [{ corner, box: candidate.box, backgroundRgb: candidate.backdrop }] : [];
  });
}

/** Finds one learned mark on a photo, or null. A transparent photo never carries one. */
export function findBrandMark(image: BrandMarkRaster, set: BrandMarkSet): BrandMarkFinding | null {
  return withResampleScope(image, () => findBrandMarkInScope(image, set), true);
}

function findBrandMarkInScope(image: BrandMarkRaster, set: BrandMarkSet): BrandMarkFinding | null {
  const R = BRAND_MARK_RULES;
  if (!set.templates.length || image.width < 80 || image.height < 80 || image.rgba.length !== image.width * image.height * 4) return null;
  let transparent = 0;
  const stride = Math.max(1, Math.floor(image.width * image.height / 4096));
  for (let i = 0; i < image.width * image.height; i += stride) if (image.rgba[i * 4 + 3]! < 240) transparent++;
  if (transparent > 20) return null;
  const validTemplates = set.templates.filter(t => validateBrandMarkTemplatePatch(t.patchRgba, t.patchInk).ok);
  if (!validTemplates.length) return null;
  type Match = { template: BrandMarkTemplate; box: BrandMarkBox; correlation: number; difference: number };
  let best: Match | null = null;
  const consider = (template: BrandMarkTemplate, box: BrandMarkBox, agreement: { correlation: number; difference: number }) => {
    if (agreement.correlation >= R.matchCorrelation && agreement.difference <= R.matchDifference && (!best || agreement.correlation > best.correlation)) best = { template, box, ...agreement };
  };
  for (const template of validTemplates) {
    const direct = detachedCornerCandidate(image, 0, template.corner);
    if (direct) {
      const scaled = prepareTemplateForBoxSize(template.patchRgba, direct.box.width, direct.box.height);
      const directAgreement = patchAgreementForBox(template.patchRgba, image, direct.box, scaled);
      consider(template, direct.box, directAgreement);
      if (directAgreement.correlation < 0.90) {
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          if (!dx && !dy) continue;
          const box = { ...direct.box, x: direct.box.x + dx, y: direct.box.y + dy };
          if (box.x < 0 || box.y < 0 || box.x + box.width > image.width || box.y + box.height > image.height) continue;
          const next = patchAgreementForBox(template.patchRgba, image, box, scaled);
          if (next.correlation > directAgreement.correlation + 0.01) consider(template, box, next);
        }
      }
    }
  }
  const directBest = best as Match | null;
  let anchorBest: Match | null = null;
  const considerAnchor = (template: BrandMarkTemplate, box: BrandMarkBox, agreement: { correlation: number; difference: number }) => {
    if (agreement.correlation >= R.matchCorrelation && agreement.difference <= R.matchDifference && (!anchorBest || agreement.correlation > anchorBest.correlation)) {
      anchorBest = { template, box, ...agreement };
    }
  };
  const refineAnchor = (cand: Match | null): Match | null => {
    if (!cand || cand.correlation >= 0.995) return cand;
    let refined = cand;
    const scaled = prepareTemplateForBoxSize(cand.template.patchRgba, cand.box.width, cand.box.height);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (!dx && !dy) continue;
      const box = { ...cand.box, x: cand.box.x + dx, y: cand.box.y + dy };
      if (box.x < 0 || box.y < 0 || box.x + box.width > image.width || box.y + box.height > image.height) continue;
      const agreement = patchAgreementForBox(cand.template.patchRgba, image, box, scaled);
      if (agreement.correlation > refined.correlation && agreement.difference <= R.matchDifference) {
        refined = { template: cand.template, box, ...agreement };
      }
    }
    return refined;
  };
  const searchScales = (scales: readonly (readonly [number, number])[]) => {
    for (const template of validTemplates) for (const anchor of template.scaleAnchors) {
      for (const [sx, sy] of scales) {
        const bw = Math.max(16, Math.round(image.width * anchor.widthFraction * sx)), bh = Math.max(8, Math.round(image.height * anchor.heightFraction * sy));
        const insetX = Math.round(image.width * anchor.insetXFraction), insetY = Math.round(image.height * anchor.insetYFraction);
        const baseX = right(template.corner) ? image.width - bw - insetX : insetX, baseY = bottom(template.corner) ? image.height - bh - insetY : insetY;
        const stepX = Math.max(1, Math.round(image.width * 0.003)), stepY = Math.max(1, Math.round(image.height * 0.003));
        const scaled = prepareTemplateForBoxSize(template.patchRgba, bw, bh);
        for (let ky = -5; ky <= 5; ky++) {
          const y = baseY + ky * stepY;
          if (y < 0 || y + bh > image.height) continue;
          for (let kx = -5; kx <= 5; kx++) {
            const x = baseX + kx * stepX;
            if (x < 0 || x + bw > image.width) continue;
            const box = { x, y, width: bw, height: bh };
            considerAnchor(template, box, patchAgreementForBox(template.patchRgba, image, box, scaled));
          }
        }
      }
    }
  };
  // Always evaluate exact learned scale anchors alongside `direct`, refining the best coarse-grid anchor within ±2 px
  // before comparing against `direct` so a step > 1 grid cannot straddle the peak and leave `direct` on a shifted box.
  searchScales([[1, 1]]);
  anchorBest = refineAnchor(anchorBest);
  if (!directBest && !anchorBest) {
    searchScales([[1.01, 0.92], [0.95, 0.95], [1.05, 1.05]]);
    anchorBest = refineAnchor(anchorBest);
  }
  if (anchorBest && (!directBest || anchorBest.correlation >= directBest.correlation + 0.008)) {
    best = anchorBest;
  }
  const match = best as Match | null;
  if (!match) return null;
  return describeFinding(image, match.template, match.box, match.correlation);
}

// ── 5. Template Verification and Mask Derivation ─────────────────────────────

export interface VerifiedBrandMarkTemplate {
  readonly matched: true;
  readonly correlation: number;
  readonly difference: number;
  readonly alignedBox: BrandMarkBox;
  readonly box: BrandMarkBox;
  readonly ink: Uint8Array;
  readonly onPlainBackground: boolean;
  readonly touchesProduct: boolean;
  readonly hasUnexplainedInk: boolean;
  readonly gapToProduct: number;
  readonly backgroundRgb: readonly [number, number, number];
}

type FrameForegroundParts = { readonly rawParts: ReturnType<typeof labelComponents>; readonly faintParts: ReturnType<typeof labelComponents> };

/**
 * The whole frame's foreground (beyond `faintLinkDistance`, and beyond the ink distance) from `backgroundRgb`, labelled.
 * It depends only on the photo and those two values, so inside a resample scope on this photo neighbouring boxes
 * that measure the same backdrop share one labelling (callers only read it).
 */
function frameForegroundParts(image: BrandMarkRaster, backgroundRgb: readonly [number, number, number], faintLinkDistance: number): FrameForegroundParts {
  const scope = resampleScope;
  const scoped = scope && scope.image.rgba === image.rgba && scope.image.width === image.width && scope.image.height === image.height;
  const key = `${backgroundRgb[0]},${backgroundRgb[1]},${backgroundRgb[2]},${faintLinkDistance}`;
  const cached = scoped ? scope.frameParts.get(key) : undefined;
  if (cached) { brandMarkResampleProbe.frameHits++; return cached; }
  const { width, height, rgba } = image;
  const rawFg = new Uint8Array(width * height);
  const faintFg = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const dist = channelDistance(rgba, i * 4, backgroundRgb);
    if (dist > faintLinkDistance) {
      faintFg[i] = 1;
      if (dist > BRAND_MARK_RULES.inkDistance) rawFg[i] = 1;
    }
  }
  const parts = { rawParts: labelComponents(rawFg, width, height, 8), faintParts: labelComponents(faintFg, width, height, 8) };
  brandMarkResampleProbe.frameLabellings++;
  brandMarkResampleProbe.frameLog?.push({ rgba: image.rgba, key, photo: !!scoped && photoScopes.get(image.rgba) === scope });
  if (scoped) scope.frameParts.set(key, parts);
  return parts;
}

/**
 * The background of a `96 × 32` template patch: the median of the most common light colour bucket and its neighbours.
 * With `neutral`, only near-neutral light pixels count (paper photographed white). Without it, any light colour counts,
 * but the colour must also be what surrounds the mark (most light cells of the patch's outer ring, and a tenth of the ring), so a tinted
 * backdrop is measured from the patch itself instead of being assumed white.
 */
function templateBackdrop(patchRgba: Uint8Array, neutral: boolean): [number, number, number] | null {
  const total = PW * PH;
  const buckets = new Map<number, number[]>();
  const keyOf = (i: number) => ((patchRgba[i * 4]! >> 3) << 10) | ((patchRgba[i * 4 + 1]! >> 3) << 5) | (patchRgba[i * 4 + 2]! >> 3);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = patchRgba[p]!, g = patchRgba[p + 1]!, b = patchRgba[p + 2]!;
    const minC = Math.min(r, g, b), maxC = Math.max(r, g, b);
    if (minC >= 175 && (!neutral || maxC - minC <= 32)) {
      const key = keyOf(i);
      const list = buckets.get(key);
      if (list) list.push(i);
      else buckets.set(key, [i]);
    }
  }
  // Paper photographed white clips into the top bucket; a tinted backdrop straddles bucket edges, so it is chosen by
  // the count of its bucket and the bucket's neighbours together.
  const score = (key: number) => {
    if (neutral) return buckets.get(key)!.length;
    let sum = 0;
    const r = (key >> 10) & 31, g = (key >> 5) & 31, b = key & 31;
    for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
      const nr = r + dr, ng = g + dg, nb = b + db;
      if (nr >= 0 && nr <= 31 && ng >= 0 && ng <= 31 && nb >= 0 && nb <= 31) sum += buckets.get((nr << 10) | (ng << 5) | nb)?.length ?? 0;
    }
    return sum;
  };
  let bestKey = -1, bestCount = 0;
  for (const key of buckets.keys()) {
    const count = score(key);
    if (count > bestCount || (count === bestCount && key > bestKey)) {
      bestKey = key;
      bestCount = count;
    }
  }
  if (bestKey < 0 || bestCount < Math.ceil(total * 0.05)) return null;
  const kr = (bestKey >> 10) & 31, kg = (bestKey >> 5) & 31, kb = bestKey & 31;
  const near = (key: number) => Math.abs(((key >> 10) & 31) - kr) <= 1 && Math.abs(((key >> 5) & 31) - kg) <= 1 && Math.abs((key & 31) - kb) <= 1;
  const bgCh: [number[], number[], number[]] = [[], [], []];
  for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
    const nr = kr + dr, ng = kg + dg, nb = kb + db;
    if (nr < 0 || nr > 31 || ng < 0 || ng > 31 || nb < 0 || nb > 31) continue;
    const list = buckets.get((nr << 10) | (ng << 5) | nb);
    if (!list) continue;
    for (const i of list) {
      bgCh[0].push(patchRgba[i * 4]!);
      bgCh[1].push(patchRgba[i * 4 + 1]!);
      bgCh[2].push(patchRgba[i * 4 + 2]!);
    }
  }
  if (bgCh[0].length < Math.ceil(total * 0.08)) return null;
  if (!neutral) {
    let ring = 0, ringLight = 0, ringBg = 0;
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
      if (y !== 0 && y !== PH - 1 && x !== 0 && x !== PW - 1) continue;
      ring++;
      const i = y * PW + x;
      if (Math.min(patchRgba[i * 4]!, patchRgba[i * 4 + 1]!, patchRgba[i * 4 + 2]!) < 175) continue;
      ringLight++;
      if (near(keyOf(i))) ringBg++;
    }
    if (ringBg < ring * 0.1 || ringBg < ringLight * 0.5) return null;
  }
  return [median(bgCh[0]), median(bgCh[1]), median(bgCh[2])];
}

/**
 * Derives a `96 × 32` template's ink support strictly from its own RGB pixels against its own background: bright
 * neutral paper, or else the light tinted backdrop measured around the mark (see `templateBackdrop`). Used identically during learning, file parsing, and per-photo runtime verification so supplied
 * `patchInk` bits can never authorize clearing background or product pixels.
 */
export function deriveBrandMarkTemplateInk(patchRgba: Uint8Array): {
  readonly ok: true;
  readonly patchBg: readonly [number, number, number];
  readonly derivedInk: Uint8Array;
} | { readonly ok: false } {
  const total = PW * PH;
  if (!(patchRgba instanceof Uint8Array) || patchRgba.length !== total * 4) return { ok: false };
  const patchBg = templateBackdrop(patchRgba, true) ?? templateBackdrop(patchRgba, false);
  if (!patchBg) return { ok: false };
  const derivedInk = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    derivedInk[i] = channelDistance(patchRgba, i * 4, patchBg) > 15 ? 1 : 0;
  }
  return { ok: true, patchBg, derivedInk };
}

/**
 * Validates that a `96 × 32` brand-mark template patch has bounded ink coverage (never an all-covered block),
 * real graphic contrast against its background cells, `patchInk` byte-identical to the ink derived from `patchRgba`,
 * and alpha consistent with that derived ink. Used by runtime verification before clearing pixels.
 */
export function validateBrandMarkTemplatePatch(
  patchRgba: Uint8Array,
  patchInk: Uint8Array,
): {
  readonly ok: true;
  readonly patchBg: readonly [number, number, number];
  readonly derivedInk: Uint8Array;
} | { readonly ok: false } {
  const total = PW * PH;
  if (!(patchRgba instanceof Uint8Array) || patchRgba.length !== total * 4
    || !(patchInk instanceof Uint8Array) || patchInk.length !== total) {
    return { ok: false };
  }
  const derived = deriveBrandMarkTemplateInk(patchRgba);
  if (!derived.ok) return { ok: false };
  const { patchBg, derivedInk } = derived;

  let activeInkCells = 0;
  let alphaCells = 0;
  let lumSum = 0;
  let lumSqSum = 0;
  let inkAlphaCells = 0;
  let nonInkAlphaCells = 0;
  for (let i = 0; i < total; i++) {
    const v = patchInk[i]!;
    if (v !== 0 && v !== 1) return { ok: false };
    // Reject any template whose declared ink differs by even one cell from ink derived from patchRgba.
    if (v !== derivedInk[i]) return { ok: false };
    const alpha = patchRgba[i * 4 + 3]!;
    if (alpha > 0) alphaCells++;
    const lum = luminance(patchRgba, i * 4);
    lumSum += lum;
    lumSqSum += lum * lum;
    if (derivedInk[i] === 1) {
      activeInkCells++;
      if (alpha > 0) inkAlphaCells++;
    } else if (alpha > 0) {
      const diff = channelDistance(patchRgba, i * 4, patchBg);
      if (diff < 4 || alpha > 64) return { ok: false };
      nonInkAlphaCells++;
    }
  }
  const minInk = Math.ceil(total * 0.02);
  const maxInk = Math.floor(total * 0.90);
  const maxAlpha = Math.floor(total * 0.92);
  if (activeInkCells < minInk || activeInkCells > maxInk || alphaCells > maxAlpha) {
    return { ok: false };
  }
  const meanLum = lumSum / total;
  const stdLum = Math.sqrt(Math.max(0, lumSqSum / total - meanLum * meanLum));
  if (stdLum < 8) return { ok: false };
  if (nonInkAlphaCells > Math.ceil(total * 0.12)) return { ok: false };
  if (inkAlphaCells < Math.ceil(activeInkCells * 0.50)) return { ok: false };
  return { ok: true, patchBg, derivedInk };
}

/**
 * Checks whether a photo pixel at `(cx, cy)` matches the template's stroke colour in the local `3 × 3` patch
 * neighborhood along the blend ray from `backgroundRgb` through the template ink colour. Boundary cells allow a
 * steeper ray scale so 1-px dark outlines blurred by median template resampling still match their sharp photo stroke,
 * while different hues or darker objects over light solid fills fail.
 */
function photoPixelMatchesTemplateColor(
  rgba: Uint8Array,
  p: number,
  backgroundRgb: readonly [number, number, number],
  templatePatchRgba: Uint8Array,
  derivedInk: Uint8Array,
  patchBg: readonly [number, number, number],
  cx: number,
  cy: number,
  requireCenterInk: boolean,
): boolean {
  if (requireCenterInk && !derivedInk[cy * PW + cx]) return false;
  const maxScale = 2.6;
  const dr = rgba[p]! - backgroundRgb[0], dg = rgba[p + 1]! - backgroundRgb[1], db = rgba[p + 2]! - backgroundRgb[2];
  let bestErr = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    const ny = cy + dy;
    if (ny < 0 || ny >= PH) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx;
      if (nx < 0 || nx >= PW || !derivedInk[ny * PW + nx]) continue;
      const tp = (ny * PW + nx) * 4;
      const vr = templatePatchRgba[tp]! - patchBg[0];
      const vg = templatePatchRgba[tp + 1]! - patchBg[1];
      const vb = templatePatchRgba[tp + 2]! - patchBg[2];
      const vv = vr * vr + vg * vg + vb * vb;
      if (vv < 64) continue;
      const t = Math.max(0, Math.min(maxScale, (dr * vr + dg * vg + db * vb) / vv));
      const err = Math.max(Math.abs(dr - t * vr), Math.abs(dg - t * vg), Math.abs(db - t * vb));
      if (err < bestErr) bestErr = err;
    }
  }
    if (bestErr <= 44) return true;

  // High-resolution dark lettering over a coloured pill fill (such as black text inside a blue badge) averages
  // with the fill colour in the 96 × 32 template. Accept a dark photo stroke only along a genuine local
  // light-to-dark stroke transition already present in the template's 3 × 3 neighborhood (uniform fills have
  // no transition, so a dark foreign object placed on a solid badge region still fails).
  if (!derivedInk[cy * PW + cx]) return false;
  let lightR = 0, lightG = 0, lightB = 0, lightLum = -1;
  let darkR = 255, darkG = 255, darkB = 255, darkLum = 256;
  for (let dy = -1; dy <= 1; dy++) {
    const ny = cy + dy;
    if (ny < 0 || ny >= PH) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = cx + dx;
      if (nx < 0 || nx >= PW) continue;
      const tp = (ny * PW + nx) * 4;
      const tr = templatePatchRgba[tp]!, tg = templatePatchRgba[tp + 1]!, tb = templatePatchRgba[tp + 2]!;
      const tLum = 0.299 * tr + 0.587 * tg + 0.114 * tb;
      if (tLum > lightLum) { lightLum = tLum; lightR = tr; lightG = tg; lightB = tb; }
      if (derivedInk[ny * PW + nx] && tLum < darkLum) { darkLum = tLum; darkR = tr; darkG = tg; darkB = tb; }
    }
  }
  const photoLum = luminance(rgba, p);
  if (lightLum - darkLum < 24 || photoLum > darkLum + 12) return false;
  const vr = darkR - lightR, vg = darkG - lightG, vb = darkB - lightB;
  const vv = vr * vr + vg * vg + vb * vb;
  if (vv < 64) return false;
  const pr = rgba[p]! - lightR, pg = rgba[p + 1]! - lightG, pb = rgba[p + 2]! - lightB;
  const t = Math.max(0.5, Math.min(3.2, (pr * vr + pg * vg + pb * vb) / vv));
  const localErr = Math.max(Math.abs(pr - t * vr), Math.abs(pg - t * vg), Math.abs(pb - t * vb));
  return localErr <= 44;
}

/**
 * Re-verifies a candidate mark against its `96 × 32` template patch directly on `image.rgba` within a bounded
 * ±`BRAND_MARK_RULES.alignmentSearchRadiusPx` (±1 px) document-size shift search and derives the exact pixels
 * explained by the template's derived ink and colour. Unmasked product connected components are never cleared:
 * any overlap with a product component marks `touchesProduct` true, and any unexplained dark ink inside
 * `alignedBox` or connected to the mark sets `hasUnexplainedInk` true and blocks clearing.
 */
export function verifyBrandMarkTemplateOnSource(
  image: BrandMarkRaster,
  input: {
    readonly corner: BrandMarkCorner;
    readonly templateBox: BrandMarkBox;
    readonly templatePatchRgba: Uint8Array;
    readonly templatePatchInk: Uint8Array;
  },
): VerifiedBrandMarkTemplate | { readonly matched: false } {
  return withResampleScope(image, () => verifyBrandMarkTemplateInScope(image, input));
}

function verifyBrandMarkTemplateInScope(
  image: BrandMarkRaster,
  input: Parameters<typeof verifyBrandMarkTemplateOnSource>[1],
): VerifiedBrandMarkTemplate | { readonly matched: false } {
  const R = BRAND_MARK_RULES;
  const searchRadius = R.alignmentSearchRadiusPx;
  const { width, height, rgba } = image;
  const { corner, templateBox: rawBox, templatePatchRgba, templatePatchInk } = input;
  if (!CORNERS.includes(corner) || width < 64 || height < 64 || rgba.length !== width * height * 4
    || !(templatePatchRgba instanceof Uint8Array) || templatePatchRgba.length !== PW * PH * 4
    || !(templatePatchInk instanceof Uint8Array) || templatePatchInk.length !== PW * PH
    || !Number.isSafeInteger(rawBox.x) || !Number.isSafeInteger(rawBox.y)
    || !Number.isSafeInteger(rawBox.width) || !Number.isSafeInteger(rawBox.height)
    || rawBox.x < 0 || rawBox.y < 0 || rawBox.width < 8 || rawBox.height < 4
    || rawBox.x + rawBox.width > width || rawBox.y + rawBox.height > height
    || rawBox.width > width * 0.40 || rawBox.height > height * 0.20 || rawBox.width * rawBox.height > width * height * 0.10) {
    return { matched: false };
  }
  const rawInsetX = right(corner) ? width - (rawBox.x + rawBox.width) : rawBox.x;
  const rawInsetY = bottom(corner) ? height - (rawBox.y + rawBox.height) : rawBox.y;
  if (rawInsetX > width * 0.12 || rawInsetY > height * 0.12) return { matched: false };

  const patchCheck = validateBrandMarkTemplatePatch(templatePatchRgba, templatePatchInk);
  if (!patchCheck.ok) return { matched: false };
  const { patchBg, derivedInk } = patchCheck;

  // Photo-side shift search stays strictly within ±searchRadius (±1 px) of rawBox so a template learned at 768 px
  // can settle by 1 px at full size while any shift of 2 px or more remains held. Require a meaningful correlation
  // gain (> 0.01) before moving off rawBox so a tight corner box stays aligned.
  let bestDx = 0, bestDy = 0;
  const scaledTemplate = prepareTemplateForBoxSize(templatePatchRgba, rawBox.width, rawBox.height);
  let agreement = patchAgreementForBox(templatePatchRgba, image, rawBox, scaledTemplate);
  const zeroCorrelation = agreement.correlation;
  for (let dy = -searchRadius; dy <= searchRadius; dy++) {
    for (let dx = -searchRadius; dx <= searchRadius; dx++) {
      if (!dx && !dy) continue;
      const sx = rawBox.x + dx, sy = rawBox.y + dy;
      if (sx < 0 || sy < 0 || sx + rawBox.width > width || sy + rawBox.height > height) continue;
      const next = patchAgreementForBox(templatePatchRgba, image, { x: sx, y: sy, width: rawBox.width, height: rawBox.height }, scaledTemplate);
      const minGain = bestDx === 0 && bestDy === 0 ? 0.01 : 1e-6;
      if (
        next.correlation > Math.max(agreement.correlation + minGain, zeroCorrelation + 0.01)
        || (bestDx !== 0 || bestDy !== 0)
          && Math.abs(next.correlation - agreement.correlation) <= 1e-6
          && (dx * dx + dy * dy < bestDx * bestDx + bestDy * bestDy || next.difference < agreement.difference)
      ) {
        agreement = next;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  if (agreement.correlation < R.matchCorrelation || agreement.difference > R.matchDifference) {
    return { matched: false };
  }
  const verifyAtBox = (
    box: BrandMarkBox,
    boxAgreement: { readonly correlation: number; readonly difference: number },
  ): (VerifiedBrandMarkTemplate & { readonly hasMissingExpectedInk: boolean }) | { readonly matched: false } => {
  const insetX = right(corner) ? width - (box.x + box.width) : box.x;
  const insetY = bottom(corner) ? height - (box.y + box.height) : box.y;
  if (insetX > width * 0.12 || insetY > height * 0.12) return { matched: false };

  const { rgb: cornerRgb, plain: cornerPlain } = cornerBackdrop(image, cornerWindow(width, height, corner), corner);
  // Probe inward from the corner: a logo pasted on a card over a full-bleed photo has no backdrop there.
  const ring: number[][] = [[], [], []];
  let clean = 0, total = 0;
  const probe = Math.max(3, Math.round(Math.min(width, height) * 0.025));
  const sample = (x: number, y: number) => {
    const p = (y * width + x) * 4;
    total++;
    if (rgba[p + 3]! >= 240 && channelDistance(rgba, p, cornerRgb) <= 20) {
      clean++;
      for (let c = 0; c < 3; c++) ring[c]!.push(rgba[p + c]!);
    }
  };
  const inwardY = bottom(corner) ? box.y - probe : box.y + box.height - 1 + probe;
  const inwardX = right(corner) ? box.x - probe : box.x + box.width - 1 + probe;
  if (inwardY >= 0 && inwardY < height) for (let x = Math.max(0, box.x - probe); x < Math.min(width, box.x + box.width); x++) sample(x, inwardY);
  if (inwardX >= 0 && inwardX < width) for (let y = Math.max(0, box.y - probe); y < Math.min(height, box.y + box.height); y++) sample(inwardX, y);
  let frameClean = 0, frameTotal = 0, transparentBorder = false;
  const frame = (x: number, y: number) => {
    const p = (y * width + x) * 4;
    if (rgba[p + 3]! < 240) transparentBorder = true;
    frameTotal++;
    if (channelDistance(rgba, p, cornerRgb) <= 24) frameClean++;
  };
  for (let x = 0; x < width; x += 2) { frame(x, 0); frame(x, height - 1); }
  for (let y = 0; y < height; y += 2) { frame(0, y); frame(width - 1, y); }
  const backgroundRgb: [number, number, number] = ring[0]!.length >= 8 ? [median(ring[0]!), median(ring[1]!), median(ring[2]!)] : cornerRgb;

  // Estimate the plain backdrop's own noise from the corner's outer edges (behind the mark, where an inward cable
  // never crosses) so faint links (such as a near-white cable) above backdrop noise still count as connected.
  const win = cornerWindow(width, height, corner);
  const outerY = bottom(corner) ? [height - 1, Math.max(0, height - 2)] : [0, Math.min(height - 1, 1)];
  const outerX = right(corner) ? [width - 1, Math.max(0, width - 2)] : [0, Math.min(width - 1, 1)];
  const backdropDists: number[] = [];
  const sampleBackdropNoise = (x: number, y: number) => {
    const p = (y * width + x) * 4;
    if (rgba[p + 3]! < 240) return;
    const d = channelDistance(rgba, p, backgroundRgb);
    if (d <= R.inkDistance) backdropDists.push(d);
  };
  for (let x = win.x; x < win.x + win.width; x++) for (const y of outerY) sampleBackdropNoise(x, y);
  for (let y = win.y; y < win.y + win.height; y++) for (const x of outerX) sampleBackdropNoise(x, y);
  backdropDists.sort((a, b) => a - b);
  const backdropNoise = backdropDists.length
    ? backdropDists[Math.min(backdropDists.length - 1, Math.floor(backdropDists.length * 0.95))]!
    : 0;
  const faintLinkDistance = Math.min(R.inkDistance, Math.max(10, Math.ceil(backdropNoise * 2 + 6)));

  // Label unmasked foreground components across the whole frame BEFORE touching template ink so a cable fitting
  // or product leg connected to the main product can never be severed and erased by a template.
  const { rawParts, faintParts } = frameForegroundParts(image, backgroundRgb, faintLinkDistance);
  const extendsInward = (b: BrandMarkBox) =>
    (right(corner) ? b.x < box.x - 3 : b.x + b.width > box.x + box.width + 3)
    || (bottom(corner) ? b.y < box.y - 3 : b.y + b.height > box.y + box.height + 3);
  const productCompIds = new Set(rawParts.components.filter(c => c.pixels >= 12 && extendsInward(c.box)).map(c => c.id));
  // Membership by label as typed flags (label 0, the backdrop, is never a member): the same sets as before, read per
  // pixel without hashing.
  const productLabel = new Uint8Array(rawParts.components.length + 1);
  for (const id of productCompIds) productLabel[id] = 1;
  const faintProductLabel = new Uint8Array(faintParts.components.length + 1);
  const rawLabels = rawParts.labels, faintLabels = faintParts.labels;
  for (let i = 0; i < width * height; i++) {
    if (productLabel[rawLabels[i]!]) {
      const fl = faintLabels[i]!;
      if (fl > 0) faintProductLabel[fl] = 1;
    }
  }
  const isProductComp = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && productLabel[rawLabels[y * width + x]!] === 1;
  const isFaintConnectedToProduct = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && faintProductLabel[faintLabels[y * width + x]!] === 1;

  // Explain ink strictly where BOTH the template has derived ink AND the photo pixel matches the template's
  // colour there within tolerance. Any pixel belonging to a product connected component (including via a faint
  // link above backdrop noise) is never cleared.
  const matchedInk = new Uint8Array(width * height);
  const coreInk = new Uint8Array(width * height);
  let overlapsProductComp = false;
  for (let y = box.y; y < box.y + box.height && !overlapsProductComp; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (isFaintConnectedToProduct(x, y)) {
        overlapsProductComp = true;
        break;
      }
    }
  }
  // For small photos whose mark box is smaller than `96 × 32`, also allow colour matching against the template
  // resampled and gently blurred to the photo's own scale so JPEG/downscale softness matches a sharp template.
  const photoScaleTemplatePatch = scaledTemplate
    ? resamplePatchRgba(scaledTemplate.blurred, scaledTemplate.tw, scaledTemplate.th, PW, PH)
    : null;
  const matchesTemplateAt = (p: number, cx: number, cy: number) =>
    photoPixelMatchesTemplateColor(rgba, p, backgroundRgb, templatePatchRgba, derivedInk, patchBg, cx, cy, false)
    || (photoScaleTemplatePatch !== null
      && photoPixelMatchesTemplateColor(rgba, p, backgroundRgb, photoScaleTemplatePatch, derivedInk, patchBg, cx, cy, false));

  for (let y = box.y; y < box.y + box.height; y++) {
    const vStart = (y - box.y) * PH / box.height;
    const vEnd = (y - box.y + 1) * PH / box.height;
    const fv = (vStart + vEnd) * 0.5 - 0.5;
    const cy = Math.min(PH - 1, Math.max(0, Math.round(fv)));
    const v0 = Math.max(0, Math.min(Math.floor(vStart), Math.floor(fv)));
    const v1 = Math.min(PH - 1, Math.max(Math.ceil(vEnd) - 1, Math.ceil(fv)));
    for (let x = box.x; x < box.x + box.width; x++) {
      const uStart = (x - box.x) * PW / box.width;
      const uEnd = (x - box.x + 1) * PW / box.width;
      const fu = (uStart + uEnd) * 0.5 - 0.5;
      const cx = Math.min(PW - 1, Math.max(0, Math.round(fu)));
      const u0 = Math.max(0, Math.min(Math.floor(uStart), Math.floor(fu)));
      const u1 = Math.min(PW - 1, Math.max(Math.ceil(uEnd) - 1, Math.ceil(fu)));
      let inFootprintInk = false;
      for (let py = v0; py <= v1 && !inFootprintInk; py++) {
        for (let px = u0; px <= u1; px++) {
          if (derivedInk[py * PW + px] === 1) { inFootprintInk = true; break; }
        }
      }
      if (!inFootprintInk) continue;
      const i = y * width + x, p = i * 4;
      if (isProductComp(x, y) || isFaintConnectedToProduct(x, y)) {
        if (channelDistance(rgba, p, backgroundRgb) > faintLinkDistance) overlapsProductComp = true;
        continue;
      }
      const dist = channelDistance(rgba, p, backgroundRgb);
      if (dist > 10 && matchesTemplateAt(p, cx, cy)) {
        matchedInk[i] = 1;
        if (dist > 38) coreInk[i] = 1;
      }
    }
  }

  // Allow at most a 1-px photo-space antialias fringe immediately touching matched ink (faint or colour-matched
  // resampling edge only, never dark unexplained ink or product pixels).
  const full = matchedInk.slice();
  const wx0 = Math.max(0, box.x - 1), wy0 = Math.max(0, box.y - 1);
  const wx1 = Math.min(width - 1, box.x + box.width), wy1 = Math.min(height - 1, box.y + box.height);
  for (let y = wy0; y <= wy1; y++) {
    const cy = Math.min(PH - 1, Math.max(0, Math.floor((y - box.y + 0.5) * PH / box.height)));
    for (let x = wx0; x <= wx1; x++) {
      const i = y * width + x;
      if (full[i] || isProductComp(x, y) || isFaintConnectedToProduct(x, y)) continue;
      let touchesMatched = false;
      let adjacentSolidProduct = false;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const ni = ny * width + nx;
          if (matchedInk[ni]) touchesMatched = true;
          if (isProductComp(nx, ny) && channelDistance(rgba, ni * 4, backgroundRgb) > 38) adjacentSolidProduct = true;
        }
      }
      if (!touchesMatched || adjacentSolidProduct) continue;
      const p = i * 4;
      const dist = channelDistance(rgba, p, backgroundRgb);
      if (dist <= 8) continue;
      const cx = Math.min(PW - 1, Math.max(0, Math.floor((x - box.x + 0.5) * PW / box.width)));
      const matchesNeighbor = matchesTemplateAt(p, cx, cy);
      if (matchesNeighbor && dist <= 165) {
        full[i] = 1;
      }
    }
  }

  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = wy0; y <= wy1; y++) {
    for (let x = wx0; x <= wx1; x++) {
      if (!full[y * width + x]) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  const finalBox = maxX < 0 ? box : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };

  // Measure gap between mark pixels and any unmasked product connected component within 32 px.
  let gapSquared = overlapsProductComp ? 0 : Infinity;
  const reach = 32;
  const rx0 = Math.max(0, box.x - reach), ry0 = Math.max(0, box.y - reach);
  const rx1 = Math.min(width - 1, box.x + box.width - 1 + reach), ry1 = Math.min(height - 1, box.y + box.height - 1 + reach);
  if (gapSquared > 0) {
    const markCoords: [number, number][] = [];
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        if (coreInk[y * width + x] || matchedInk[y * width + x]) markCoords.push([x, y]);
      }
    }
    for (let y = ry0; y <= ry1 && gapSquared > 0; y++) {
      for (let x = rx0; x <= rx1; x++) {
        if (!isProductComp(x, y)) continue;
        // Soft floor shadows stay within ~38 of white; solid product parts exceed it.
        if (channelDistance(rgba, (y * width + x) * 4, backgroundRgb) <= 38) continue;
        for (const [mx, my] of markCoords) {
          const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
          if (d2 < gapSquared) gapSquared = d2;
        }
      }
    }
  }

  // Anything dark inside `box` (or connected directly to the mark in `rawFg`) that the template does not explain
  // blocks clearing so a screw, shifted extension, or foreign graphic cannot be erased.
  const markCompIds = new Set<number>();
  for (let y = finalBox.y; y < finalBox.y + finalBox.height; y++) {
    for (let x = finalBox.x; x < finalBox.x + finalBox.width; x++) {
      if (!full[y * width + x]) continue;
      const lbl = rawParts.labels[y * width + x]!;
      if (lbl > 0) markCompIds.add(lbl);
    }
  }
  let unexplainedInk = 0, unexplainedStrong = 0;
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (full[y * width + x]) continue;
      const dist = channelDistance(rgba, (y * width + x) * 4, backgroundRgb);
      if (dist > R.inkDistance) unexplainedInk++;
      if (dist > R.matchDifference) unexplainedStrong++;
    }
  }
  for (const compId of markCompIds) {
    if (productCompIds.has(compId)) {
      overlapsProductComp = true;
      gapSquared = 0;
      continue;
    }
    const comp = rawParts.components.find(c => c.id === compId);
    if (!comp) continue;
    for (let y = comp.box.y; y < comp.box.y + comp.box.height; y++) {
      for (let x = comp.box.x; x < comp.box.x + comp.box.width; x++) {
        if (rawParts.labels[y * width + x] !== compId || full[y * width + x]) continue;
        if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) continue;
        const dist = channelDistance(rgba, (y * width + x) * 4, backgroundRgb);
        if (dist > R.inkDistance) unexplainedInk++;
        if (dist > R.matchDifference) unexplainedStrong++;
      }
    }
  }
  const hasUnexplainedInk = cornerPlain && (unexplainedInk >= 4 || unexplainedStrong >= 1);

  // Positive-evidence check at this candidate offset: require the learned logo's own ink (and high-contrast
  // lettering strokes) to be present in the photo so painting over a letter with neighboring fill cannot pass.
  const bgLum = 0.299 * backgroundRgb[0] + 0.587 * backgroundRgb[1] + 0.114 * backgroundRgb[2];
  let expectedInkTotal = 0;
  let expectedInkCovered = 0;
  let expectedStrongTotal = 0;
  let expectedStrongCovered = 0;
  const missingStrong = new Uint8Array(PW * PH);
  for (let ty = 0; ty < PH; ty++) {
    const py0 = Math.max(0, Math.floor(box.y + (ty * box.height) / PH) - 1);
    const py1 = Math.min(height - 1, Math.ceil(box.y + ((ty + 1) * box.height) / PH));
    for (let tx = 0; tx < PW; tx++) {
      const idx = ty * PW + tx;
      if (!derivedInk[idx]) continue;
      const tp = idx * 4;
      const tr = templatePatchRgba[tp]!;
      const tg = templatePatchRgba[tp + 1]!;
      const tb = templatePatchRgba[tp + 2]!;
      // Compare against the photo's backdrop so a badge whose dominant fill is coloured (not white)
      // never counts white margin cells as expected foreground ink.
      const tDist = Math.max(Math.abs(tr - backgroundRgb[0]), Math.abs(tg - backgroundRgb[1]), Math.abs(tb - backgroundRgb[2]));
      if (tDist <= R.inkDistance) continue;
      expectedInkTotal++;
      const tLum = 0.299 * tr + 0.587 * tg + 0.114 * tb;
      const lumDiff = bgLum - tLum;
      const isStrongStroke = Math.abs(lumDiff) >= 110;
      const px0 = Math.max(0, Math.floor(box.x + (tx * box.width) / PW) - 1);
      const px1 = Math.min(width - 1, Math.ceil(box.x + ((tx + 1) * box.width) / PW));
      const minInkDelta = Math.min(R.inkDistance, tDist * 0.45);
      let hasInk = false;
      let hasStrong = false;
      for (let py = py0; py <= py1 && !(hasInk && (!isStrongStroke || hasStrong)); py++) {
        for (let px = px0; px <= px1; px++) {
          const p = (py * width + px) * 4;
          if (!hasInk && channelDistance(rgba, p, backgroundRgb) > minInkDelta) hasInk = true;
          if (isStrongStroke && !hasStrong) {
            const pLum = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
            if (lumDiff > 0 ? (bgLum - pLum) >= lumDiff * 0.45 : (pLum - bgLum) >= (-lumDiff) * 0.45) {
              hasStrong = true;
            }
          }
        }
      }
      if (hasInk) expectedInkCovered++;
      if (isStrongStroke) {
        expectedStrongTotal++;
        if (hasStrong) expectedStrongCovered++;
        else missingStrong[idx] = 1;
      }
    }
  }
  const expectedInkCoverage = expectedInkTotal > 0 ? expectedInkCovered / expectedInkTotal : 0;
  const expectedStrongCoverage = expectedStrongTotal > 0 ? expectedStrongCovered / expectedStrongTotal : 1;
  let maxMissingStrongComp = 0;
  if (expectedStrongTotal - expectedStrongCovered > R.maxMissingStrongInkComponentCells) {
    const missingComps = labelComponents(missingStrong, PW, PH, 8).components;
    for (const c of missingComps) {
      if (c.pixels > maxMissingStrongComp) maxMissingStrongComp = c.pixels;
    }
  }
  const hasMissingExpectedInk = expectedInkCoverage < R.minExpectedInkCoverage
    || expectedStrongCoverage < R.minExpectedStrongInkCoverage
    || maxMissingStrongComp > R.maxMissingStrongInkComponentCells;

  const ink = new Uint8Array(finalBox.width * finalBox.height);
  for (let y = 0; y < finalBox.height; y++) {
    for (let x = 0; x < finalBox.width; x++) {
      ink[y * finalBox.width + x] = full[(finalBox.y + y) * width + finalBox.x + x] ? 255 : 0;
    }
  }

  let boundaryClean = 0, boundaryTotal = 0, boxPlain = 0;
  const hasInkAt = (px: number, py: number) =>
    px >= finalBox.x && px < finalBox.x + finalBox.width && py >= finalBox.y && py < finalBox.y + finalBox.height
    && ink[(py - finalBox.y) * finalBox.width + (px - finalBox.x)]! > 0;
  for (let py = Math.max(0, finalBox.y - 1); py <= Math.min(height - 1, finalBox.y + finalBox.height); py++) {
    for (let px = Math.max(0, finalBox.x - 1); px <= Math.min(width - 1, finalBox.x + finalBox.width); px++) {
      const inBox = px >= finalBox.x && px < finalBox.x + finalBox.width && py >= finalBox.y && py < finalBox.y + finalBox.height;
      const p = (py * width + px) * 4;
      if (inBox && (!hasInkAt(px, py) || channelDistance(rgba, p, backgroundRgb) <= 28)) boxPlain++;
      if (hasInkAt(px, py)) continue;
      if (hasInkAt(px - 1, py) || hasInkAt(px + 1, py) || hasInkAt(px, py - 1) || hasInkAt(px, py + 1)) {
        boundaryTotal++;
        if (rgba[p + 3]! >= 240 && channelDistance(rgba, p, backgroundRgb) <= 32) boundaryClean++;
      }
    }
  }

  const gapToProduct = Number.isFinite(gapSquared) ? Math.round(Math.sqrt(gapSquared) * 10) / 10 : 999;
  const touchesProduct = overlapsProductComp || gapToProduct <= R.touchingGap;
  const onPlainBackground = !hasUnexplainedInk && !hasMissingExpectedInk && !touchesProduct && !transparentBorder && cornerPlain
    && frameClean / Math.max(1, frameTotal) >= R.plainFrame
    && total > 0 && clean / total >= R.plainRing
    && boundaryTotal > 0 && boundaryClean / boundaryTotal >= 0.70
    && boxPlain / (finalBox.width * finalBox.height) >= 0.08;
  return {
    matched: true,
    correlation: boxAgreement.correlation,
    difference: boxAgreement.difference,
    alignedBox: box,
    box: finalBox,
    ink,
    onPlainBackground,
    touchesProduct,
    hasUnexplainedInk,
    hasMissingExpectedInk,
    gapToProduct,
    backgroundRgb,
  };
  };

  const primaryBox: BrandMarkBox = { x: rawBox.x + bestDx, y: rawBox.y + bestDy, width: rawBox.width, height: rawBox.height };
  const primary = verifyAtBox(primaryBox, agreement);
  if (!primary.matched) return primary;
  if (!primary.hasUnexplainedInk && !primary.hasMissingExpectedInk || primary.touchesProduct) {
    return primary.hasMissingExpectedInk ? { matched: false } : primary;
  }

  // Universal ±1 px clean-alignment search: a template learned at 768 px can land 1 px off at full size.
  // Every offset candidate stays strictly within ±searchRadius of rawBox and requires BOTH zero unexplained ink
  // and full positive expected-ink coverage.
  const neighbors: { box: BrandMarkBox; agreement: { readonly correlation: number; readonly difference: number } }[] = [];
  for (let ndy = -searchRadius; ndy <= searchRadius; ndy++) {
    for (let ndx = -searchRadius; ndx <= searchRadius; ndx++) {
      if (ndx === bestDx && ndy === bestDy) continue;
      const nx = rawBox.x + ndx, ny = rawBox.y + ndy;
      if (nx < 0 || ny < 0 || nx + rawBox.width > width || ny + rawBox.height > height) continue;
      const nBox: BrandMarkBox = { x: nx, y: ny, width: rawBox.width, height: rawBox.height };
      const nAgr = patchAgreementForBox(templatePatchRgba, image, nBox, scaledTemplate);
      if (nAgr.correlation >= R.matchCorrelation && nAgr.difference <= R.matchDifference
        && nAgr.correlation >= agreement.correlation - 0.02) {
        neighbors.push({ box: nBox, agreement: nAgr });
      }
    }
  }
  neighbors.sort((a, b) => b.agreement.correlation - a.agreement.correlation || a.agreement.difference - b.agreement.difference);
  for (const neighbor of neighbors) {
    const candidate = verifyAtBox(neighbor.box, neighbor.agreement);
    if (candidate.matched && candidate.onPlainBackground && !candidate.hasUnexplainedInk && !candidate.hasMissingExpectedInk && !candidate.touchesProduct) {
      return candidate;
    }
  }
  return primary.hasMissingExpectedInk ? { matched: false } : primary;
}

function describeFinding(image: BrandMarkRaster, template: BrandMarkTemplate, box: BrandMarkBox, correlation: number): BrandMarkFinding | null {
  const verified = verifyBrandMarkTemplateOnSource(image, {
    corner: template.corner,
    templateBox: box,
    templatePatchRgba: template.patchRgba,
    templatePatchInk: template.patchInk,
  });
  if (!verified.matched) return null;
  const effectiveCorrelation = Math.max(correlation, verified.correlation);
  return {
    template: template.id,
    corner: template.corner,
    templateBox: verified.alignedBox,
    templatePatchRgba: template.patchRgba.slice(),
    templatePatchInk: template.patchInk.slice(),
    box: verified.box,
    ink: verified.ink,
    onPlainBackground: verified.onPlainBackground,
    touchesProduct: verified.touchesProduct,
    hasUnexplainedInk: verified.hasUnexplainedInk,
    gapToProduct: verified.gapToProduct,
    confidence: Math.max(0.5, Math.min(1, 0.5 + 0.5 * (effectiveCorrelation - BRAND_MARK_RULES.matchCorrelation) / (1 - BRAND_MARK_RULES.matchCorrelation))),
    backgroundRgb: verified.backgroundRgb,
  };
}

export interface ReplacementMarkMatchInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly corner: BrandMarkCorner;
  /** Placed mark width as a share of the output width (`0.05..0.35`). */
  readonly size: number;
  /** Horizontal corner inset as a share of `min(outputWidth, outputHeight)` (`0..0.15`). */
  readonly insetX: number;
  /** Vertical corner inset as a share of `min(outputWidth, outputHeight)` (`0..0.15`). */
  readonly insetY: number;
}

export type ReplacementMarkMatchResult =
  | ({ readonly status: 'matched' } & VerifiedBrandMarkTemplate)
  | { readonly status: 'differs'; readonly box: BrandMarkBox; readonly correlation: number };

/**
 * Per-pixel colour and shape tolerances for verifying that a corner logo matches the look's own replacement logo
 * at its placed size. Accounts for JPEG quality 70 (4:2:0 chroma subsampling + DCT ringing) and 1-px registration
 * while rejecting recoloured variants (for example crimson for navy) and altered lettering.
 */
export const REPLACEMENT_MARK_PIXEL_RULES = Object.freeze({
  registrationPx: 1,
  nearMissCorrelation: 0.72,
  pixelChannelTolerance: 45,
  inkColorShiftThreshold: 32,
  maxInkColorShiftFraction: 0.06,
  maxMeanInkChannelBias: 14,
  maxMeanInkError: 18,
  maxMeanBackgroundError: 14,
  maxInkMismatchFraction: 0.015,
  maxBackgroundMismatchFraction: 0.015,
  maxMismatchComponentPixels: 10,
});

function resampleCompositedLogoLinear(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  if (sw === dw && sh === dh) return src.slice();
  const out = new Uint8Array(dw * dh * 4);
  const scaleX = sw / dw, scaleY = sh / dh;
  const supportX = Math.max(1, scaleX), supportY = Math.max(1, scaleY);
  for (let dy = 0; dy < dh; dy++) {
    const cy = (dy + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.floor(cy - supportY)), y1 = Math.min(sh - 1, Math.ceil(cy + supportY));
    for (let dx = 0; dx < dw; dx++) {
      const cx = (dx + 0.5) * scaleX - 0.5;
      const x0 = Math.max(0, Math.floor(cx - supportX)), x1 = Math.min(sw - 1, Math.ceil(cx + supportX));
      let wSum = 0, pr = 0, pg = 0, pb = 0;
      for (let sy = y0; sy <= y1; sy++) {
        const wy = Math.max(0, 1 - Math.abs(sy - cy) / supportY);
        if (wy <= 0) continue;
        for (let sx = x0; sx <= x1; sx++) {
          const wx = Math.max(0, 1 - Math.abs(sx - cx) / supportX);
          const w = wx * wy;
          if (w <= 0) continue;
          const p = (sy * sw + sx) * 4;
          wSum += w;
          pr += w * SRGB8_TO_LINEAR[src[p]!]!;
          pg += w * SRGB8_TO_LINEAR[src[p + 1]!]!;
          pb += w * SRGB8_TO_LINEAR[src[p + 2]!]!;
        }
      }
      const o = (dy * dw + dx) * 4;
      if (wSum <= 0) { out[o + 3] = 255; continue; }
      out[o] = encodeLinear(pr / wSum);
      out[o + 1] = encodeLinear(pg / wSum);
      out[o + 2] = encodeLinear(pb / wSum);
      out[o + 3] = 255;
    }
  }
  return out;
}

function findCompositedInkBox(
  rgba: Uint8Array,
  width: number,
  height: number,
  bgRgb: readonly [number, number, number],
  inkDistance: number,
): BrandMarkBox | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (channelDistance(rgba, (y * width + x) * 4, bgRgb) > inkDistance) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) return null;
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

function cropCompositedRgba(rgba: Uint8Array, sw: number, box: BrandMarkBox): Uint8Array {
  const out = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const srcStart = ((box.y + y) * sw + box.x) * 4;
    out.set(rgba.subarray(srcStart, srcStart + box.width * 4), y * box.width * 4);
  }
  return out;
}

/**
 * Composites a straight-alpha template raster onto a solid sRGB backdrop in linear light so both logo matching and
 * approved detached margin-mark matching compare against the photo using the exact same pixel verification function.
 */
function compositeTemplateOnBackground(
  template: BrandMarkRaster,
  backgroundRgb: readonly [number, number, number],
): Uint8Array {
  const n = template.width * template.height;
  const out = new Uint8Array(n * 4);
  const bgLinR = SRGB8_TO_LINEAR[backgroundRgb[0]]!;
  const bgLinG = SRGB8_TO_LINEAR[backgroundRgb[1]]!;
  const bgLinB = SRGB8_TO_LINEAR[backgroundRgb[2]]!;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const aByte = template.rgba[p + 3]!;
    if (aByte === 0) {
      out[p] = backgroundRgb[0];
      out[p + 1] = backgroundRgb[1];
      out[p + 2] = backgroundRgb[2];
      out[p + 3] = 255;
    } else if (aByte === 255) {
      out[p] = template.rgba[p]!;
      out[p + 1] = template.rgba[p + 1]!;
      out[p + 2] = template.rgba[p + 2]!;
      out[p + 3] = 255;
    } else {
      const a = aByte / 255;
      out[p] = encodeLinear(SRGB8_TO_LINEAR[template.rgba[p]!]! * a + bgLinR * (1 - a));
      out[p + 1] = encodeLinear(SRGB8_TO_LINEAR[template.rgba[p + 1]!]! * a + bgLinG * (1 - a));
      out[p + 2] = encodeLinear(SRGB8_TO_LINEAR[template.rgba[p + 2]!]! * a + bgLinB * (1 - a));
      out[p + 3] = 255;
    }
  }
  return out;
}

/**
 * Shared per-pixel template verifier used by both corner replacement-logo matching and human-approved margin-mark
 * matching/grouping. Checks colour and shape on both ink and background pixels with 1-px registration and JPEG Q70
 * tolerance, rejecting altered lettering, recoloured marks, and foreign pixels (>10 connected mismatch pixels).
 */
function verifyPlacedTemplatePixels(
  image: BrandMarkRaster,
  ox: number,
  oy: number,
  w: number,
  h: number,
  ref: Uint8Array,
  backgroundRgb: readonly [number, number, number],
  templateSupport?: Uint8Array,
): { readonly ok: true; readonly box: BrandMarkBox; readonly ink: Uint8Array } | { readonly ok: false } {
  const R = BRAND_MARK_RULES;
  const P = REPLACEMENT_MARK_PIXEL_RULES;
  const reg = P.registrationPx;
  let inkN = 0, inkErrSum = 0, inkShift = 0, inkFail = 0;
  let biasR = 0, biasG = 0, biasB = 0;
  let bgN = 0, bgErrSum = 0, bgFail = 0;
  const mismatchMask = new Uint8Array(w * h);
  const refInk = new Uint8Array(w * h);

  for (let ly = 0; ly < h; ly++) {
    for (let lx = 0; lx < w; lx++) {
      const rp = (ly * w + lx) * 4;
      const pp = ((oy + ly) * image.width + (ox + lx)) * 4;
      const rDist = channelDistance(ref, rp, backgroundRgb);
      let dP2R = 999, dR2P = 999, bestMatchP = pp;
      for (let ny = -reg; ny <= reg; ny++) {
        const y2 = ly + ny;
        if (y2 < 0 || y2 >= h) continue;
        for (let nx = -reg; nx <= reg; nx++) {
          const x2 = lx + nx;
          if (x2 < 0 || x2 >= w) continue;
          const rp2 = (y2 * w + x2) * 4;
          const e1 = Math.max(
            Math.abs(image.rgba[pp]! - ref[rp2]!),
            Math.abs(image.rgba[pp + 1]! - ref[rp2 + 1]!),
            Math.abs(image.rgba[pp + 2]! - ref[rp2 + 2]!),
          );
          if (e1 < dP2R) dP2R = e1;
          const pp2 = ((oy + y2) * image.width + (ox + x2)) * 4;
          const e2 = Math.max(
            Math.abs(ref[rp]! - image.rgba[pp2]!),
            Math.abs(ref[rp + 1]! - image.rgba[pp2 + 1]!),
            Math.abs(ref[rp + 2]! - image.rgba[pp2 + 2]!),
          );
          if (e2 < dR2P) { dR2P = e2; bestMatchP = pp2; }
        }
      }
      if (rDist > R.inkDistance) {
        refInk[ly * w + lx] = 1;
        inkN++;
        inkErrSum += dR2P;
        biasR += image.rgba[bestMatchP]! - ref[rp]!;
        biasG += image.rgba[bestMatchP + 1]! - ref[rp + 1]!;
        biasB += image.rgba[bestMatchP + 2]! - ref[rp + 2]!;
        if (dR2P > P.inkColorShiftThreshold) inkShift++;
        if (dR2P > P.pixelChannelTolerance) {
          inkFail++;
          mismatchMask[ly * w + lx] = 1;
        }
      } else {
        bgN++;
        bgErrSum += dP2R;
        if (dP2R > P.pixelChannelTolerance) {
          bgFail++;
          mismatchMask[ly * w + lx] = 1;
        }
      }
    }
  }
  if (inkN < 8) return { ok: false };
  const meanInkErr = inkErrSum / inkN;
  const meanBias = Math.max(Math.abs(biasR), Math.abs(biasG), Math.abs(biasB)) / inkN;
  const inkShiftFrac = inkShift / inkN;
  const inkFailFrac = inkFail / inkN;
  const meanBgErr = bgN > 0 ? bgErrSum / bgN : 0;
  const bgFailFrac = bgN > 0 ? bgFail / bgN : 0;
  if (meanInkErr > P.maxMeanInkError
    || meanBias > P.maxMeanInkChannelBias
    || inkShiftFrac > P.maxInkColorShiftFraction
    || inkFailFrac > P.maxInkMismatchFraction
    || meanBgErr > P.maxMeanBackgroundError
    || bgFailFrac > P.maxBackgroundMismatchFraction) {
    return { ok: false };
  }
  if (inkFail + bgFail > P.maxMismatchComponentPixels) {
    const comps = labelComponents(mismatchMask, w, h, 8).components;
    for (const comp of comps) {
      if (comp.pixels > P.maxMismatchComponentPixels) return { ok: false };
    }
  }

  // Derive the erase mask strictly from the approved crop's visible ink support placed at `(ox, oy)`, plus at most
  // `APPROVED_MARGIN_MARK_RULES.eraseFringePx` (2 px Euclidean) of adjacent anti-alias pixels. Nothing else inside
  // the matched rectangle is erased so transparent gaps in a crop can never clear hidden objects.
  const pad = APPROVED_MARGIN_MARK_RULES.eraseFringePx;
  const minFringeDist = APPROVED_MARGIN_MARK_RULES.eraseFringeMinDistance;
  const bx0 = Math.max(0, ox - pad);
  const by0 = Math.max(0, oy - pad);
  const bx1 = Math.min(image.width, ox + w + pad);
  const by1 = Math.min(image.height, oy + h + pad);
  const bw = bx1 - bx0, bh = by1 - by0;
  const support = new Uint8Array(bw * bh);
  for (let ly = 0; ly < h; ly++) {
    const py = oy + ly;
    if (py < by0 || py >= by1) continue;
    for (let lx = 0; lx < w; lx++) {
      const px = ox + lx;
      if (px < bx0 || px >= bx1) continue;
      const idx = ly * w + lx;
      const inSupport = templateSupport
        ? templateSupport[idx]! > 0
        : (refInk[idx]! > 0 || channelDistance(ref, idx * 4, backgroundRgb) > 8);
      if (inSupport) support[(py - by0) * bw + (px - bx0)] = 1;
    }
  }
  const ink = new Uint8Array(bw * bh);
  for (let i = 0; i < support.length; i++) {
    if (support[i]) ink[i] = 255;
  }

  // Grow adjacent anti-alias fringe outward by at most `pad` steps (<= 2 px Euclidean from visible support).
  const maxDistSq = pad * pad;
  let frontier = support;
  for (let step = 1; step <= pad; step++) {
    const nextFrontier = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) {
      const py = by0 + y;
      for (let x = 0; x < bw; x++) {
        const idx = y * bw + x;
        if (ink[idx]) continue;
        let touchesPrev = false;
        for (let dy = -1; dy <= 1 && !touchesPrev; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= bh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < bw && frontier[ny * bw + nx]) {
              touchesPrev = true;
              break;
            }
          }
        }
        if (!touchesPrev) continue;
        // Enforce Euclidean distance <= pad from original visible support so corners never exceed 2 px.
        if (step > 1) {
          let withinEuclidean = false;
          for (let dy = -pad; dy <= pad && !withinEuclidean; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= bh) continue;
            for (let dx = -pad; dx <= pad; dx++) {
              if (dx * dx + dy * dy > maxDistSq) continue;
              const nx = x + dx;
              if (nx >= 0 && nx < bw && support[ny * bw + nx]) {
                withinEuclidean = true;
                break;
              }
            }
          }
          if (!withinEuclidean) continue;
        }
        const px = bx0 + x;
        const dist = channelDistance(image.rgba, (py * image.width + px) * 4, backgroundRgb);
        if (dist >= minFringeDist && dist <= P.pixelChannelTolerance) {
          ink[idx] = 255;
          nextFrontier[idx] = 1;
        }
      }
    }
    frontier = nextFrontier;
  }
  return { ok: true, box: { x: bx0, y: by0, width: bw, height: bh }, ink };
}

/**
 * Compares the composited replacement logo directly against the photo at its placed size, checking both colour and
 * shape on ink and background pixels with 1-px registration and JPEG Q70 noise tolerance. Generates candidates from
 * the full composited logo resampled at placed dimensions first (matching `prepareReplacementLogoLayer` rounding and
 * border phase), and also checks cropped-ink resamples for logos placed without outer padding.
 */
function verifyReplacementMarkAtPlacedSize(
  image: BrandMarkRaster,
  alignedBox: BrandMarkBox,
  backgroundRgb: readonly [number, number, number],
  croppedLogoRgba: Uint8Array,
  cropWidth: number,
  cropHeight: number,
  fullLogo: {
    readonly rgba: Uint8Array;
    readonly width: number;
    readonly height: number;
    readonly placedWidth: number;
    readonly placedHeight: number;
    readonly markBg: readonly [number, number, number];
    readonly placedInkRef: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null;
  },
): { readonly ok: true; readonly box: BrandMarkBox; readonly ink: Uint8Array } | { readonly ok: false } {
  const R = BRAND_MARK_RULES;
  let bestFit: { w: number; h: number; ox: number; oy: number; ref: Uint8Array; score: number } | null = null;
  const evaluateRef = (w: number, h: number, ref: Uint8Array) => {
    const cx0 = alignedBox.x + Math.round((alignedBox.width - w) / 2);
    const cy0 = alignedBox.y + Math.round((alignedBox.height - h) / 2);
    for (let dy = -3; dy <= 3; dy++) {
      const oy = cy0 + dy;
      if (oy < 0 || oy + h > image.height) continue;
      for (let dx = -3; dx <= 3; dx++) {
        const ox = cx0 + dx;
        if (ox < 0 || ox + w > image.width) continue;
        let sum = 0, samples = 0;
        for (let ly = 0; ly < h; ly += 2) {
          for (let lx = 0; lx < w; lx += 2) {
            const rp = (ly * w + lx) * 4;
            const pp = ((oy + ly) * image.width + (ox + lx)) * 4;
            sum += Math.abs(image.rgba[pp]! - ref[rp]!)
              + Math.abs(image.rgba[pp + 1]! - ref[rp + 1]!)
              + Math.abs(image.rgba[pp + 2]! - ref[rp + 2]!);
            samples++;
          }
        }
        const score = samples > 0 ? sum / samples : Infinity;
        if (!bestFit || score < bestFit.score) bestFit = { w, h, ox, oy, ref, score };
      }
    }
  };
  const seenFull = new Set<string>();
  const tryFullPlaced = (fw: number, fh: number, precomputed?: { width: number; height: number; rgba: Uint8Array } | null) => {
    if (fw < 8 || fh < 4 || fw > image.width || fh > image.height) return;
    const key = `${fw}:${fh}`;
    if (seenFull.has(key)) return;
    seenFull.add(key);
    if (precomputed) {
      if (precomputed.width >= 8 && precomputed.height >= 4 && precomputed.width <= image.width && precomputed.height <= image.height) {
        evaluateRef(precomputed.width, precomputed.height, precomputed.rgba);
      }
      return;
    }
    const resampled = resampleCompositedLogoLinear(fullLogo.rgba, fullLogo.width, fullLogo.height, fw, fh);
    const inkBox = findCompositedInkBox(resampled, fw, fh, fullLogo.markBg, R.inkDistance);
    if (!inkBox || inkBox.width < 8 || inkBox.height < 4 || inkBox.width > image.width || inkBox.height > image.height) return;
    evaluateRef(inkBox.width, inkBox.height, cropCompositedRgba(resampled, fw, inkBox));
  };
  // Try the exact placed-size reference first; an exact self-output match (mean sum-of-channels error <= 2) skips
  // redundant resampling sweeps while still running full per-pixel verification below.
  tryFullPlaced(fullLogo.placedWidth, fullLogo.placedHeight, fullLogo.placedInkRef);
  if (!bestFit || (bestFit as { score: number }).score > 2) {
    const estFullW = Math.max(8, Math.round(alignedBox.width * (fullLogo.width / cropWidth)));
    for (let dfw = -3; dfw <= 3; dfw++) {
      const fw = estFullW + dfw;
      const fh = Math.max(4, Math.round(fw * (fullLogo.height / fullLogo.width)));
      tryFullPlaced(fw, fh);
    }
    const seenCrop = new Set<string>();
    const tryCropDim = (w: number, h: number) => {
      if (w < 8 || h < 4 || w > image.width || h > image.height) return;
      const key = `${w}:${h}`;
      if (seenCrop.has(key)) return;
      seenCrop.add(key);
      evaluateRef(w, h, resampleCompositedLogoLinear(croppedLogoRgba, cropWidth, cropHeight, w, h));
    };
    tryCropDim(alignedBox.width, alignedBox.height);
    for (let dw = -4; dw <= 2; dw++) {
      const w = alignedBox.width + dw;
      const h = Math.round(w * (cropHeight / cropWidth));
      tryCropDim(w, h);
      tryCropDim(w, h - 1);
      tryCropDim(w, h + 1);
      tryCropDim(w, alignedBox.height);
    }
  }
  if (!bestFit) return { ok: false };
  const { w, h, ox, oy, ref } = bestFit;
  return verifyPlacedTemplatePixels(image, ox, oy, w, h, ref, backgroundRgb);
}

/**
 * Matches a look's own replacement logo against `image` at the configured corner, scale, and inset tolerance.
 * Verifies both coarse template correlation and per-pixel colour + shape at the placed size (with JPEG Q70 and
 * 1-px registration tolerance). Returns `'matched'` only for the same logo, `'differs'` for a near-miss in the
 * corner (such as a recoloured variant or altered lettering), and `null` when no matching corner mark is present.
 */
export function matchReplacementMarkOnSource(
  image: BrandMarkRaster,
  mark: ReplacementMarkMatchInput,
): ReplacementMarkMatchResult | null {
  return withResampleScope(image, () => matchReplacementMarkInScope(image, mark));
}

function matchReplacementMarkInScope(image: BrandMarkRaster, mark: ReplacementMarkMatchInput): ReplacementMarkMatchResult | null {
  const R = BRAND_MARK_RULES;
  if (image.width < 80 || image.height < 80 || image.rgba.length !== image.width * image.height * 4) return null;
  if (!CORNERS.includes(mark.corner) || mark.width < 4 || mark.height < 4
    || mark.rgba.length !== mark.width * mark.height * 4
    || !Number.isFinite(mark.size) || !Number.isFinite(mark.insetX) || !Number.isFinite(mark.insetY)) {
    return null;
  }
  let transparent = 0;
  const stride = Math.max(1, Math.floor(image.width * image.height / 4096));
  for (let i = 0; i < image.width * image.height; i += stride) if (image.rgba[i * 4 + 3]! < 240) transparent++;
  if (transparent > 20) return null;

  const win = cornerWindow(image.width, image.height, mark.corner);
  const { rgb: cornerRgb, plain } = cornerBackdrop(image, win, mark.corner);
  if (!plain) return null;

  const mw = mark.width, mh = mark.height;
  const bgLin = [SRGB8_TO_LINEAR[cornerRgb[0]]!, SRGB8_TO_LINEAR[cornerRgb[1]]!, SRGB8_TO_LINEAR[cornerRgb[2]]!] as const;
  const composited = new Uint8Array(mw * mh * 4);
  let hasTransparentMargin = false;
  for (let i = 0; i < mw * mh; i++) {
    const p = i * 4;
    const aByte = mark.rgba[p + 3]!;
    if (aByte < 128) hasTransparentMargin = true;
    if (aByte === 255) {
      composited[p] = mark.rgba[p]!;
      composited[p + 1] = mark.rgba[p + 1]!;
      composited[p + 2] = mark.rgba[p + 2]!;
      composited[p + 3] = 255;
    } else if (aByte === 0) {
      composited[p] = cornerRgb[0];
      composited[p + 1] = cornerRgb[1];
      composited[p + 2] = cornerRgb[2];
      composited[p + 3] = 255;
    } else {
      const a = aByte / 255;
      for (let c = 0; c < 3; c++) {
        composited[p + c] = encodeLinear(SRGB8_TO_LINEAR[mark.rgba[p + c]!]! * a + bgLin[c]! * (1 - a));
      }
      composited[p + 3] = 255;
    }
  }

  let markBg: readonly [number, number, number] = cornerRgb;
  if (!hasTransparentMargin) {
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    const pushBorder = (x: number, y: number) => {
      const p = (y * mw + x) * 4;
      rs.push(composited[p]!); gs.push(composited[p + 1]!); bs.push(composited[p + 2]!);
    };
    for (let x = 0; x < mw; x++) { pushBorder(x, 0); if (mh > 1) pushBorder(x, mh - 1); }
    for (let y = 1; y < mh - 1; y++) { pushBorder(0, y); if (mw > 1) pushBorder(mw - 1, y); }
    if (rs.length) markBg = [median(rs), median(gs), median(bs)];
  }

  let ix0 = mw, iy0 = mh, ix1 = -1, iy1 = -1;
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const p = (y * mw + x) * 4;
      if (hasTransparentMargin && mark.rgba[p + 3]! < 32) continue;
      if (channelDistance(composited, p, markBg) > R.inkDistance) {
        if (x < ix0) ix0 = x;
        if (x > ix1) ix1 = x;
        if (y < iy0) iy0 = y;
        if (y > iy1) iy1 = y;
      }
    }
  }
  if (ix1 < ix0 || iy1 < iy0) return null;
  const inkW = ix1 - ix0 + 1, inkH = iy1 - iy0 + 1;
  if (inkW < 8 || inkH < 4) return null;

  const buildTemplatePatch = (
    raster: BrandMarkRaster,
    box: BrandMarkBox,
  ): { readonly patchRgba: Uint8Array; readonly patchInk: Uint8Array } | null => {
    const patchRgba = canonicalPatch(raster, box);
    const derived = deriveBrandMarkTemplateInk(patchRgba);
    if (!derived.ok) return null;
    const patchInk = derived.derivedInk;
    for (let p = 0; p < PW * PH; p++) {
      if (!patchInk[p]) {
        patchRgba[p * 4 + 3] = 0;
        continue;
      }
      const difference = channelDistance(patchRgba, p * 4, derived.patchBg);
      patchRgba[p * 4 + 3] = Math.min(255, Math.max(1, Math.round((difference - 8) * 255 / 48)));
    }
    return validateBrandMarkTemplatePatch(patchRgba, patchInk).ok ? { patchRgba, patchInk } : null;
  };
  const fullPatch = buildTemplatePatch({ width: mw, height: mh, rgba: composited }, { x: ix0, y: iy0, width: inkW, height: inkH });
  if (!fullPatch) return null;

  const placedW = Math.max(4, Math.round(image.width * mark.size));
  const placedH = Math.max(4, Math.round(placedW * (mh / mw)));
  const expInkW = placedW * (inkW / mw);
  const expInkH = placedH * (inkH / mh);
  const expWF = expInkW / image.width;
  const expHF = expInkH / image.height;
  const shortEdge = Math.min(image.width, image.height);
  const padOuterX = right(mark.corner) ? (mw - 1 - ix1) : ix0;
  const padOuterY = bottom(mark.corner) ? (mh - 1 - iy1) : iy0;
  const rawInsetX = Math.round(shortEdge * mark.insetX);
  const rawInsetY = Math.round(shortEdge * mark.insetY);
  const paddedInsetX = rawInsetX + placedW * (padOuterX / mw);
  const paddedInsetY = rawInsetY + placedH * (padOuterY / mh);
  const placedRef = placedW <= image.width && placedH <= image.height
    ? resampleCompositedLogoLinear(composited, mw, mh, placedW, placedH)
    : null;
  const placedInkLocal = placedRef
    ? findCompositedInkBox(placedRef, placedW, placedH, markBg, R.inkDistance)
    : null;
  const placedInkRef = placedRef && placedInkLocal && placedInkLocal.width >= 8 && placedInkLocal.height >= 4
    ? { width: placedInkLocal.width, height: placedInkLocal.height, rgba: cropCompositedRgba(placedRef, placedW, placedInkLocal) }
    : null;
  const placedPatch = placedInkRef
    ? buildTemplatePatch(placedInkRef, { x: 0, y: 0, width: placedInkRef.width, height: placedInkRef.height })
    : null;
  const posTol = 0.04;
  const inPositionTolerance = (insetXFrac: number, insetYFrac: number) =>
    (Math.abs(insetXFrac - paddedInsetX / image.width) <= posTol || Math.abs(insetXFrac - rawInsetX / image.width) <= posTol)
    && (Math.abs(insetYFrac - paddedInsetY / image.height) <= posTol || Math.abs(insetYFrac - rawInsetY / image.height) <= posTol);
  const inScaleTolerance = (wf: number, hf: number) =>
    wf >= expWF * 0.80 && wf <= expWF * 1.25 && hf >= expHF * 0.80 && hf <= expHF * 1.25;

  type PatchTemplate = { readonly patchRgba: Uint8Array; readonly patchInk: Uint8Array };
  type Match = { box: BrandMarkBox; correlation: number; difference: number; patch: PatchTemplate };
  let best: Match | null = null;
  let bestNearMiss: Match | null = null;
  const consider = (box: BrandMarkBox, agreement: { correlation: number; difference: number }, patch: PatchTemplate) => {
    if (agreement.correlation >= REPLACEMENT_MARK_PIXEL_RULES.nearMissCorrelation
      && (!bestNearMiss || agreement.correlation > bestNearMiss.correlation)) {
      bestNearMiss = { box, ...agreement, patch };
    }
    if (agreement.correlation >= R.matchCorrelation && agreement.difference <= R.matchDifference && (!best || agreement.correlation > best.correlation)) {
      best = { box, ...agreement, patch };
    }
  };

  // Probe the exact integer box where `prepareReplacementLogoLayer` places this logo first so rounding on small or
  // non-integer scaled widths (e.g. 5%..35% at 800..1600 px) never misses by a pixel or coarse search stride.
  if (placedInkLocal && placedInkRef) {
    const placedX = right(mark.corner) ? image.width - rawInsetX - placedW : rawInsetX;
    const placedY = bottom(mark.corner) ? image.height - rawInsetY - placedH : rawInsetY;
    const exactBox: BrandMarkBox = {
      x: placedX + placedInkLocal.x,
      y: placedY + placedInkLocal.y,
      width: placedInkLocal.width,
      height: placedInkLocal.height,
    };
    const exactPatch = placedPatch ?? fullPatch;
    const scaledExact = prepareTemplateForBoxSize(exactPatch.patchRgba, exactBox.width, exactBox.height);
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const box = { x: exactBox.x + dx, y: exactBox.y + dy, width: exactBox.width, height: exactBox.height };
        if (box.x < 0 || box.y < 0 || box.x + box.width > image.width || box.y + box.height > image.height) continue;
        consider(box, patchAgreementForBox(exactPatch.patchRgba, image, box, scaledExact), exactPatch);
      }
    }
  }

  const direct = detachedCornerCandidate(image, 0, mark.corner);
  if (direct && inScaleTolerance(direct.widthFraction, direct.heightFraction) && inPositionTolerance(direct.insetXFraction, direct.insetYFraction)) {
    const scaledDirect = prepareTemplateForBoxSize(fullPatch.patchRgba, direct.box.width, direct.box.height);
    const directAgreement = patchAgreementForBox(fullPatch.patchRgba, image, direct.box, scaledDirect);
    consider(direct.box, directAgreement, fullPatch);
    if (directAgreement.correlation < 0.90) {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (!dx && !dy) continue;
        const box = { ...direct.box, x: direct.box.x + dx, y: direct.box.y + dy };
        if (box.x < 0 || box.y < 0 || box.x + box.width > image.width || box.y + box.height > image.height) continue;
        const next = patchAgreementForBox(fullPatch.patchRgba, image, box, scaledDirect);
        if (next.correlation > directAgreement.correlation + 0.01) consider(box, next, fullPatch);
      }
    }
  }

  if (!best || (best as Match).correlation < 0.92) {
    const insetPairs: readonly (readonly [number, number])[] =
      Math.abs(paddedInsetX - rawInsetX) > 1 || Math.abs(paddedInsetY - rawInsetY) > 1
        ? [[paddedInsetX, paddedInsetY], [rawInsetX, rawInsetY]]
        : [[rawInsetX, rawInsetY]];
    const stepX = Math.max(1, Math.round(image.width * 0.003));
    const stepY = Math.max(1, Math.round(image.height * 0.003));
    for (const [sx, sy] of [[1, 1], [1.05, 1.05], [0.95, 0.95], [1.10, 1.10], [0.90, 0.90]] as const) {
      const bw = Math.max(16, Math.round(expInkW * sx));
      const bh = Math.max(8, Math.round(expInkH * sy));
      if (bw > image.width * 0.40 || bh > image.height * 0.20) continue;
      const scaledWin = prepareTemplateForBoxSize(fullPatch.patchRgba, bw, bh);
      for (const [baseIX, baseIY] of insetPairs) {
        const baseX = right(mark.corner) ? Math.round(image.width - bw - baseIX) : Math.round(baseIX);
        const baseY = bottom(mark.corner) ? Math.round(image.height - bh - baseIY) : Math.round(baseIY);
        for (let ky = -4; ky <= 4; ky++) {
          const y = baseY + ky * stepY;
          if (y < 0 || y + bh > image.height) continue;
          for (let kx = -4; kx <= 4; kx++) {
            const x = baseX + kx * stepX;
            if (x < 0 || x + bw > image.width) continue;
            const box = { x, y, width: bw, height: bh };
            consider(box, patchAgreementForBox(fullPatch.patchRgba, image, box, scaledWin), fullPatch);
          }
        }
      }
    }
  }

  const match = best as Match | null;
  const nearMiss = bestNearMiss as Match | null;
  if (!match) {
    return nearMiss ? { status: 'differs', box: nearMiss.box, correlation: nearMiss.correlation } : null;
  }
  const verified = verifyBrandMarkTemplateOnSource(image, {
    corner: mark.corner,
    templateBox: match.box,
    templatePatchRgba: match.patch.patchRgba,
    templatePatchInk: match.patch.patchInk,
  });
  if (!verified.matched) {
    return { status: 'differs', box: match.box, correlation: match.correlation };
  }
  if (verified.touchesProduct) {
    return { status: 'matched', ...verified };
  }
  const croppedLogo = cropCompositedRgba(composited, mw, { x: ix0, y: iy0, width: inkW, height: inkH });
  const placedMatch = verifyReplacementMarkAtPlacedSize(
    image,
    verified.alignedBox,
    verified.backgroundRgb,
    croppedLogo,
    inkW,
    inkH,
    {
      rgba: composited,
      width: mw,
      height: mh,
      placedWidth: placedW,
      placedHeight: placedH,
      markBg,
      placedInkRef,
    },
  );
  if (!placedMatch.ok) {
    return { status: 'differs', box: verified.alignedBox, correlation: match.correlation };
  }
  // When placed-size pixel verification succeeds, every ink and background pixel in the box is accounted for
  // at native resolution (superseding coarse 96x32 quantization residuals such as JPEG Q70 DCT ringing).
  // Re-check plain boundary cleanliness around the placed ink box so non-plain surfaces still stay fail-closed.
  const pb = placedMatch.box;
  let boundaryClean = 0, boundaryTotal = 0;
  const hasPlacedInk = (px: number, py: number) =>
    px >= pb.x && px < pb.x + pb.width && py >= pb.y && py < pb.y + pb.height
    && placedMatch.ink[(py - pb.y) * pb.width + (px - pb.x)]! > 0;
  for (let py = Math.max(0, pb.y - 1); py <= Math.min(image.height - 1, pb.y + pb.height); py++) {
    for (let px = Math.max(0, pb.x - 1); px <= Math.min(image.width - 1, pb.x + pb.width); px++) {
      if (hasPlacedInk(px, py)) continue;
      if (hasPlacedInk(px - 1, py) || hasPlacedInk(px + 1, py) || hasPlacedInk(px, py - 1) || hasPlacedInk(px, py + 1)) {
        boundaryTotal++;
        const p = (py * image.width + px) * 4;
        if (image.rgba[p + 3]! >= 240 && channelDistance(image.rgba, p, verified.backgroundRgb) <= 32) boundaryClean++;
      }
    }
  }
  const placedOnPlain = !verified.touchesProduct
    && (verified.onPlainBackground || (verified.hasUnexplainedInk && boundaryTotal > 0 && boundaryClean / boundaryTotal >= 0.70));
  return {
    status: 'matched',
    ...verified,
    box: pb,
    ink: placedMatch.ink,
    hasUnexplainedInk: false,
    onPlainBackground: placedOnPlain,
  };
}

// ── 6. Single-Photo Text, Edge and Fragment Checks ───────────────────────────

/**
 * Cheap, model-free single-photo checks for text laid over a photo. Thin crimson strokes that cross outside the
 * product, a large diagonal stamp, an outlined caption over a mid-tone surface and a line of glyphs on a plain margin
 * are `high`; crimson strokes wholly inside the product are `low`, because printed red lettering on a product (a bottle
 * label) looks the same.
 *
 * On-device scope and limits: on the device, this finder covers shared corner logos learned from the set,
 * frame-relative repeated overlays across different product silhouettes (`findRepeatedOverlay`), crimson horizontal
 * overlay text, clipped captions at the frame edge (`detectEdgeTextOrMarks`), and detached fragments in the
 * rendered result (`findRenderedDetachedIslands`). It does not detect one-off promo text in arbitrary colours or
 * angles, or grey captions that touch the product or its shadow (locker louvres, keypads, vents, and number plates
 * are also rows of similar shapes and are the product). The review step is the check for those, and an
 * engine-written capability is the planned route.
 */
export function detectOverlayText(image: BrandMarkRaster, markInk?: { readonly box: BrandMarkBox; readonly ink: Uint8Array } | null): OverlayTextFinding | null {
  if (image.rgba.length !== image.width * image.height * 4 || image.width < 16 || image.height < 16) return null;
  const scale = Math.min(1, 500 / Math.max(image.width, image.height));
  const w = Math.max(16, Math.round(image.width * scale)), h = Math.max(16, Math.round(image.height * scale)), n = w * h;
  const rgba = new Uint8Array(n * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(image.height - 1, Math.floor((y + 0.5) / scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(image.width - 1, Math.floor((x + 0.5) / scale)), s = sy * image.width + sx, o = (y * w + x) * 4;
      const inMark = markInk && sx >= markInk.box.x && sy >= markInk.box.y && sx < markInk.box.x + markInk.box.width && sy < markInk.box.y + markInk.box.height
        && markInk.ink[(sy - markInk.box.y) * markInk.box.width + sx - markInk.box.x]! >= 128;
      if (inMark) rgba.set([255, 255, 255, 255], o);
      else { rgba[o] = image.rgba[s * 4]!; rgba[o + 1] = image.rgba[s * 4 + 1]!; rgba[o + 2] = image.rgba[s * 4 + 2]!; rgba[o + 3] = image.rgba[s * 4 + 3]!; }
    }
  }
  const working = { width: w, height: h, data: rgba };
  const sweep = estimateStudioSweepField(working);
  const border = sweep ? null : cutoutBorderStatistics(working);
  const plainBackdrop = sweep !== null || (border !== null && Math.min(...border.mean) >= 210);
  const kinds = new Set<OverlayTextKind>(), boxes: BrandMarkBox[] = [];
  let high = false;
  const native = (b: BrandMarkBox): BrandMarkBox => ({ x: Math.round(b.x / scale), y: Math.round(b.y / scale), width: Math.max(1, Math.round(b.width / scale)), height: Math.max(1, Math.round(b.height / scale)) });

  if (plainBackdrop) {
    // Crimson ink has green close to blue; cherry and mahogany wood has green well above blue.
    const red = new Uint8Array(n), other = new Uint8Array(n);
    let redArea = 0, otherArea = 0;
    for (let i = 0; i < n; i++) {
      const r = rgba[i * 4]!, g = rgba[i * 4 + 1]!, b = rgba[i * 4 + 2]!;
      if (r >= 155 && r - Math.max(g, b) >= 36 && Math.abs(g - b) <= 20) { red[i] = 1; redArea++; }
      else if (Math.max(255 - r, 255 - g, 255 - b) > 24) { other[i] = 1; otherArea++; }
    }
    if (redArea >= Math.round(n * 0.0025) && redArea <= Math.round(n * 0.2) && otherArea > redArea * 0.8) {
      const radius = Math.max(3, Math.round(Math.min(w, h) * 0.02));
      const opened = dilate(erode(red, w, h, radius), w, h, radius);
      let openedArea = 0;
      for (let i = 0; i < n; i++) openedArea += opened[i]!;
      const parts = labelComponents(red, w, h, 8).components.filter(c => c.pixels >= 6);
      const largest = parts.reduce((m, c) => Math.max(m, c.pixels), 0);
      // Thin strokes in several glyphs; a solid red cap or shield is one large part and is not text.
      if (1 - openedArea / redArea >= 0.72 && parts.length >= 5 && largest / redArea <= 0.42) {
        let minX = w, minY = h, maxX = 0, maxY = 0;
        for (const c of parts) { minX = Math.min(minX, c.box.x); minY = Math.min(minY, c.box.y); maxX = Math.max(maxX, c.box.x + c.box.width); maxY = Math.max(maxY, c.box.y + c.box.height); }
        // Exclude the faint neutral drop shadow beside red strokes so overhanging text cannot widen the product box.
        const shadowHalo = dilate(red, w, h, Math.max(3, Math.round(Math.min(w, h) * 0.012)));
        const body = new Uint8Array(n);
        let bodyArea = 0;
        for (let i = 0; i < n; i++) {
          if (!other[i]) continue;
          const p = i * 4, r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
          const faintNeutralShadow = shadowHalo[i] && Math.min(r, g, b) >= 145 && Math.max(r, g, b) - Math.min(r, g, b) <= 18;
          if (!faintNeutralShadow) { body[i] = 1; bodyArea++; }
        }
        const subjects = labelComponents(body, w, h, 8).components.filter(c => c.pixels >= Math.max(24, bodyArea * 0.04));
        let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
        for (const s of subjects) { bx0 = Math.min(bx0, s.box.x); by0 = Math.min(by0, s.box.y); bx1 = Math.max(bx1, s.box.x + s.box.width); by1 = Math.max(by1, s.box.y + s.box.height); }
        let outside = 0;
        if (subjects.length) for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) {
          if (red[y * w + x] && (x < bx0 - 4 || x >= bx1 + 4 || y < by0 - 4 || y >= by1 + 4)) outside++;
        }
        const spanW = maxX - minX, spanH = maxY - minY, crosses = outside >= redArea * 0.08;
        if (crosses && spanW > w * 0.45 && spanH > h * 0.35 && redArea / (spanW * spanH) < 0.2) {
          kinds.add('diagonal-stamp'); high = true;
          boxes.push(native({ x: minX, y: minY, width: spanW, height: spanH }));
        } else if (crosses) {
          kinds.add('cross-boundary-text'); high = true;
          boxes.push(native({ x: minX, y: minY, width: spanW, height: spanH }));
        } else {
          // Separate real in-bounds red promo text from wood grain or leather blotches:
          // text has a hue distinct from its immediate surrounding surface AND repeated glyph-sized parts along a baseline.
          const near2 = dilate(red, w, h, 2), near6 = dilate(red, w, h, 6);
          const rx0 = Math.max(0, minX - 6), ry0 = Math.max(0, minY - 6);
          const rx1 = Math.min(w, maxX + 6), ry1 = Math.min(h, maxY + 6);
          let rSum = 0, gSum = 0, bSum = 0, redExSum = 0;
          let srSum = 0, sgSum = 0, sbSum = 0, ringExSum = 0, ringN = 0;
          for (let y = ry0; y < ry1; y++) {
            for (let x = rx0; x < rx1; x++) {
              const i = y * w + x, p = i * 4;
              const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
              if (red[i]) {
                rSum += r; gSum += g; bSum += b;
                redExSum += r - Math.max(g, b);
              } else if (near6[i] && !near2[i]) {
                srSum += r; sgSum += g; sbSum += b;
                ringExSum += r - Math.max(g, b);
                ringN++;
              }
            }
          }
          const deltaRedExcess = ringN > 0 ? redExSum / redArea - ringExSum / ringN : 0;
          const ringRgbDist = ringN > 0
            ? Math.hypot(rSum / redArea - srSum / ringN, gSum / redArea - sgSum / ringN, bSum / redArea - sbSum / ringN)
            : 0;
          const glyphParts = parts.filter(c => c.box.height >= 6 && c.box.height <= h * 0.25 && c.box.width <= w * 0.25);
          const inBaseline = new Set<number>();
          for (const g of glyphParts) {
            const cy = g.box.y + g.box.height / 2;
            const row = glyphParts.filter(o =>
              Math.abs(o.box.y + o.box.height / 2 - cy) <= Math.max(4, g.box.height * 0.35)
              && Math.max(o.box.height, g.box.height) / Math.min(o.box.height, g.box.height) <= 1.65,
            ).sort((a, b) => a.box.x - b.box.x);
            let chain = [row[0]!], bestChain = chain;
            for (const next of row.slice(1)) {
              const gap = next.box.x - (chain.at(-1)!.box.x + chain.at(-1)!.box.width);
              if (gap <= Math.max(10, g.box.height * 1.4)) chain.push(next);
              else {
                if (chain.length > bestChain.length) bestChain = chain;
                chain = [next];
              }
            }
            if (chain.length > bestChain.length) bestChain = chain;
            if (bestChain.length >= 4) for (const item of bestChain) inBaseline.add(item.id);
          }
          const rowAreaFraction = glyphParts.filter(c => inBaseline.has(c.id)).reduce((s, c) => s + c.pixels, 0) / redArea;
          if (deltaRedExcess >= 40 && ringRgbDist >= 65 && inBaseline.size >= 4 && rowAreaFraction >= 0.45) {
            kinds.add('in-bounds-coloured-text');
            boxes.push(native({ x: minX, y: minY, width: spanW, height: spanH }));
          }
        }
      }
    }
  }

  {
    // A white caption with a dark outline over a mid-tone surface; dark text on a white margin is not this.
    const core = new Uint8Array(n), dark = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const p = i * 4, lum = luminance(rgba, p), chroma = Math.max(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!) - Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!);
      if (lum >= 232 && chroma <= 20) core[i] = 1;
      if (lum <= 58) dark[i] = 1;
    }
    const nearDark = dilate(dark, w, h, 2), outlined = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (core[i] && nearDark[i]) outlined[i] = 1;
    const glyphs = labelComponents(outlined, w, h, 8).components.filter(c => !c.touchesFrame && c.pixels >= 4 && c.pixels <= n * 0.004
      && c.box.height >= 5 && c.box.height <= h * 0.06 && c.box.width <= w * 0.06);
    const sharesWordSpacing = (left: BrandMarkBox, right: BrandMarkBox) =>
      right.x - (left.x + left.width) <= Math.max(left.height, right.height) * 2;
    for (const glyph of glyphs) {
      const cy = glyph.box.y + glyph.box.height / 2;
      const aligned = glyphs.filter(c => Math.abs(c.box.y + c.box.height / 2 - cy) <= 4 && Math.abs(c.box.height - glyph.box.height) <= 5).sort((a, b) => a.box.x - b.box.x);
      if (aligned.length < 7) continue;
      // Bright details on the same shelf or printed border can align across a product.
      // Confirm a run at text spacing before treating its surrounding artwork as a dark outline.
      let first = aligned.indexOf(glyph), last = first;
      while (first > 0 && sharesWordSpacing(aligned[first - 1]!.box, aligned[first]!.box)) first--;
      while (last < aligned.length - 1 && sharesWordSpacing(aligned[last]!.box, aligned[last + 1]!.box)) last++;
      if (last - first + 1 < 7) continue;
      const line = aligned.slice(first, last + 1);
      const minX = line[0]!.box.x, maxX = Math.max(...line.map(c => c.box.x + c.box.width));
      const minY = Math.min(...line.map(c => c.box.y)), maxY = Math.max(...line.map(c => c.box.y + c.box.height));
      let midTone = 0, around = 0, darkInBand = 0;
      for (let x = minX; x < maxX; x++) for (const y of [Math.max(0, minY - 5), Math.min(h - 1, maxY + 5)]) {
        around++;
        const lum = luminance(rgba, (y * w + x) * 4);
        if (lum >= 70 && lum <= 215) midTone++;
      }
      for (let y = minY; y < maxY; y++) for (let x = minX; x < maxX; x++) darkInBand += dark[y * w + x]!;
      if (midTone / Math.max(1, around) >= 0.7 && darkInBand / Math.max(1, (maxX - minX) * (maxY - minY)) >= 0.18 && maxX - minX >= w * 0.22) {
        kinds.add('outlined-caption'); high = true;
        boxes.push(native({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }));
        break;
      }
    }
  }

  if (plainBackdrop) {
    // A row of glyph-sized pieces on a plain margin, outside every large piece of the photo.
    const ink = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (rgba[i * 4 + 3]! >= 200 && Math.max(255 - rgba[i * 4]!, 255 - rgba[i * 4 + 1]!, 255 - rgba[i * 4 + 2]!) > 26) ink[i] = 1;
    const { components } = labelComponents(ink, w, h, 8);
    const largest = components.reduce((m, c) => Math.max(m, c.pixels), 0);
    if (largest >= n * 0.025) {
      const mains = components.filter(c => c.pixels >= largest * 0.25);
      const glyphs = components.filter(c => c.pixels >= 3 && c.pixels <= n * 0.003 && c.box.height >= Math.max(4, Math.round(h * 0.011))
        && c.box.height <= Math.round(h * 0.045) && c.box.width <= Math.round(w * 0.06)
        && !mains.some(m => c.box.x >= m.box.x - 2 && c.box.x + c.box.width <= m.box.x + m.box.width + 2 && c.box.y >= m.box.y - 2 && c.box.y + c.box.height <= m.box.y + m.box.height + 2));
      const used = new Set<number>();
      for (const glyph of glyphs) {
        if (used.has(glyph.id)) continue;
        const cy = glyph.box.y + glyph.box.height / 2;
        const row = glyphs.filter(o => Math.abs(o.box.y + o.box.height / 2 - cy) <= Math.max(3, glyph.box.height * 0.45)).sort((a, b) => a.box.x - b.box.x);
        const chain = [row[0]!];
        for (const next of row.slice(1)) if (next.box.x - chain.at(-1)!.box.x - chain.at(-1)!.box.width <= Math.max(8, glyph.box.height * 2.2)) chain.push(next);
        if (chain.length < 6) continue;
        for (const item of chain) used.add(item.id);
        const minX = chain[0]!.box.x, maxX = chain.at(-1)!.box.x + chain.at(-1)!.box.width;
        if (maxX - minX < w * 0.14) continue;
        const minY = Math.min(...chain.map(c => c.box.y)), maxY = Math.max(...chain.map(c => c.box.y + c.box.height));
        kinds.add('margin-text'); high = true;
        boxes.push(native({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }));
      }
    }
  }
  return kinds.size ? { confidence: high ? 'high' : 'low', kinds: [...kinds], boxes } : null;
}

export type FrameEdgeSide = 'top' | 'bottom' | 'left' | 'right';

export interface EdgeTextOrMarksFinding {
  readonly edge: FrameEdgeSide;
  readonly componentCount: number;
  readonly pixels: number;
  readonly spanFraction: number;
}

/**
 * Detects detached small ink components (clipped captions, page furniture, rulers) sitting in a narrow band along any
 * frame edge on a plain backdrop, outside the product's main silhouette. Uses only the largest `maxMainPieces`
 * matte components as the product so edge fragments that leaked into a matte are still caught.
 */
export function detectEdgeTextOrMarks(
  image: BrandMarkRaster,
  subjectAlpha: Uint8Array,
  maxMainPieces = 1,
): EdgeTextOrMarksFinding | null {
  const { width: sw, height: sh, rgba: srcRgba } = image;
  if (sw < 32 || sh < 32 || srcRgba.length !== sw * sh * 4 || subjectAlpha.length !== sw * sh) return null;
  const scale = Math.min(1, 500 / Math.max(sw, sh));
  const w = Math.max(16, Math.round(sw * scale)), h = Math.max(16, Math.round(sh * scale)), n = w * h;
  const rgba = scale === 1 ? srcRgba : (() => {
    const out = new Uint8Array(n * 4);
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor(y * sh / h), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * sh / h));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor(x * sw / w), x1 = Math.max(x0 + 1, Math.ceil((x + 1) * sw / w));
        let r = 0, g = 0, b = 0, a = 0;
        for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
          const p = (sy * sw + sx) * 4;
          r += srcRgba[p]!; g += srcRgba[p + 1]!; b += srcRgba[p + 2]!; a += srcRgba[p + 3]!;
        }
        const count = (x1 - x0) * (y1 - y0), o = (y * w + x) * 4;
        out[o] = Math.round(r / count); out[o + 1] = Math.round(g / count); out[o + 2] = Math.round(b / count); out[o + 3] = Math.round(a / count);
      }
    }
    return out;
  })();

  const working = { width: w, height: h, data: rgba };
  const sweep = estimateStudioSweepField(working);
  const border = sweep ? null : cutoutBorderStatistics(working);
  const plainBackdrop = sweep !== null || (border !== null && Math.min(...border.mean) >= 210);
  if (!plainBackdrop) return null;

  const rawProd = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y * sh / h), sy1 = Math.max(sy0 + 1, Math.ceil((y + 1) * sh / h));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x * sw / w), sx1 = Math.max(sx0 + 1, Math.ceil((x + 1) * sw / w));
      let on = 0;
      for (let sy = sy0; sy < sy1 && !on; sy++) for (let sx = sx0; sx < sx1; sx++) {
        if (subjectAlpha[sy * sw + sx]! >= 16) { on = 1; break; }
      }
      rawProd[y * w + x] = on;
    }
  }
  const prodLabeled = labelComponents(rawProd, w, h, 8);
  const prodComps = [...prodLabeled.components].sort((a, b) => b.pixels - a.pixels);
  if (!prodComps.length) return null;
  const mainIds = new Set(prodComps.slice(0, Math.max(1, maxMainPieces)).map(c => c.id));
  const mainProd = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (mainIds.has(prodLabeled.labels[i]!)) mainProd[i] = 1;
  const prodHalo = dilate(mainProd, w, h, 2);

  const bPix = new Float64Array(3);
  const bgMean = border ? border.mean : [255, 255, 255];
  const ink = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (prodHalo[i]) continue;
      const p = i * 4;
      if (rgba[p + 3]! < 200) continue;
      let br: number, bg: number, bb: number;
      if (sweep) {
        const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / w));
        const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / h));
        sampleStudioSweepAt(sweep, wx, wy, bPix);
        br = bPix[0]!; bg = bPix[1]!; bb = bPix[2]!;
      } else {
        br = bgMean[0]!; bg = bgMean[1]!; bb = bgMean[2]!;
      }
      if (Math.max(Math.abs(rgba[p]! - br), Math.abs(rgba[p + 1]! - bg), Math.abs(rgba[p + 2]! - bb)) > 22) ink[i] = 1;
    }
  }

  const { components } = labelComponents(ink, w, h, 8);
  const bandY = Math.max(8, Math.round(h * 0.06));
  const bandX = Math.max(8, Math.round(w * 0.06));
  const maxCompPx = Math.max(24, Math.round(n * 0.003));
  const sides: readonly {
    readonly edge: FrameEdgeSide;
    readonly items: typeof components;
    readonly axis: 'x' | 'y';
    readonly limit: number;
    readonly band: number;
  }[] = [
    { edge: 'bottom', items: components.filter(c => c.pixels >= 2 && c.pixels <= maxCompPx && c.box.y >= h - bandY && c.box.height <= bandY), axis: 'x', limit: w, band: bandY },
    { edge: 'top', items: components.filter(c => c.pixels >= 2 && c.pixels <= maxCompPx && c.box.y + c.box.height <= bandY && c.box.height <= bandY), axis: 'x', limit: w, band: bandY },
    { edge: 'left', items: components.filter(c => c.pixels >= 2 && c.pixels <= maxCompPx && c.box.x + c.box.width <= bandX && c.box.width <= bandX), axis: 'y', limit: h, band: bandX },
    { edge: 'right', items: components.filter(c => c.pixels >= 2 && c.pixels <= maxCompPx && c.box.x >= w - bandX && c.box.width <= bandX), axis: 'y', limit: h, band: bandX },
  ];

  for (const side of sides) {
    if (!side.items.length) continue;
    const totalPx = side.items.reduce((s, c) => s + c.pixels, 0);
    const minC = Math.min(...side.items.map(c => (side.axis === 'x' ? c.box.x : c.box.y)));
    const maxC = Math.max(...side.items.map(c => (side.axis === 'x' ? c.box.x + c.box.width : c.box.y + c.box.height)));
    const spanFraction = (maxC - minC) / side.limit;
    if (side.items.length >= 3 && totalPx >= 10 && spanFraction >= 0.08) {
      return { edge: side.edge, componentCount: side.items.length, pixels: totalPx, spanFraction };
    }
    // Single thin bar/ruler or clipped page-furniture mark touching an edge.
    for (const c of side.items) {
      const along = side.axis === 'x' ? c.box.width : c.box.height;
      const across = side.axis === 'x' ? c.box.height : c.box.width;
      const elongatedRule = c.pixels >= 12 && along >= side.limit * 0.12 && across <= Math.max(6, Math.round(side.band * 0.5));
      const frameMark = c.touchesFrame && c.pixels >= 18 && along >= side.limit * 0.06;
      if (elongatedRule || frameMark) {
        return { edge: side.edge, componentCount: side.items.length, pixels: totalPx, spanFraction: Math.max(spanFraction, along / side.limit) };
      }
    }
  }
  return null;
}

export interface RenderedDetachedIslandsFinding {
  readonly islandCount: number;
  readonly inkPixels: number;
  readonly maxIslandPixels: number;
}

/**
 * Checks the rendered result (prior to compositing an intentional corner logo layer) for visible ink islands
 * detached from the product's main silhouette and its directly connected contact shadow. Uses max-pooling when
 * downscaling large outputs so thin caption lines remain visible. With `oldBackdrop`, a piece the outline kept also
 * counts when it would show on the photo's own backdrop: a stray mark is still one where the new colour hides it.
 */
export function findRenderedDetachedIslands(
  renderedRgba: Uint8Array,
  renderedAlpha: Float32Array,
  width: number,
  height: number,
  background: readonly [number, number, number],
  maxMainPieces = 1,
  oldBackdrop?: readonly [number, number, number],
): RenderedDetachedIslandsFinding | null {
  if (width < 16 || height < 16 || renderedRgba.length !== width * height * 4 || renderedAlpha.length !== width * height) {
    return null;
  }
  const scale = Math.min(1, 500 / Math.max(width, height));
  const w = Math.max(16, Math.round(width * scale)), h = Math.max(16, Math.round(height * scale)), n = w * h;
  const prod = new Uint8Array(n);
  const softVisible = new Uint8Array(n);
  const strongVisible = new Uint8Array(n);

  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y * height / h), sy1 = Math.max(sy0 + 1, Math.ceil((y + 1) * height / h));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x * width / w), sx1 = Math.max(sx0 + 1, Math.ceil((x + 1) * width / w));
      let maxA = 0, maxD = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const si = sy * width + sx;
          const a = renderedAlpha[si]!;
          if (a > maxA) maxA = a;
          const sp = si * 4;
          const d = Math.max(
            Math.abs(renderedRgba[sp]! - background[0]),
            Math.abs(renderedRgba[sp + 1]! - background[1]),
            Math.abs(renderedRgba[sp + 2]! - background[2]),
          );
          if (d > maxD) maxD = d;
          if (oldBackdrop && a > 0) for (let c = 0; c < 3; c++) {
            const onOld = Math.abs(renderedRgba[sp + c]! - background[c]! + a * (background[c]! - oldBackdrop[c]!));
            if (onOld > maxD) maxD = onOld;
          }
        }
      }
      const i = y * w + x;
      if (maxA >= 0.05) prod[i] = 1;
      if (maxD >= 5) softVisible[i] = 1;
      if (maxD >= 16) strongVisible[i] = 1;
    }
  }

  const prodLabeled = labelComponents(prod, w, h, 8);
  const prodComps = [...prodLabeled.components].sort((a, b) => b.pixels - a.pixels);
  if (!prodComps.length) return null;
  const mainIds = new Set(prodComps.slice(0, Math.max(1, maxMainPieces)).map(c => c.id));
  const mainSeed = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (mainIds.has(prodLabeled.labels[i]!)) mainSeed[i] = 1;

  // Dilate main silhouette by 2 px and flood-fill through the soft shadow ramp (>= 5) so genuine attached
  // contact shadows stay connected while any detached ink island across clean background remains unreached.
  const mainHalo = dilate(mainSeed, w, h, 2);
  const connected = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++) {
    if (mainHalo[i]) {
      connected[i] = 1;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % w, cy = (cur - cx) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx;
        if (nx < 0 || nx >= w) continue;
        const ni = ny * w + nx;
        if (!connected[ni] && softVisible[ni]) {
          connected[ni] = 1;
          queue[tail++] = ni;
        }
      }
    }
  }

  const detached = new Uint8Array(n);
  let detachedAny = 0;
  for (let i = 0; i < n; i++) {
    if (strongVisible[i] && !connected[i]) {
      detached[i] = 1;
      detachedAny++;
    }
  }
  if (detachedAny === 0) return null;
  const detComps = labelComponents(detached, w, h, 8).components.filter(c => c.pixels >= 2);
  const inkPixels = detComps.reduce((s, c) => s + c.pixels, 0);
  const maxIslandPixels = detComps.reduce((m, c) => Math.max(m, c.pixels), 0);
  // Ignore isolated 1–3 px quantization specks; catch dotted rows of clipped glyph tops (>= 6 px) or any >= 4 px island.
  if (inkPixels < 6 && maxIslandPixels < 4) return null;
  return { islandCount: detComps.length, inkPixels, maxIslandPixels };
}

export interface CornerZonesEmptyResult {
  readonly empty: boolean;
  readonly corner?: BrandMarkCorner;
  readonly reason?: 'non-plain-corner' | 'non-product-ink' | 'detached-matte' | 'thinly-attached-matte';
}

/**
 * Verifies that all four corner zones of `image` (sized to the mark-size limits) are demonstrably empty of any
 * unlearned logo: no non-product ink outside the product matte, and no detached or thinly attached component of the
 * matte inside those zones. Used by `remove` and `replace` when a photo has no matched learned mark so a photo with
 * an unlearned corner logo is never marked Ready.
 */
export function checkSourceCornerZonesEmpty(
  image: BrandMarkRaster,
  subjectAlpha: Uint8Array,
): CornerZonesEmptyResult {
  const { width: sw, height: sh, rgba: srcRgba } = image;
  if (sw < 32 || sh < 32 || srcRgba.length !== sw * sh * 4 || subjectAlpha.length !== sw * sh) {
    return { empty: false, reason: 'non-plain-corner' };
  }
  const scale = Math.min(1, 500 / Math.max(sw, sh));
  const w = Math.max(16, Math.round(sw * scale));
  const h = Math.max(16, Math.round(sh * scale));
  const n = w * h;
  const rgba = scale === 1 ? srcRgba : (() => {
    const out = new Uint8Array(n * 4);
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor(y * sh / h), y1 = Math.max(y0 + 1, Math.ceil((y + 1) * sh / h));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor(x * sw / w), x1 = Math.max(x0 + 1, Math.ceil((x + 1) * sw / w));
        let r = 0, g = 0, b = 0, a = 0;
        for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
          const p = (sy * sw + sx) * 4;
          r += srcRgba[p]!; g += srcRgba[p + 1]!; b += srcRgba[p + 2]!; a += srcRgba[p + 3]!;
        }
        const count = (x1 - x0) * (y1 - y0), o = (y * w + x) * 4;
        out[o] = Math.round(r / count); out[o + 1] = Math.round(g / count); out[o + 2] = Math.round(b / count); out[o + 3] = Math.round(a / count);
      }
    }
    return out;
  })();

  const on = new Uint8Array(n);
  const srcVis = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y * sh / h), sy1 = Math.max(sy0 + 1, Math.ceil((y + 1) * sh / h));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x * sw / w), sx1 = Math.max(sx0 + 1, Math.ceil((x + 1) * sw / w));
      let hasMatte = 0, hasVis = 0;
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) {
        const si = sy * sw + sx;
        if (subjectAlpha[si]! >= 16) hasMatte = 1;
        if (srcRgba[si * 4 + 3]! >= 16) hasVis = 1;
        if (hasMatte && hasVis) break;
      }
      const i = y * w + x;
      on[i] = hasMatte;
      srcVis[i] = hasVis;
    }
  }

  const R = BRAND_MARK_RULES;
  const zoneW = Math.min(w, Math.max(24, Math.round(w * Math.min(0.40, R.maximumWidth + R.maximumInset))));
  const zoneH = Math.min(h, Math.max(16, Math.round(h * Math.min(0.20, R.maximumHeight + R.maximumInset))));
  const workingRaster: BrandMarkRaster = { width: w, height: h, rgba };
  const sweep = estimateStudioSweepField({ width: w, height: h, data: rgba });
  const prodHalo = dilate(on, w, h, 2);
  const bPix = new Float64Array(3);

  const zones = CORNERS.map(corner => ({
    corner,
    zone: {
      x: right(corner) ? w - zoneW : 0,
      y: bottom(corner) ? h - zoneH : 0,
      width: zoneW,
      height: zoneH,
    },
  }));

  // 1. Check for any non-product ink (or non-plain backdrop where logos cannot be ruled out) in all four corner zones.
  for (const { corner, zone } of zones) {
    let outerTotal = 0, outerTransparent = 0;
    const outerY = bottom(corner) ? [h - 1, Math.max(0, h - 2)] : [0, Math.min(h - 1, 1)];
    const outerX = right(corner) ? [w - 1, Math.max(0, w - 2)] : [0, Math.min(w - 1, 1)];
    for (let x = zone.x; x < zone.x + zone.width; x++) for (const y of outerY) {
      outerTotal++;
      if (!srcVis[y * w + x]) outerTransparent++;
    }
    for (let y = zone.y; y < zone.y + zone.height; y++) for (const x of outerX) {
      outerTotal++;
      if (!srcVis[y * w + x]) outerTransparent++;
    }
    const transparentCorner = outerTotal > 0 && outerTransparent / outerTotal >= 0.80;
    const nonProdInk = new Uint8Array(zone.width * zone.height);
    // White paper is the reference for the soft-shadow test below; a measured tinted backdrop replaces it.
    let paper: readonly [number, number, number] = [255, 255, 255];

    if (transparentCorner) {
      for (let ly = 0; ly < zone.height; ly++) {
        const y = zone.y + ly;
        for (let lx = 0; lx < zone.width; lx++) {
          const x = zone.x + lx;
          const idx = y * w + x;
          if (!prodHalo[idx] && srcVis[idx]) nonProdInk[ly * zone.width + lx] = 1;
        }
      }
    } else {
      const backdrop = cornerBackdrop(workingRaster, zone, corner);
      if (!backdrop.plain && !sweep) {
        return { empty: false, corner, reason: 'non-plain-corner' };
      }
      if (backdrop.measured) paper = backdrop.rgb;
      for (let ly = 0; ly < zone.height; ly++) {
        const y = zone.y + ly;
        for (let lx = 0; lx < zone.width; lx++) {
          const x = zone.x + lx;
          const idx = y * w + x;
          if (prodHalo[idx] || !srcVis[idx]) continue;
          const p = idx * 4;
          let br: number, bg: number, bb: number;
          if (sweep) {
            const wx = Math.min(sweep.width - 1, Math.floor((x + 0.5) * sweep.width / w));
            const wy = Math.min(sweep.height - 1, Math.floor((y + 0.5) * sweep.height / h));
            sampleStudioSweepAt(sweep, wx, wy, bPix);
            br = bPix[0]!; bg = bPix[1]!; bb = bPix[2]!;
          } else {
            br = backdrop.rgb[0]; bg = backdrop.rgb[1]; bb = backdrop.rgb[2];
          }
          const dist = Math.max(Math.abs(rgba[p]! - br), Math.abs(rgba[p + 1]! - bg), Math.abs(rgba[p + 2]! - bb));
          if (dist > R.inkDistance) nonProdInk[ly * zone.width + lx] = 1;
        }
      }
    }

    const inkComps = labelComponents(nonProdInk, zone.width, zone.height, 8);
    let totalSuspicious = 0;
    for (const comp of inkComps.components) {
      if (comp.pixels < 2) continue;
      // Excuse only a smooth, neutral grounded contact shadow directly attached to the product halo; any detached
      // ink, chromatic ink, or sharp stroke (including grey corner logos) fails closed.
      let isSoftAttachedShadow = !transparentCorner;
      if (isSoftAttachedShadow) {
        let touchesHalo = false;
        let maxContrast = 0;
        let maxChroma = 0;
        let maxDist = 0;
        for (let ly = comp.box.y; ly < comp.box.y + comp.box.height && isSoftAttachedShadow; ly++) {
          const y = zone.y + ly;
          for (let lx = comp.box.x; lx < comp.box.x + comp.box.width; lx++) {
            if (inkComps.labels[ly * zone.width + lx] !== comp.id) continue;
            const x = zone.x + lx;
            const p = (y * w + x) * 4;
            // Seen relative to the paper: a shadow on beige is beige, only darker.
            const r = rgba[p]! * 255 / Math.max(1, paper[0]), g = rgba[p + 1]! * 255 / Math.max(1, paper[1]), b = rgba[p + 2]! * 255 / Math.max(1, paper[2]);
            maxChroma = Math.max(maxChroma, Math.max(r, g, b) - Math.min(r, g, b));
            maxDist = Math.max(maxDist, Math.max(255 - r, 255 - g, 255 - b));
            for (let dy = -1; dy <= 1; dy++) {
              const ny = y + dy;
              if (ny < 0 || ny >= h) continue;
              for (let dx = -1; dx <= 1; dx++) {
                const nx = x + dx;
                if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
                if (prodHalo[ny * w + nx]) touchesHalo = true;
                else {
                  const np = (ny * w + nx) * 4;
                  const step = Math.max(Math.abs(rgba[p]! - rgba[np]!), Math.abs(rgba[p + 1]! - rgba[np + 1]!), Math.abs(rgba[p + 2]! - rgba[np + 2]!));
                  if (step > maxContrast) maxContrast = step;
                }
              }
            }
          }
        }
        if (!touchesHalo || maxChroma > 16 || maxDist > 48 || maxContrast > 14) {
          isSoftAttachedShadow = false;
        }
      }
      if (!isSoftAttachedShadow) {
        if (comp.pixels >= 8) return { empty: false, corner, reason: 'non-product-ink' };
        totalSuspicious += comp.pixels;
      }
    }
    if (totalSuspicious >= 12) return { empty: false, corner, reason: 'non-product-ink' };
  }

  // 2. Check for any detached matte component wholly inside a corner zone.
  let anyCornerHasMatte = false;
  for (const { corner, zone } of zones) {
    const zoneMatte = new Uint8Array(zone.width * zone.height);
    let count = 0;
    for (let ly = 0; ly < zone.height; ly++) {
      const row = (zone.y + ly) * w + zone.x;
      const zRow = ly * zone.width;
      for (let lx = 0; lx < zone.width; lx++) {
        if (on[row + lx]) { zoneMatte[zRow + lx] = 1; count++; }
      }
    }
    if (count < 8) continue;
    anyCornerHasMatte = true;
    const zLabeled = labelComponents(zoneMatte, zone.width, zone.height, 8);
    for (const comp of zLabeled.components) {
      if (comp.pixels < 8) continue;
      const touchesInwardX = right(corner) ? comp.box.x === 0 : comp.box.x + comp.box.width === zone.width;
      const touchesInwardY = bottom(corner) ? comp.box.y === 0 : comp.box.y + comp.box.height === zone.height;
      if (!touchesInwardX && !touchesInwardY) {
        return { empty: false, corner, reason: 'detached-matte' };
      }
    }
  }
  if (!anyCornerHasMatte) return { empty: true };

  // 3. Check for any thinly attached matte component inside a corner zone (such as a corner badge touching the product).
  const minEdge = Math.min(w, h);
  const radii = [...new Set([
    Math.max(3, Math.round(minEdge * 0.015)),
    Math.max(5, Math.round(minEdge * 0.025)),
    Math.max(7, Math.round(minEdge * 0.032)),
  ])];
  const minResidualPixels = Math.max(20, Math.round(n * 0.0004));
  const minResidualWidth = Math.max(10, Math.round(w * R.minimumWidth * 0.5));
  const minResidualHeight = Math.max(4, Math.round(h * R.minimumHeight * 0.5));

  for (const radius of radii) {
    const eroded = erode(on, w, h, radius);
    const erodedLabeled = labelComponents(eroded, w, h, 8);
    if (!erodedLabeled.components.length) continue;

    for (const { corner, zone } of zones) {
      const zx0 = zone.x, zy0 = zone.y, zx1 = zone.x + zone.width, zy1 = zone.y + zone.height;
      const outsideIds = new Set<number>();
      for (const comp of erodedLabeled.components) {
        const b = comp.box;
        if (b.x < zx0 || b.y < zy0 || b.x + b.width > zx1 || b.y + b.height > zy1) {
          outsideIds.add(comp.id);
        }
      }
      if (outsideIds.size === 0) continue;

      // A solid core wholly inside the corner zone that broke off under neck erosion was thinly attached.
      for (const comp of erodedLabeled.components) {
        if (!outsideIds.has(comp.id) && comp.pixels >= 4) {
          return { empty: false, corner, reason: 'thinly-attached-matte' };
        }
      }

      // A thinner badge dissolved by erosion leaves a mark-sized residual outside the dilated main product core.
      const coreOutside = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (outsideIds.has(erodedLabeled.labels[i]!)) coreOutside[i] = 1;
      }
      const reconstructed = dilate(coreOutside, w, h, Math.ceil(radius * Math.SQRT2) + 1);
      const residual = new Uint8Array(zone.width * zone.height);
      let residualCount = 0;
      for (let ly = 0; ly < zone.height; ly++) {
        const y = zy0 + ly;
        for (let lx = 0; lx < zone.width; lx++) {
          const idx = y * w + (zx0 + lx);
          if (on[idx] && !reconstructed[idx]) {
            residual[ly * zone.width + lx] = 1;
            residualCount++;
          }
        }
      }
      if (residualCount < minResidualPixels) continue;
      const resComps = labelComponents(residual, zone.width, zone.height, 8).components;
      for (const comp of resComps) {
        if (comp.pixels >= minResidualPixels && comp.box.width >= minResidualWidth && comp.box.height >= minResidualHeight) {
          return { empty: false, corner, reason: 'thinly-attached-matte' };
        }
      }
    }
  }

  return { empty: true };
}

/**
 * Thresholds for leaving out detached caption text on a plain studio margin.
 *
 * Measured margins across 152 real studio catalogue photos (99 lockers, 43 mailboxes, 10 general products):
 * - Plain backdrop: all 16 real margin-caption photos fit `estimateStudioSweepField` or have border mean >= 210, sigma <= 10.
 * - Gap to product + continuous floor shadow (`soft > 10`): 40-202 px (4%-20%) on 1000 px photos and 54-92 px (10%-17%) on 525x639 diagrams vs 1.5% floor (min 5 px).
 * - Stroke thinness: captions measure max stroke radius 4.2-5.4 px (<= 0.28 * medH) and morphological opening fraction 0.000 at r = 0.25 * medH, while solid 3D hardware/accessories (locks, keys, benches) measure opened fraction 0.42-0.88 vs 0.18 cap.
 * - Plain shadowless surround: outer 3..6 px ring measures 0.994-1.000 plain backdrop vs 0.88 floor; 3D accessories cast soft floor shadows into the ring.
 * - Block completeness: 100% of non-backdrop pixels (`d > 22`) inside each text block belong to admitted thin-stroke glyphs, rejecting mixed icon/callout diagrams.
 */
export const DETACHED_MARGIN_TEXT_RULES = Object.freeze({
  maxWorkingEdge: 1400,
  plainBorderMinChannel: 210,
  plainBorderMaxSigma: 10,
  uniformBorderMaxSigma: 6,
  inkThreshold: 22,
  softShadowThreshold: 10,
  softObjectThreshold: 8,
  softObjectMaxAreaMultiple: 2.8,
  softObjectMaxOverhangPx: 6,
  minAlpha: 200,
  minMainProductShare: 0.025,
  mainComponentRelativeShare: 0.25,
  mainShadowSeedDilatePx: 2,
  minGapPx: 5,
  minGapFraction: 0.015,
  minGlyphPixels: 3,
  maxGlyphAreaShare: 0.003,
  minGlyphHeightPx: 4,
  minGlyphHeightFraction: 0.010,
  maxGlyphHeightFraction: 0.065,
  maxGlyphWidthFraction: 0.09,
  maxGlyphAspectRatio: 2.6,
  rowCenterYMinPx: 3,
  rowCenterYHeightFactor: 0.5,
  rowHeightRatioMax: 1.65,
  baselineAboveMinPx: 3,
  baselineAboveHeightFactor: 0.20,
  baselineDescenderMinPx: 4,
  baselineDescenderHeightFactor: 0.38,
  chainGapMinPx: 8,
  chainGapHeightFactor: 0.90,
  edgeSingleGapHeightFactor: 0.65,
  connectedObjectWidthHeightRatio: 1.38,
  connectedObjectMedianWidthFactor: 2.0,
  anchorMinGlyphs: 6,
  anchorMinSpanFraction: 0.10,
  glyphShapeGridSize: 12,
  glyphShapeDistinctMaxIou: 0.78,
  glyphShapeDistinctAspectRatio: 1.65,
  lineMinDistinctShapes: 3,
  siblingMinGlyphs: 2,
  siblingMinDistinctShapes: 2,
  siblingLongMinGlyphs: 4,
  siblingLongMinDistinctShapes: 3,
  siblingMinSpanFraction: 0.035,
  siblingXSlackFraction: 0.02,
  siblingCenterSlackFraction: 0.045,
  siblingMaxVGapFactor: 3.8,
  siblingMaxHeightRatio: 1.85,
  punctuationMaxPixelsMin: 12,
  punctuationMaxMedHSqShare: 0.18,
  punctuationMaxHeightFactor: 0.45,
  punctuationMaxWidthFactor: 0.65,
  punctuationPadXMin: 3,
  punctuationPadXFactor: 0.55,
  punctuationPadYMin: 3,
  punctuationPadYFactor: 0.50,
  blockMergeXSlackFraction: 0.03,
  blockMergeMaxVGapFactor: 1.5,
  blockPadMinPx: 4,
  blockPadHeightFactor: 0.5,
  lineClearPadXMinPx: 14,
  lineClearPadXHeightFactor: 1.5,
  unexplainedComponentMinPixels: 4,
  openRadiusMinPx: 3,
  openRadiusHeightFactor: 0.25,
  maxOpenedFraction: 0,
  lineStrokeRadiusFloorPx: 2.2,
  lineStrokeRadiusMaxRatio: 1.9,
  maxStrokeRadiusMinPx: 4.0,
  maxStrokeRadiusHeightFactor: 0.29,
  maxStrokeRadiusAbsoluteMinPx: 5.6,
  maxStrokeRadiusEdgeFraction: 0.012,
  surroundInnerDilatePx: 2,
  surroundOuterDilatePx: 6,
  surroundPlainMaxDelta: 9,
  surroundMaxMeanDelta: 4.0,
  minSurroundPlainShare: 0.92,
  minComponentSurroundPlainShare: 0.88,
  maxTotalRemovedInkShare: 0.04,
  maxTotalRemovedMaskShare: 0.05,
  maxTotalRemovedComponents: 140,
  maxRemovedLines: 10,
});

export const APPROVED_MARGIN_MARK_RULES = Object.freeze({
  /** Maximum per-axis size difference (in document pixels) allowed when matching a proposed mark against an approved template. */
  maxSizeDiffPx: 4,
  /** Maximum per-axis coarse placement offset searched before per-pixel template verification. */
  maxShiftPx: 3,
  /** Cap on distinct proposed marks shown in Review before refusing group review. */
  maxReviewableMarks: 24,
  /** Maximum Euclidean distance (in document pixels) from the approved crop's visible ink support for adjacent anti-alias erasure. */
  eraseFringePx: 2,
  /** Minimum backdrop channel delta for an adjacent anti-alias fringe pixel to be included in the erase mask. */
  eraseFringeMinDistance: 5,
  /** Minimum backdrop channel delta treated as detached unexplained residual ink inside or within the fringe of a matched rectangle. */
  detachedResidualDistance: 9,
  /** Minimum connected pixels at `detachedResidualDistance` (outside the erase mask) that keep the photo held. */
  detachedResidualMinPixels: 4,
  /** Minimum backdrop channel delta for core foreground ink in bidirectional template support verification. */
  supportCoreDistance: 24,
  /** Minimum backdrop channel delta for visible anti-alias support in bidirectional template support verification. */
  supportVisibleDistance: 9,
  /** Maximum core ink pixels (in either direction: template→photo or photo→template) allowed without visible support within 1 px. */
  supportMaxUncoveredRadius1Px: 0,
  /** Maximum channel delta at exact 0-px placement for an uncovered core ink pixel before bidirectional support fails. */
  supportZeroShiftChannelTolerance: 52,
  /** Minimum gap (in working pixels) required to cleanly split a baseline-adjacent object into its own proposal. */
  separateObjectMinGapPx: 4,
});

export interface ProposedDetachedMarginMark {
  /** Tight native ink bounding box on the source photo. */
  readonly box: BrandMarkBox;
  /** Padded native block box verified for plain surround and zero unexplained pixels. */
  readonly paddedBox: BrandMarkBox;
  /** Local plain background RGB sampled around this mark. */
  readonly backgroundRgb: readonly [number, number, number];
  /** Straight-alpha RGBA8 crop (`box.width × box.height`) for human review and template storage. */
  readonly crop: BrandMarkRaster;
  /** Native ink mask inside `box` (`box.width * box.height`, 255 on ink/halo, 0 elsewhere). */
  readonly ink: Uint8Array;
  /** True when a connected or overlapping object could not be cleanly separated; cannot be ticked or erased. */
  readonly ambiguous?: boolean;
}

export interface DetachedMarginMarkProposal {
  readonly found: boolean;
  readonly reasonIfRejected?: string;
  readonly marks: readonly ProposedDetachedMarginMark[];
  readonly blockBoxes: readonly BrandMarkBox[];
  readonly lineCount: number;
  readonly glyphCount: number;
  readonly inkPixelsNative: number;
  readonly maxStrokeRadiusPx: number;
  readonly openedFraction: number;
  readonly minGapToProductPx: number;
  readonly surroundPlainShare: number;
}

export interface ApprovedMarginMarkMatch {
  readonly box: BrandMarkBox;
  readonly ink: Uint8Array;
}

export interface CleanApprovedMarginMarksResult {
  readonly cleaned: boolean;
  readonly cleanedRgba: Uint8Array | null;
  readonly proposedCount: number;
  readonly unmatchedCount: number;
}

export interface GroupedProposedMarginMark {
  readonly id: string;
  readonly crop: BrandMarkRaster;
  readonly photoIds: readonly string[];
  readonly ambiguous?: boolean;
}

export interface GroupedProposedMarginMarksResult {
  readonly overflow: boolean;
  readonly groups: readonly GroupedProposedMarginMark[];
  readonly photoMarkIds: ReadonlyMap<string, readonly string[] | null>;
}

function normalizedGlyphGrid(
  labels: Int32Array,
  width: number,
  comp: MaskComponent,
  gridSize: number,
): Uint8Array {
  const grid = new Uint8Array(gridSize * gridSize);
  const { x: bx, y: by, width: bw, height: bh } = comp.box;
  for (let gy = 0; gy < gridSize; gy++) {
    const y0 = by + Math.floor((gy * bh) / gridSize);
    const y1 = Math.max(y0 + 1, by + Math.ceil(((gy + 1) * bh) / gridSize));
    for (let gx = 0; gx < gridSize; gx++) {
      const x0 = bx + Math.floor((gx * bw) / gridSize);
      const x1 = Math.max(x0 + 1, bx + Math.ceil(((gx + 1) * bw) / gridSize));
      let hit = 0;
      for (let sy = y0; sy < y1 && !hit; sy++) {
        const row = sy * width;
        for (let sx = x0; sx < x1; sx++) {
          if (labels[row + sx] === comp.id) {
            hit = 1;
            break;
          }
        }
      }
      grid[gy * gridSize + gx] = hit;
    }
  }
  return grid;
}

function glyphShapeOverlapIou(a: Uint8Array, b: Uint8Array): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i]!;
    const bv = b[i]!;
    if (av && bv) inter++;
    if (av || bv) union++;
  }
  return union > 0 ? inter / union : 1;
}

function countDistinctGlyphShapes(
  glyphs: readonly MaskComponent[],
  labels: Int32Array,
  width: number,
  gridSize: number,
  maxIou: number,
  minAspectRatioDiff: number,
): number {
  const reps: { readonly grid: Uint8Array; readonly aspect: number }[] = [];
  for (const g of glyphs) {
    const grid = normalizedGlyphGrid(labels, width, g, gridSize);
    const aspect = g.box.width / Math.max(1, g.box.height);
    const matchesExisting = reps.some(rep => {
      const arRatio = Math.max(aspect, rep.aspect) / Math.max(1e-6, Math.min(aspect, rep.aspect));
      return arRatio < minAspectRatioDiff && glyphShapeOverlapIou(grid, rep.grid) >= maxIou;
    });
    if (!matchesExisting) reps.push({ grid, aspect });
  }
  return reps.length;
}

function componentMaxStrokeRadius(
  labels: Int32Array,
  width: number,
  comp: MaskComponent,
): number {
  const { x: bx, y: by, width: bw, height: bh } = comp.box;
  const lw = bw + 2;
  const lh = bh + 2;
  const bg = new Uint8Array(lw * lh).fill(1);
  for (let ly = 0; ly < bh; ly++) {
    const srcRow = (by + ly) * width + bx;
    const dstRow = (ly + 1) * lw + 1;
    for (let lx = 0; lx < bw; lx++) {
      if (labels[srcRow + lx] === comp.id) bg[dstRow + lx] = 0;
    }
  }
  const dSq = squaredDistanceTransform(bg, lw, lh);
  let maxSq = 0;
  for (let i = 0; i < bg.length; i++) {
    if (!bg[i] && dSq[i]! > maxSq) maxSq = dSq[i]!;
  }
  return Math.sqrt(maxSq);
}

/**
 * Proposes detached thin-stroke marks sitting on a plain studio margin, well clear of the product and its continuous
 * floor shadow. This function is strictly a PROPOSER: it never decides removal and never mutates or returns cleaned
 * pixels. Only marks explicitly seen and approved by a person (matched by `matchApprovedMarginMark`) may be left out.
 */
export function proposeDetachedMarginMarks(image: BrandMarkRaster): DetachedMarginMarkProposal {
  const R = DETACHED_MARGIN_TEXT_RULES;
  const rejected = (
    reasonIfRejected: string,
    extra: Partial<Omit<DetachedMarginMarkProposal, 'found' | 'reasonIfRejected' | 'marks'>> = {},
  ): DetachedMarginMarkProposal => ({
    found: false,
    reasonIfRejected,
    marks: [],
    blockBoxes: extra.blockBoxes ?? [],
    lineCount: extra.lineCount ?? 0,
    glyphCount: extra.glyphCount ?? 0,
    inkPixelsNative: extra.inkPixelsNative ?? 0,
    maxStrokeRadiusPx: extra.maxStrokeRadiusPx ?? 0,
    openedFraction: extra.openedFraction ?? 0,
    minGapToProductPx: extra.minGapToProductPx ?? 0,
    surroundPlainShare: extra.surroundPlainShare ?? 0,
  });

  const { width: sw, height: sh, rgba: srcRgba } = image;
  if (sw < 32 || sh < 32 || srcRgba.length !== sw * sh * 4) {
    return rejected('invalid-source');
  }
  const minEdgeNative = Math.min(sw, sh);
  // Run at native resolution up to 1400 px so 1 px stems (I, l, -, i-dots) are never aliased away.
  const scale = Math.min(1, R.maxWorkingEdge / Math.max(sw, sh));
  const w = Math.max(16, Math.round(sw * scale));
  const h = Math.max(16, Math.round(sh * scale));
  const n = w * h;

  const rgba = scale === 1 && w === sw && h === sh ? srcRgba : (() => {
    const out = new Uint8Array(n * 4);
    // Nearest sample per working pixel; the source column of each working column is the same on every row.
    const srcCol = new Int32Array(w);
    for (let x = 0; x < w; x++) srcCol[x] = Math.min(sw - 1, Math.floor((x + 0.5) / scale));
    const aligned = LITTLE_ENDIAN && srcRgba.byteOffset % 4 === 0;
    const srcWords = aligned ? new Uint32Array(srcRgba.buffer, srcRgba.byteOffset, sw * sh) : null;
    const outWords = aligned ? new Uint32Array(out.buffer) : null;
    for (let y = 0; y < h; y++) {
      const sy = Math.min(sh - 1, Math.floor((y + 0.5) / scale));
      const srcRow = sy * sw;
      const outRow = y * w;
      if (srcWords && outWords) {
        for (let x = 0; x < w; x++) outWords[outRow + x] = srcWords[srcRow + srcCol[x]!]!;
        continue;
      }
      for (let x = 0; x < w; x++) {
        const sp = (srcRow + srcCol[x]!) * 4;
        const o = (outRow + x) * 4;
        out[o] = srcRgba[sp]!;
        out[o + 1] = srcRgba[sp + 1]!;
        out[o + 2] = srcRgba[sp + 2]!;
        out[o + 3] = srcRgba[sp + 3]!;
      }
    }
    return out;
  })();

  const working = { width: w, height: h, data: rgba };
  const sweep = estimateStudioSweepField(working);
  const border = cutoutBorderStatistics(working);
  const plainBackdrop = sweep !== null
    || (border !== null && Math.min(...border.mean) >= R.plainBorderMinChannel && border.sigma <= R.plainBorderMaxSigma);
  if (!plainBackdrop) return rejected('non-plain-backdrop');
  const uniformBorderRgb: readonly [number, number, number] | null = border !== null && border.sigma <= R.uniformBorderMaxSigma
    ? [Math.round(border.mean[0]!), Math.round(border.mean[1]!), Math.round(border.mean[2]!)]
    : null;

  const bPix = new Float64Array(3);

  // One pass sets all three planes. The backdrop under each working pixel is the sweep's bilinear sample, computed as
  // `sampleStudioSweepAt` does (horizontal blend of each grid row, then the vertical blend, same operand order, then
  // the same rounding). A horizontal blend depends only on the grid row and the column, so it is computed once per
  // grid row and column instead of per pixel. Without a sweep the backdrop is the rounded border mean.
  const ink = new Uint8Array(n);
  const soft = new Uint8Array(n);
  const softSurface = new Uint8Array(n);
  const { minAlpha, inkThreshold, softShadowThreshold, softObjectThreshold } = R;
  const hasUniform = uniformBorderRgb !== null;
  const ur = uniformBorderRgb?.[0] ?? 0, ug = uniformBorderRgb?.[1] ?? 0, ub = uniformBorderRgb?.[2] ?? 0;
  const colX0 = new Int32Array(w), colX1 = new Int32Array(w), colFx = new Float64Array(w);
  if (sweep) {
    for (let x = 0; x < w; x++) {
      const wx = Math.min(sweep.width - 1, Math.floor(((x + 0.5) * sweep.width) / w));
      colX0[x] = sweep.x0T[wx]!;
      colX1[x] = sweep.x1T[wx]!;
      colFx[x] = sweep.fxT[wx]!;
    }
  }
  const gw = sweep?.gw ?? 0;
  const gridRows = sweep ? sweep.grid.length / (gw * 3) : 0;
  const hBlend = sweep ? new Float64Array(gridRows * w * 3) : null;
  if (sweep && hBlend) {
    const grid = sweep.grid;
    for (let gy = 0; gy < gridRows; gy++) {
      for (let x = 0; x < w; x++) {
        const fx = colFx[x]!;
        const i0 = (gy * gw + colX0[x]!) * 3, i1 = (gy * gw + colX1[x]!) * 3, o = (gy * w + x) * 3;
        hBlend[o] = grid[i0]! * (1 - fx) + grid[i1]! * fx;
        hBlend[o + 1] = grid[i0 + 1]! * (1 - fx) + grid[i1 + 1]! * fx;
        hBlend[o + 2] = grid[i0 + 2]! * (1 - fx) + grid[i1 + 2]! * fx;
      }
    }
  }
  let br = 0, bg = 0, bb = 0;
  if (!sweep) {
    br = Math.round(border!.mean[0]!); bg = Math.round(border!.mean[1]!); bb = Math.round(border!.mean[2]!);
  }
  for (let y = 0; y < h; y++) {
    let y0 = 0, y1 = 0, fy = 0;
    if (sweep) {
      const wy = Math.min(sweep.height - 1, Math.floor(((y + 0.5) * sweep.height) / h));
      y0 = sweep.y0T[wy]!; y1 = sweep.y1T[wy]!; fy = sweep.fyT[wy]!;
    }
    const rowI = y * w;
    for (let x = 0; x < w; x++) {
      const i = rowI + x;
      const p = i * 4;
      if (rgba[p + 3]! < minAlpha) continue;
      if (hBlend) {
        const a = (y0 * w + x) * 3, b = (y1 * w + x) * 3;
        br = Math.round(hBlend[a]! * (1 - fy) + hBlend[b]! * fy);
        bg = Math.round(hBlend[a + 1]! * (1 - fy) + hBlend[b + 1]! * fy);
        bb = Math.round(hBlend[a + 2]! * (1 - fy) + hBlend[b + 2]! * fy);
      }
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      const dSweep = Math.max(Math.abs(r - br), Math.abs(g - bg), Math.abs(b - bb));
      const dUniform = hasUniform ? Math.max(Math.abs(r - ur), Math.abs(g - ug), Math.abs(b - ub)) : 0;
      const d = Math.max(dSweep, dUniform);
      if (dSweep > inkThreshold) ink[i] = 1;
      if (dSweep > softShadowThreshold) soft[i] = 1;
      if (d > softObjectThreshold) softSurface[i] = 1;
    }
  }

  const { components, labels } = labelComponents(ink, w, h, 8);
  const largest = components.reduce((m, c) => Math.max(m, c.pixels), 0);
  if (largest < n * R.minMainProductShare) return rejected('no-main-product');
  const mains = components.filter(c => c.pixels >= largest * R.mainComponentRelativeShare);
  const mainIds = new Set(mains.map(c => c.id));

  const insideMainBox = (c: (typeof components)[number]) =>
    mains.some(m =>
      c.box.x >= m.box.x - 2 && c.box.x + c.box.width <= m.box.x + m.box.width + 2
      && c.box.y >= m.box.y - 2 && c.box.y + c.box.height <= m.box.y + m.box.height + 2);

  const minGlyphH = Math.max(R.minGlyphHeightPx, Math.round(h * R.minGlyphHeightFraction));
  const maxGlyphH = Math.round(h * R.maxGlyphHeightFraction);
  const maxGlyphW = Math.round(w * R.maxGlyphWidthFraction);
  const glyphShaped = (c: MaskComponent) =>
    c.pixels >= R.minGlyphPixels && c.pixels <= n * R.maxGlyphAreaShare
    && c.box.height >= minGlyphH && c.box.height <= maxGlyphH
    && c.box.width <= maxGlyphW
    && c.box.width / Math.max(1, c.box.height) <= R.maxGlyphAspectRatio;

  // The anchor-line reject below counts glyph-shaped detached components, and "detached" only narrows this set further
  // (it also drops components touching the product's clearance). When even this wider set is too small, the same
  // reject follows whatever the clearance is, so the shadow flood fill and both dilations are skipped. Most photos
  // carry no caption and leave here.
  let glyphCandidates = 0;
  for (const c of components) {
    if (!mainIds.has(c.id) && !c.touchesFrame && glyphShaped(c) && !insideMainBox(c)) glyphCandidates++;
  }
  if (glyphCandidates < R.anchorMinGlyphs) return rejected('no-anchor-text-line');

  const isMainId = new Uint8Array(components.length + 1);
  for (const c of mains) isMainId[c.id] = 1;
  const mainMask = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (isMainId[labels[i]!]) mainMask[i] = 1;

  const mainSeed = dilate(mainMask, w, h, R.mainShadowSeedDilatePx);
  const mainAndShadow = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++) {
    if (mainSeed[i]) {
      mainAndShadow[i] = 1;
      queue[tail++] = i;
    }
  }
  // Reachability only: the filled set does not depend on visiting order. Interior pixels skip the bounds tests.
  const neighbours = [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1];
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % w;
    const cy = (cur - cx) / w;
    if (cx > 0 && cx < w - 1 && cy > 0 && cy < h - 1) {
      for (let k = 0; k < 8; k++) {
        const ni = cur + neighbours[k]!;
        if (!mainAndShadow[ni] && soft[ni]) {
          mainAndShadow[ni] = 1;
          queue[tail++] = ni;
        }
      }
      continue;
    }
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx;
        if (nx < 0 || nx >= w) continue;
        const ni = ny * w + nx;
        if (!mainAndShadow[ni] && soft[ni]) {
          mainAndShadow[ni] = 1;
          queue[tail++] = ni;
        }
      }
    }
  }

  const minGapWorking = Math.max(R.minGapPx, Math.round(Math.min(w, h) * R.minGapFraction));
  const mainClearance = dilate(mainAndShadow, w, h, minGapWorking);

  const touchesMainClearance = (c: (typeof components)[number]) => {
    for (let y = c.box.y; y < c.box.y + c.box.height; y++) {
      for (let x = c.box.x; x < c.box.x + c.box.width; x++) {
        const i = y * w + x;
        if (labels[i] === c.id && mainClearance[i]) return true;
      }
    }
    return false;
  };

  const detached = components.filter(c =>
    !mainIds.has(c.id) && !c.touchesFrame && !insideMainBox(c) && !touchesMainClearance(c));

  const compStrokeRadius = new Map<number, number>();
  const strokeRadiusOf = (c: MaskComponent): number => {
    let r = compStrokeRadius.get(c.id);
    if (r === undefined) {
      r = componentMaxStrokeRadius(labels, w, c);
      compStrokeRadius.set(c.id, r);
    }
    return r;
  };

  const coreGlyphs = detached.filter(glyphShaped);
  if (coreGlyphs.length < R.anchorMinGlyphs) return rejected('no-anchor-text-line');

  type TextLine = {
    glyphs: MaskComponent[];
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    medH: number;
    medStrokeR: number;
    distinctShapes: number;
  };
  const usedGlyphs = new Set<number>();
  const sortedSeeds = [...coreGlyphs].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const candidateLines: TextLine[] = [];

  for (const seed of sortedSeeds) {
    if (usedGlyphs.has(seed.id)) continue;
    const cy = seed.box.y + seed.box.height / 2;
    const row = coreGlyphs.filter(o =>
      !usedGlyphs.has(o.id)
      && Math.abs(o.box.y + o.box.height / 2 - cy) <= Math.max(R.rowCenterYMinPx, seed.box.height * R.rowCenterYHeightFactor)
      && Math.max(o.box.height, seed.box.height) / Math.min(o.box.height, seed.box.height) <= R.rowHeightRatioMax,
    ).sort((a, b) => a.box.x - b.box.x);
    if (row.length < R.siblingMinGlyphs) continue;

    let chain: MaskComponent[] = [row[0]!];
    const commitChain = (rawItems: MaskComponent[]) => {
      if (rawItems.length < R.siblingMinGlyphs) return;
      const hs = rawItems.map(g => g.box.height).sort((a, b) => a - b);
      const medH = hs[hs.length >> 1]!;
      const bottoms = rawItems.map(g => g.box.y + g.box.height).sort((a, b) => a - b);
      const baselineY = bottoms[Math.floor(bottoms.length * 0.4)]!;
      const rs = rawItems.map(strokeRadiusOf).sort((a, b) => a - b);
      const medStrokeR = rs[rs.length >> 1]!;
      const maxLineStrokeR = Math.max(R.lineStrokeRadiusFloorPx, medStrokeR * R.lineStrokeRadiusMaxRatio);
      const maxAbove = Math.max(R.baselineAboveMinPx, medH * R.baselineAboveHeightFactor);
      const maxBelow = Math.max(R.baselineDescenderMinPx, medH * R.baselineDescenderHeightFactor);

      const items = rawItems.filter(g => {
        const bottom = g.box.y + g.box.height;
        const hRatio = Math.max(g.box.height, medH) / Math.max(1, Math.min(g.box.height, medH));
        return hRatio <= R.rowHeightRatioMax
          && bottom >= baselineY - maxAbove
          && bottom <= baselineY + maxBelow
          && strokeRadiusOf(g) <= maxLineStrokeR;
      });
      if (items.length < R.siblingMinGlyphs) return;
      // Peel an isolated single trailing or leading component separated by a wider-than-word gap so a
      // baseline-adjacent handle or symbol is split into its own proposal rather than merged into the caption.
      if (items.length >= R.anchorMinGlyphs + 1) {
        const innerGaps: number[] = [];
        for (let k = 1; k < items.length; k++) {
          const g = items[k]!.box.x - (items[k - 1]!.box.x + items[k - 1]!.box.width);
          if (g > 0) innerGaps.push(g);
        }
        innerGaps.sort((a, b) => a - b);
        const medGap = innerGaps.length > 0 ? innerGaps[innerGaps.length >> 1]! : 0;
        const edgeThreshold = Math.max(R.chainGapMinPx, medH * R.edgeSingleGapHeightFactor, medGap * 2.2);
        while (items.length >= R.anchorMinGlyphs + 1) {
          const rightGap = items.at(-1)!.box.x - (items.at(-2)!.box.x + items.at(-2)!.box.width);
          if (rightGap >= edgeThreshold) {
            items.pop();
            continue;
          }
          const leftGap = items[1]!.box.x - (items[0]!.box.x + items[0]!.box.width);
          if (leftGap >= edgeThreshold) {
            items.shift();
            continue;
          }
          break;
        }
      }
      const distinctShapes = countDistinctGlyphShapes(
        items,
        labels,
        w,
        R.glyphShapeGridSize,
        R.glyphShapeDistinctMaxIou,
        R.glyphShapeDistinctAspectRatio,
      );
      const minX = Math.min(...items.map(g => g.box.x));
      const maxX = Math.max(...items.map(g => g.box.x + g.box.width));
      const minY = Math.min(...items.map(g => g.box.y));
      const maxY = Math.max(...items.map(g => g.box.y + g.box.height));
      candidateLines.push({ glyphs: items, minX, maxX, minY, maxY, medH, medStrokeR, distinctShapes });
      for (const item of items) usedGlyphs.add(item.id);
    };

    for (const next of row.slice(1)) {
      const prev = chain.at(-1)!;
      const gap = next.box.x - (prev.box.x + prev.box.width);
      if (gap <= Math.max(R.chainGapMinPx, Math.max(prev.box.height, next.box.height) * R.chainGapHeightFactor)) {
        chain.push(next);
      } else {
        commitChain(chain);
        chain = [next];
      }
    }
    commitChain(chain);
  }

  const anchorIndices = new Set<number>();
  for (let i = 0; i < candidateLines.length; i++) {
    const ln = candidateLines[i]!;
    if (
      ln.glyphs.length >= R.anchorMinGlyphs
      && ln.distinctShapes >= R.lineMinDistinctShapes
      && (ln.maxX - ln.minX) >= w * R.anchorMinSpanFraction
    ) {
      anchorIndices.add(i);
    }
  }
  if (anchorIndices.size === 0) return rejected('no-anchor-text-line');

  const admittedLines = new Set<number>(anchorIndices);
  let grew = true;
  while (grew) {
    grew = false;
    for (let i = 0; i < candidateLines.length; i++) {
      if (admittedLines.has(i)) continue;
      const cand = candidateLines[i]!;
      const minShapes = cand.glyphs.length >= R.siblingLongMinGlyphs
        ? R.siblingLongMinDistinctShapes
        : R.siblingMinDistinctShapes;
      if (
        cand.glyphs.length < R.siblingMinGlyphs
        || cand.distinctShapes < minShapes
        || (cand.maxX - cand.minX) < w * R.siblingMinSpanFraction
      ) {
        continue;
      }
      for (const ai of admittedLines) {
        const ref = candidateLines[ai]!;
        const refCenter = (ref.minX + ref.maxX) / 2;
        const candCenter = (cand.minX + cand.maxX) / 2;
        const xOverlap = Math.min(ref.maxX, cand.maxX) - Math.max(ref.minX, cand.minX);
        const horizAligned = xOverlap >= -Math.round(w * R.siblingXSlackFraction)
          || Math.abs(candCenter - refCenter) <= w * R.siblingCenterSlackFraction;
        const vGap = cand.minY > ref.maxY ? cand.minY - ref.maxY : ref.minY > cand.maxY ? ref.minY - cand.maxY : 0;
        const hRatio = Math.max(cand.medH, ref.medH) / Math.max(1, Math.min(cand.medH, ref.medH));
        if (horizAligned && vGap <= Math.max(ref.medH, cand.medH) * R.siblingMaxVGapFactor && hRatio <= R.siblingMaxHeightRatio) {
          admittedLines.add(i);
          grew = true;
          break;
        }
      }
    }
  }

  const admittedGlyphIds = new Set<number>();
  const linesList = [...admittedLines].map(idx => candidateLines[idx]!);
  if (linesList.length > R.maxRemovedLines) {
    return rejected('removed-count-cap', { lineCount: linesList.length });
  }
  const lineCompIds = linesList.map(() => new Set<number>());
  const lineAmbiguous = linesList.map(() => false);
  for (let li = 0; li < linesList.length; li++) {
    const ln = linesList[li]!;
    const compSet = lineCompIds[li]!;
    const ws = ln.glyphs.map(g => g.box.width).sort((a, b) => a - b);
    const medW = ws[ws.length >> 1]!;
    for (const g of ln.glyphs) {
      admittedGlyphIds.add(g.id);
      compSet.add(g.id);
      // A connected appendage fused to a glyph produces an anomalously wide single connected component that cannot be cleanly split.
      if (g.box.width > ln.medH * R.connectedObjectWidthHeightRatio && g.box.width > medW * R.connectedObjectMedianWidthFactor) {
        lineAmbiguous[li] = true;
      }
    }
    const padXOuter = Math.max(3, Math.round(ln.medH * 0.35));
    const padY = Math.max(R.punctuationPadYMin, Math.round(ln.medH * R.punctuationPadYFactor));
    const maxPunctPixels = Math.max(R.punctuationMaxPixelsMin, Math.round(ln.medH * ln.medH * R.punctuationMaxMedHSqShare));
    const maxPunctStrokeR = Math.max(R.lineStrokeRadiusFloorPx, ln.medStrokeR * R.lineStrokeRadiusMaxRatio);
    for (const d of detached) {
      if (admittedGlyphIds.has(d.id)) continue;
      const insideSpan = d.box.x >= ln.minX && d.box.x + d.box.width <= ln.maxX;
      const maxPunctW = insideSpan ? ln.medH * R.punctuationMaxWidthFactor : ln.medH * 0.45;
      const maxPunctH = insideSpan ? ln.medH * R.punctuationMaxHeightFactor : ln.medH * 0.45;
      if (
        d.pixels <= maxPunctPixels
        && d.box.height <= maxPunctH
        && d.box.width <= maxPunctW
        && strokeRadiusOf(d) <= maxPunctStrokeR
        && d.box.x >= ln.minX - padXOuter && d.box.x + d.box.width <= ln.maxX + padXOuter
        && d.box.y >= ln.minY - padY && d.box.y + d.box.height <= ln.maxY + padY
      ) {
        admittedGlyphIds.add(d.id);
        compSet.add(d.id);
      }
    }
  }

  if (admittedGlyphIds.size > R.maxTotalRemovedComponents) {
    return rejected('removed-count-cap', {
      lineCount: linesList.length,
      glyphCount: admittedGlyphIds.size,
    });
  }

  // Group admitted text lines into blocks before inspecting nearby non-text objects so baseline-adjacent
  // separate objects (handles, short arrows) can be cleanly split into their own proposals or marked ambiguous.
  const parent = linesList.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  for (let i = 0; i < linesList.length; i++) {
    for (let j = i + 1; j < linesList.length; j++) {
      const a = linesList[i]!;
      const b = linesList[j]!;
      const xOverlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
      const vGap = a.minY > b.maxY ? a.minY - b.maxY : b.minY > a.maxY ? b.minY - a.maxY : 0;
      if (xOverlap >= -Math.round(w * R.blockMergeXSlackFraction)
        && vGap <= Math.max(a.medH, b.medH) * R.blockMergeMaxVGapFactor) {
        parent[find(i)] = find(j);
      }
    }
  }

  type ProposalBlock = {
    tightBox: BrandMarkBox;
    paddedBox: BrandMarkBox;
    compIds: Set<number>;
    ambiguous: boolean;
    medH: number;
    maxLineStrokeR: number;
  };
  const textBlockMap = new Map<number, ProposalBlock>();
  for (let i = 0; i < linesList.length; i++) {
    const r = find(i);
    const ln = linesList[i]!;
    const pad = Math.max(R.blockPadMinPx, Math.round(ln.medH * R.blockPadHeightFactor));
    const tx0 = ln.minX;
    const ty0 = ln.minY;
    const tx1 = ln.maxX;
    const ty1 = ln.maxY;
    const bx0 = Math.max(0, tx0 - pad);
    const by0 = Math.max(0, ty0 - pad);
    const bx1 = Math.min(w, tx1 + pad);
    const by1 = Math.min(h, ty1 + pad);
    const maxLineStrokeR = Math.max(R.lineStrokeRadiusFloorPx, ln.medStrokeR * R.lineStrokeRadiusMaxRatio);
    const prev = textBlockMap.get(r);
    if (!prev) {
      textBlockMap.set(r, {
        tightBox: { x: tx0, y: ty0, width: tx1 - tx0, height: ty1 - ty0 },
        paddedBox: { x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0 },
        compIds: new Set(lineCompIds[i]!),
        ambiguous: lineAmbiguous[i]!,
        medH: ln.medH,
        maxLineStrokeR,
      });
    } else {
      const ntx0 = Math.min(prev.tightBox.x, tx0);
      const nty0 = Math.min(prev.tightBox.y, ty0);
      const ntx1 = Math.max(prev.tightBox.x + prev.tightBox.width, tx1);
      const nty1 = Math.max(prev.tightBox.y + prev.tightBox.height, ty1);
      prev.tightBox = { x: ntx0, y: nty0, width: ntx1 - ntx0, height: nty1 - nty0 };
      const nx0 = Math.min(prev.paddedBox.x, bx0);
      const ny0 = Math.min(prev.paddedBox.y, by0);
      const nx1 = Math.max(prev.paddedBox.x + prev.paddedBox.width, bx1);
      const ny1 = Math.max(prev.paddedBox.y + prev.paddedBox.height, by1);
      prev.paddedBox = { x: nx0, y: ny0, width: nx1 - nx0, height: ny1 - ny0 };
      for (const cid of lineCompIds[i]!) prev.compIds.add(cid);
      prev.ambiguous = prev.ambiguous || lineAmbiguous[i]!;
      prev.medH = Math.max(prev.medH, ln.medH);
      prev.maxLineStrokeR = Math.max(prev.maxLineStrokeR, maxLineStrokeR);
    }
  }
  const textBlocks = [...textBlockMap.values()];
  const detachedIdSet = new Set(detached.map(c => c.id));
  const boxGap = (a: BrandMarkBox, b: BrandMarkBox): number => {
    const gx = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
    const gy = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
    return Math.max(gx, gy);
  };

  // Inspect non-text components inside line/block clear boxes or baseline-adjacent to an admitted line.
  // Thick-body solid objects or long dimension shafts keep the fail-closed rejection; thin-stroke detached
  // objects separated by >= separateObjectMinGapPx split into their own proposals; closer/overlapping ones
  // mark their block ambiguous so no checkbox can silently include them.
  const splitComponents: MaskComponent[] = [];
  const splitCompIds = new Set<number>();
  const minSplitGap = APPROVED_MARGIN_MARK_RULES.separateObjectMinGapPx;
  for (const c of components) {
    if (mainIds.has(c.id) || admittedGlyphIds.has(c.id) || c.pixels < R.unexplainedComponentMinPixels) continue;
    let inClearBox = false;
    let baselineAdjacent = false;
    let refMedH = 0;
    let refMaxStrokeR = 0;
    for (const ln of linesList) {
      const padX = Math.max(R.lineClearPadXMinPx, Math.round(ln.medH * R.lineClearPadXHeightFactor));
      const padY = Math.max(R.blockPadMinPx, Math.round(ln.medH * R.blockPadHeightFactor));
      const lx0 = Math.max(0, ln.minX - padX);
      const ly0 = Math.max(0, ln.minY - padY);
      const lx1 = Math.min(w, ln.maxX + padX);
      const ly1 = Math.min(h, ln.maxY + padY);
      const ox = Math.min(lx1, c.box.x + c.box.width) - Math.max(lx0, c.box.x);
      const oy = Math.min(ly1, c.box.y + c.box.height) - Math.max(ly0, c.box.y);
      const maxStroke = Math.max(R.lineStrokeRadiusFloorPx, ln.medStrokeR * R.lineStrokeRadiusMaxRatio);
      if (ox > 0 && oy > 0) {
        inClearBox = true;
        refMedH = Math.max(refMedH, ln.medH);
        refMaxStrokeR = Math.max(refMaxStrokeR, maxStroke);
      }
      const vOverlap = Math.min(ln.maxY, c.box.y + c.box.height) - Math.max(ln.minY, c.box.y);
      const hGap = Math.max(0, c.box.x - ln.maxX, ln.minX - (c.box.x + c.box.width));
      if (vOverlap > 0 && hGap <= Math.max(36, Math.round(ln.medH * 2.2))) {
        baselineAdjacent = true;
        refMedH = Math.max(refMedH, ln.medH);
        refMaxStrokeR = Math.max(refMaxStrokeR, maxStroke);
      }
    }
    for (const blk of textBlocks) {
      const ox = Math.min(blk.paddedBox.x + blk.paddedBox.width, c.box.x + c.box.width) - Math.max(blk.paddedBox.x, c.box.x);
      const oy = Math.min(blk.paddedBox.y + blk.paddedBox.height, c.box.y + c.box.height) - Math.max(blk.paddedBox.y, c.box.y);
      if (ox > 0 && oy > 0) {
        inClearBox = true;
        refMedH = Math.max(refMedH, blk.medH);
        refMaxStrokeR = Math.max(refMaxStrokeR, blk.maxLineStrokeR);
      }
    }
    if (!inClearBox && !baselineAdjacent) continue;

    const isDetachedThin = detachedIdSet.has(c.id)
      && strokeRadiusOf(c) <= refMaxStrokeR
      && c.box.width <= refMedH * 1.6
      && c.box.height <= refMedH * 1.6
      && c.box.width / Math.max(1, c.box.height) <= R.maxGlyphAspectRatio;

    if (!isDetachedThin) {
      if (inClearBox) {
        return rejected('unexplained-component-in-text-box', {
          lineCount: linesList.length,
          glyphCount: admittedGlyphIds.size,
        });
      }
      continue;
    }

    let nearestBlock = textBlocks[0]!;
    let nearestGap = Infinity;
    for (const blk of textBlocks) {
      const g = boxGap(c.box, blk.tightBox);
      if (g < nearestGap) {
        nearestGap = g;
        nearestBlock = blk;
      }
    }
    if (nearestGap >= minSplitGap) {
      splitComponents.push(c);
      splitCompIds.add(c.id);
    } else {
      // Too close or overlapping the caption block to split cleanly: include and mark ambiguous.
      nearestBlock.ambiguous = true;
      nearestBlock.compIds.add(c.id);
      admittedGlyphIds.add(c.id);
      const ntx0 = Math.min(nearestBlock.tightBox.x, c.box.x);
      const nty0 = Math.min(nearestBlock.tightBox.y, c.box.y);
      const ntx1 = Math.max(nearestBlock.tightBox.x + nearestBlock.tightBox.width, c.box.x + c.box.width);
      const nty1 = Math.max(nearestBlock.tightBox.y + nearestBlock.tightBox.height, c.box.y + c.box.height);
      nearestBlock.tightBox = { x: ntx0, y: nty0, width: ntx1 - ntx0, height: nty1 - nty0 };
      const pad = Math.max(R.blockPadMinPx, Math.round(nearestBlock.medH * R.blockPadHeightFactor));
      const nx0 = Math.max(0, Math.min(nearestBlock.paddedBox.x, ntx0 - pad));
      const ny0 = Math.max(0, Math.min(nearestBlock.paddedBox.y, nty0 - pad));
      const nx1 = Math.min(w, Math.max(nearestBlock.paddedBox.x + nearestBlock.paddedBox.width, ntx1 + pad));
      const ny1 = Math.min(h, Math.max(nearestBlock.paddedBox.y + nearestBlock.paddedBox.height, nty1 + pad));
      nearestBlock.paddedBox = { x: nx0, y: ny0, width: nx1 - nx0, height: ny1 - ny0 };
    }
  }

  // Cluster cleanly split baseline-adjacent components (for example a two-piece arrow) into independent proposal blocks.
  const splitBlocks: ProposalBlock[] = [];
  if (splitComponents.length > 0) {
    const spParent = splitComponents.map((_, i) => i);
    const spFind = (x: number): number => (spParent[x] === x ? x : (spParent[x] = spFind(spParent[x]!)));
    for (let i = 0; i < splitComponents.length; i++) {
      for (let j = i + 1; j < splitComponents.length; j++) {
        if (boxGap(splitComponents[i]!.box, splitComponents[j]!.box) < minSplitGap) {
          spParent[spFind(i)] = spFind(j);
        }
      }
    }
    const spClusters = new Map<number, MaskComponent[]>();
    for (let i = 0; i < splitComponents.length; i++) {
      const r = spFind(i);
      const list = spClusters.get(r);
      if (list) list.push(splitComponents[i]!);
      else spClusters.set(r, [splitComponents[i]!]);
    }
    for (const cluster of spClusters.values()) {
      const x0 = Math.min(...cluster.map(c => c.box.x));
      const y0 = Math.min(...cluster.map(c => c.box.y));
      const x1 = Math.max(...cluster.map(c => c.box.x + c.box.width));
      const y1 = Math.max(...cluster.map(c => c.box.y + c.box.height));
      const pad = R.blockPadMinPx;
      const bx0 = Math.max(0, x0 - pad);
      const by0 = Math.max(0, y0 - pad);
      const bx1 = Math.min(w, x1 + pad);
      const by1 = Math.min(h, y1 + pad);
      const cids = new Set<number>();
      for (const c of cluster) {
        cids.add(c.id);
        admittedGlyphIds.add(c.id);
      }
      splitBlocks.push({
        tightBox: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
        paddedBox: { x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0 },
        compIds: cids,
        ambiguous: false,
        medH: Math.max(...cluster.map(c => c.box.height)),
        maxLineStrokeR: R.lineStrokeRadiusFloorPx,
      });
    }
  }
  const allBlocks: ProposalBlock[] = [...textBlocks, ...splitBlocks];

  // Reject when any admitted component sits inside a larger pale detached object (lid, shelf, panel, card).
  const softParts = labelComponents(softSurface, w, h, 8);
  const softStats = new Map<number, { inkPixels: number; minX: number; minY: number; maxX: number; maxY: number }>();
  for (const c of detached) {
    if (!admittedGlyphIds.has(c.id)) continue;
    for (let y = c.box.y; y < c.box.y + c.box.height; y++) {
      const row = y * w;
      for (let x = c.box.x; x < c.box.x + c.box.width; x++) {
        if (labels[row + x] !== c.id) continue;
        const sid = softParts.labels[row + x]!;
        if (sid <= 0) continue;
        const cur = softStats.get(sid);
        if (!cur) {
          softStats.set(sid, { inkPixels: 1, minX: x, minY: y, maxX: x + 1, maxY: y + 1 });
        } else {
          cur.inkPixels++;
          if (x < cur.minX) cur.minX = x;
          if (y < cur.minY) cur.minY = y;
          if (x + 1 > cur.maxX) cur.maxX = x + 1;
          if (y + 1 > cur.maxY) cur.maxY = y + 1;
        }
      }
    }
  }
  const softById = new Map(softParts.components.map(sc => [sc.id, sc] as const));
  for (const [sid, st] of softStats) {
    const sc = softById.get(sid);
    if (!sc) continue;
    const overhang =
      st.minX - sc.box.x >= R.softObjectMaxOverhangPx
      || (sc.box.x + sc.box.width) - st.maxX >= R.softObjectMaxOverhangPx
      || st.minY - sc.box.y >= R.softObjectMaxOverhangPx
      || (sc.box.y + sc.box.height) - st.maxY >= R.softObjectMaxOverhangPx;
    if (overhang || sc.pixels > Math.max(st.inkPixels * R.softObjectMaxAreaMultiple, st.inkPixels + 60)) {
      return rejected('on-other-object', {
        lineCount: linesList.length,
        glyphCount: admittedGlyphIds.size,
      });
    }
  }

  const distFromMainSq = squaredDistanceTransform(mainMask, w, h);
  let minGapSqW = Infinity;
  // Every pixel carrying an admitted label lies inside that component's box, so visiting the boxes sees the same set.
  for (const id of admittedGlyphIds) {
    const box = components[id - 1]!.box;
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let i = y * w + box.x, end = i + box.width; i < end; i++) {
        if (labels[i] === id && distFromMainSq[i]! < minGapSqW) minGapSqW = distFromMainSq[i]!;
      }
    }
  }
  const minGapNative = Math.sqrt(minGapSqW) / scale;

  const nativeSweep = scale === 1 && w === sw && h === sh
    ? sweep
    : estimateStudioSweepField({ width: sw, height: sh, data: srcRgba });
  const nativeBorder = nativeSweep
    ? null
    : scale === 1 && w === sw && h === sh
      ? border
      : cutoutBorderStatistics({ width: sw, height: sh, data: srcRgba });
  const bgAtNative = (sx: number, sy: number): [number, number, number] => {
    if (nativeSweep) {
      sampleStudioSweepAt(nativeSweep, sx, sy, bPix);
      return [Math.round(bPix[0]!), Math.round(bPix[1]!), Math.round(bPix[2]!)];
    }
    const m = nativeBorder?.mean ?? border?.mean ?? [255, 255, 255];
    return [Math.round(m[0]!), Math.round(m[1]!), Math.round(m[2]!)];
  };

  const nativePad = Math.ceil(1 / scale) + 3;
  const nativeTightBoxes: BrandMarkBox[] = allBlocks.map(blk => {
    const x0 = Math.max(0, Math.floor(blk.tightBox.x / scale));
    const y0 = Math.max(0, Math.floor(blk.tightBox.y / scale));
    const x1 = Math.min(sw, Math.ceil((blk.tightBox.x + blk.tightBox.width) / scale));
    const y1 = Math.min(sh, Math.ceil((blk.tightBox.y + blk.tightBox.height) / scale));
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  });
  // Clamp each block's padded native box at the midpoint of any gap to a sibling block so split proposals never overlap each other's ink.
  const nativeBlocks: BrandMarkBox[] = allBlocks.map((blk, idx) => {
    const b = blk.paddedBox;
    let x0 = Math.max(0, Math.floor(b.x / scale) - nativePad);
    let y0 = Math.max(0, Math.floor(b.y / scale) - nativePad);
    let x1 = Math.min(sw, Math.ceil((b.x + b.width) / scale) + nativePad);
    let y1 = Math.min(sh, Math.ceil((b.y + b.height) / scale) + nativePad);
    const selfTight = nativeTightBoxes[idx]!;
    for (let j = 0; j < allBlocks.length; j++) {
      if (j === idx) continue;
      const other = nativeTightBoxes[j]!;
      const yOverlap = Math.min(y1, other.y + other.height) - Math.max(y0, other.y);
      const xOverlap = Math.min(x1, other.x + other.width) - Math.max(x0, other.x);
      if (yOverlap > 0) {
        if (other.x >= selfTight.x + selfTight.width) {
          const midX = Math.floor((selfTight.x + selfTight.width + other.x) / 2);
          x1 = Math.min(x1, Math.max(selfTight.x + selfTight.width + 1, midX));
        } else if (other.x + other.width <= selfTight.x) {
          const midX = Math.ceil((other.x + other.width + selfTight.x) / 2);
          x0 = Math.max(x0, Math.min(selfTight.x - 1, midX));
        }
      }
      if (xOverlap > 0 && !(other.x >= selfTight.x + selfTight.width || other.x + other.width <= selfTight.x)) {
        if (other.y >= selfTight.y + selfTight.height) {
          const midY = Math.floor((selfTight.y + selfTight.height + other.y) / 2);
          y1 = Math.min(y1, Math.max(selfTight.y + selfTight.height + 1, midY));
        } else if (other.y + other.height <= selfTight.y) {
          const midY = Math.ceil((other.y + other.height + selfTight.y) / 2);
          y0 = Math.max(y0, Math.min(selfTight.y - 1, midY));
        }
      }
    }
    return { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };
  });

  const workingAdmitted = new Uint8Array(n);
  for (const id of admittedGlyphIds) {
    const box = components[id - 1]!.box;
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let i = y * w + box.x, end = i + box.width; i < end; i++) if (labels[i] === id) workingAdmitted[i] = 1;
    }
  }
  const workingHalo = dilate(workingAdmitted, w, h, Math.max(2, Math.ceil(1 / scale) + 1));
  const splitNoticeIds = splitCompIds;
  void splitNoticeIds;

  let totalInkNative = 0;
  let totalMaskNative = 0;
  let totalOpenedNative = 0;
  let maxRadiusNative = 0;
  let surroundClean = 0;
  let surroundTotal = 0;
  let surroundDeltaSum = 0;
  const proposedMarks: ProposedDetachedMarginMark[] = [];
  const maxMedHNative = Math.max(...linesList.map(l => l.medH / scale));
  const openRadius = Math.max(R.openRadiusMinPx, Math.round(maxMedHNative * R.openRadiusHeightFactor));
  const maxAllowedStrokeRadius = Math.min(
    Math.max(R.maxStrokeRadiusMinPx, maxMedHNative * R.maxStrokeRadiusHeightFactor),
    Math.max(R.maxStrokeRadiusAbsoluteMinPx, minEdgeNative * R.maxStrokeRadiusEdgeFraction),
  );
  const nativeArea = sw * sh;

  for (let blockIndex = 0; blockIndex < nativeBlocks.length; blockIndex++) {
    const nb = nativeBlocks[blockIndex]!;
    const blockMeta = allBlocks[blockIndex]!;
    const bw = nb.width;
    const bh = nb.height;
    const bn = bw * bh;
    const localInk = new Uint8Array(bn);
    let tx0 = bw, ty0 = bh, tx1 = -1, ty1 = -1;
    for (let ly = 0; ly < bh; ly++) {
      const sy = nb.y + ly;
      const wy = Math.min(h - 1, Math.floor((sy * h) / sh));
      for (let lx = 0; lx < bw; lx++) {
        const sx = nb.x + lx;
        const wx = Math.min(w - 1, Math.floor((sx * w) / sw));
        const inHalo = workingHalo[wy * w + wx] === 1;
        const [br, bg, bb] = bgAtNative(sx, sy);
        const p = (sy * sw + sx) * 4;
        const dist = Math.max(
          Math.abs(srcRgba[p]! - br),
          Math.abs(srcRgba[p + 1]! - bg),
          Math.abs(srcRgba[p + 2]! - bb),
        );
        if (dist > R.inkThreshold) {
          if (!inHalo) {
            return rejected('unexplained-native-ink', {
              blockBoxes: nativeBlocks,
              lineCount: linesList.length,
              glyphCount: admittedGlyphIds.size,
              minGapToProductPx: minGapNative,
            });
          }
          localInk[ly * bw + lx] = 1;
          totalInkNative++;
          if (lx < tx0) tx0 = lx;
          if (lx > tx1) tx1 = lx;
          if (ly < ty0) ty0 = ly;
          if (ly > ty1) ty1 = ly;
        }
      }
    }

    const opened = dilate(erode(localInk, bw, bh, openRadius), bw, bh, openRadius);
    for (let i = 0; i < bn; i++) totalOpenedNative += opened[i]!;
    const bgMask = Uint8Array.from(localInk, v => (v ? 0 : 1));
    const dSq = squaredDistanceTransform(bgMask, bw, bh);
    for (let i = 0; i < bn; i++) {
      if (localInk[i]) {
        const r = Math.sqrt(dSq[i]!);
        if (r > maxRadiusNative) maxRadiusNative = r;
      }
    }

    const dilInner = dilate(localInk, bw, bh, R.surroundInnerDilatePx);
    const dilOuter = dilate(localInk, bw, bh, R.surroundOuterDilatePx);
    const ringDist = new Uint16Array(bn);
    const inRing = new Uint8Array(bn);
    const ringR: number[] = [];
    const ringG: number[] = [];
    const ringB: number[] = [];
    for (let ly = 0; ly < bh; ly++) {
      const sy = nb.y + ly;
      for (let lx = 0; lx < bw; lx++) {
        const idx = ly * bw + lx;
        if (dilOuter[idx] && !dilInner[idx]) {
          surroundTotal++;
          const sx = nb.x + lx;
          const [br, bg, bb] = bgAtNative(sx, sy);
          const p = (sy * sw + sx) * 4;
          const distSweep = Math.max(
            Math.abs(srcRgba[p]! - br),
            Math.abs(srcRgba[p + 1]! - bg),
            Math.abs(srcRgba[p + 2]! - bb),
          );
          const distUniform = uniformBorderRgb
            ? Math.max(
                Math.abs(srcRgba[p]! - uniformBorderRgb[0]),
                Math.abs(srcRgba[p + 1]! - uniformBorderRgb[1]),
                Math.abs(srcRgba[p + 2]! - uniformBorderRgb[2]),
              )
            : 0;
          const dist = Math.max(distSweep, distUniform);
          inRing[idx] = 1;
          ringDist[idx] = dist;
          surroundDeltaSum += dist;
          if (dist <= R.surroundPlainMaxDelta) {
            surroundClean++;
            ringR.push(srcRgba[p]!);
            ringG.push(srcRgba[p + 1]!);
            ringB.push(srcRgba[p + 2]!);
          }
        }
      }
    }

    // Verify per-component ring plainness so one component sitting on a pale edge/object cannot hide behind clean neighbours.
    const nativeComps = labelComponents(localInk, bw, bh, 8).components;
    for (const nc of nativeComps) {
      const rx0 = Math.max(0, nc.box.x - R.surroundOuterDilatePx);
      const ry0 = Math.max(0, nc.box.y - R.surroundOuterDilatePx);
      const rx1 = Math.min(bw, nc.box.x + nc.box.width + R.surroundOuterDilatePx);
      const ry1 = Math.min(bh, nc.box.y + nc.box.height + R.surroundOuterDilatePx);
      let cTotal = 0;
      let cClean = 0;
      let cDeltaSum = 0;
      for (let ly = ry0; ly < ry1; ly++) {
        const row = ly * bw;
        for (let lx = rx0; lx < rx1; lx++) {
          const idx = row + lx;
          if (!inRing[idx]) continue;
          cTotal++;
          const dist = ringDist[idx]!;
          cDeltaSum += dist;
          if (dist <= R.surroundPlainMaxDelta) cClean++;
        }
      }
      if (cTotal > 0 && (cClean / cTotal < R.minComponentSurroundPlainShare || cDeltaSum / cTotal > R.surroundMaxMeanDelta)) {
        return rejected('non-plain-surround', {
          blockBoxes: nativeBlocks,
          lineCount: linesList.length,
          glyphCount: admittedGlyphIds.size,
          inkPixelsNative: totalInkNative,
          maxStrokeRadiusPx: maxRadiusNative,
          minGapToProductPx: minGapNative,
          surroundPlainShare: cClean / cTotal,
        });
      }
    }

    const cleanMask = dilate(localInk, bw, bh, Math.max(2, Math.ceil(1 / scale) + 1));
    for (let i = 0; i < bn; i++) if (cleanMask[i]) totalMaskNative++;

    if (tx1 >= tx0 && ty1 >= ty0) {
      const tightBox: BrandMarkBox = {
        x: nb.x + tx0,
        y: nb.y + ty0,
        width: tx1 - tx0 + 1,
        height: ty1 - ty0 + 1,
      };
      const fallbackBg = bgAtNative(tightBox.x, tightBox.y);
      const backgroundRgb: readonly [number, number, number] = ringR.length >= 8
        ? [median(ringR), median(ringG), median(ringB)]
        : fallbackBg;
      const bgLinR = SRGB8_TO_LINEAR[backgroundRgb[0]]!;
      const bgLinG = SRGB8_TO_LINEAR[backgroundRgb[1]]!;
      const bgLinB = SRGB8_TO_LINEAR[backgroundRgb[2]]!;
      const cropRgba = new Uint8Array(tightBox.width * tightBox.height * 4);
      const cropInk = new Uint8Array(tightBox.width * tightBox.height);
      const tightHalo = dilate(localInk, bw, bh, 1);
      for (let cy = 0; cy < tightBox.height; cy++) {
        const ly = ty0 + cy;
        const sy = nb.y + ly;
        for (let cx = 0; cx < tightBox.width; cx++) {
          const lx = tx0 + cx;
          const sx = nb.x + lx;
          if (!tightHalo[ly * bw + lx]) continue;
          const sp = (sy * sw + sx) * 4;
          const r = srcRgba[sp]!, g = srcRgba[sp + 1]!, b = srcRgba[sp + 2]!;
          const dist = channelDistance(srcRgba, sp, backgroundRgb);
          if (dist <= 8) continue;
          const cIdx = cy * tightBox.width + cx;
          cropInk[cIdx] = 255;
          const dp = cIdx * 4;
          if (dist >= 48) {
            cropRgba[dp] = r;
            cropRgba[dp + 1] = g;
            cropRgba[dp + 2] = b;
            cropRgba[dp + 3] = 255;
          } else {
            const alpha = Math.max(0.1, Math.min(1, dist / 48));
            const unmix = (byte: number, bgLin: number) =>
              encodeLinear(Math.max(0, Math.min(1, (SRGB8_TO_LINEAR[byte]! - (1 - alpha) * bgLin) / alpha)));
            cropRgba[dp] = unmix(r, bgLinR);
            cropRgba[dp + 1] = unmix(g, bgLinG);
            cropRgba[dp + 2] = unmix(b, bgLinB);
            cropRgba[dp + 3] = Math.round(alpha * 255);
          }
        }
      }
      proposedMarks.push({
        box: tightBox,
        paddedBox: nb,
        backgroundRgb,
        crop: { width: tightBox.width, height: tightBox.height, rgba: cropRgba },
        ink: cropInk,
        ...(blockMeta.ambiguous ? { ambiguous: true as const } : {}),
      });
    }
  }

  const openedFraction = totalInkNative > 0 ? totalOpenedNative / totalInkNative : 1;
  const surroundPlainShare = surroundTotal > 0 ? surroundClean / surroundTotal : 0;
  const surroundMeanDelta = surroundTotal > 0 ? surroundDeltaSum / surroundTotal : 255;

  if (totalInkNative > nativeArea * R.maxTotalRemovedInkShare || totalMaskNative > nativeArea * R.maxTotalRemovedMaskShare) {
    return rejected('removed-area-cap', {
      blockBoxes: nativeBlocks,
      lineCount: linesList.length,
      glyphCount: admittedGlyphIds.size,
      inkPixelsNative: totalInkNative,
      maxStrokeRadiusPx: maxRadiusNative,
      openedFraction,
      minGapToProductPx: minGapNative,
      surroundPlainShare,
    });
  }
  if (maxRadiusNative > maxAllowedStrokeRadius || totalOpenedNative > 0 || openedFraction > R.maxOpenedFraction) {
    return rejected('thick-body', {
      blockBoxes: nativeBlocks,
      lineCount: linesList.length,
      glyphCount: admittedGlyphIds.size,
      inkPixelsNative: totalInkNative,
      maxStrokeRadiusPx: maxRadiusNative,
      openedFraction,
      minGapToProductPx: minGapNative,
      surroundPlainShare,
    });
  }
  if (surroundPlainShare < R.minSurroundPlainShare || surroundMeanDelta > R.surroundMaxMeanDelta) {
    return rejected('non-plain-surround', {
      blockBoxes: nativeBlocks,
      lineCount: linesList.length,
      glyphCount: admittedGlyphIds.size,
      inkPixelsNative: totalInkNative,
      maxStrokeRadiusPx: maxRadiusNative,
      openedFraction,
      minGapToProductPx: minGapNative,
      surroundPlainShare,
    });
  }
  if (proposedMarks.length === 0) {
    return rejected('no-proposed-marks', {
      blockBoxes: nativeBlocks,
      lineCount: linesList.length,
      glyphCount: admittedGlyphIds.size,
      inkPixelsNative: totalInkNative,
      maxStrokeRadiusPx: maxRadiusNative,
      openedFraction,
      minGapToProductPx: minGapNative,
      surroundPlainShare,
    });
  }

  // Deterministic reading order (top-to-bottom, then left-to-right).
  proposedMarks.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);

  return {
    found: true,
    marks: proposedMarks,
    blockBoxes: nativeBlocks,
    lineCount: linesList.length,
    glyphCount: admittedGlyphIds.size,
    inkPixelsNative: totalInkNative,
    maxStrokeRadiusPx: maxRadiusNative,
    openedFraction,
    minGapToProductPx: minGapNative,
    surroundPlainShare,
  };
}

function hasDetachedResidualInkInRect(
  rgba: Uint8Array,
  width: number,
  height: number,
  rect: BrandMarkBox,
  backgroundRgb: readonly [number, number, number],
  isErased: (px: number, py: number) => boolean,
): boolean {
  const R = BRAND_MARK_RULES;
  const M = APPROVED_MARGIN_MARK_RULES;
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.width);
  const y1 = Math.min(height, rect.y + rect.height);
  const rw = x1 - x0;
  const rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return false;
  const residualMask = new Uint8Array(rw * rh);
  let residualCount = 0;
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      if (isErased(px, py)) continue;
      const dist = channelDistance(rgba, (py * width + px) * 4, backgroundRgb);
      if (dist > R.inkDistance) return true;
      if (dist >= M.detachedResidualDistance) {
        residualMask[(py - y0) * rw + (px - x0)] = 1;
        residualCount++;
      }
    }
  }
  if (residualCount < M.detachedResidualMinPixels) return false;
  const comps = labelComponents(residualMask, rw, rh, 8).components;
  return comps.some(c => c.pixels >= M.detachedResidualMinPixels);
}

/**
 * Matches one proposed detached mark on `image` against an approved template using the shared per-pixel logo
 * template verifier (`verifyPlacedTemplatePixels`). Rejects size mismatches beyond ±`APPROVED_MARGIN_MARK_RULES.maxSizeDiffPx`,
 * colour/lettering differences, and any unexplained ink inside the matched rectangle (+2 px fringe) or `proposed.paddedBox`
 * outside the approved crop's visible-support erase mask.
 */
export function matchApprovedMarginMark(
  image: BrandMarkRaster,
  proposed: Pick<ProposedDetachedMarginMark, 'box' | 'paddedBox' | 'backgroundRgb' | 'ambiguous'>,
  template: BrandMarkRaster,
): ApprovedMarginMarkMatch | null {
  const M = APPROVED_MARGIN_MARK_RULES;
  if (proposed.ambiguous) return null;
  if (template.width < 4 || template.height < 4 || template.rgba.length !== template.width * template.height * 4) return null;
  if (Math.abs(proposed.box.width - template.width) > M.maxSizeDiffPx
    || Math.abs(proposed.box.height - template.height) > M.maxSizeDiffPx) {
    return null;
  }
  const templateSupport = new Uint8Array(template.width * template.height);
  for (let i = 0; i < templateSupport.length; i++) {
    if (template.rgba[i * 4 + 3]! > 0) templateSupport[i] = 1;
  }
  const ref = compositeTemplateOnBackground(template, proposed.backgroundRgb);
  const cx0 = proposed.box.x + Math.round((proposed.box.width - template.width) / 2);
  const cy0 = proposed.box.y + Math.round((proposed.box.height - template.height) / 2);
  const scorePlacement = (ox: number, oy: number, stride: number): number => {
    let sum = 0;
    let samples = 0;
    for (let ly = 0; ly < template.height; ly += stride) {
      for (let lx = 0; lx < template.width; lx += stride) {
        const rp = (ly * template.width + lx) * 4;
        const pp = ((oy + ly) * image.width + (ox + lx)) * 4;
        sum += Math.abs(image.rgba[pp]! - ref[rp]!)
          + Math.abs(image.rgba[pp + 1]! - ref[rp + 1]!)
          + Math.abs(image.rgba[pp + 2]! - ref[rp + 2]!);
        samples++;
      }
    }
    return samples > 0 ? sum / samples : Infinity;
  };
  let best: { ox: number; oy: number; score: number } | null = null;
  const coarseStride = template.width * template.height <= 40_000 ? 1 : 2;
  for (let dy = -M.maxShiftPx; dy <= M.maxShiftPx; dy++) {
    const oy = cy0 + dy;
    if (oy < 0 || oy + template.height > image.height) continue;
    for (let dx = -M.maxShiftPx; dx <= M.maxShiftPx; dx++) {
      const ox = cx0 + dx;
      if (ox < 0 || ox + template.width > image.width) continue;
      const score = scorePlacement(ox, oy, coarseStride);
      if (!best || score < best.score) best = { ox, oy, score };
    }
  }
  if (!best) return null;
  if (coarseStride > 1) {
    let refined: { ox: number; oy: number; score: number } | null = null;
    for (let dy = -1; dy <= 1; dy++) {
      const oy = best.oy + dy;
      if (oy < 0 || oy + template.height > image.height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const ox = best.ox + dx;
        if (ox < 0 || ox + template.width > image.width) continue;
        const score = scorePlacement(ox, oy, 1);
        if (!refined || score < refined.score) refined = { ox, oy, score };
      }
    }
    if (refined) best = refined;
  }
  const verified = verifyPlacedTemplatePixels(
    image,
    best.ox,
    best.oy,
    template.width,
    template.height,
    ref,
    proposed.backgroundRgb,
    templateSupport,
  );
  if (!verified.ok) return null;

  // Bidirectional foreground support check: template ink must be covered by photo ink AND photo ink must be covered
  // by template ink within anti-alias/compression tolerance only (rejecting added 1 px strokes such as O→Q).
  const tw = template.width;
  const th = template.height;
  const tplCore = new Uint8Array(tw * th);
  const tplVis = new Uint8Array(tw * th);
  const photoCore = new Uint8Array(tw * th);
  const photoVis = new Uint8Array(tw * th);
  for (let ly = 0; ly < th; ly++) {
    for (let lx = 0; lx < tw; lx++) {
      const idx = ly * tw + lx;
      const rp = idx * 4;
      const pp = ((best.oy + ly) * image.width + (best.ox + lx)) * 4;
      const rDist = channelDistance(ref, rp, proposed.backgroundRgb);
      const pDist = channelDistance(image.rgba, pp, proposed.backgroundRgb);
      if (rDist > M.supportCoreDistance) tplCore[idx] = 1;
      if (templateSupport[idx]! > 0 || rDist >= M.supportVisibleDistance) tplVis[idx] = 1;
      if (pDist > M.supportCoreDistance) photoCore[idx] = 1;
      if (pDist >= M.supportVisibleDistance) photoVis[idx] = 1;
    }
  }
  let tplUncovered1 = 0;
  let photoUncovered1 = 0;
  let tplZeroShiftFail = 0;
  let photoZeroShiftFail = 0;
  for (let ly = 0; ly < th; ly++) {
    for (let lx = 0; lx < tw; lx++) {
      const idx = ly * tw + lx;
      const rp = idx * 4;
      const pp = ((best.oy + ly) * image.width + (best.ox + lx)) * 4;
      const d0 = Math.max(
        Math.abs(image.rgba[pp]! - ref[rp]!),
        Math.abs(image.rgba[pp + 1]! - ref[rp + 1]!),
        Math.abs(image.rgba[pp + 2]! - ref[rp + 2]!),
      );
      if (tplCore[idx]) {
        if (!photoVis[idx] && d0 > M.supportZeroShiftChannelTolerance) tplZeroShiftFail++;
        let covered = false;
        for (let dy = -1; dy <= 1 && !covered; dy++) {
          const ny = ly + dy;
          if (ny < 0 || ny >= th) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = lx + dx;
            if (nx >= 0 && nx < tw && photoVis[ny * tw + nx]) { covered = true; break; }
          }
        }
        if (!covered) tplUncovered1++;
      }
      if (photoCore[idx]) {
        if (!tplVis[idx] && d0 > M.supportZeroShiftChannelTolerance) photoZeroShiftFail++;
        let covered = false;
        for (let dy = -1; dy <= 1 && !covered; dy++) {
          const ny = ly + dy;
          if (ny < 0 || ny >= th) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = lx + dx;
            if (nx >= 0 && nx < tw && tplVis[ny * tw + nx]) { covered = true; break; }
          }
        }
        if (!covered) photoUncovered1++;
      }
    }
  }
  if (tplUncovered1 > M.supportMaxUncoveredRadius1Px
    || photoUncovered1 > M.supportMaxUncoveredRadius1Px
    || tplZeroShiftFail > 0
    || photoZeroShiftFail > 0) {
    return null;
  }

  // Every detached ink pixel inside the matched rectangle (+2 px fringe) or `proposed.paddedBox` must belong to the
  // approved crop's visible-support erase mask so a light fitting or adjacent object between lines keeps the photo held.
  const vb = verified.box;
  const inMatchMask = (px: number, py: number) =>
    px >= vb.x && px < vb.x + vb.width && py >= vb.y && py < vb.y + vb.height
    && verified.ink[(py - vb.y) * vb.width + (px - vb.x)]! > 0;
  if (hasDetachedResidualInkInRect(image.rgba, image.width, image.height, vb, proposed.backgroundRgb, inMatchMask)) {
    return null;
  }
  if (hasDetachedResidualInkInRect(image.rgba, image.width, image.height, proposed.paddedBox, proposed.backgroundRgb, inMatchMask)) {
    return null;
  }
  return { box: vb, ink: verified.ink };
}

/**
 * Groups proposed detached marks across a set of photos by appearance using the shared per-pixel template matcher.
 * Caps distinct marks at `maxDistinct` (default `APPROVED_MARGIN_MARK_RULES.maxReviewableMarks = 24`); exceeding
 * the cap returns `overflow: true` so the caller leaves all photos held instead of overwhelming review.
 * Ambiguous marks (connected or overlapping separate objects that cannot be cleanly split) are never grouped with
 * selectable marks and always leave their photos held (`photoMarkIds` maps them to `null`).
 */
export function groupProposedMarginMarks(
  entries: readonly { readonly photoId: string; readonly image: BrandMarkRaster; readonly proposal?: DetachedMarginMarkProposal }[],
  maxDistinct: number = APPROVED_MARGIN_MARK_RULES.maxReviewableMarks,
): GroupedProposedMarginMarksResult {
  const groups: { id: string; crop: BrandMarkRaster; photoIds: string[]; photoSet: Set<string>; ambiguous: boolean }[] = [];
  const photoMarkIds = new Map<string, readonly string[] | null>();
  for (const entry of entries) {
    const proposal = entry.proposal ?? proposeDetachedMarginMarks(entry.image);
    if (!proposal.found || proposal.marks.length === 0) {
      photoMarkIds.set(entry.photoId, null);
      continue;
    }
    const idsForPhoto: string[] = [];
    let hasAmbiguous = false;
    for (const pm of proposal.marks) {
      if (pm.ambiguous) {
        hasAmbiguous = true;
        if (groups.length >= maxDistinct) {
          return { overflow: true, groups: [], photoMarkIds: new Map() };
        }
        const ambigId = `margin-mark-${groups.length + 1}`;
        groups.push({
          id: ambigId,
          crop: pm.crop,
          photoIds: [entry.photoId],
          photoSet: new Set([entry.photoId]),
          ambiguous: true,
        });
        continue;
      }
      let matchedId: string | null = null;
      for (const group of groups) {
        if (group.ambiguous) continue;
        if (matchApprovedMarginMark(entry.image, pm, group.crop)) {
          matchedId = group.id;
          if (!group.photoSet.has(entry.photoId)) {
            group.photoSet.add(entry.photoId);
            group.photoIds.push(entry.photoId);
          }
          break;
        }
      }
      if (matchedId === null) {
        if (groups.length >= maxDistinct) {
          return { overflow: true, groups: [], photoMarkIds: new Map() };
        }
        matchedId = `margin-mark-${groups.length + 1}`;
        groups.push({
          id: matchedId,
          crop: pm.crop,
          photoIds: [entry.photoId],
          photoSet: new Set([entry.photoId]),
          ambiguous: false,
        });
      }
      if (!idsForPhoto.includes(matchedId)) idsForPhoto.push(matchedId);
    }
    photoMarkIds.set(entry.photoId, hasAmbiguous ? null : idsForPhoto);
  }
  return {
    overflow: false,
    groups: groups.map(({ id, crop, photoIds, ambiguous }) => (ambiguous ? { id, crop, photoIds, ambiguous: true as const } : { id, crop, photoIds })),
    photoMarkIds,
  };
}

/**
 * Erases ONLY the exact pixels of detached margin marks that match a human-approved template at their place.
 * If `approvedTemplates` is empty, or if ANY proposed detached mark on `image` is ambiguous or fails to match an
 * approved template, returns `{ cleaned: false, cleanedRgba: null }` with zero pixels changed.
 */
export function cleanApprovedDetachedMarginMarks(
  image: BrandMarkRaster,
  approvedTemplates: readonly BrandMarkRaster[],
): CleanApprovedMarginMarksResult {
  if (approvedTemplates.length === 0) {
    return { cleaned: false, cleanedRgba: null, proposedCount: 0, unmatchedCount: 0 };
  }
  const proposal = proposeDetachedMarginMarks(image);
  if (!proposal.found || proposal.marks.length === 0) {
    return { cleaned: false, cleanedRgba: null, proposedCount: 0, unmatchedCount: 0 };
  }
  const matches: { readonly match: ApprovedMarginMarkMatch; readonly bg: readonly [number, number, number] }[] = [];
  let unmatchedCount = 0;
  for (const pm of proposal.marks) {
    if (pm.ambiguous) {
      unmatchedCount++;
      continue;
    }
    let found: ApprovedMarginMarkMatch | null = null;
    for (const template of approvedTemplates) {
      found = matchApprovedMarginMark(image, pm, template);
      if (found) break;
    }
    if (!found) unmatchedCount++;
    else matches.push({ match: found, bg: pm.backgroundRgb });
  }
  if (unmatchedCount > 0 || matches.length !== proposal.marks.length) {
    return { cleaned: false, cleanedRgba: null, proposedCount: proposal.marks.length, unmatchedCount };
  }

  const sweep = estimateStudioSweepField({ width: image.width, height: image.height, data: image.rgba });
  const bPix = new Float64Array(3);
  const cleanedRgba = image.rgba.slice();
  for (const { match, bg } of matches) {
    const { x: bx, y: by, width: bw, height: bh } = match.box;
    for (let ly = 0; ly < bh; ly++) {
      const sy = by + ly;
      for (let lx = 0; lx < bw; lx++) {
        if (!match.ink[ly * bw + lx]) continue;
        const sx = bx + lx;
        const p = (sy * image.width + sx) * 4;
        if (sweep) {
          sampleStudioSweepAt(sweep, sx, sy, bPix);
          cleanedRgba[p] = Math.round(bPix[0]!);
          cleanedRgba[p + 1] = Math.round(bPix[1]!);
          cleanedRgba[p + 2] = Math.round(bPix[2]!);
        } else {
          cleanedRgba[p] = bg[0];
          cleanedRgba[p + 1] = bg[1];
          cleanedRgba[p + 2] = bg[2];
        }
        cleanedRgba[p + 3] = 255;
      }
    }
  }
  // Post-erase invariant: if any detached ink remains inside any matched rectangle (or within 2 px of it), hold.
  for (const { match, bg } of matches) {
    if (hasDetachedResidualInkInRect(cleanedRgba, image.width, image.height, match.box, bg, () => false)) {
      return { cleaned: false, cleanedRgba: null, proposedCount: proposal.marks.length, unmatchedCount: 1 };
    }
  }
  return { cleaned: true, cleanedRgba, proposedCount: proposal.marks.length, unmatchedCount: 0 };
}
