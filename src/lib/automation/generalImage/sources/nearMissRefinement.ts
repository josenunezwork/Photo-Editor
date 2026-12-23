// Near-miss refinement after a paid removal (Big Bet 3, draft ADR docs/adr/0249-adr-draft-w7-nearmiss-a-near-miss-paid-removal-may-get-one.md).
//
// A paid regional removal that is clean everywhere except one small leftover (w15 watch: a soft lighter blur where the
// USB-C plug was, about 1.5% of the frame) used to end PARTIAL: the flow stops after reviewing a paid candidate. This
// module holds the pure pieces a refinement step needs, so the flow only has to call them:
//   locateNearMissResidual   the reviewer's localized finding(s) on the paid layer, intersected with the paid write zone,
//                            as a PaidRemovalZone the existing paid path can send unchanged (registerPaidRemovalZone).
//   planNearMissSecondPaidCall  the spend guard for ONE focused second paid call on that residual (3B).
//   composeNearMissResult    the paid composite with only the residual replaced (pixel lock outside the residual).
//   chooseNearMissResult     keep the refinement only when the witness says it is cleaner and nothing outside changed.
// The $0 local refinement (3A) uses the same residual, compose and choose steps with a local fill as the candidate.
import type { Doubt, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import type { PaidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import { measureRemovalDraftDefects, type RemovalDraftDefectKind } from './removalFloorTrigger';

/** Largest residual, as a share of the first paid write zone, that counts as a near-miss (Neon's 20% of the matte). */
export const NEAR_MISS_MAX_ZONE_SHARE = 0.2;
/** Largest residual as a share of the frame: twice the w15 watch plug blur (~1.5%); a bigger miss is not a near-miss. */
export const NEAR_MISS_MAX_FRAME_SHARE = 0.03;
/** A residual smaller than this is below what a second call can be judged on. */
export const NEAR_MISS_MIN_RESIDUAL_PX = 64;
/** Reviewer boxes are approximate: grow them this far (working px) before intersecting with the paid zone. */
export const NEAR_MISS_BOX_MARGIN_PX = 8;
/** The refinement must cut the residual's departure by this share and by at least NEAR_MISS_MIN_GAIN_LEVELS. */
export const NEAR_MISS_MIN_RELATIVE_GAIN = 0.25;
export const NEAR_MISS_MIN_GAIN_LEVELS = 1;
/** A fill whose spread is under this share of its ring's reads as flat (texture lost) to the witness. */
export const NEAR_MISS_FLAT_FILL_SPREAD_SHARE = 0.5;
const RING_INNER_PX = 2;
const RING_OUTER_PX = 10;
const NORM_GRID = 10_000;

/**
 * The paid Sources the flow admitted as a removal's one second try: the near-miss call, or the second draft after a
 * refused or losing first patch. The paid port lets such a Source take only the turn's near-miss slot
 * (`nearMissSlotFits`), so the slot can never pay for an empty-reply retry or another generative layer, and a marked
 * call can never take a slot shown for those.
 */
const nearMissSecondPaidSources = new WeakSet<object>();
export function markNearMissSecondPaidSource(source: object): void { nearMissSecondPaidSources.add(source); }
export function isNearMissSecondPaidSource(source: object): boolean { return nearMissSecondPaidSources.has(source); }

/**
 * 'auto' (default): one focused second paid call when a near-miss residual is under the size bounds above; 'off': never.
 * There is no 'always': a residual above the bounds is not a near-miss and never gets a second call.
 */
export type NearMissSecondPaidSetting = 'auto' | 'off';
export const DEFAULT_NEAR_MISS_SECOND_PAID: NearMissSecondPaidSetting = 'auto';

/** Reads the saved setting; anything but the literal 'off' is the default. */
export function resolveNearMissSecondPaidSetting(value: unknown): NearMissSecondPaidSetting {
  return value === 'off' ? 'off' : DEFAULT_NEAR_MISS_SECOND_PAID;
}

export type NearMissRefusal =
  | 'no-finding'
  | 'unlocalized'
  | 'not-a-near-miss'
  | 'outside-zone'
  | 'too-small'
  | 'too-large';

export interface NearMissResidual {
  /** The second call's zone: the first paid zone inside the grown finding boxes on the first call's crop, no halo or relight growth. */
  readonly zone: PaidRemovalZone;
  readonly pixels: number;
  /** Residual pixels over the first paid zone's pixels. */
  readonly zoneShare: number;
  readonly frameShare: number;
  readonly findingIds: readonly string[];
}

export interface NearMissResidualInput {
  readonly layerId: string;
  /** The reviewed verdict's doubts on the paid candidate. */
  readonly doubts: readonly Doubt[];
  /** The first paid call's admitted zone (paidRemovalZone(source)). */
  readonly paidZone: PaidRemovalZone;
}

/** Review findings a residual refinement can address: a visible (major) surface, seam or leftover on the paid layer. */
const NEAR_MISS_PRIMITIVES = new Set<Doubt['primitive']>(['surface', 'seam', 'edit-effect']);

function normBoxToFrame(box: NonNullable<Doubt['box']>, width: number, height: number, margin: number): PixelRect {
  const x0 = Math.max(0, Math.floor(box.left / NORM_GRID * width) - margin);
  const y0 = Math.max(0, Math.floor(box.top / NORM_GRID * height) - margin);
  const x1 = Math.min(width, Math.ceil(box.right / NORM_GRID * width) + margin);
  const y1 = Math.min(height, Math.ceil(box.bottom / NORM_GRID * height) + margin);
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

/**
 * The near-miss residual on a reviewed paid candidate, or why there is none. Every review finding on the layer must be a
 * localized major surface/seam/leftover finding (a protected-detail, composition or intent finding, a critical one, or a
 * finding without a box is not something a residual refinement can fix), and their boxes inside the paid zone must be
 * small (NEAR_MISS_MAX_ZONE_SHARE of the zone, NEAR_MISS_MAX_FRAME_SHARE of the frame).
 */
export function locateNearMissResidual(input: NearMissResidualInput): { residual: NearMissResidual } | { refusal: NearMissRefusal } {
  const { paidZone } = input;
  const { width: frameW, height: frameH } = paidZone.frameSize;
  const findings = input.doubts.filter(doubt => doubt.layerId === input.layerId && doubt.from === 'review');
  if (!findings.length) return { refusal: 'no-finding' };
  const minor = (doubt: Doubt) => doubt.severity === 'minor';
  const actionable = findings.filter(doubt => !minor(doubt));
  if (!actionable.length) return { refusal: 'no-finding' };
  if (actionable.some(doubt => doubt.actionable === false || doubt.severity === 'critical' || !NEAR_MISS_PRIMITIVES.has(doubt.primitive))) {
    return { refusal: 'not-a-near-miss' };
  }
  if (actionable.some(doubt => doubt.box === null)) return { refusal: 'unlocalized' };
  const { roi } = paidZone;
  const boxes = actionable.map(doubt => normBoxToFrame(doubt.box!, frameW, frameH, NEAR_MISS_BOX_MARGIN_PX));
  const inBox = (gx: number, gy: number) => boxes.some(b => gx >= b.x && gx < b.x + b.width && gy >= b.y && gy < b.y + b.height);
  let zonePixels = 0, pixels = 0;
  let minX = frameW, minY = frameH, maxX = -1, maxY = -1;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!paidZone.zone[y * roi.width + x]) continue;
    zonePixels++;
    const gx = roi.x + x, gy = roi.y + y;
    if (!inBox(gx, gy)) continue;
    pixels++;
    if (gx < minX) minX = gx;
    if (gx > maxX) maxX = gx;
    if (gy < minY) minY = gy;
    if (gy > maxY) maxY = gy;
  }
  if (pixels === 0) return { refusal: 'outside-zone' };
  if (pixels < NEAR_MISS_MIN_RESIDUAL_PX) return { refusal: 'too-small' };
  const zoneShare = pixels / Math.max(1, zonePixels), frameShare = pixels / (frameW * frameH);
  if (zoneShare > NEAR_MISS_MAX_ZONE_SHARE || frameShare > NEAR_MISS_MAX_FRAME_SHARE) return { refusal: 'too-large' };
  const bounds = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  // The second call keeps the first call's crop: the flow sends it as an `over` layer on the paid layer's own grounded
  // matte, which the runner admits only inside the zone's roi, and the provider sees the same context as the first call.
  // Only the mask and soft-zone core shrink to the residual.
  const crop = roi;
  const zone = new Uint8Array(crop.width * crop.height);
  const core = new Uint8Array(zone.length);
  const protect = paidZone.protect.slice();
  let coreCount = 0;
  for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
    const at = y * crop.width + x;
    if (!paidZone.zone[at] || !inBox(crop.x + x, crop.y + y)) continue;
    zone[at] = 255;
    if (paidZone.core[at]) { core[at] = 255; coreCount++; }
  }
  // A residual beside the removed object (its cast shadow, a relight band smudge) has no core pixel: the residual is
  // the thing to remove.
  if (coreCount === 0) core.set(zone);
  return {
    residual: Object.freeze({
      zone: Object.freeze({ roi: Object.freeze({ ...crop }), frameSize: paidZone.frameSize, core, zone, protect, bounds: Object.freeze(bounds), haloPx: 0 }),
      pixels, zoneShare, frameShare,
      findingIds: Object.freeze(actionable.map(doubt => doubt.findingId ?? doubt.note)),
    }),
  };
}

