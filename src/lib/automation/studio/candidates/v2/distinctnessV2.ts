/**
 * Design Spec V2 distinctness — the V1 spec-space metric, generalized.
 *
 * V1 measures three structural axes over a five-frame layout where the grammar
 * caps every role at one, so "the panel rect" and "the image rect" are singular
 * by construction. V2 admits up to thirty-two elements, several images and
 * several panels, so the same three axes are measured over the **union of the
 * rects of a kind** — which reduces, term for term, to V1's `1 − IoU` when each
 * side has exactly one. `distinctnessV2.test.ts` pins that reduction against
 * `measureCreativeLayoutDistanceV1` rather than asserting it in prose.
 *
 * ## What confers distinctness, and what deliberately does not
 *
 * The gate is V1's, unchanged: a pair is distinct iff at least **2 of the 3
 * structural geometry axes** fire, at V1's exact thresholds — which are
 * *imported* from `CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1` rather than
 * copied, so "V2 must not weaken V1's bars" is structural instead of reviewed.
 *
 * - **A1 shape placement** — `1 − IoU` over the union of material shape rects.
 * - **A2 image framing** — `1 − IoU` over the union of material image rects.
 * - **A3 type zoning** — exact coverage of the union of material text rects over
 *   a 3×3 thirds grid, L1-normalized, compared by total variation. Quantizing to
 *   thirds is the point: nudging a block inside its own zone scores ≈ 0.
 *
 * Three further axes are computed, thresholded and reported, and are
 * **structurally incapable of conferring distinctness**:
 *
 * - **A4 type scale** — per-step size/weight/leading distance over the six
 *   canonical steps.
 * - **A5 palette** — per-token source distance over the eight canonical tokens.
 * - **A6 element count** — `|nA − nB| / max(nA, nB)`.
 * - **A7 treatment** — 0 or 1 over the shipped look ids.
 *
 * They are excluded for exactly the reason V1 excludes its own colour and look
 * axes, now with more room to go wrong rather than less. Palette and type scale
 * are precisely the two dials that fake variety: a board of one composition in
 * three colourways with the headline stepped up a size is the "Subtle / Proposed
 * / Strong" board this module exists to refuse, and a metric that let either
 * confer distinctness would bless it. Element count is genuinely structural, but
 * it is dominated by A1–A3: adding twelve small marks without moving the image,
 * the panels or the type zone is decoration on one composition, not a second
 * direction. The advisory scalar carries all of them for the compare board and
 * for breaking clique ties, and is never the gate. There is deliberately no
 * "…unless one axis is very large" override — that is the knob that gets tuned
 * to green later.
 *
 * Colour *values* are deliberately not resolved here. Distinctness stays a pure
 * function of two specifications — no context, no kit, no I/O — and resolving
 * would spend a brand kit to compute a number that structurally cannot change
 * the verdict. Value-space colour comparison is DT3's `palette-delta-e`, where
 * it can actually be acted on.
 */
import { CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1 } from '@/lib/automation/studio/candidates/distinctness';
import {
  DESIGN_LAYOUT_UNITS_V2,
  DESIGN_PALETTE_TOKEN_IDS_V2,
  DESIGN_TYPE_STEP_IDS_V2,
  type DesignCandidateSpecV2,
  type DesignColorSourceV2,
  type DesignElementV2,
  type DesignPaletteTokenIdV2,
  type DesignTypeStepIdV2,
} from '@/lib/automation/studio/grammar/designSpecV2';

export const DESIGN_CANDIDATE_DISTINCTNESS_V2 = 'design-candidate-distinctness-v2' as const;

/**
 * Every tunable V2 adds, in one reviewed place, beside the V1 bars it imports.
 *
 * The three non-conferring bars exist so the compare board can print a boolean
 * rather than a float, and so a later lane that wants to argue one of them into
 * the gate has a number to argue about. They are not part of the verdict.
 */
