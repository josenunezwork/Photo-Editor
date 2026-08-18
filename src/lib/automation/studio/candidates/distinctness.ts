/**
 * Creative Studio V1 layout distinctness — a spec-space metric.
 *
 * Identity is not distinctness. Three layouts can carry three different digests
 * and still be one composition with the type nudged and the filter swapped: the
 * "Subtle / Proposed / Strong" board that looks like a choice and is not one.
 * This module measures how far apart two authored layouts actually are, so a
 * collapsed set can be refused rather than shipped.
 *
 * It is a pure local function over parsed `CreativeLayoutV1` values. No
 * capability, no port, no provider import, no I/O, no clock, no randomness. It
 * grants nothing and reads nothing: given the same two layouts it returns the
 * same numbers forever, which is what makes the corpus in
 * `__fixtures__/distinctness/` a set of properties rather than a set of hopes.
 *
 * ## Why permille frames and not pixel elements
 *
 * The metric operates on `layout.frames` — the authored 10 000-unit permille
 * space — never on `spec.elements`. Permille is canvas-independent by
 * construction, so two layouts compare identically at 512×512 and at 4000×2250,
 * and the lossy rounding and edge clamping in `mapStudioFrameToPixelsV1` never
 * enter the measurement.
 *
 * ## Axes
 *
 * The axis list is derived from what `CreativeLayoutV1` actually carries and
 * what of it actually reaches pixels (see `prepareCandidate.ts`), not from what
 * would be convenient to score.
 *
 * Three *structural* axes can confer distinctness:
 *
 * - **A1 element inventory** — the set of `role` over material frames. Boolean:
 *   it fires iff the inventories differ. The Sørensen–Dice distance is also
 *   computed and reported, but never thresholded: the grammar caps every role
 *   at one and requires image/headline/body/treatment, so the only degree of
 *   freedom is the optional `shape` panel and the Dice value can only ever be
 *   0 or 1/9 ≈ 0.111. A numeric threshold over a two-valued quantity would be
 *   theatre, so A1 is one bit and says so.
 * - **A2 image framing** — `1 − IoU` over the `image` rect. Fires at ≥ 0.25:
 *   a full-bleed photograph versus one that surrenders a quarter of the canvas.
 * - **A3 type zoning** — the union of the `headline` and `body` rects, measured
 *   as exact coverage over a 3×3 thirds grid, L1-normalized, compared by total
 *   variation. Fires at ≥ 0.35. Quantizing to thirds is the point: nudging a
 *   block inside its own zone scores ≈ 0, so "the same layout with the type
 *   moved 3%" cannot buy distinctness, while "the primary type block changed
 *   zone" can.
 *
 * Two further axes are computed and reported and are **structurally incapable
 * of conferring distinctness**:
 *
 * - **A4 colour role** — area-weighted total variation over the four palette
 *   tokens across ink-bearing roles.
 * - **A5 look** — 0 or 1 over the closed look union.
 *
 * They are excluded from the gate deliberately. Palette and filter chain are
 * precisely the two dials that fake variety, and a metric that let them confer
 * distinctness would bless the exact failure it exists to catch.
 *
 * Two fields may never become axes at all. Element `preset` reaches pixels
 * nowhere, and `emphasis` reaches pixels only through `=== 'strong'`, so
 * `normal` versus `muted` is invisible in the render. Scoring them would reward
 * changing a value that changes nothing.
 *
 * ## Combination
 *
 * A **pair** is distinct iff at least 2 of the 3 structural axes fire. A **set**
 * is distinct iff every pair in it is. Distinctness is not transitive, so the
 * set test is an all-pairs clique test and not a minimum over a single scalar.
 * The scalar `advisory` is emitted for the compare board and for breaking clique
 * ties, and is never the gate. There is deliberately no "…unless one axis is
 * very large" override: that is the knob that gets tuned to green later.
 */
import { CREATIVE_STUDIO_LAYOUT_UNITS_V1, type CreativeLayoutV1, type CreativeStudioLayoutFrameV1 } from '../contracts';

