/**
 * The per-image marketplace checker. It measures the **exported** file
 * (re-decoded by the caller), never the in-memory composite, so JPEG ringing
 * and chroma loss next to the edge show up in the numbers.
 *
 * Inputs on one canvas grid: the exported RGBA, the final matte, the source
 * resampled through the same transform (`resampleSourceOpaque`), and the
 * declared shadow footprint. Metrics are computed once; each requested profile
 * then judges them. A drift failure fails every profile whatever the other
 * rules say: a marketplace image that changes the product is a reject.
 *
 * Text, props and packaging claims are not machine-checked and are always
 * listed under `notChecked`, never reported as passing.
 */
import { dimensionText } from '@/lib/shell/copyFormat';

import { type CieLab, deltaE2000Lab, encodeLinear, linearRgbToLab, percentileSorted, SRGB8_TO_LINEAR, srgbToLinear } from './color';
import { alphaBoundingBox, type LayoutMode } from './layout';
import {
  dilate, erode, type LabelledMask, type MaskComponent, nearestSiteIndex, siteBounds, SQUARED_DISTANCE_NO_SITE,
  squaredDistanceTransform, squaredDistanceTransformInto,
} from './morphology';
import type { MarketplaceProfile } from './profiles';
import type { SourceSubjectEvidence } from './subject';
import { SHADOW_PRESETS, type ShadowPresetId } from './shadowPresets';
import { assertPlane, assertRgba, type Rect, type RgbaImage, type Verdict, worstVerdict } from './types';

/** Background excludes pixels within this many pixels of any `alpha > 0`. */
export const BACKGROUND_DILATE_PX = 2;
/** Halo ring: squared distance from `alpha ≥ 0.5` in [1, 6²]. */
export const HALO_RING_PX = [1, 6] as const;
/** Drift is measured over `erode(alpha == 1, 2 px)`. */
export const DRIFT_ERODE_PX = 2;
/** ΔE2000 radius around the source background colour for a suspected filled hole. */
export const FILLED_HOLE_DELTA_E = 6;
/** Suspected filled holes and prop-like components below these fractions of the bbox area are ignored. */
export const FILLED_HOLE_MIN_BBOX_FRACTION = 0.0005;
export const COMPONENT_MIN_BBOX_FRACTION = 0.005;
/** Below this alpha, unmixing the edge colour amplifies encoding noise too far to measure fringe. */
export const FRINGE_MIN_ALPHA = 0.25;
/** A shadow darkening field above this counts as footprint. */
export const SHADOW_FOOTPRINT_THRESHOLD = 0.005;
/**
 * An opaque product pixel counts as visible when its darkest channel is more
 * than this below 255: about ΔE2000 3 on white, the just-noticeable step.
 */
export const VISIBLE_DELTA = 8;
const NEAREST_CORE_STEPS = 16;
/**
 * A backdrop whose colour is within this ΔE2000 of the white canvas renders as
 * white wherever the matte keeps it, so a hole the mask closed on it cannot be
 * seen; the same limit decides the white fast path (`NEAR_WHITE_DE` in the CLI).
 */
export const NEAR_WHITE_BACKDROP_DE = 10;
/**
 * Backdrop leak: a backdrop-coloured region inside the matte that opens onto
 * the outline is counted when this share of its 4-neighbours outside it are
 * opaque product (a gap between fringe strands scores about 0.8, a strip of
 * product along the outline that merely resembles the backdrop about 0.5) …
 */
export const BACKDROP_LEAK_ENCLOSURE_MIN = 0.7;
/**
 * … and when it is thin: its widest point (twice its largest inscribed radius)
 * is at most this share of the subject's longest side. A gap between strands
 * is thin; dark shading inside a cup that happens to match a dark backdrop is not.
 */
export const BACKDROP_LEAK_MAX_WIDTH_FRACTION = 0.02;
/**
 * … and when it meets the product around it at a sharp colour change: ΔE2000
 * between its mean source colour and the mean of the product within
 * `BACKDROP_LEAK_RIM_PX` around it. A gap between red strands on black measured
 * 22; shading that fades into a mug or a pot, 1 to 12. Set 2026-11-06 on run
 * 20261106T104636-audit (57 Openverse product photos): without it the rule
 * flagged 40 of them; with it 3 (the scarf fringe, a glass bottle showing the
 * dark backdrop through it, and dark reflections in a silver teapot). Only the
 * scarf is a confirmed leak, so this limit was fitted with that case in view.
 */