export const DESIGN_DISTINCTNESS_THRESHOLDS_V2 = Object.freeze({
  /** A4 fires at or above this mean per-step type-scale distance. Reported only. */
  typeScale: 0.25,
  /** A5 fires at or above this mean per-token palette-source distance. Reported only. */
  palette: 0.25,
  /** A6 fires at or above this relative element-count difference. Reported only. */
  elementCount: 0.25,
  /** Advisory scalar weights; reported, never the gate. */
  weights: Object.freeze({
    shapePlacement: 0.2, imageFraming: 0.2, typeZoning: 0.2,
    typeScale: 0.12, palette: 0.12, elementCount: 0.1, treatment: 0.06,
  }),
});

/**
 * The thirds grid is exact rather than rasterized: scaling the permille space by
 * 3 puts the two band edges on integers, so every cell coverage below is an
 * exact integer area. V1's constants, for the same reason.
 */
const GRID = 3;
const SCALE = GRID;
const EDGE = DESIGN_LAYOUT_UNITS_V2 * SCALE;
const BAND = EDGE / GRID;

interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

const CANVAS: Rect = Object.freeze({ x: 0, y: 0, width: EDGE, height: EDGE });

/**
 * Exact union area of axis-aligned rectangles inside a clip rectangle, by
 * coordinate compression. Bounded at thirty-two frames per specification, so the
 * sweep stays trivially cheap, and every slab is either fully covered by some
 * rectangle or not covered at all — integer-exact, no sampling error.
 */
function unionAreaWithin(rects: readonly Rect[], clip: Rect): number {
  if (rects.length === 0) return 0;
  const xs = new Set<number>([clip.x, clip.x + clip.width]);
  const ys = new Set<number>([clip.y, clip.y + clip.height]);
  for (const rect of rects) {
    for (const value of [rect.x, rect.x + rect.width]) if (value > clip.x && value < clip.x + clip.width) xs.add(value);
    for (const value of [rect.y, rect.y + rect.height]) if (value > clip.y && value < clip.y + clip.height) ys.add(value);
  }
  const columns = [...xs].sort((left, right) => left - right);
  const rows = [...ys].sort((left, right) => left - right);
  let total = 0;
  for (let column = 0; column + 1 < columns.length; column += 1) {
    for (let row = 0; row + 1 < rows.length; row += 1) {
      const slab: Rect = { x: columns[column]!, y: rows[row]!, width: columns[column + 1]! - columns[column]!, height: rows[row + 1]! - rows[row]! };
      if (rects.some((rect) => rect.x <= slab.x && slab.x + slab.width <= rect.x + rect.width && rect.y <= slab.y && slab.y + slab.height <= rect.y + rect.height)) total += slab.width * slab.height;
    }
  }
  return total;
}

/** Total variation between two non-negative mass vectors after L1 normalization. */
function totalVariation(left: readonly number[], right: readonly number[]): number {
  const leftTotal = left.reduce((sum, value) => sum + value, 0);
  const rightTotal = right.reduce((sum, value) => sum + value, 0);
  // Disjoint supports are the honest reading of "one side has no mass at all".
  if (leftTotal === 0 && rightTotal === 0) return 0;
  if (leftTotal === 0 || rightTotal === 0) return 1;
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) sum += Math.abs((left[index]! / leftTotal) - (right[index]! / rightTotal));
  return Math.min(1, sum / 2);
}

/**
 * Elements big enough *and* solid enough to be part of the composition rather
 * than decoration, on V1's exact two conditions. Area alone admits a hairline: a
 * full-width rule 2 % of the canvas tall clears the area floor exactly while
 * being a rule, so a frame must also clear the short-side floor.
 *
 * A treatment carries no frame and is document-wide, so it is not geometry and
 * never reaches an axis.
 */
function materialRects(spec: DesignCandidateSpecV2, kind: DesignElementV2['kind']): Rect[] {
  const thresholds = CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1;
  const rects: Rect[] = [];
  for (const element of spec.elements) {
    if (element.kind !== kind || element.kind === 'treatment') continue;
    const frame = element.frame;
    if (frame.width * frame.height < thresholds.materialArea) continue;
    if (Math.min(frame.width, frame.height) < thresholds.materialMinEdge) continue;
    rects.push({ x: frame.x * SCALE, y: frame.y * SCALE, width: frame.width * SCALE, height: frame.height * SCALE });
  }
  return rects;
}

