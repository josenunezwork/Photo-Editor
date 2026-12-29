/**
 * Deterministic generalizer for recorded steps (draft ADR rec-automate,
 * decision 4). $0 and on device: every rule is a named pure function over the
 * step's on-device context, and a step whose rules leave more than one
 * candidate, or none, is marked "needs a decision" (never guessed).
 *
 * Rules, in order:
 * - selection IoU ≥ 0.90 with exactly one role → `role` (`ruleSelectionMatchesRoleV1`);
 * - IoU ≥ 0.90 with the inverse of one role → `not role` (`ruleSelectionMatchesInverseV1`);
 * - selection matches one of several parts of a role (two products) → needs a decision
 *   (`ruleSelectionOneOfSeveralV1`);
 * - selection inside the subject's box → `relative-box of subject` (`ruleSelectionInsideSubjectV1`);
 * - else `relative-box of canvas` (`ruleSelectionCanvasBoxV1`);
 * - text: `anchor` on the product when it lies on it or right beside it, else on the edge or corner of the canvas it is
 *   nearest to (`ruleTextAnchorV1`);
 * - canvas size that keeps the subject with a uniform margin (±2%) → `frame` with that margin,
 *   otherwise `relative-box of canvas` (`ruleCanvasFrameV1`);
 * - kept Ask/engine LayerPrograms → `generalizeLayerProgramToRoleProgram` (`generalizeKeptLayerProgramStepsV1`).
 * Adjustment values stay literal (a frozen look).
 */

import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { generalizeLayerProgramToRoleProgram, parseRoleProgram, type GeneralizeLayerProgramInput } from '@/lib/automation/generalImage/roleProgram';
import { ROLE_PROGRAM_LIMITS, type RoleLayer, type RoleMatteExpr, type RoleReframeSpec } from '@/lib/automation/generalImage/roleProgramTypes';
import type { AutomationCanvasAnchor } from '@/lib/automation/recipe/recipeTypes';
import { describeRecordedBindingV1, RECORDED_PART_NAMES } from './recordedAutomationCopy';
import {
  isRecordedPictureV1,
  RECORDED_AUTOMATION_LIMITS,
  type RecordedBindingV1,
  type RecordedPlaceV1,
  type RecordedReferenceV1,
  type RecordedRoleNameV1,
  type RecordedStepProducerV1,
  type RecordedStepStatusV1,
  type RecordedStepV1,
} from './recordedAutomationTypes';
import type { RecordedCanvasBoxV1, RecordedSelectionSummaryV1, RecordedStepContextV1 } from './recordedStepContext';

export const RECORDED_GENERALIZE_THRESHOLDS = Object.freeze({
  /** Selection IoU with a role (or its inverse) that counts as "the same area". */
  roleIou: 0.9,
  /** Words no further from the product than this share of the short edge stand beside it. */
  textBeside: 0.05,
  /** Words this near the top or bottom edge are a caption of the frame, and those near a side as well are in its corner. */
  textAtEdge: 0.1,
  /** Opposite margins equal within this fraction of the short edge count as uniform. */
  marginTolerance: 0.02,
  /** Box edges equal within this fraction count as inside. */
  insideEpsilon: 0.002,
  /** Estimated glyph width as a fraction of the font size (layout is not measured here). */
  glyphWidth: 0.6,
});

/** Contexts keyed by the History index of the command whose before-document they describe. */
export type RecordedStepContextsV1 = ReadonlyMap<number, RecordedStepContextV1>;

export interface RecordedRuleResultV1 {
  readonly binding: RecordedBindingV1;
  readonly candidates: readonly RecordedBindingV1[];
  readonly status: Extract<RecordedStepStatusV1, 'decided' | 'needs-decision'>;
}

const round3 = (value: number): number => Math.round(value * 1000) / 1000 + 0;
const round4 = (value: number): number => Math.round(value * 10_000) / 10_000 + 0;
const { minFraction, maxFraction } = RECORDED_AUTOMATION_LIMITS;
const inRange = (value: number): boolean => Number.isFinite(value) && value >= minFraction && value <= maxFraction;

/** Roles a person can mean by a selection; the backdrop and whole photo are handled as inverses/full frame. */
const PLACEMENT_REFERENCE_EXCLUDED = new Set<RecordedRoleNameV1>(['backdrop', 'full-frame', 'floor', 'wall']);

function decided(binding: RecordedBindingV1): RecordedRuleResultV1 {
  return { binding, candidates: [], status: 'decided' };
}

/** The same spot on every photo, to the pixel where the selection was measured that way. */
function canvasBox({ bbox, place = bbox }: RecordedSelectionSummaryV1): RecordedBindingV1 {
  return { kind: 'relative-box', of: 'canvas', x0: place.x0, y0: place.y0, x1: place.x1, y1: place.y1 };
}

function roleRef(role: RecordedRoleNameV1, selection?: 'one'): RoleMatteExpr {
  return selection ? { role, selection } : { role };
}

// ── Selection rules ─────────────────────────────────────────────────────

export function ruleSelectionMatchesRoleV1(selection: RecordedSelectionSummaryV1): RecordedRuleResultV1 | null {
  const matches = (Object.entries(selection.iou) as [RecordedRoleNameV1, number][])
    .filter(([, value]) => value >= RECORDED_GENERALIZE_THRESHOLDS.roleIou)
    .map(([role]) => role)
    .sort();
  if (matches.length === 0) return null;
  if (matches.length === 1) return decided({ kind: 'role', where: roleRef(matches[0]!) });
  return {
    binding: canvasBox(selection),
    candidates: matches.map((role): RecordedBindingV1 => ({ kind: 'role', where: roleRef(role) })),
    status: 'needs-decision',
  };
}