export const BACKDROP_LEAK_EDGE_CONTRAST_MIN = 20;
const BACKDROP_LEAK_RIM_PX = 4;
/** How far (8-connected canvas steps) the local backdrop colour is looked up; beyond it the global estimate is used. */
const BACKDROP_LOCAL_STEPS = 64;
/** A product pixel whose source differs from the backdrop by more than this in any channel cannot be within ΔE2000 6 of it. */
const BACKDROP_CHANNEL_PREFILTER = 48;
/** Alpha at which a detached part still renders as visible ink on white. */
export const SPECK_MIN_ALPHA = 0.25;
/**
 * A detached part with visible ink whose area is between these shares of the
 * canvas is a stray speck: 0.00002 to 0.0002 of a 2000 px canvas is 80 to 800
 * pixels, a dot about 10 to 32 px across. Smaller is not visible at listing
 * size; larger parts are objects (coffee beans beside a press) and count
 * towards `components` once they reach `COMPONENT_MIN_BBOX_FRACTION`.
 */
export const SPECK_MIN_CANVAS_FRACTION = 0.00002;
export const SPECK_MAX_CANVAS_FRACTION = 0.0002;
const MIN_BACKGROUND_SAMPLES = 64;

export const NOT_CHECKED = Object.freeze(['text', 'props', 'packaging-claims'] as const);

export type RuleId =
  | 'background' | 'fill' | 'size' | 'aspect' | 'centre' | 'halo' | 'fringe' | 'holes' | 'components' | 'shadow' | 'drift'
  | 'subjectArea' | 'subjectVisible' | 'sourceFrame' | 'enlargement' | 'segmentation' | 'specks' | 'subjectContrast' | 'backdropLeak' | 'debris';

/** `empty`: no core pixel to compare (fails). `notMeasured`: the core is too small a part of the product (warns). */
export type DriftStatus = 'measured' | 'notMeasured' | 'empty';

export interface RuleResult {
  readonly rule: RuleId;
  readonly verdict: Verdict;
  readonly value: number | null;
  /** The threshold in words, for the report. */
  readonly limit: string;
}

export interface ProfileVerdict {
  readonly profileId: string;
  readonly overall: Verdict;
  /** True when drift failed and therefore decided `overall`. */
  readonly driftOverride: boolean;
  readonly rules: readonly RuleResult[];
  readonly notChecked: typeof NOT_CHECKED;
}

export interface MarketplaceImageMetrics {
  readonly width: number;
  readonly height: number;
  readonly aspect: number;
  readonly longestSide: number;
  readonly bgCheckedPixels: number;
  readonly bgExact255Fraction: number;
  readonly bgMinChannel: number;
  readonly bgNon255Count: number;
  readonly bbox: Rect | null;
  readonly fillLongest: number;
  readonly fillArea: number;
  readonly centreOffset: { readonly x: number; readonly y: number };
  /** Bbox bottom as a fraction of the canvas height. */
  readonly groundline: number | null;
  readonly haloOuter: {
    readonly ringPixels: number;
    /** ΔE2000 between each ring pixel and what the matte predicts from the nearest core colour. */
    readonly residualMean: number;
    readonly residualP95: number;
    /** (100 − L*) + C*ab of the ring pixels themselves, whatever the matte predicts. */
    readonly darkeningMean: number;
    readonly darkeningP95: number;
  };
  readonly fringeInner: { readonly bandPixels: number; readonly mean: number; readonly p95: number };
  readonly enclosedBackgroundComponents: { readonly count: number; readonly area: number };
  readonly suspectedFilledHoles: {
    readonly count: number;
    readonly area: number;
    /**
     * Whether the source background is visibly not white (ΔE2000 from white
     * above `NEAR_WHITE_BACKDROP_DE`). On a near-white backdrop a filled hole
     * renders white, indistinguishable from a white product panel, so the
     * holes rule does not warn about it.
     */
    readonly backdropVisible: boolean;
    /** The source background estimate; `null` when too few source background pixels were visible. */
    readonly sourceBackground: readonly [number, number, number] | null;
  };
  /**
   * Backdrop left in thin structures: regions inside the matte (`alpha >= 0.5`)
   * that open onto the outline, whose source colour is within ΔE2000 6 of the
   * backdrop beside them (not a near-white backdrop), that show visible ink on
   * the white canvas, that are mostly bordered by product
   * (`BACKDROP_LEAK_ENCLOSURE_MIN`) and thin (`BACKDROP_LEAK_MAX_WIDTH_FRACTION`):
   * backdrop between fringe strands, spokes or tines.
   */
  readonly backdropLeaks: { readonly count: number; readonly area: number; readonly maxEnclosure: number; /** Widest counted leak (twice its inscribed radius), canvas pixels. */ readonly widestPx: number };
  /** Detached parts with visible ink, smaller than a prop-like component: stray specks. */
  readonly specks: { readonly count: number; readonly area: number };
  readonly drift: {
    readonly corePixels: number;
    readonly changedPixels: number;
    readonly p99: number;
    readonly max: number;
    /** Opaque (`alpha >= 0.5`) canvas pixels inside the source. */
    readonly productPixels: number;
    /** `corePixels / productPixels` (0 when there is no product). */
    readonly coreCoverage: number;
  };
  /** Subject presence on the canvas: what the product actually looks like, not where the layout put it. */
  readonly subject: {
    /** Canvas pixels with `alpha >= 0.5`. */
    readonly opaquePixels: number;
    /** `opaquePixels` over the canvas area. */
    readonly opaqueShare: number;
    /** Share of the opaque pixels whose darkest channel is more than `VISIBLE_DELTA` below 255. */
    readonly visibleFraction: number;
  };
  /** Source-grid evidence the caller supplied; `null` when none was (every rule built on it then warns). */
  readonly source: SourceSubjectEvidence | null;
  readonly components: number;
  readonly shadow: { readonly footprintPixels: number; readonly footprintFraction: number; readonly maxDarkening: number };
}