/**
 * `1 − IoU` over two rect unions.
 *
 * Union areas are computed by the same exact sweep, and the intersection follows
 * from inclusion–exclusion rather than from a second sweep, so the three
 * quantities can never disagree. Absent on both sides is 0 — two compositions
 * that both decline a panel place it identically — and absent on exactly one
 * side is 1, the honest reading of a block that exists in one and not the other.
 */
function unionRectDistance(left: readonly Rect[], right: readonly Rect[]): number {
  const leftArea = unionAreaWithin(left, CANVAS);
  const rightArea = unionAreaWithin(right, CANVAS);
  if (leftArea === 0 && rightArea === 0) return 0;
  if (leftArea === 0 || rightArea === 0) return 1;
  const unionArea = unionAreaWithin([...left, ...right], CANVAS);
  const intersection = leftArea + rightArea - unionArea;
  return unionArea === 0 ? 0 : 1 - (intersection / unionArea);
}

/** A3: exact coverage of the text region over the 3×3 thirds grid. */
function typeZoneVector(rects: readonly Rect[]): number[] {
  const vector: number[] = [];
  for (let row = 0; row < GRID; row += 1) {
    for (let column = 0; column < GRID; column += 1) {
      vector.push(unionAreaWithin(rects, { x: column * BAND, y: row * BAND, width: BAND, height: BAND }));
    }
  }
  return vector;
}

/**
 * Per-step type distance.
 *
 * Size dominates because size is what reaches pixels hardest; weight and leading
 * are dials that move a composition far less than a doubled display size does.
 * A 4× size ratio saturates the size term, which is roughly the span between a
 * caption and a display line — past that, "much bigger" stops being informative.
 */
function typeScaleDistance(left: DesignCandidateSpecV2, right: DesignCandidateSpecV2): number {
  const byId = (spec: DesignCandidateSpecV2) => new Map(spec.typeScale.steps.map((step) => [step.id, step] as const));
  const a = byId(left);
  const b = byId(right);
  const ids = DESIGN_TYPE_STEP_IDS_V2.filter((id: DesignTypeStepIdV2) => a.has(id) || b.has(id));
  if (ids.length === 0) return 0;
  let total = 0;
  for (const id of ids) {
    const first = a.get(id);
    const second = b.get(id);
    if (!first || !second) { total += 1; continue; }
    const size = Math.min(1, Math.abs(Math.log2(first.sizePm / second.sizePm)) / 2);
    const weight = Math.min(1, Math.abs(first.weight - second.weight) / 800);
    const leading = Math.min(1, Math.abs(first.lineHeightBp - second.lineHeightBp) / 5_000);
    total += Math.min(1, (0.6 * size) + (0.25 * weight) + (0.15 * leading));
  }
  return total / ids.length;
}

function sameColorSource(left: DesignColorSourceV2, right: DesignColorSourceV2): boolean {
  if (left.source !== right.source) return false;
  if (left.source === 'brand') return left.index === (right as Extract<DesignColorSourceV2, { source: 'brand' }>).index;
  if (left.source === 'system') return left.id === (right as Extract<DesignColorSourceV2, { source: 'system' }>).id;
  const other = right as Extract<DesignColorSourceV2, { source: 'reference' }>;
  return left.digest === other.digest && left.rank === other.rank;
}

/**
 * Per-token palette distance, in **source** space rather than value space.
 *
 * Two specifications that name the same brand slot are the same palette decision
 * whatever the kit currently holds, and two that name different slots are
 * different decisions even when the kit happens to hold the same hex twice. That
 * is the distinction a distinctness metric wants; how far apart the resulting
 * colours actually are is DT3's `palette-delta-e`.
 */