export type NearMissCallRefusal =
  | 'setting-off'
  | 'first-call-not-accepted'
  | 'already-refined'
  | 'local-refinement-cleared'
  | 'no-capacity'
  | NearMissRefusal;

export interface NearMissSecondPaidInput {
  readonly setting: NearMissSecondPaidSetting;
  /** The first paid candidate passed its hard checks and was reviewed. */
  readonly firstCallAccepted: boolean;
  /** This layer already made its near-miss call (at most one per removal layer per task). */
  readonly alreadyRefined: boolean;
  /** The $0 local refinement (3A) already cleared the residual: no money is spent on what is solved. */
  readonly localRefinementCleared: boolean;
  /**
   * The task's own spend gate for one more image call (input.hasImageServiceCapacity in the flow). The per-task ceiling
   * and the per-call reservation are unchanged: this call reserves like any other, and is refused when it cannot.
   */
  readonly hasImageServiceCapacity: boolean;
  readonly residual: { residual: NearMissResidual } | { refusal: NearMissRefusal };
}

/** Whether ONE focused second paid call on the residual may be dispatched (3B). Every guard here is a spend guard. */
export function planNearMissSecondPaidCall(input: NearMissSecondPaidInput):
  Readonly<{ dispatch: true; residual: NearMissResidual }> | Readonly<{ dispatch: false; reason: NearMissCallRefusal }> {
  const refuse = (reason: NearMissCallRefusal) => Object.freeze({ dispatch: false as const, reason });
  if (input.setting === 'off') return refuse('setting-off');
  if (!input.firstCallAccepted) return refuse('first-call-not-accepted');
  if (input.alreadyRefined) return refuse('already-refined');
  if (input.localRefinementCleared) return refuse('local-refinement-cleared');
  if ('refusal' in input.residual) return refuse(input.residual.refusal);
  if (!input.hasImageServiceCapacity) return refuse('no-capacity');
  return Object.freeze({ dispatch: true as const, residual: input.residual.residual });
}