export const CREATIVE_STUDIO_LAYOUT_DISTINCTNESS_V1 = 'creative-studio-layout-distinctness-v1' as const;

/**
 * Every tunable the metric has, in one reviewed place. Moving one of these is a
 * visible constant in a diff, and the corpus margin guard fails if any fixture
 * ever comes to sit within `margin` of a threshold — so "nudge the threshold
 * until the fixture passes" is a test failure rather than a quiet edit.
 */
export const CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1 = Object.freeze({
  /**
   * Materiality floor: 2% of the 10 000 × 10 000 permille canvas. Frames below
   * it are dropped before any axis is computed, which closes the "add a
   * decorative crumb to bump the inventory axis" vector.
   */
  materialArea: 2_000_000,
  /** A2 fires at or above this `1 − IoU` over the image rect. */
  imageFraming: 0.25,
  /** A3 fires at or above this total variation over the 3×3 type-zone grid. */
  typeZoning: 0.35,
  /** Structural axes that must fire for a pair to be distinct. */
  requiredAxes: 2,
  /** Corpus margin guard band around `imageFraming` and `typeZoning`. */
  margin: 0.02,
  /** Advisory scalar weights; reported, never the gate. */
  weights: Object.freeze({ inventory: 0.25, imageFraming: 0.25, typeZoning: 0.25, colourRole: 0.15, look: 0.1 }),
});

/**
 * Roles whose `palette` actually reaches pixels, read off `prepareCandidate.ts`:
 * `colorFor` is called for the shape slot and for both text slots and nowhere
 * else. An `image` or `treatment` frame carries a palette token that no renderer
 * ever reads, so counting it would score a field that paints nothing.
 */
const INK_ROLES: readonly CreativeStudioLayoutFrameV1['role'][] = Object.freeze(['headline', 'body', 'shape']);
const PALETTE_TOKENS: readonly CreativeStudioLayoutFrameV1['palette'][] = Object.freeze(['brand-primary', 'brand-secondary', 'neutral-light', 'neutral-dark']);
const ROLE_ORDER: readonly CreativeStudioLayoutFrameV1['role'][] = Object.freeze(['image', 'shape', 'headline', 'body', 'treatment']);

/**
 * The thirds grid is exact rather than rasterized: scaling the permille space by
 * 3 puts the two band edges on integers (10 000 and 20 000 of 30 000), so every
 * cell coverage below is an exact integer area and no grid resolution can move
 * a corpus number. The only floating-point step is the final normalization.
 */
const GRID = 3;
const SCALE = GRID;
const EDGE = CREATIVE_STUDIO_LAYOUT_UNITS_V1 * SCALE;
const BAND = EDGE / GRID;
const CELLS = GRID * GRID;

interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

const scaled = (frame: CreativeStudioLayoutFrameV1): Rect => ({ x: frame.x * SCALE, y: frame.y * SCALE, width: frame.width * SCALE, height: frame.height * SCALE });
const span = (aMin: number, aMax: number, bMin: number, bMax: number): number => Math.max(0, Math.min(aMax, bMax) - Math.max(aMin, bMin));
const intersectionArea = (a: Rect, b: Rect): number => span(a.x, a.x + a.width, b.x, b.x + b.width) * span(a.y, a.y + a.height, b.y, b.y + b.height);

/**
 * Exact union area of axis-aligned rectangles inside a clip rectangle, by
 * coordinate compression. With at most five frames per layout the sweep is
 * bounded at a handful of slabs, and every slab is either fully covered by a
 * rectangle or not covered at all — so the result is integer-exact and carries
 * no sampling error.
 */
function unionAreaWithin(rects: readonly Rect[], clip: Rect): number {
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
  // Disjoint supports are the honest reading of "one side has no mass at all":
  // an empty distribution shares nothing with a non-empty one.
  if (leftTotal === 0 && rightTotal === 0) return 0;
  if (leftTotal === 0 || rightTotal === 0) return 1;
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) sum += Math.abs((left[index]! / leftTotal) - (right[index]! / rightTotal));
  return Math.min(1, sum / 2);
}