function paletteDistance(left: DesignCandidateSpecV2, right: DesignCandidateSpecV2): number {
  const byId = (spec: DesignCandidateSpecV2) => new Map(spec.palette.tokens.map((token) => [token.id, token] as const));
  const a = byId(left);
  const b = byId(right);
  const ids = DESIGN_PALETTE_TOKEN_IDS_V2.filter((id: DesignPaletteTokenIdV2) => a.has(id) || b.has(id));
  if (ids.length === 0) return 0;
  let total = 0;
  for (const id of ids) {
    const first = a.get(id);
    const second = b.get(id);
    if (!first || !second) { total += 1; continue; }
    total += sameColorSource(first.from, second.from) && first.alphaBp === second.alphaBp ? 0 : 1;
  }
  return total / ids.length;
}

function treatmentLook(spec: DesignCandidateSpecV2): string | null {
  for (const element of spec.elements) if (element.kind === 'treatment') return element.look;
  return null;
}

export interface DesignDistinctnessAxesV2 {
  readonly shapePlacement: boolean;
  readonly imageFraming: boolean;
  readonly typeZoning: boolean;
}

export interface DesignDistanceV2 {
  readonly version: typeof DESIGN_CANDIDATE_DISTINCTNESS_V2;
  /** A1 `1 − IoU` over the union of shape rects. */
  readonly shapePlacement: number;
  /** A2 `1 − IoU` over the union of image rects. */
  readonly imageFraming: number;
  /** A3 total variation over the 3×3 type-zone grid. */
  readonly typeZoning: number;
  /** A4 mean per-step type-scale distance. Reported; structurally non-conferring. */
  readonly typeScale: number;
  /** A5 mean per-token palette-source distance. Reported; non-conferring. */
  readonly palette: number;
  /** A6 relative element-count difference. Reported; non-conferring. */
  readonly elementCount: number;
  /** A7 treatment difference, 0 or 1. Reported; non-conferring. */
  readonly treatment: number;
  /** The three non-conferring bars, for a compare board that prints booleans. */
  readonly reported: Readonly<{ readonly typeScale: boolean; readonly palette: boolean; readonly elementCount: boolean }>;
  readonly axes: DesignDistinctnessAxesV2;
  readonly axesFired: number;
  /** Advisory scalar for the compare board and clique tie-breaks. Never the gate. */
  readonly advisory: number;
  readonly distinct: boolean;
}

/** Measures two specifications. Symmetric by construction; no side effects. */
export function measureDesignDistanceV2(left: DesignCandidateSpecV2, right: DesignCandidateSpecV2): DesignDistanceV2 {
  const shapePlacement = unionRectDistance(materialRects(left, 'shape'), materialRects(right, 'shape'));
  const imageFraming = unionRectDistance(materialRects(left, 'image'), materialRects(right, 'image'));
  const typeZoning = totalVariation(typeZoneVector(materialRects(left, 'text')), typeZoneVector(materialRects(right, 'text')));
  const typeScale = typeScaleDistance(left, right);
  const palette = paletteDistance(left, right);
  const leftCount = left.elements.length;
  const rightCount = right.elements.length;
  const elementCount = Math.abs(leftCount - rightCount) / Math.max(1, Math.max(leftCount, rightCount));
  const treatment = treatmentLook(left) === treatmentLook(right) ? 0 : 1;

  const v1 = CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1;
  const v2 = DESIGN_DISTINCTNESS_THRESHOLDS_V2;
  const axes: DesignDistinctnessAxesV2 = Object.freeze({
    shapePlacement: shapePlacement >= v1.panelPlacement,
    imageFraming: imageFraming >= v1.imageFraming,
    typeZoning: typeZoning >= v1.typeZoning,
  });
  const axesFired = [axes.shapePlacement, axes.imageFraming, axes.typeZoning].filter(Boolean).length;
  const weights = v2.weights;
  const advisory = (weights.shapePlacement * shapePlacement) + (weights.imageFraming * imageFraming)
    + (weights.typeZoning * typeZoning) + (weights.typeScale * typeScale) + (weights.palette * palette)
    + (weights.elementCount * elementCount) + (weights.treatment * treatment);

  return Object.freeze({
    version: DESIGN_CANDIDATE_DISTINCTNESS_V2,
    shapePlacement, imageFraming, typeZoning, typeScale, palette, elementCount, treatment,
    reported: Object.freeze({
      typeScale: typeScale >= v2.typeScale,
      palette: palette >= v2.palette,
      elementCount: elementCount >= v2.elementCount,
    }),
    axes,
    axesFired,
    advisory,
    distinct: axesFired >= v1.requiredAxes,
  });
}