/**
 * The paid composite with only the residual zone taken from `refined` (both on the working frame). Every pixel outside
 * the residual zone is the base's, byte for byte.
 */
export function composeNearMissResult(base: Raster, refined: Raster, zone: PaidRemovalZone): Raster {
  if (base.width !== refined.width || base.height !== refined.height
    || base.width !== zone.frameSize.width || base.height !== zone.frameSize.height) {
    throw new RangeError('Near-miss rasters and zone must share the working frame.');
  }
  const data = Uint8Array.from(base.data);
  const { roi } = zone;
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (!zone.zone[y * roi.width + x]) continue;
    const at = ((roi.y + y) * base.width + roi.x + x) * 4;
    data.set(refined.data.subarray(at, at + 4), at);
  }
  return { width: base.width, height: base.height, data };
}

/** Pixels outside the residual zone where `refined` differs from `base`. */
export function countNearMissOutsideChanges(base: Raster, refined: Raster, zone: PaidRemovalZone): number {
  const { roi } = zone;
  let changed = 0;
  for (let i = 0, p = 0; i < base.data.length; i += 4, p++) {
    if (base.data[i] === refined.data[i] && base.data[i + 1] === refined.data[i + 1] && base.data[i + 2] === refined.data[i + 2]
      && base.data[i + 3] === refined.data[i + 3]) continue;
    const x = p % base.width - roi.x, y = Math.floor(p / base.width) - roi.y;
    if (x >= 0 && y >= 0 && x < roi.width && y < roi.height && zone.zone[y * roi.width + x]) continue;
    changed++;
  }
  return changed;
}