export interface MarketplaceImageCheck {
  readonly metrics: MarketplaceImageMetrics;
  readonly verdicts: readonly ProfileVerdict[];
  readonly notChecked: typeof NOT_CHECKED;
}

export interface MarketplaceCheckInput {
  /** The exported file, re-decoded. */
  readonly output: RgbaImage;
  /** The final matte on the output grid. */
  readonly alpha: Float32Array;
  /** `resampleSourceOpaque` output on the same grid (alpha byte 0 outside the source). */
  readonly resampledSource: Uint8Array;
  /** 1 where the declared shadow darkens the background. */
  readonly shadowFootprint?: Uint8Array | null;
  readonly shadowPresetId?: ShadowPresetId;
  readonly profiles: readonly MarketplaceProfile[];
  readonly layoutMode?: LayoutMode;
  /** Expected bbox centre offset from the canvas centre, in canvas fractions. */
  readonly expectedCentre?: { readonly x: number; readonly y: number };
  /** Overrides the source background estimate used for suspected filled holes. */
  readonly sourceBackground?: readonly [number, number, number] | null;
  /** Source-grid subject evidence (`measureSourceSubject`). Without it the source rules warn as not measured. */
  readonly subject?: SourceSubjectEvidence | null;
}

/** Shadow footprint from the helper's darkening field. */
export function shadowFootprintFromDarkening(shadow: ArrayLike<number>, threshold = SHADOW_FOOTPRINT_THRESHOLD): Uint8Array {
  const out = new Uint8Array(shadow.length);
  for (let i = 0; i < shadow.length; i += 1) out[i] = shadow[i]! > threshold ? 1 : 0;
  return out;
}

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
export const checkerColourCounter = { deltaE: 0, labConversions: 0 };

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

/** For the bit-identity test: one run's ΔE and its bound, sharing one memo (slots are reused across calls, as in a run). */
export function checkerDeltaE2000ForTest(): { deltaE: ColourPairFn; bound: ColourPairFn } {
  const colours = new ColourDifference();
  return {
    deltaE: (r1, g1, b1, r2, g2, b2) => colours.deltaE(r1, g1, b1, r2, g2, b2),
    bound: (r1, g1, b1, r2, g2, b2) => colours.byteDeltaEBound(r1, g1, b1, r2, g2, b2),
  };
}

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
export const checkerPassCounter = { alphaPlanes: 0 };

/** Label planes the checker's labeller wrote and component-only labellings it ran; a test reads it per call site. */
export const checkerLabelCounter = { labelPlanes: 0, componentsOnly: 0 };

/**
 * Run storage for the run-length labeller, reused by every labelling of one measurement and grown by doubling: a run is
 * a maximal horizontal span of mask pixels (`x0..x1` inclusive on row `y`) and `parent` its union-find link.
 */