export interface DesignSetEntryV2 {
  /** Stable identity of the proposal; a caller passes the candidate digest. */
  readonly id: string;
  readonly spec: DesignCandidateSpecV2;
}

export interface DesignPairDistanceV2 extends DesignDistanceV2 {
  readonly left: string;
  readonly right: string;
}

export interface DesignSetReportV2 {
  readonly version: typeof DESIGN_CANDIDATE_DISTINCTNESS_V2;
  /** Every unordered pair, ordered canonically so the report is order-independent. */
  readonly pairs: readonly DesignPairDistanceV2[];
  /** The maximum mutually-distinct subset, as ids in lexicographic order. */
  readonly distinctSubset: readonly string[];
  readonly collapsedPairs: readonly (readonly [string, string])[];
}

/**
 * Discriminated on `distinct`, so "collapsed" and "has a stated reason" are the
 * same fact rather than two fields a caller could get out of step. A collapse
 * without an explanation is not representable.
 */
export type DesignSetAssessmentV2 =
  | Readonly<DesignSetReportV2 & { readonly distinct: true; readonly reason: null }>
  | Readonly<DesignSetReportV2 & { readonly distinct: false; readonly reason: string }>;

/** Bounded so the exhaustive clique search stays trivially cheap and total. */
const MAX_SET = 8;

/**
 * The export is general-purpose and its contract says it returns `null` for an
 * unusable entry list rather than guessing, so it has to actually be total —
 * V1 learned this from a `null` frame reaching the geometry and throwing past a
 * documented `null` return.
 */
function isMeasurableSpec(value: unknown): value is DesignCandidateSpecV2 {
  if (!value || typeof value !== 'object') return false;
  const spec = value as Partial<DesignCandidateSpecV2>;
  if (!Array.isArray(spec.elements) || !spec.palette || !Array.isArray(spec.palette.tokens)) return false;
  if (!spec.typeScale || !Array.isArray(spec.typeScale.steps)) return false;
  return spec.elements.every((element) => {
    if (!element || typeof element !== 'object') return false;
    if (element.kind === 'treatment') return typeof element.look === 'string';
    const frame = (element as { frame?: Record<string, unknown> }).frame;
    return Boolean(frame) && (['x', 'y', 'width', 'height'] as const).every((key) => Number.isFinite(frame![key] as number));
  });
}

/** Final clique tie-break. Explicit, because subset-enumeration order is not it. */
function lexicographicallyBefore(left: readonly string[], right: readonly string[]): boolean {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const order = left[index]!.localeCompare(right[index]!);
    if (order !== 0) return order < 0;
  }
  return left.length < right.length;
}

const AXIS_PHRASE: Readonly<Record<keyof DesignDistinctnessAxesV2, string>> = Object.freeze({
  shapePlacement: 'the same shape placement',
  imageFraming: 'the same image framing',
  typeZoning: 'type in the same zone',
});

/**
 * The reason has to survive being read next to the compositions it describes, so
 * it names exactly the axes the collapsed pairs share and claims nothing beyond
 * them. Sharing two of three structural axes makes a pair a variation of one
 * composition, and that is precisely what this says — no more.
 */