/** Frames big enough to be part of the composition rather than decoration. */
function materialFrames(layout: CreativeLayoutV1): readonly CreativeStudioLayoutFrameV1[] {
  return layout.frames.filter((frame) => frame.width * frame.height >= CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1.materialArea);
}

function inventoryOf(frames: readonly CreativeStudioLayoutFrameV1[]): readonly CreativeStudioLayoutFrameV1['role'][] {
  // The grammar caps each role at one, so the multiset is a set; sorting into
  // the canonical role order makes the comparison frame-order invariant.
  return ROLE_ORDER.filter((role) => frames.some((frame) => frame.role === role));
}

/** Sørensen–Dice distance over the inventories. Reported, never thresholded. */
function inventoryDistance(left: readonly string[], right: readonly string[]): number {
  const shared = left.filter((role) => right.includes(role)).length;
  const total = left.length + right.length;
  return total === 0 ? 0 : 1 - ((2 * shared) / total);
}

/** A2: `1 − IoU` over the image rect, with an absent image treated as disjoint. */
function imageFramingDistance(left: readonly CreativeStudioLayoutFrameV1[], right: readonly CreativeStudioLayoutFrameV1[]): number {
  const a = left.find((frame) => frame.role === 'image');
  const b = right.find((frame) => frame.role === 'image');
  if (!a && !b) return 0;
  if (!a || !b) return 1;
  const first = scaled(a);
  const second = scaled(b);
  const overlap = intersectionArea(first, second);
  const union = (first.width * first.height) + (second.width * second.height) - overlap;
  return union === 0 ? 0 : 1 - (overlap / union);
}

/** A3: exact coverage of the headline ∪ body region over the 3×3 thirds grid. */
function typeZoneVector(frames: readonly CreativeStudioLayoutFrameV1[]): readonly number[] {
  const rects = frames.filter((frame) => frame.role === 'headline' || frame.role === 'body').map(scaled);
  const vector: number[] = [];
  for (let row = 0; row < GRID; row += 1) {
    for (let column = 0; column < GRID; column += 1) vector.push(unionAreaWithin(rects, { x: column * BAND, y: row * BAND, width: BAND, height: BAND }));
  }
  return vector;
}

/** A4: area-weighted palette mass over ink-bearing roles. Reported, non-conferring. */
function colourRoleVector(frames: readonly CreativeStudioLayoutFrameV1[]): readonly number[] {
  return PALETTE_TOKENS.map((token) => frames.reduce((sum, frame) => (INK_ROLES.includes(frame.role) && frame.palette === token ? sum + (frame.width * frame.height) : sum), 0));
}

export interface CreativeLayoutAxesV1 {
  readonly inventory: boolean;
  readonly imageFraming: boolean;
  readonly typeZoning: boolean;
}

export interface CreativeLayoutDistanceV1 {
  readonly version: typeof CREATIVE_STUDIO_LAYOUT_DISTINCTNESS_V1;
  /** A1 Sørensen–Dice distance. Reported for the compare board; never thresholded. */
  readonly inventory: number;
  /** A2 `1 − IoU` over the image rect. */
  readonly imageFraming: number;
  /** A3 total variation over the 3×3 type-zone grid. */
  readonly typeZoning: number;
  /** A4 palette total variation. Reported; structurally non-conferring. */
  readonly colourRole: number;
  /** A5 look difference, 0 or 1. Reported; structurally non-conferring. */
  readonly look: number;
  readonly axes: CreativeLayoutAxesV1;
  readonly axesFired: number;
  /** Advisory scalar for the compare board and clique tie-breaks. Never the gate. */
  readonly advisory: number;
  readonly distinct: boolean;
}