const luma = (data: Uint8Array, at: number) => 0.299 * data[at]! + 0.587 * data[at + 1]! + 0.114 * data[at + 2]!;

function median(values: number[]): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

/**
 * How far the residual zone departs from the ring just outside it (2-10 px), in luma levels: the mean absolute departure
 * from the ring's median beyond the ring's own spread (or the median step when larger), plus the texture the fill lost
 * (the larger of the ring's 3x3 high-pass MAD and its coarse spread above the fill's).
 * A soft lighter blur scores on both terms; a leftover object over part of the residual scores on the first.
 */
export function measureNearMissResidualDeparture(raster: Raster, zone: PaidRemovalZone): number {
  const { width, height } = raster;
  const { roi } = zone;
  const x0 = Math.max(0, roi.x - RING_OUTER_PX), y0 = Math.max(0, roi.y - RING_OUTER_PX);
  const x1 = Math.min(width, roi.x + roi.width + RING_OUTER_PX), y1 = Math.min(height, roi.y + roi.height + RING_OUTER_PX);
  const w = x1 - x0, h = y1 - y0;
  const inZone = new Uint8Array(w * h);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (zone.zone[y * roi.width + x]) inZone[(roi.y + y - y0) * w + roi.x + x - x0] = 1;
  }
  // Chebyshev distance to the zone by repeated 3x3 dilation, enough for the ring's outer radius.
  const dist = new Uint8Array(w * h).fill(255);
  let frontier = inZone.slice();
  for (let i = 0; i < inZone.length; i++) if (inZone[i]) dist[i] = 0;
  for (let step = 1; step <= RING_OUTER_PX; step++) {
    const next = frontier.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (frontier[y * w + x]) continue;
      let hit = false;
      for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && frontier[yy * w + xx]) { hit = true; break; }
      }
      if (hit) { next[y * w + x] = 1; dist[y * w + x] = step; }
    }
    frontier = next;
  }
  const inside: number[] = [], ring: number[] = [], hpInside: number[] = [], hpRing: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = dist[y * w + x]!;
    const isInside = d === 0, isRing = d >= RING_INNER_PX && d <= RING_OUTER_PX;
    if (!isInside && !isRing) continue;
    const gx = x0 + x, gy = y0 + y;
    const l = luma(raster.data, (gy * width + gx) * 4);
    (isInside ? inside : ring).push(l);
    if (gx < 1 || gy < 1 || gx >= width - 1 || gy >= height - 1) continue;
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += luma(raster.data, ((gy + dy) * width + gx + dx) * 4);
    (isInside ? hpInside : hpRing).push(l - sum / 9);
  }
  if (!inside.length || !ring.length) return 0;
  const mad = (values: number[]) => {
    const m = median(values.slice());
    return 1.4826 * median(values.map(v => Math.abs(v - m)));
  };
  // The median step, or the mean absolute departure from the ring's median when larger: a leftover that covers only part
  // of the residual (finding boxes are grown, so it is often under half) moves the mean but not the median.
  // A departure is counted only beyond the ring's own spread (mean absolute deviation about its median), so the true
  // surface of a striped or busy ring scores near 0 rather than its own texture amplitude.
  const ringMedian = median(ring.slice());
  const spread = (values: number[], centre: number) => values.reduce((sum, v) => sum + Math.abs(v - centre), 0) / values.length;
  const ringSpread = spread(ring, ringMedian);
  const meanDeparture = inside.reduce((sum, v) => sum + Math.max(0, Math.abs(v - ringMedian) - ringSpread), 0) / inside.length;
  const tone = Math.max(Math.abs(median(inside) - ringMedian), meanDeparture);
  // Texture the fill lost: fine texture (3x3 high-pass MAD), or the coarse spread of the ring's surface (a flat grey
  // fill over stripes keeps the tone but loses all of the spread). Review round 2: a flat fill must not score cleaner
  // than the true surface; the flow skips its flatter-fill check for the near-miss pass, so this term carries it.
  const fineLoss = hpInside.length && hpRing.length ? Math.max(0, mad(hpRing) - mad(hpInside)) : 0;
  // Counted only for a fill carrying under half the ring's spread: a ring that mixes two surfaces (the paid fill and
  // the photo around it) has more spread than either, and a true fill of one of them must not pay for that.
  const insideSpread = spread(inside, median(inside.slice()));
  const coarseLoss = insideSpread < NEAR_MISS_FLAT_FILL_SPREAD_SHARE * ringSpread ? ringSpread - insideSpread : 0;
  return tone + Math.max(fineLoss, coarseLoss);
}