class LabelRuns {
  x0: Int32Array = new Int32Array(1024); x1: Int32Array = new Int32Array(1024);
  y: Int32Array = new Int32Array(1024); parent: Int32Array = new Int32Array(1024);

  grow(): void {
    const size = this.x0.length * 2;
    const widen = (from: Int32Array): Int32Array => { const to = new Int32Array(size); to.set(from); return to; };
    this.x0 = widen(this.x0); this.x1 = widen(this.x1); this.y = widen(this.y); this.parent = widen(this.parent);
  }
}

/**
 * `labelComponents` (pixelOps/connectedComponents) by runs: each row's runs are joined to the previous row's runs they
 * touch (4-connected: shared columns; 8-connected: one column wider), always linking the later root to the earlier one,
 * so every run's parent precedes it and a component's root is its first run in scan order, whose first pixel is the
 * component's first pixel. Numbering roots in run order therefore gives the flood fill's labels, component order,
 * pixel counts, boxes and frame contact. `labels`, when given (zeroed, `width * height`), gets every pixel's label.
 */
function labelRuns(
  mask: Uint8Array, width: number, height: number, connectivity: 4 | 8, runs: LabelRuns, labels: Int32Array | null,
): MaskComponent[] {
  const reach = connectivity === 8 ? 1 : 0, lastX = width - 1, lastY = height - 1;
  let n = 0, previous = 0, previousEnd = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width, rowStart = n;
    let x = 0, cursor = previous;
    while (x < width) {
      while (x < width && !mask[row + x]) x += 1;
      if (x === width) break;
      const x0 = x;
      while (x < width && mask[row + x]) x += 1;
      const x1 = x - 1;
      if (n === runs.x0.length) runs.grow();
      const { x0: starts, x1: ends, parent } = runs;
      starts[n] = x0; ends[n] = x1; runs.y[n] = y; parent[n] = n;
      // Previous-row runs are in x order: skip those ending left of the window, join every one starting inside it. The
      // last joined run may also touch the next run on this row, so the cursor stays on it.
      while (cursor < previousEnd && ends[cursor]! < x0 - reach) cursor += 1;
      for (let k = cursor; k < previousEnd && starts[k]! <= x1 + reach; k += 1) {
        let a = n, b = k;
        while (parent[a] !== a) { parent[a] = parent[parent[a]!]!; a = parent[a]!; }
        while (parent[b] !== b) { parent[b] = parent[parent[b]!]!; b = parent[b]!; }
        if (a < b) parent[b] = a; else if (b < a) parent[a] = b;
      }
      n += 1;
    }
    previous = rowStart; previousEnd = n;
  }
  // Parents precede their runs, so one pass in run order turns `parent` into labels: a root takes the next label, any
  // other run the label its (already numbered) parent got.
  const { x0: starts, x1: ends, y: rows, parent } = runs;
  let next = 0;
  for (let r = 0; r < n; r += 1) {
    const p = parent[r]!;
    parent[r] = p === r ? ++next : parent[p]!;
  }
  const pixels = new Float64Array(next + 1), minX = new Int32Array(next + 1).fill(width), maxX = new Int32Array(next + 1).fill(-1);
  const minY = new Int32Array(next + 1).fill(height), maxY = new Int32Array(next + 1).fill(-1), touches = new Uint8Array(next + 1);
  for (let r = 0; r < n; r += 1) {
    const id = parent[r]!, x0 = starts[r]!, x1 = ends[r]!, y = rows[r]!;
    pixels[id] += x1 - x0 + 1;
    if (x0 < minX[id]!) minX[id] = x0;
    if (x1 > maxX[id]!) maxX[id] = x1;
    if (y < minY[id]!) minY[id] = y;
    if (y > maxY[id]!) maxY[id] = y;
    if (x0 === 0 || x1 === lastX || y === 0 || y === lastY) touches[id] = 1;
    if (labels) labels.fill(id, y * width + x0, y * width + x1 + 1);
  }
  const components: MaskComponent[] = [];
  for (let id = 1; id <= next; id += 1) {
    components.push({
      id, pixels: pixels[id]!, box: { x: minX[id]!, y: minY[id]!, width: maxX[id]! - minX[id]! + 1, height: maxY[id]! - minY[id]! + 1 },
      touchesFrame: touches[id] === 1,
    });
  }
  return components;
}