/** Measures two authored layouts. Symmetric by construction; no side effects. */
export function measureCreativeLayoutDistanceV1(left: CreativeLayoutV1, right: CreativeLayoutV1): CreativeLayoutDistanceV1 {
  const leftFrames = materialFrames(left);
  const rightFrames = materialFrames(right);
  const leftInventory = inventoryOf(leftFrames);
  const rightInventory = inventoryOf(rightFrames);
  const inventory = inventoryDistance(leftInventory, rightInventory);
  const imageFraming = imageFramingDistance(leftFrames, rightFrames);
  const typeZoning = totalVariation(typeZoneVector(leftFrames), typeZoneVector(rightFrames));
  const colourRole = totalVariation(colourRoleVector(leftFrames), colourRoleVector(rightFrames));
  const look = left.look === right.look ? 0 : 1;
  const thresholds = CREATIVE_STUDIO_DISTINCTNESS_THRESHOLDS_V1;
  const axes: CreativeLayoutAxesV1 = Object.freeze({
    // A1 is one bit: the inventories differ, or they do not.
    inventory: leftInventory.length !== rightInventory.length || leftInventory.some((role, index) => role !== rightInventory[index]),
    imageFraming: imageFraming >= thresholds.imageFraming,
    typeZoning: typeZoning >= thresholds.typeZoning,
  });
  const axesFired = [axes.inventory, axes.imageFraming, axes.typeZoning].filter(Boolean).length;
  const weights = thresholds.weights;
  const advisory = (weights.inventory * inventory) + (weights.imageFraming * imageFraming) + (weights.typeZoning * typeZoning) + (weights.colourRole * colourRole) + (weights.look * look);
  return Object.freeze({ version: CREATIVE_STUDIO_LAYOUT_DISTINCTNESS_V1, inventory, imageFraming, typeZoning, colourRole, look, axes, axesFired, advisory, distinct: axesFired >= thresholds.requiredAxes });
}

export interface CreativeLayoutSetEntryV1 {
  /** Stable identity of the proposal; the compiler passes the candidate digest. */
  readonly id: string;
  readonly layout: CreativeLayoutV1;
}

export interface CreativeLayoutPairDistanceV1 extends CreativeLayoutDistanceV1 {
  readonly left: string;
  readonly right: string;
}

export interface CreativeLayoutSetReportV1 {
  readonly version: typeof CREATIVE_STUDIO_LAYOUT_DISTINCTNESS_V1;
  /** Every unordered pair, ordered canonically so the report is order-independent. */
  readonly pairs: readonly CreativeLayoutPairDistanceV1[];
  /** The maximum mutually-distinct subset, as ids in lexicographic order. */
  readonly distinctSubset: readonly string[];
  /** The pairs that collapsed, as id pairs in lexicographic order. */
  readonly collapsedPairs: readonly (readonly [string, string])[];
}

/**
 * Discriminated on `distinct`, so "collapsed" and "has a stated reason" are the
 * same fact rather than two fields a caller could get out of step. A collapse
 * without an explanation is not representable.
 */
export type CreativeLayoutSetAssessmentV1 =
  | Readonly<CreativeLayoutSetReportV1 & { readonly distinct: true; readonly reason: null }>
  | Readonly<CreativeLayoutSetReportV1 & { readonly distinct: false; readonly reason: string }>;

/** Bounded so the exhaustive clique search stays trivially cheap and total. */
const MAX_SET = 8;

/** Final clique tie-break. Explicit, because subset-enumeration order is not it. */
function lexicographicallyBefore(left: readonly string[], right: readonly string[]): boolean {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const order = left[index]!.localeCompare(right[index]!);
    if (order !== 0) return order < 0;
  }
  return left.length < right.length;
}

const AXIS_PHRASE: Readonly<Record<keyof CreativeLayoutAxesV1, string>> = Object.freeze({
  inventory: 'the same element inventory',
  imageFraming: 'the same image framing',
  typeZoning: 'type in the same zone',
});