export interface NearMissChoiceInput {
  /** The original photo (the witness's before). */
  readonly before: Raster;
  /** The reviewed paid composite. */
  readonly base: Raster;
  /** The candidate refinement on the full frame (composeNearMissResult output). */
  readonly refined: Raster;
  /** The removal layer's verification matte, as the flow measures the witness on it. */
  readonly matte: ResolvedMatte;
  readonly core?: Uint8Array;
  readonly residual: PaidRemovalZone;
}

export interface NearMissChoice {
  readonly keep: 'refined' | 'base';
  readonly reason: 'outside-changed' | 'new-witness-defect' | 'no-measurable-gain' | 'cleaner';
  readonly baseDeparture: number;
  readonly refinedDeparture: number;
  readonly baseKinds: readonly RemovalDraftDefectKind[];
  readonly refinedKinds: readonly RemovalDraftDefectKind[];
  readonly outsideChanged: number;
}

/**
 * Keeps the refinement only when nothing outside the residual changed, the removal witness on the whole layer matte
 * names no defect kind the base did not have, and the residual's departure from its ring fell by
 * NEAR_MISS_MIN_RELATIVE_GAIN and NEAR_MISS_MIN_GAIN_LEVELS. Otherwise the reviewed paid composite stands.
 */
export function chooseNearMissResult(input: NearMissChoiceInput): NearMissChoice {
  const { before, base, refined, matte, core, residual } = input;
  const outsideChanged = countNearMissOutsideChanges(base, refined, residual);
  const witness = (draft: Raster) => measureRemovalDraftDefects({ before, draft, matte, ...(core ? { core } : {}) });
  const baseKinds = witness(base).kinds;
  const refinedKinds = outsideChanged ? baseKinds : witness(refined).kinds;
  const baseDeparture = measureNearMissResidualDeparture(base, residual);
  const refinedDeparture = measureNearMissResidualDeparture(refined, residual);
  const choice = (keep: NearMissChoice['keep'], reason: NearMissChoice['reason']): NearMissChoice => Object.freeze({
    keep, reason, baseDeparture, refinedDeparture, baseKinds, refinedKinds, outsideChanged,
  });
  if (outsideChanged > 0) return choice('base', 'outside-changed');
  if (refinedKinds.some(kind => !baseKinds.includes(kind))) return choice('base', 'new-witness-defect');
  const gain = baseDeparture - refinedDeparture;
  if (gain < NEAR_MISS_MIN_GAIN_LEVELS || gain < NEAR_MISS_MIN_RELATIVE_GAIN * baseDeparture) return choice('base', 'no-measurable-gain');
  return choice('refined', 'cleaner');
}