/** Labels and components of `mask`, as `labelComponents` gives them. */
function labelComponents(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8, runs: LabelRuns): LabelledMask {
  checkerLabelCounter.labelPlanes += 1;
  const labels = new Int32Array(width * height);
  return { labels, components: labelRuns(mask, width, height, connectivity, runs, labels) };
}

/** The components alone, for callers that never read a label plane (none is allocated or written). */
function maskComponents(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8, runs: LabelRuns): MaskComponent[] {
  checkerLabelCounter.componentsOnly += 1;
  return labelRuns(mask, width, height, connectivity, runs, null);
}

/** The checker's labeller, for the test that compares it with main's flood fill. */
export function checkerLabelComponentsForTest(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8): LabelledMask {
  return labelComponents(mask, width, height, connectivity, new LabelRuns());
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
export function measureMarketplaceImage(input: Omit<MarketplaceCheckInput, 'profiles'>): MarketplaceImageMetrics {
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
  const stack = new Int32Array(N), runs = new LabelRuns();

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
  for (const part of maskComponents(notHalf, W, H, 4, runs)) {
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
    const { labels, components } = labelComponents(backgroundLike, W, H, 8, runs);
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

  const backdropLeaks = measureBackdropLeaks(input, half, near, sourceBackground, bbox, runs, plane, colours);
  const backdropVisible = sourceBackground !== null
    && colours.deltaE(sourceBackground[0], sourceBackground[1], sourceBackground[2], 255, 255, 255) > NEAR_WHITE_BACKDROP_DE;

  // Prop-like separate parts.
  const minPart = COMPONENT_MIN_BBOX_FRACTION * bboxArea;
  const components = bbox ? maskComponents(half, W, H, 8, runs).filter((part) => part.pixels >= minPart).length : 0;

  // Stray specks: detached inked parts below the prop-like size.
  let speckCount = 0, speckArea = 0;
  if (bbox) {
    const { labels, components: parts } = labelComponents(ink, W, H, 8, runs);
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
  // `stack` holds the changed pixels' offsets.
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
  runs: LabelRuns,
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
  const { labels, components } = labelComponents(candidate, W, H, 8, runs);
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

function rule(ruleId: RuleId, verdict: Verdict, value: number | null, limit: string): RuleResult {
  return { rule: ruleId, verdict, value, limit };
}

/** Judges measured metrics against one profile. */
export function judgeProfile(
  metrics: MarketplaceImageMetrics,
  profile: MarketplaceProfile,
  context: Pick<MarketplaceCheckInput, 'shadowPresetId' | 'layoutMode' | 'expectedCentre'> = {},
): ProfileVerdict {
  if (profile.unresolvedOption) throw new RangeError(`Profile ${profile.id} is unresolved: pass ${profile.unresolvedOption} to resolveProfile.`);
  const rules: RuleResult[] = [];
  const m = metrics;

  const bg = profile.background;
  rules.push(rule('background', m.bgCheckedPixels > 0 && m.bgExact255Fraction >= bg.exact255Min ? 'pass' : bg.severity,
    m.bgExact255Fraction, `exact 255 on >= ${bg.exact255Min.toString()} of checked background`));

  const fill = profile.fill;
  let fillVerdict: Verdict = 'pass';
  if (fill.min !== null && m.fillLongest < fill.min) fillVerdict = 'fail';
  else if (m.fillLongest < fill.targetMin || m.fillLongest > fill.targetMax) fillVerdict = 'warn';
  rules.push(rule('fill', fillVerdict, m.fillLongest,
    `${fill.min === null ? '' : `min ${fill.min.toString()}, `}target ${fill.targetMin.toString()}..${fill.targetMax.toString()}`));

  const size = profile.size;
  let sizeVerdict: Verdict = 'pass';
  if (size.exact && (m.width !== size.exact.width || m.height !== size.exact.height)) sizeVerdict = 'fail';
  else if (size.minLongest !== null && m.longestSide < size.minLongest) sizeVerdict = 'fail';
  else if (size.recommendedLongest !== null && m.longestSide < size.recommendedLongest) sizeVerdict = 'warn';
  rules.push(rule('size', sizeVerdict, m.longestSide, size.exact
    ? `exactly ${dimensionText(size.exact.width, size.exact.height, '')}`
    : `longest >= ${String(size.minLongest ?? 'any')} (fail), >= ${String(size.recommendedLongest ?? 'any')} (warn)`));

  rules.push(rule('aspect', profile.square !== 'none' && m.width !== m.height ? profile.square : 'pass', m.aspect,
    profile.square === 'none' ? 'any' : `square (${profile.square})`));

  const dx = Math.abs(m.centreOffset.x - (context.expectedCentre?.x ?? 0));
  const dy = Math.abs(m.centreOffset.y - (context.expectedCentre?.y ?? 0));
  const offset = context.layoutMode === 'groundline' ? dx : Math.max(dx, dy);
  const centreReference = context.expectedCentre ? 'the approved placement' : 'the canvas centre';
  rules.push(rule('centre', m.bbox && offset <= profile.centreTolerance ? 'pass' : 'warn', offset,
    `bbox centre within ${profile.centreTolerance.toString()} of ${centreReference}${context.layoutMode === 'groundline' ? ' (horizontal only)' : ''}`));

  const halo = m.haloOuter.residualP95, edge = profile.edge;
  rules.push(rule('halo', halo > edge.haloP95Max ? edge.haloSeverity : halo > edge.haloWarnP95 ? 'warn' : 'pass', halo,
    `outer-ring residual p95 <= ${edge.haloWarnP95.toString()} (warn above), <= ${edge.haloP95Max.toString()} (${edge.haloSeverity} above) dE2000`));
  rules.push(rule('fringe', m.fringeInner.mean <= profile.edge.fringeMeanMax ? 'pass' : 'warn', m.fringeInner.mean,
    `inner-band mean <= ${profile.edge.fringeMeanMax.toString()} dE2000`));
  // A filled hole on a near-white backdrop renders white and cannot be told from a white product
  // panel, so it stays a metric; on a visibly non-white backdrop it shows and warns.
  const holes = m.suspectedFilledHoles.backdropVisible ? m.suspectedFilledHoles.count : 0;
  rules.push(rule('holes', holes === 0 ? 'pass' : 'warn', holes,
    `no suspected filled holes on a backdrop visibly not white (dE2000 > ${NEAR_WHITE_BACKDROP_DE.toString()})`));
  rules.push(rule('backdropLeak', m.backdropLeaks.count === 0 ? 'pass' : 'warn', m.backdropLeaks.count,
    'no backdrop left in thin gaps opening onto the outline'));
  rules.push(rule('specks', m.specks.count === 0 ? 'pass' : 'warn', m.specks.count, 'no detached visible specks'));
  rules.push(rule('components', m.components <= 1 ? 'pass' : 'warn', m.components, 'one subject component'));

  const kind = context.shadowPresetId ? SHADOW_PRESETS[context.shadowPresetId].kind : 'none';
  let shadowVerdict: Verdict = 'pass';
  if (profile.shadowPolicy === 'none' && m.shadow.footprintPixels > 0) shadowVerdict = 'fail';
  else if (profile.shadowPolicy === 'contact-only' && m.shadow.footprintPixels > 0 && kind !== 'contact') shadowVerdict = 'fail';
  rules.push(rule('shadow', shadowVerdict, m.shadow.footprintFraction, `policy ${profile.shadowPolicy}`));

  const driftStatus = driftStatusOf(m, profile);
  const driftFailed = driftStatus === 'empty' || m.drift.p99 > profile.drift.p99Max || m.drift.max > profile.drift.maxMax;
  const driftLimit = `p99 <= ${profile.drift.p99Max.toString()} and max <= ${profile.drift.maxMax.toString()} dE2000 over the eroded core`;
  rules.push(rule('drift', driftFailed ? 'fail' : driftStatus === 'notMeasured' ? 'warn' : 'pass', m.drift.max,
    driftStatus === 'empty' ? `${driftLimit}; not measured: the core is empty, so no product pixel was compared`
      : driftStatus === 'notMeasured' ? `${driftLimit}; not measured: the core covers ${m.drift.coreCoverage.toFixed(3)} of the product (< ${profile.drift.minCoreCoverage.toString()})`
        : driftLimit));

  judgeSubject(m, profile, rules);

  return {
    profileId: profile.id,
    overall: driftFailed ? 'fail' : worstVerdict(rules.map((entry) => entry.verdict)),
    driftOverride: driftFailed,
    rules,
    notChecked: NOT_CHECKED,
  };
}

/** Whether drift was measured over enough of the product to mean anything. */
export function driftStatusOf(m: MarketplaceImageMetrics, profile: Pick<MarketplaceProfile, 'drift'>): DriftStatus {
  if (m.drift.corePixels === 0) return 'empty';
  return m.drift.coreCoverage < profile.drift.minCoreCoverage ? 'notMeasured' : 'measured';
}

function judgeSubject(m: MarketplaceImageMetrics, profile: MarketplaceProfile, rules: RuleResult[]): void {
  const s = profile.subject;
  const target = profile.fill.layoutTarget ** 2;
  const areaRatio = m.subject.opaqueShare / target;
  rules.push(rule('subjectArea', areaRatio >= s.minOpaqueShareOfTarget ? 'pass' : 'fail', areaRatio,
    `opaque product >= ${s.minOpaqueShareOfTarget.toString()} of the fill-target square`));
  rules.push(rule('subjectVisible', m.subject.opaquePixels > 0 && m.subject.visibleFraction >= s.minVisibleFraction ? 'pass' : 'fail', m.subject.visibleFraction,
    `>= ${s.minVisibleFraction.toString()} of the opaque product visibly differs from white`));

  const src = m.source;
  if (!src) {
    const missing = 'not measured: no source-grid subject evidence was supplied';
    rules.push(rule('sourceFrame', 'warn', null, missing));
    rules.push(rule('enlargement', 'warn', null, missing));
    rules.push(rule('subjectContrast', 'warn', null, missing));
    rules.push(rule('segmentation', 'warn', null, missing));
    return;
  }
  const contact = src.borderContact;
  if (src.separation) rules.push(rule('debris', src.separation.retainedComponents > 1 ? 'fail' : 'pass', src.separation.retainedComponents,
    'one connected product; disconnected parts or debris require review; removed compact specks ' + src.separation.removedPixels.toString()));
  rules.push(rule('sourceFrame', contact === null ? 'pass' : contact > s.borderContactFail ? 'fail' : contact > s.borderContactWarn ? 'warn' : 'pass', contact,
    contact === null ? 'not applicable: the source is an alpha cutout, so its frame is not a photograph edge'
      : `matte touches <= ${s.borderContactWarn.toString()} (warn above), <= ${s.borderContactFail.toString()} (fail above) of the source frame ring`));
  rules.push(rule('enlargement', src.enlargement > s.enlargementFail ? 'fail' : src.enlargement > s.enlargementWarn ? 'warn' : 'pass', src.enlargement,
    `layout scale <= ${s.enlargementWarn.toString()} (warn above), <= ${s.enlargementFail.toString()} (fail above); subject ${Math.round(src.subjectLongestPx).toString()} px in the source`));
  const contrast = src.contrast ?? null;
  if (!contrast || !contrast.measured) {
    rules.push(rule('subjectContrast', 'warn', null, contrast
      ? 'not measured: the matte is too small or too close to the frame to compare its outline with its surroundings'
      : 'not measured: the caller supplied no source pixels'));
  } else {
    const ratio = contrast.edgeRatio;
    const pile = contrast.colourOverlap >= s.colourOverlapWarn && contrast.ringGradient >= s.texturedRingGradient;
    rules.push(rule('subjectContrast', ratio < s.edgeRatioFail ? 'fail' : ratio < s.edgeRatioWarn || pile ? 'warn' : 'pass', ratio,
      `outline edge ratio >= ${s.edgeRatioWarn.toString()} (warn below), >= ${s.edgeRatioFail.toString()} (fail below: a piece cut from texture); `
      + `colour overlap with textured surroundings < ${s.colourOverlapWarn.toString()} (warn at or above; overlap ${contrast.colourOverlap.toFixed(3)})`));
  }
  rules.push(rule('segmentation', src.segmentation.status === 'ok' ? 'pass' : 'fail', null,
    src.segmentation.status === 'ok' ? 'segmentation confident' : `segmentation uncertain: ${src.segmentation.reason ?? 'no reason given'}`));
}

export function checkMarketplaceImage(input: MarketplaceCheckInput): MarketplaceImageCheck {
  const metrics = measureMarketplaceImage(input);
  const context = { shadowPresetId: input.shadowPresetId, layoutMode: input.layoutMode, expectedCentre: input.expectedCentre };
  return { metrics, verdicts: input.profiles.map((profile) => judgeProfile(metrics, profile, context)), notChecked: NOT_CHECKED };
}