function collapseReason(total: number, kept: number, collapsed: readonly CreativeLayoutPairDistanceV1[]): string {
  const shared = (['inventory', 'imageFraming', 'typeZoning'] as const).filter((axis) => collapsed.some((pair) => !pair.axes[axis]));
  const phrases = shared.map((axis) => AXIS_PHRASE[axis]);
  const listed = phrases.length <= 1 ? (phrases[0] ?? 'the same structure') : `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]!}`;
  const pairs = collapsed.length === 1 ? 'One pair of directions repeats one composition' : `${collapsed.length} pairs of directions repeat one composition`;
  const independent = kept === 1 ? 'Only 1 of' : `Only ${kept} of`;
  const verb = kept === 1 ? 'is' : 'are';
  // No substitution, no top-up: the board is shown short and says why.
  return `${pairs}: they share ${listed}. ${independent} ${total} directions ${verb} structurally independent, so the board is shown short rather than padded back to ${total}.`;
}

/**
 * All-pairs distinctness over a set of authored layouts, plus the maximum
 * mutually-distinct subset to fall back to.
 *
 * Selection is deterministic and order-independent: the clique search is
 * exhaustive over the (bounded) subset lattice, ties are broken by the greatest
 * summed advisory scalar and then by lexicographic id order, and the returned
 * ids are sorted. Permuting the input therefore cannot change either the verdict
 * or the chosen subset.
 *
 * Returns `null` for an unusable entry list — empty, over the bound, or carrying
 * a repeated id — rather than guessing what the caller meant.
 */
export function assessCreativeLayoutSetDistinctnessV1(entries: readonly CreativeLayoutSetEntryV1[]): CreativeLayoutSetAssessmentV1 | null {
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > MAX_SET) return null;
  const ids = entries.map((entry) => entry.id);
  if (ids.some((id) => typeof id !== 'string' || id.length === 0) || new Set(ids).size !== ids.length) return null;
  if (entries.some((entry) => !entry.layout || !Array.isArray(entry.layout.frames))) return null;

  const pairs: CreativeLayoutPairDistanceV1[] = [];
  for (let first = 0; first < entries.length; first += 1) {
    for (let second = first + 1; second < entries.length; second += 1) {
      const a = entries[first]!;
      const b = entries[second]!;
      // Canonical orientation: the metric is symmetric, so reporting the pair
      // in lexicographic id order makes the whole report permutation-invariant.
      const [low, high] = a.id <= b.id ? [a, b] : [b, a];
      pairs.push(Object.freeze({ ...measureCreativeLayoutDistanceV1(low.layout, high.layout), left: low.id, right: high.id }));
    }
  }
  pairs.sort((left, right) => (left.left === right.left ? left.right.localeCompare(right.right) : left.left.localeCompare(right.left)));

  const distinctPair = new Map<string, CreativeLayoutPairDistanceV1>(pairs.map((pair) => [`${pair.left} ${pair.right}`, pair]));
  const lookup = (left: string, right: string): CreativeLayoutPairDistanceV1 => distinctPair.get(left <= right ? `${left} ${right}` : `${right} ${left}`)!;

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
    // Larger clique wins; then the greater summed advisory; then lexicographic
    // id order. The last rung is spelled out rather than inherited from the
    // `mask` walk, whose subset order is colexicographic and not the same thing.
    const better = members.length > best.length
      || (members.length === best.length && (score > bestScore || (score === bestScore && lexicographicallyBefore(members, best))));
    if (better) { best = Object.freeze(members); bestScore = score; }
  }

  const collapsed = pairs.filter((pair) => !pair.distinct);
  const report: CreativeLayoutSetReportV1 = {
    version: CREATIVE_STUDIO_LAYOUT_DISTINCTNESS_V1,
    pairs: Object.freeze(pairs),
    distinctSubset: Object.freeze(best),
    collapsedPairs: Object.freeze(collapsed.map((pair) => Object.freeze([pair.left, pair.right] as const))),
  };
  return collapsed.length === 0
    ? Object.freeze({ ...report, distinct: true as const, reason: null })
    : Object.freeze({ ...report, distinct: false as const, reason: collapseReason(entries.length, best.length, collapsed) });
}