export function ruleSelectionMatchesInverseV1(selection: RecordedSelectionSummaryV1): RecordedRuleResultV1 | null {
  const matches = (Object.entries(selection.inverseIou) as [RecordedRoleNameV1, number][])
    .filter(([role, value]) => value >= RECORDED_GENERALIZE_THRESHOLDS.roleIou && role !== 'full-frame')
    .map(([role]) => role)
    .sort();
  if (matches.length === 0) return null;
  if (matches.length === 1) return decided({ kind: 'role', where: { not: roleRef(matches[0]!) } });
  return {
    binding: canvasBox(selection),
    candidates: matches.map((role): RecordedBindingV1 => ({ kind: 'role', where: { not: roleRef(role) } })),
    status: 'needs-decision',
  };
}

/** The selection is exactly one of several parts sharing a role (one of two products): which one is unknowable. */
export function ruleSelectionOneOfSeveralV1(selection: RecordedSelectionSummaryV1, context: RecordedStepContextV1): RecordedRuleResultV1 | null {
  const role = context.roles.find((entry) => entry.instances > 1
    && (selection.instanceIou[entry.role] ?? 0) >= RECORDED_GENERALIZE_THRESHOLDS.roleIou
    && (selection.iou[entry.role] ?? 0) < RECORDED_GENERALIZE_THRESHOLDS.roleIou);
  if (!role) return null;
  const fallback = canvasBox(selection);
  return {
    binding: fallback,
    candidates: [{ kind: 'role', where: roleRef(role.role, 'one') }, canvasBox(selection)],
    status: 'needs-decision',
  };
}

function inside(inner: RecordedCanvasBoxV1, outer: RecordedCanvasBoxV1): boolean {
  const eps = RECORDED_GENERALIZE_THRESHOLDS.insideEpsilon;
  return inner.x0 >= outer.x0 - eps && inner.y0 >= outer.y0 - eps && inner.x1 <= outer.x1 + eps && inner.y1 <= outer.y1 + eps;
}

/** Fractions of `inner` measured against `outer` (both canvas fractions). */
export function relativeToBoxV1(inner: RecordedCanvasBoxV1, outer: RecordedCanvasBoxV1): RecordedCanvasBoxV1 | null {
  const w = outer.x1 - outer.x0, h = outer.y1 - outer.y0;
  if (w <= 0 || h <= 0) return null;
  const out = {
    x0: round4((inner.x0 - outer.x0) / w), y0: round4((inner.y0 - outer.y0) / h),
    x1: round4((inner.x1 - outer.x0) / w), y1: round4((inner.y1 - outer.y0) / h),
  };
  return [out.x0, out.y0, out.x1, out.y1].every(inRange) && out.x1 > out.x0 && out.y1 > out.y0 ? out : null;
}

export function ruleSelectionInsideSubjectV1(selection: RecordedSelectionSummaryV1, context: RecordedStepContextV1): RecordedRuleResultV1 | null {
  const subject = context.roles.find((entry) => entry.role === 'subject');
  if (!subject || !inside(selection.bbox, subject.bbox)) return null;
  const relative = relativeToBoxV1(selection.place ?? selection.bbox, subject.place ?? subject.bbox);
  return relative ? decided({ kind: 'relative-box', of: { role: 'subject' }, ...relative }) : null;
}

export function ruleSelectionCanvasBoxV1(selection: RecordedSelectionSummaryV1): RecordedRuleResultV1 {
  return decided(canvasBox(selection));
}

/** The background: the backdrop role, or everything but the product. */
function isBackgroundBinding(binding: RecordedBindingV1): boolean {
  if (binding.kind !== 'role') return false;
  const where = binding.where as RoleMatteExpr;
  if ('role' in where) return where.role === 'backdrop' && where.selection === undefined;
  return 'not' in where && 'role' in where.not && where.not.role === 'subject' && where.not.selection === undefined;
}

/** A canvas box whose edges reach every side of the frame (within `insideEpsilon`). */
function spansCanvas(bbox: RecordedCanvasBoxV1): boolean {
  const eps = RECORDED_GENERALIZE_THRESHOLDS.insideEpsilon;
  return bbox.x0 <= eps && bbox.y0 <= eps && bbox.x1 >= 1 - eps && bbox.y1 >= 1 - eps;
}

/** A role the selection mostly covers is offered as another place (never chosen on device). */
const ALTERNATIVE_ROLE_IOU = 0.5;

/**
 * The other real places a decided selection could mean, current one first: the selection's own box, the box
 * relative to the subject when it sits inside it, roles (or one of several parts) it mostly covers, and the whole photo. Only offered; the binding stays.
 */