function collapseReason(total: number, kept: number, collapsed: readonly DesignPairDistanceV2[]): string {
  const shared = (['shapePlacement', 'imageFraming', 'typeZoning'] as const).filter((axis) => collapsed.some((pair) => !pair.axes[axis]));
  const phrases = shared.map((axis) => AXIS_PHRASE[axis]);
  const listed = phrases.length <= 1 ? (phrases[0] ?? 'the same structure') : `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]!}`;
  const pairs = collapsed.length === 1 ? 'One pair of directions shares' : `${collapsed.length} pairs of directions share`;
  const independent = kept === 1 ? 'Only 1 of' : `Only ${kept} of`;
  const verb = kept === 1 ? 'is' : 'are';
  // No substitution, no top-up: the board is shown short and says why. A
  // different palette or a bigger headline does not buy back a direction.
  return `${pairs} ${listed}, so they are variations of one composition rather than independent directions. ${independent} ${total} directions ${verb} structurally independent, so the board is shown short rather than padded back to ${total}.`;
}

/**
 * All-pairs distinctness over a set of specifications, plus the maximum
 * mutually-distinct subset to fall back to.
 *
 * Deterministic and order-independent: the clique search is exhaustive over the
 * bounded subset lattice, ties break by the greatest summed advisory scalar and
 * then by lexicographic id order, and the returned ids are sorted. Permuting the
 * input cannot change either the verdict or the chosen subset.
 */
export function assessDesignSetDistinctnessV2(entries: readonly DesignSetEntryV2[]): DesignSetAssessmentV2 | null {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_SET) return null;
  const ids = entries.map((entry) => entry.id);
  if (ids.some((id) => typeof id !== 'string' || id.length === 0) || new Set(ids).size !== ids.length) return null;
  if (entries.some((entry) => !isMeasurableSpec(entry.spec))) return null;

  const pairs: DesignPairDistanceV2[] = [];
  for (let first = 0; first < entries.length; first += 1) {
    for (let second = first + 1; second < entries.length; second += 1) {
      const a = entries[first]!;
      const b = entries[second]!;
      // Canonical orientation: the metric is symmetric, so reporting the pair in
      // lexicographic id order makes the whole report permutation-invariant.
      const [low, high] = a.id <= b.id ? [a, b] : [b, a];
      pairs.push(Object.freeze({ ...measureDesignDistanceV2(low.spec, high.spec), left: low.id, right: high.id }));
    }
  }
  pairs.sort((left, right) => (left.left === right.left ? left.right.localeCompare(right.right) : left.left.localeCompare(right.left)));

  const byKey = new Map<string, DesignPairDistanceV2>(pairs.map((pair) => [`${pair.left} ${pair.right}`, pair]));
  const lookup = (left: string, right: string): DesignPairDistanceV2 => byKey.get(left <= right ? `${left} ${right}` : `${right} ${left}`)!;

  const sortedIds = [...ids].sort((left, right) => left.localeCompare(right));
  let best: readonly string[] = [];
  let bestScore = -1;
  for (let mask = 1; mask < (1 << sortedIds.length); mask += 1) {
    const members = sortedIds.filter((_, index) => (mask & (1 << index)) !== 0);
    let mutually = true;
    let score = 0;
    for (let first = 0; first < members.length && mutually; first += 1) {
      for (let second = first + 1; second < members.length; second += 1) {
        const pair = lookup(members[first]!, members[second]!);
        if (!pair.distinct) { mutually = false; break; }
        score += pair.advisory;
      }
    }
    if (!mutually) continue;
    const better = members.length > best.length
      || (members.length === best.length && (score > bestScore || (score === bestScore && lexicographicallyBefore(members, best))));
    if (better) { best = Object.freeze(members); bestScore = score; }
  }

  const collapsed = pairs.filter((pair) => !pair.distinct);
  const report: DesignSetReportV2 = {
    version: DESIGN_CANDIDATE_DISTINCTNESS_V2,
    pairs: Object.freeze(pairs),
    distinctSubset: Object.freeze(best),
    collapsedPairs: Object.freeze(collapsed.map((pair) => Object.freeze([pair.left, pair.right] as const))),
  };
  return collapsed.length === 0
    ? Object.freeze({ ...report, distinct: true as const, reason: null })
    : Object.freeze({ ...report, distinct: false as const, reason: collapseReason(entries.length, best.length, collapsed) });
}