function withAlternatives(result: RecordedRuleResultV1, selection: RecordedSelectionSummaryV1, context: RecordedStepContextV1): RecordedRuleResultV1 {
  if (result.status !== 'decided') return result;
  const roles = (Object.entries(selection.iou) as [RecordedRoleNameV1, number][])
    .filter(([role, value]) => value >= ALTERNATIVE_ROLE_IOU && !PLACEMENT_REFERENCE_EXCLUDED.has(role))
    .map(([role]) => role)
    .sort()
    .map((role): RecordedBindingV1 => ({ kind: 'role', where: roleRef(role) }));
  const ones = context.roles
    .filter((entry) => entry.instances > 1 && !PLACEMENT_REFERENCE_EXCLUDED.has(entry.role)
      && (selection.instanceIou[entry.role] ?? 0) >= ALTERNATIVE_ROLE_IOU)
    .map((entry): RecordedBindingV1 => ({ kind: 'role', where: roleRef(entry.role, 'one') }));
  const inside = ruleSelectionInsideSubjectV1(selection, context);
  const wholePhoto: RecordedBindingV1 = { kind: 'role', where: { role: 'full-frame' } };
  // A selection that is the background (rec-bgplace) is never offered the whole canvas: its box spans the frame, so
  // "the same spot" and "the whole photo" would both brighten the product too.
  const background = isBackgroundBinding(result.binding);
  const box = canvasBox(selection);
  const options = [result.binding, ...(inside ? [inside.binding] : []), ...(background && spansCanvas(selection.bbox) ? [] : [box]),
    ...roles, ...ones, ...(background ? [] : [wholePhoto])];
  const seen = new Set<string>();
  const candidates = options.filter((binding) => {
    const key = JSON.stringify(binding);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, RECORDED_AUTOMATION_LIMITS.maxCandidates);
  // Copies: stored automations refuse a value shared between the binding and a candidate.
  return candidates.length > 1 ? { ...result, candidates: JSON.parse(JSON.stringify(candidates)) as RecordedBindingV1[] } : result;
}

/** At most this share of the frame, a selection reaching every edge has a hole in it (not Select All). */
const UNNAMED_BACKGROUND_MAX_AREA = 0.99;

/**
 * A background no detector named (rec-bgrecord): a selection reaching every edge of the frame with a hole in it (Select
 * Background around a product) that matched no found part closely enough, whether no backdrop was found or the one
 * found differs from the selection (a vignetted sweep). Bound to the whole canvas or the whole photo, it would cover
 * the product on every photo, so it is asked, never decided silently: "the background" (it binds where a backdrop is
 * found and holds elsewhere) or the same spot.
 */
export function ruleUnnamedBackgroundV1(result: RecordedRuleResultV1, selection: RecordedSelectionSummaryV1): RecordedRuleResultV1 {
  if (result.status !== 'decided' || !spansCanvas(selection.bbox)
    || !(selection.area <= UNNAMED_BACKGROUND_MAX_AREA)) return result;
  const { binding } = result;
  const wholeFrame = (binding.kind === 'relative-box' && binding.of === 'canvas' && spansCanvas(binding))
    || (binding.kind === 'role' && JSON.stringify(binding.where) === JSON.stringify({ role: 'full-frame' }));
  if (!wholeFrame) return result;
  return {
    binding: canvasBox(selection),
    candidates: [{ kind: 'role', where: roleRef('backdrop') }, canvasBox(selection)],
    status: 'needs-decision',
  };
}

/** Where a role-tier step applies. No selection means the whole photo. */
export function generalizeSelectionV1(selection: RecordedSelectionSummaryV1 | null, context: RecordedStepContextV1): RecordedRuleResultV1 {
  if (!selection) return decided({ kind: 'role', where: { role: 'full-frame' } });
  return withAlternatives(ruleUnnamedBackgroundV1(ruleSelectionMatchesRoleV1(selection)
    ?? ruleSelectionMatchesInverseV1(selection)
    ?? ruleSelectionOneOfSeveralV1(selection, context)
    ?? ruleSelectionInsideSubjectV1(selection, context)
    ?? ruleSelectionCanvasBoxV1(selection), selection), selection, context);
}

// ── Anchored placement (text) ───────────────────────────────────────────

const ANCHOR_POINTS: Readonly<Record<AutomationCanvasAnchor, readonly [number, number]>> = Object.freeze({
  'top-left': [0, 0], top: [0.5, 0], 'top-right': [1, 0],
  left: [0, 0.5], center: [0.5, 0.5], right: [1, 0.5],
  'bottom-left': [0, 1], bottom: [0.5, 1], 'bottom-right': [1, 1],
});

export interface RecordedPixelBoxV1 {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Where an anchored box lands on a reference box. The anchor's column decides
 * the horizontal alignment of the placed box (left edge, centre, right edge on
 * the anchor point); vertically the placed box's top sits at the anchor point
 * plus the offset. Offsets are fractions of the reference box.
 */
export function placeAnchoredV1(
  binding: Readonly<{ anchor: AutomationCanvasAnchor; offsetX: number; offsetY: number; size: number }>,
  reference: RecordedPixelBoxV1,
): Readonly<{ x: number; y: number; width: number }> {
  const [ax, ay] = ANCHOR_POINTS[binding.anchor];
  const width = binding.size * reference.width;
  return {
    x: reference.x + ax * reference.width + binding.offsetX * reference.width - ax * width,
    y: reference.y + ay * reference.height + binding.offsetY * reference.height,
    width,
  };
}

/** An anchor's stored `size`: the placed width as a fraction of its reference width, to three places. */
export function recordedAnchorSizeV1(width: number, referenceWidth: number): number {
  return round3(width / referenceWidth);
}

/** Where a canvas resize puts the old canvas's top-left corner on the new canvas (the engine's `resizeOffset`). */
export function recordedResizeOffsetV1(
  resize: Readonly<{ width: number; height: number; anchor?: AutomationCanvasAnchor }>,
  before: Readonly<{ width: number; height: number }>,
): Readonly<{ x: number; y: number }> {
  const [hx, hy] = ANCHOR_POINTS[resize.anchor ?? 'center'];
  return { x: Math.round((resize.width - before.width) * hx), y: Math.round((resize.height - before.height) * hy) };
}

type AnchorBindingV1 = Extract<RecordedBindingV1, { kind: 'anchor' }>;
type AnchorNumbersV1 = Pick<AnchorBindingV1, 'anchor' | 'offsetX' | 'offsetY' | 'size'>;

/** A text's saved place on a reference box, read from one of its anchor points. */
function anchoredAt(anchor: AutomationCanvasAnchor, textBox: RecordedPixelBoxV1, reference: RecordedPixelBoxV1, of: AnchorBindingV1['of']): AnchorBindingV1 | null {
  if (reference.width <= 0 || reference.height <= 0) return null;
  const [ax, ay] = ANCHOR_POINTS[anchor];
  const size = recordedAnchorSizeV1(textBox.width, reference.width);
  const offsetX = round3((textBox.x + ax * textBox.width - reference.x - ax * reference.width) / reference.width);
  const offsetY = round3((textBox.y - reference.y - ay * reference.height) / reference.height);
  if (!inRange(offsetX) || !inRange(offsetY) || !(size > 0) || size > maxFraction) return null;
  return { kind: 'anchor', of, anchor, offsetX, offsetY, size };
}

/** The point of the product that some words stand nearest to. */
function anchorOnProduct(words: RecordedPixelBoxV1, product: RecordedPixelBoxV1): AutomationCanvasAnchor {
  const centreX = words.x + words.width / 2, centreY = words.y + words.height / 2;
  let best: AutomationCanvasAnchor = 'center';
  let bestDistance = Infinity;
  for (const [anchor, [ax, ay]] of Object.entries(ANCHOR_POINTS) as [AutomationCanvasAnchor, readonly [number, number]][]) {
    const distance = Math.hypot((product.x + ax * product.width - centreX) / product.width, (product.y + ay * product.height - centreY) / product.height);
    if (distance < bestDistance - 1e-9) { best = anchor; bestDistance = distance; }
  }
  return best;
}

/** The edge or corner of the frame that some words keep the smallest margin to; its middle when they are nearer to that. */
function anchorInFrame(words: RecordedPixelBoxV1, frame: Readonly<{ width: number; height: number }>): AutomationCanvasAnchor {
  const along = (before: number, after: number) => (Math.abs(before - after) / 2 <= Math.min(before, after) ? 0.5 : before <= after ? 0 : 1);
  const ax = along(words.x, frame.width - words.x - words.width), ay = along(words.y, frame.height - words.y - words.height);
  return (Object.keys(ANCHOR_POINTS) as AutomationCanvasAnchor[]).find((anchor) => ANCHOR_POINTS[anchor][0] === ax && ANCHOR_POINTS[anchor][1] === ay)!;
}

function pixelBox(bbox: RecordedCanvasBoxV1, size: RecordedStepContextV1['size']): RecordedPixelBoxV1 {
  return { x: bbox.x0 * size.width, y: bbox.y0 * size.height, width: (bbox.x1 - bbox.x0) * size.width, height: (bbox.y1 - bbox.y0) * size.height };
}

/** The words as a person sees them: the text layer measured at their place, else the estimate. */
function shownWords(textBox: RecordedPixelBoxV1, context: RecordedStepContextV1): RecordedPixelBoxV1 {
  const off = (box: RecordedPixelBoxV1) => Math.hypot(box.x - textBox.x, box.y - textBox.y);
  return context.layers.filter((layer) => layer.type === 'text').map((layer) => pixelBox(layer.bbox, context.size))
    .filter((box) => box.x < textBox.x + textBox.width && textBox.x < box.x + box.width && box.y < textBox.y + textBox.height && textBox.y < box.y + box.height)
    .sort((a, b) => off(a) - off(b))[0] ?? textBox;
}

/**
 * Whether a person put these words on the product or beside it. Those in a corner, or along the top or bottom edge, are
 * the frame's, however much of it the product fills, unless they stand far closer to the product than to that edge.
 */
function isByProduct(words: RecordedPixelBoxV1, product: RecordedPixelBoxV1, frame: Readonly<{ width: number; height: number }>): boolean {
  const { textAtEdge, textBeside } = RECORDED_GENERALIZE_THRESHOLDS;
  const short = Math.min(frame.width, frame.height);
  const toSide = Math.min(words.x, frame.width - words.x - words.width) / short;
  const toTopOrBottom = Math.min(words.y, frame.height - words.y - words.height) / short;
  // Below zero they overlap.
  const gap = Math.max(product.x - words.x - words.width, words.x - product.x - product.width,
    product.y - words.y - words.height, words.y - product.y - product.height) / short;
  if (gap > textBeside || (toTopOrBottom <= textAtEdge && toSide <= textAtEdge)) return false;
  return toTopOrBottom > textAtEdge || (gap > 0 && gap <= toTopOrBottom / 2);
}

/** Text: anchored to the product when the person put it on or beside it, else to the frame. The other place is offered, never chosen. */
export function ruleTextAnchorV1(textBox: RecordedPixelBoxV1, context: RecordedStepContextV1, words = shownWords(textBox, context)): RecordedRuleResultV1 | null {
  const frame = { x: 0, y: 0, width: context.size.width, height: context.size.height };
  const subject = context.roles.find((entry) => entry.role === 'subject');
  const product = subject ? pixelBox(subject.bbox, context.size) : null;
  const inFrame = anchoredAt(anchorInFrame(words, frame), textBox, frame, 'canvas');
  const atProduct = product ? anchoredAt(anchorOnProduct(words, product), textBox, product, { role: 'subject' }) : null;
  const places = (product && isByProduct(words, product, frame) ? [atProduct, inFrame] : [inFrame, atProduct]).filter((place) => place !== null);
  if (!places[0]) return null;
  // Copies: stored automations refuse a value shared between the binding and a candidate.
  return { binding: places[0], candidates: places.length > 1 ? JSON.parse(JSON.stringify(places)) as RecordedBindingV1[] : [], status: 'decided' };
}

/** Of the short edge: what words keep clear of an edge they are not anchored to, when the recording left them as much. */
const KEPT_CLEAR = 0.04;
/** Letters may be drawn this much wider than `estimateTextBoxV1` takes them to be. */
export const RECORDED_DRAWN_WIDER = 0.25;

/** Which part of a text's width lies before its saved x: centred and right-aligned text is held at its middle and its end. */
export function recordedTextLeadV1(align: 'left' | 'center' | 'right' | undefined): number {
  return align === 'center' ? 0.5 : align === 'right' ? 1 : 0;
}

/**
 * The size of the frame some words were recorded in, read back from their saved shares of it (kept to three places, so
 * the largest share says most). `height` is null when they stand too near the top to tell. Null when the shares are not
 * of one frame: then they were not saved with these words.
 */
function recordedFrameV1({ anchor, offsetX, offsetY, size }: AnchorNumbersV1, box: RecordedPixelBoxV1): Readonly<{ width: number; height: number | null }> | null {
  const [ax, ay] = ANCHOR_POINTS[anchor];
  const across = ax + offsetX, down = ay + offsetY, at = box.x + ax * box.width;
  const width = across > size ? at / across : box.width / size;
  if (!(width > 0) || Math.abs(box.width / width - size) > 0.001 || Math.abs(at / width - across) > 0.001) return null;
  if (down >= 0.02) return { width, height: box.y / down };
  return ay === 0 ? { width, height: null } : null;
}

/**
 * How much larger or smaller words kept in the frame are drawn on a frame of another size or shape: with their distance
 * from the edge, corner or middle they are anchored to, they keep their share of the short edge (`isByWidth`: of the
 * width), and are made smaller only as far as it takes to stay inside. `gaps` are what they kept clear of each edge of
 * the frame `was`.
 */
function scaleInFrameV1(anchor: AutomationCanvasAnchor, was: Readonly<{ width: number; height: number | null }>,
  gaps: Readonly<{ left: number; right: number; top: number; bottom: number }>, frame: Readonly<{ width: number; height: number }>, maxScale: number, isByWidth = false): number {
  const [ax, ay] = ANCHOR_POINTS[anchor], wasShort = Math.min(was.width, was.height ?? Infinity);
  /** How far the words may grow before the side `share` of the frame away from their anchor point is `KEPT_CLEAR` off. */
  const room = (share: number, before: number, after: number, margin: number) =>
    (share > 0 ? (share * after) / Math.max(1e-6, share * before - Math.max(0, margin - KEPT_CLEAR * wasShort)) : Infinity);
  const across = Math.min(room(ax, was.width, frame.width, gaps.left), room(1 - ax, was.width, frame.width, gaps.right));
  const down = was.height === null ? Infinity : Math.min(room(ay, was.height, frame.height, gaps.top), room(1 - ay, was.height, frame.height, gaps.bottom));
  const whole = Math.min(frame.width / was.width, was.height === null ? Infinity : frame.height / was.height);
  const share = isByWidth ? frame.width / was.width : was.height === null ? whole : Math.min(frame.width, frame.height) / wasShort;
  // All of the recorded frame fits at `whole`, so its words do too, however wide they are drawn.
  return Math.min(maxScale, Math.max(whole, Math.min(share, across, down)));
}

/**
 * Where something lies on a frame of another size or shape (`scaleInFrameV1`), by its measured box. On the recorded size
 * it lies where the person put it. Null when `binding` is not that place: another one was picked for it.
 */
export function placeBoxInFrameV1(binding: AnchorNumbersV1, { box, of }: Pick<RecordedPlaceV1, 'box' | 'of'>,
  frame: Readonly<{ width: number; height: number }>, maxScale: number, isByWidth = false): Readonly<{ x: number; y: number; scale: number }> | null {
  const was = anchoredAt(binding.anchor, box, { x: 0, y: 0, ...of }, 'canvas');
  if (!was || was.offsetX !== binding.offsetX || was.offsetY !== binding.offsetY || was.size !== binding.size) return null;
  const [ax, ay] = ANCHOR_POINTS[binding.anchor];
  const scale = scaleInFrameV1(binding.anchor, of, { left: box.x, right: of.width - box.x - box.width, top: box.y, bottom: of.height - box.y - box.height }, frame, maxScale, isByWidth);
  return { x: ax * frame.width + (box.x - ax * of.width) * scale, y: ay * frame.height + (box.y - ay * of.height) * scale, scale };
}

/** Where something put on a photo of the size `of` lies on another one: by the corner, edge or middle it is nearest to, at its share of the short edge. */
export function placeAsOnPhotoV1({ box, of }: Pick<RecordedPlaceV1, 'box' | 'of'>, frame: Readonly<{ width: number; height: number }>): Readonly<{ x: number; y: number; scale: number }> {
  const anchor = anchorInFrame(box, of), [ax, ay] = ANCHOR_POINTS[anchor];
  const scale = scaleInFrameV1(anchor, of, { left: box.x, right: of.width - box.x - box.width, top: box.y, bottom: of.height - box.y - box.height }, frame, Infinity);
  return { x: ax * frame.width + (box.x - ax * of.width) * scale, y: ay * frame.height + (box.y - ay * of.height) * scale, scale };
}

/**
 * Where a picture lies: it keeps its share of the photo's width, and its distance from the nearest edges grows with it.
 * A rule that names another corner ("keep the logo at the bottom right") gives the share of the short edge it stays off.
 */
export function placePictureV1(binding: AnchorNumbersV1, placed: Pick<RecordedPlaceV1, 'box' | 'of'>,
  frame: Readonly<{ width: number; height: number }>): Readonly<{ x: number; y: number; scale: number }> {
  const inFrame = placeBoxInFrameV1(binding, placed, frame, Infinity, true);
  if (inFrame) return inFrame;
  const { box } = placed, [ax, ay] = ANCHOR_POINTS[binding.anchor], off = Math.abs(binding.offsetX) * Math.min(frame.width, frame.height);
  const room = { width: frame.width - 2 * off, height: frame.height - 2 * off };
  const scale = Math.min((binding.size * frame.width) / box.width, room.width / box.width, room.height / box.height);
  return { x: off + ax * (room.width - box.width * scale), y: off + ay * (room.height - box.height * scale), scale };
}

/** How far something may lie past each edge of a photo: as far as the person let it, in its own measure. */
export function recordedOverhangV1({ box, of }: Pick<RecordedPlaceV1, 'box' | 'of'>, scale: number): Readonly<{ left: number; top: number; right: number; bottom: number }> {
  const past = (length: number) => Math.max(0, length) * scale;
  return { left: past(0 - box.x), top: past(0 - box.y), right: past(box.x + box.width - of.width), bottom: past(box.y + box.height - of.height) };
}

/**
 * The same for words whose width is only estimated, as automations saved before `placed` have them. Null when the frame
 * they were recorded in cannot be read back.
 */
export function placeInFrameV1(binding: AnchorNumbersV1, text: Parameters<typeof estimateTextBoxV1>[0] & Readonly<{ align?: 'left' | 'center' | 'right' }>,
  frame: Readonly<{ width: number; height: number }>, maxScale: number): Readonly<{ x: number; y: number; scale: number }> | null {
  const box = estimateTextBoxV1(text);
  if (!box || !(frame.width > 0) || !(frame.height > 0)) return null;
  const now = anchoredAt(binding.anchor, box, { x: 0, y: 0, ...frame }, 'canvas');
  if (now && now.offsetX === binding.offsetX && now.offsetY === binding.offsetY && now.size === binding.size) return { x: box.x, y: box.y, scale: 1 };
  const was = recordedFrameV1(binding, box);
  if (!was) return null;
  const [ax, ay] = ANCHOR_POINTS[binding.anchor], lead = recordedTextLeadV1(text.align);
  const left = box.x - lead * box.width, wider = RECORDED_DRAWN_WIDER * box.width;
  const scale = scaleInFrameV1(binding.anchor, was, { left: left - lead * wider, right: was.width - left - box.width - (1 - lead) * wider,
    top: box.y, bottom: (was.height ?? 0) - box.y - box.height }, frame, maxScale);
  return { x: ax * frame.width + (box.x - ax * was.width) * scale, y: ay * frame.height + (box.y - ay * (was.height ?? 0)) * scale, scale };
}

/** Words beside a part are made smaller down to this share of their size, before they are left out of a photo. */
const SMALLEST_BESIDE = 0.5;
type TextAlignV1 = 'left' | 'center' | 'right';

/**
 * Where words that stood beside a part lie when the frame ends too soon there: nearer to it and smaller, else the same
 * way on its other side if `maySwitch`. `words.x` holds them as `align` says, and they may be drawn `wider` than they
 * are said to be. Null when there is no room for them.
 */
export function placeBesideV1(words: RecordedPixelBoxV1, align: TextAlignV1 | undefined, anchor: AutomationCanvasAnchor, part: RecordedPixelBoxV1,
  frame: Readonly<{ width: number; height: number }>, maySwitch: boolean, wider = RECORDED_DRAWN_WIDER): Readonly<{ x: number; y: number; scale: number; align: TextAlignV1 | undefined }> | null {
  const [ax, ay] = ANCHOR_POINTS[anchor], clear = 0.02 * Math.min(frame.width, frame.height), width = words.width * (1 + wider);
  const across = (x: number) => 2 * part.x + part.width - x, down = (y: number) => 2 * part.y + part.height - y;
  const reach = (from: number, to: number, length: number) => (to < from ? (from - clear) / (from - to) : to > from ? (length - clear - from) / (to - from) : 1);
  const at = { x: part.x + ax * part.width, y: part.y + ay * part.height };
  const sides = [{ align, at, x: words.x, y: words.y }];
  if (maySwitch && ax !== 0.5) sides.push({ align: align === 'center' ? align : align === 'right' ? 'left' : 'right', at: { ...at, x: across(at.x) }, x: across(words.x), y: words.y });
  if (maySwitch && ay !== 0.5) sides.push({ align, at: { ...at, y: down(at.y) }, x: words.x, y: down(words.y + words.height) });
  for (const side of sides) {
    const left = side.x - recordedTextLeadV1(side.align) * width;
    const scale = Math.min(1, reach(side.at.x, left, frame.width), reach(side.at.x, left + width, frame.width),
      reach(side.at.y, side.y, frame.height), reach(side.at.y, side.y + words.height, frame.height));
    if (scale >= SMALLEST_BESIDE) return { x: side.at.x + (side.x - side.at.x) * scale, y: side.at.y + (side.y - side.at.y) * scale, scale, align: side.align };
  }
  return null;
}

/** The recorded text box estimated from its content and font size (layout is not measured on device here). */
export function estimateTextBoxV1(text: Readonly<{ content: string; fontSize?: number; position?: { x: number; y: number } }>): RecordedPixelBoxV1 | null {
  if (!text.position) return null;
  const fontSize = text.fontSize ?? 24;
  const lines = text.content.split('\n');
  const longest = Math.max(1, ...lines.map((line) => line.length));
  return {
    x: text.position.x,
    y: text.position.y,
    width: longest * fontSize * RECORDED_GENERALIZE_THRESHOLDS.glyphWidth,
    height: lines.length * fontSize * 1.25,
  };
}

// ── Canvas size / framing ───────────────────────────────────────────────

const ANCHOR_SHIFT: Readonly<Record<AutomationCanvasAnchor, readonly [number, number]>> = ANCHOR_POINTS;

/**
 * A canvas resize that keeps the subject centred with a uniform margin becomes
 * a frame around the subject; any other resize keeps its place relative to the
 * old canvas. Returns null when neither fits the closed ranges (stays literal).
 */
export function ruleCanvasFrameV1(
  resize: Readonly<{ width: number; height: number; anchor?: AutomationCanvasAnchor }>,
  context: RecordedStepContextV1,
): Readonly<{ kind: 'frame'; frame: Extract<RoleReframeSpec, { kind: 'frame' }> }> | Readonly<{ kind: 'box'; result: RecordedRuleResultV1 }> | null {
  const { width: oldWidth, height: oldHeight } = context.sizeBefore ?? context.size;
  if (oldWidth <= 0 || oldHeight <= 0 || resize.width <= 0 || resize.height <= 0) return null;
  const [hx, hy] = ANCHOR_SHIFT[resize.anchor ?? 'center'];
  const dx = (resize.width - oldWidth) * hx, dy = (resize.height - oldHeight) * hy;
  const subject = context.roles.find((entry) => entry.role === 'subject');
  if (subject && subject.instances === 1) {
    const product = pixelBox(subject.bbox, context.size);
    // A recording often sees the product on the new canvas, where it has already moved.
    const isMoved = context.size.width === resize.width && context.size.height === resize.height;
    const short = Math.min(resize.width, resize.height);
    const left = product.x + (isMoved ? 0 : dx), right = resize.width - left - product.width;
    const top = product.y + (isMoved ? 0 : dy), bottom = resize.height - top - product.height;
    const tolerance = RECORDED_GENERALIZE_THRESHOLDS.marginTolerance * short;
    const margin = round3(Math.min(left, right, top, bottom) / short);
    if (left >= 0 && top >= 0 && right >= 0 && bottom >= 0
      && Math.abs(left - right) <= tolerance && Math.abs(top - bottom) <= tolerance
      && margin >= ROLE_PROGRAM_LIMITS.minMargin && margin <= ROLE_PROGRAM_LIMITS.maxMargin) {
      return {
        kind: 'frame',
        frame: {
          kind: 'frame', width: resize.width, height: resize.height, square: resize.width === resize.height,
          margin, marginPixels: null, subject: { role: 'subject' }, padding: 'auto',
        },
      };
    }
  }
  const x0 = round3(-dx / oldWidth), y0 = round3(-dy / oldHeight);
  const x1 = round3((resize.width - dx) / oldWidth), y1 = round3((resize.height - dy) / oldHeight);
  if (![x0, y0, x1, y1].every(inRange)) return null;
  return { kind: 'box', result: decided({ kind: 'relative-box', of: 'canvas', x0, y0, x1, y1 }) };
}

// ── Plain-language names ────────────────────────────────────────────────

function clip(text: string): string {
  return text.length <= RECORDED_AUTOMATION_LIMITS.maxSayChars ? text : text.slice(0, RECORDED_AUTOMATION_LIMITS.maxSayChars - 1) + '…';
}

function opWords(op: string): string {
  const words = op.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function placeName(binding: RecordedBindingV1): string {
  if (binding.kind === 'role' && !('kind' in binding.where) && 'role' in binding.where && binding.where.role === 'full-frame') return 'the whole photo';
  const plain = binding.kind === 'role' && 'role' in binding.where && 'selection' in binding.where
    ? { ...binding, where: { role: binding.where.role } } as RecordedBindingV1
    : binding;
  return describeRecordedBindingV1(plain).replace(/^On every photo: /, '').replace(/^Same spot on every photo$/, 'the same spot on every photo');
}

/** The settings that are sizes in pixels: they stay the same on a photo of another size, so the step's name says them. */
function pixelSizes({ params, type }: Extract<RoleLayer, { kind: 'adjust' }>['node']): string {
  if (!hasOp(type)) return '';
  const values: Readonly<Record<string, unknown>> = params;
  const sizes = getOpDefinition(type).params.flatMap((spec) => {
    const value = spec.kind === 'slider' && spec.suffix === ' px' ? values[spec.name] ?? spec.defaultValue : null;
    return typeof value === 'number' && value > 0 ? [(Math.round(value * 100) / 100).toString()] : [];
  });
  return sizes.length > 0 ? ' ' + [...new Set(sizes)].join(', ') + ' px' : '';
}

export function sayRoleLayerV1(layer: RoleLayer, binding: RecordedBindingV1): string {
  const what = layer.kind === 'adjust' ? opWords(layer.node.type) + pixelSizes(layer.node) : 'Fill';
  return clip(what + ' on ' + placeName(binding).replace(/^Same spot on /, 'part of '));
}

export function sayFrameV1(frame: Extract<RoleReframeSpec, { kind: 'frame' }>): string {
  const margin = frame.margin === null ? '' : ' with a ' + Math.round(frame.margin * 100).toString() + '% margin';
  return clip('Frame ' + RECORDED_PART_NAMES.subject + ' at ' + frame.width.toString() + ' × ' + frame.height.toString() + margin);
}

// ── Kept Ask/engine LayerPrograms ───────────────────────────────────────

/**
 * Splits a kept LayerProgram into recorded steps through the shared
 * generalizer. Pre layers, then the reframe, then post layers, in order, so
 * `compileRecordedV1` rebuilds the same program. A program the generalizer
 * refuses, one that does not validate, or one that needs queries or a replacement asset the step list
 * cannot carry, is null (the caller marks it "can't be repeated").
 */
export function generalizeKeptLayerProgramStepsV1(
  input: GeneralizeLayerProgramInput,
  from: Readonly<{ historyIndex: number; producer: RecordedStepProducerV1 }>,
  nextId: () => string,
): RecordedStepV1[] | null {
  const generalized = generalizeLayerProgramToRoleProgram(input);
  // Only a program that would validate on its own may become steps.
  const program = generalized ? parseRoleProgram(JSON.parse(JSON.stringify(generalized))) : null;
  if (!program || (program.queries?.length ?? 0) > 0 || program.replacementAsset) return null;
  const layerStep = (layer: RoleLayer): RecordedStepV1 => {
    const binding: RecordedBindingV1 = { kind: 'role', where: JSON.parse(JSON.stringify(layer.where)) as RoleMatteExpr };
    return { id: nextId(), say: sayRoleLayerV1(layer, binding), from: { ...from }, kind: 'role-layer', literal: layer, binding, status: 'decided' };
  };
  const steps: RecordedStepV1[] = program.pre.map(layerStep);
  if (program.reframe) {
    const reframe = program.reframe;
    steps.push(reframe.kind === 'frame'
      ? { id: nextId(), say: sayFrameV1(reframe), from: { ...from }, kind: 'reframe', literal: reframe,
        binding: { kind: 'frame', frame: JSON.parse(JSON.stringify(reframe)) as typeof reframe }, status: 'decided' }
      : { id: nextId(), say: clip(opWords(reframe.kind)), from: { ...from }, kind: 'reframe', literal: reframe, binding: { kind: 'literal' }, status: 'decided' });
  }
  steps.push(...program.post.map(layerStep));
  return steps;
}

// ── The generalizer ─────────────────────────────────────────────────────

function withResult(step: RecordedStepV1, result: RecordedRuleResultV1): RecordedStepV1 {
  const { candidates: _ignored, ...rest } = step;
  return { ...rest, binding: result.binding, status: result.status, ...(result.candidates.length > 0 ? { candidates: result.candidates } : {}) } as RecordedStepV1;
}

function generalizeRoleLayer(step: Extract<RecordedStepV1, { kind: 'role-layer' }>, context: RecordedStepContextV1 | undefined): RecordedStepV1 {
  // No context means no real choices to offer: stay exactly as recorded rather than an undecidable step.
  if (!context) return withResult(step, { binding: { kind: 'literal' }, candidates: [], status: 'decided' });
  const result = generalizeSelectionV1(context.selection, context);
  const where: RoleMatteExpr = result.binding.kind === 'role' && !('kind' in result.binding.where)
    ? JSON.parse(JSON.stringify(result.binding.where)) as RoleMatteExpr
    : { role: 'full-frame' };
  const literal = { ...step.literal, where } as RoleLayer, shape = context.selection?.shape;
  const inBox = shape !== undefined && [result.binding, ...result.candidates].some((binding) => binding.kind === 'relative-box');
  return { ...withResult({ ...step, literal }, result), say: sayRoleLayerV1(literal, result.binding), ...(inBox ? { shape: { ...shape } } : {}) } as RecordedStepV1;
}

function generalizeDocument(step: Extract<RecordedStepV1, { kind: 'document' }>, context: RecordedStepContextV1 | undefined): RecordedStepV1 {
  const { literal, placed } = step;
  if (isRecordedPictureV1(placed)) {
    // A logo belongs to the photo, however near the product it stands.
    const binding = anchoredAt(anchorInFrame(placed.box, placed.of), placed.box, { x: 0, y: 0, ...placed.of }, 'canvas');
    return binding ? withResult(step, { binding, candidates: [], status: 'decided' }) : step;
  }
  if (!context) return step;
  if (literal.type === 'add-text-layer') {
    const textBox = estimateTextBoxV1(literal.text);
    const result = placed ? ruleTextAnchorV1(placed.box, context, placed.box) : textBox ? ruleTextAnchorV1(textBox, context) : null;
    return result ? withResult(step, result) : step;
  }
  if (literal.type === 'resize-canvas') {
    const result = ruleCanvasFrameV1(literal, context);
    if (!result) return step;
    if (result.kind === 'box') return withResult(step, result.result);
    const frameCopy = JSON.parse(JSON.stringify(result.frame)) as typeof result.frame;
    const { candidates: _ignored, ...rest } = step;
    return { ...rest, kind: 'reframe', literal: result.frame, binding: { kind: 'frame', frame: frameCopy }, status: 'decided', say: sayFrameV1(result.frame) };
  }
  return step;
}

/** Applies decision 4's rules to every step. Steps that cannot be repeated, and kept engine programs, pass through. */
export function generalizeRecordedV1(steps: readonly RecordedStepV1[], contexts: RecordedStepContextsV1): RecordedStepV1[] {
  return steps.map((step) => {
    if (step.status === 'cannot-repeat' || step.from.producer === 'engine-layer-program') return step;
    const context = contexts.get(step.from.historyIndex);
    switch (step.kind) {
      case 'role-layer': return generalizeRoleLayer(step, context);
      case 'document': return generalizeDocument(step, context);
      case 'reframe':
      case 'crop':
      case 'canvas': return step;
    }
  });
}

/** The reference box of a placement on one photo, in pixels; null when the role is absent. */
export function referenceBoxV1(reference: RecordedReferenceV1, context: RecordedStepContextV1): RecordedPixelBoxV1 | null {
  if (reference === 'canvas') return { x: 0, y: 0, width: context.size.width, height: context.size.height };
  const role = context.roles.find((entry) => entry.role === reference.role);
  return role ? pixelBox(role.bbox, context.size) : null;
}
