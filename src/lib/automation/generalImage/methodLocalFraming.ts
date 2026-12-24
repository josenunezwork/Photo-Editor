import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { placeLayoutOnGroundline, planLayout, type LayoutTransform } from '@/lib/marketplace/layout';
import { dilate } from '@/lib/marketplace/morphology';
import { measureSourceEdgeContacts } from '@/lib/marketplace/qualification';
import { resampleAxisWeights } from '@/lib/marketplace/resample';
import type { Rect, Size } from '@/lib/marketplace/types';
import { placeProductBesideShadow } from './methodLocalCastShadow';
import { KEEP_SIZE_MIN_FILL } from './methodRecipeTypes';

export { KEEP_SIZE_MIN_FILL };

/** Retain the look's aspect ratio on a canvas no larger than the source in either dimension. */
export function smallerLocalMethodCanvas(target: Size, source: Size): Size | null {
  if (![target.width, target.height, source.width, source.height].every(edge => Number.isSafeInteger(edge) && edge > 0)) return null;
  if (source.width >= target.width && source.height >= target.height) return null;
  const scaleX = source.width / target.width;
  const scaleY = source.height / target.height;
  const width = scaleX <= scaleY ? source.width : Math.floor(target.width * scaleY);
  const height = scaleY <= scaleX ? source.height : Math.floor(target.height * scaleX);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** Fit the product on its limiting axis; reduce the frame before enlarging source pixels. */
export function askSetFrameLayout(width: number, height: number, fill: AskSetBackgroundFillIntent, alpha: Uint8Array) {
  const targetFill = 1 - 2 * fill.margin;
  const side = Math.min(width, height);
  const targetSize = fill.frameShape === 'square' ? { width: side, height: side } : { width, height };
  const box = fill.frameToShorterSide ? wholeProductBounds(alpha, { width, height }) : null;
  if (box) {
    const scale = targetFill * Math.min(targetSize.width / box.width, targetSize.height / box.height);
    if (scale > 1) {
      targetSize.width = Math.max(1, Math.floor(targetSize.width / scale));
      targetSize.height = Math.max(1, Math.floor(targetSize.height / scale));
    }
  }
  return { targetSize, targetFill };
}

export function askSetBackgroundRgb(
  fill: AskSetBackgroundFillIntent,
  width: number,
  height: number,
  rgba: Uint8Array,
  sweep: StudioSweepField | null,
): readonly [number, number, number] {
  if (!fill.preserveBackground) return fill.rgb;
  const border = cutoutBorderStatistics({ width, height, data: rgba });
  if (border) return [Math.round(border.mean[0]!), Math.round(border.mean[1]!), Math.round(border.mean[2]!)];
  if (sweep) return sweep.borderRgb;
  throw new Error(SET_FRAMING_COPY.plainBackgroundRequired);
}

/** A partial source product must stay in place rather than acquire an invented missing edge. */
export function askSetCanFrame(fill: AskSetBackgroundFillIntent, hasFace: boolean, borderContact: number): boolean {
  const safe = !hasFace && borderContact <= 0.025;
  if ((fill.preserveBackground || fill.frameToShorterSide || fill.frameShape) && !safe) throw new Error(SET_FRAMING_COPY.incompleteSubject);
  return fill.frameSubject && safe;
}

export const METHOD_CLIPPED_CONTACT = 0.025;

interface ClippedEdges {
  readonly left: boolean;
  readonly right: boolean;
  readonly top: boolean;
  readonly bottom: boolean;
}

export function localMethodClippedEdges(mask: Uint8Array, source: Size): ClippedEdges {
  const contact = measureSourceEdgeContacts(mask, source);
  return {
    left: contact.left > METHOD_CLIPPED_CONTACT, right: contact.right > METHOD_CLIPPED_CONTACT,
    top: contact.top > METHOD_CLIPPED_CONTACT, bottom: contact.bottom > METHOD_CLIPPED_CONTACT,
  };
}

export interface LocalMethodFramingOptions {
  readonly reservedMark?: Rect | null;
  readonly maxEnlargement?: number;
  readonly whenTooSmall?: 'needs-check' | 'keep-size';
  /** Original subject bounds on the source grid, used by `measureLocalMethodPlacement` without reading `transform`. */
  readonly sourceBox?: Rect;
  /** The product without a long shadow beside it (`productBesideCastShadow`): it is centred and sized, and `box` stays in the frame. */
  readonly productBox?: Rect;
  /** Preserve horizontal centring when vertical clearance retains enough product scale. */
  readonly preferVerticalClearance?: boolean;
  readonly baseline?: { readonly fraction: number; readonly contactY: number };
  /** The runner has proved the full band clear on the native and displayed grids. */
  readonly useFullBand?: boolean;
}

export type BaselineEvidence =
  | { readonly status: 'aligned' | 'clamped'; readonly requested: number; readonly actual: number; readonly sourceContactY: number }
  | { readonly status: 'unavailable'; readonly requested: number; readonly reason: 'source-clip' | 'contact-uncertain' | 'mark-clearance'; readonly sourceContactY: number | null };

export function validBaselineFraction(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && value <= 1;
}

/** Find the lowest level band supported across the admitted product's opaque bottom contour. */
export function measureProductContactY(matte: Uint8Array, source: Size, box: Rect): number | null {
  const left = Math.ceil(box.x), right = Math.floor(box.x + box.width);
  const bottom = Math.floor(box.y + box.height);
  const height = bottom - Math.ceil(box.y);
  const support = new Uint32Array(height);
  const firstX = new Int32Array(height).fill(right), lastX = new Int32Array(height).fill(left);
  let opaqueLeft = right, opaqueRight = left, lowest = height;
  for (let x = left; x < right; x++) {
    for (let row = 0; row < height; row++) {
      if (matte[(bottom - row - 1) * source.width + x]! < 192) continue;
      support[row]!++;
      if (x < firstX[row]!) firstX[row] = x;
      lastX[row] = x;
      opaqueLeft = Math.min(opaqueLeft, x);
      opaqueRight = x;
      lowest = Math.min(lowest, row);
      break;
    }
  }
  if (lowest === height) return null;
  // Soft shadow pixels can extend the full preservation bounds past the opaque search band.
  const depth = lowest + Math.ceil((height - lowest) / 4);
  // A narrow cable or stand tip can set the full bounds but cannot supply the contact on its own.
  const width = opaqueRight - opaqueLeft + 1;
  const minimumSupport = Math.max(2, Math.ceil(width * 0.15));
  const minimumFeet = Math.max(4, Math.ceil(width * 0.06));
  const tolerance = Math.max(1, Math.round((height - lowest) * 0.01));
  let count = 0, weightedDepth = 0;
  for (let row = lowest; row < depth; row++) {
    const added = support[row]!;
    count += added;
    weightedDepth += row * added;
    if (row - tolerance >= lowest) {
      const dropped = support[row - tolerance]!;
      count -= dropped;
      weightedDepth -= (row - tolerance) * dropped;
    }
    if (count >= minimumSupport) return bottom - weightedDepth / count;
    if (count >= minimumFeet) {
      let first = right, last = left;
      for (let i = Math.max(lowest, row - tolerance + 1); i <= row; i++) {
        first = Math.min(first, firstX[i]!);
        last = Math.max(last, lastX[i]!);
      }
      // Narrow, separated feet can agree on a plane even when none is wide enough by itself.
      if (last - first >= width / 2) return bottom - weightedDepth / count;
    }
  }
  return null;
}

interface LogoFootprint {
  readonly box: Rect;
  readonly rgba: Uint8Array;
}

function markClearanceGap(canvas: Size): number {
  return Math.max(4, Math.round(Math.min(canvas.width, canvas.height) * 0.012));
}

export function markClearanceZone(mark: Rect, canvas: Size) {
  const gap = markClearanceGap(canvas);
  return {
    left: Math.max(0, mark.x - gap),
    top: Math.max(0, mark.y - gap),
    right: Math.min(canvas.width, mark.x + mark.width + gap),
    bottom: Math.min(canvas.height, mark.y + mark.height + gap),
  };
}

export interface LocalMethodLogoClearance {
  readonly testedPixels: number;
  readonly intersectingPixels: number;
}

/** Use only painted logo pixels as seeds, including partially covered edges. */
export function measureLocalMethodLogoClearance(logo: LogoFootprint, canvas: Size,
  occupied: (x: number, y: number) => boolean): LocalMethodLogoClearance {
  const { left, top, right, bottom } = markClearanceZone(logo.box, canvas);
  const width = right - left, height = bottom - top;
  const ink = new Uint8Array(width * height);
  const offset = (logo.box.y - top) * width + logo.box.x - left;
  for (let y = 0; y < logo.box.height; y++) for (let x = 0; x < logo.box.width; x++) {
    if (logo.rgba[(y * logo.box.width + x) * 4 + 3]) ink[offset + y * width + x] = 1;
  }
  const footprint = dilate(ink, width, height, markClearanceGap(canvas));
  let testedPixels = 0, intersectingPixels = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!footprint[y * width + x]) continue;
    testedPixels++;
    if (occupied(left + x, top + y)) intersectingPixels++;
  }
  return { testedPixels, intersectingPixels };
}

function logoProjectionSpans(length: number, sourceLength: number, scale: number, translate: number) {
  const { start, count } = resampleAxisWeights(length, sourceLength, scale, translate);
  for (let d = 0; d < length; d++) {
    if (!count[d]) {
      const centre = (d + 0.5 - translate) / scale;
      // Layer bounds and source taps round separately in the compositor. Keep the adjacent frame-edge tap.
      if (centre < -1 || centre >= sourceLength + 1) continue;
      start[d] = centre < 0 ? 0 : sourceLength - 1;
      count[d] = 1;
      continue;
    }
    const first = Math.max(0, start[d]! - 1);
    const end = Math.min(sourceLength, start[d]! + count[d]! + 1);
    start[d] = first;
    count[d] = end - first;
  }
  return { start, count };
}

/** A single nonzero source sample is enough to occupy an output pixel, even when averaging would round it away. */
export function measureProjectedLogoClearance(logo: LogoFootprint, source: Size, matte: Uint8Array,
  transform: LayoutTransform, sourceForeground?: (index: number) => boolean): LocalMethodLogoClearance {
  const { canvas, scale, translateX, translateY } = transform;
  const { left, top, right, bottom } = markClearanceZone(logo.box, canvas);
  const xs = logoProjectionSpans(right - left, source.width, scale, translateX - left);
  const ys = logoProjectionSpans(bottom - top, source.height, scale, translateY - top);
  return measureLocalMethodLogoClearance(logo, canvas, (x, y) => {
    const dx = x - left, dy = y - top;
    if (!xs.count[dx] || !ys.count[dy]) return false;
    const x0 = xs.start[dx]!, x1 = x0 + xs.count[dx]!;
    const y0 = ys.start[dy]!, y1 = y0 + ys.count[dy]!;
    for (let sy = y0; sy < y1; sy++) for (let sx = x0; sx < x1; sx++) {
      const i = sy * source.width + sx;
      if (matte[i] || sourceForeground?.(i)) return true;
    }
    return false;
  });
}

export function overlapsMarkClearance(
  placedBox: LayoutTransform['placedBox'],
  mark: Rect,
  canvas: Size,
): boolean {
  const zone = markClearanceZone(mark, canvas);
  return placedBox.left < zone.right - 1e-6 && placedBox.right > zone.left + 1e-6
    && placedBox.top < zone.bottom - 1e-6 && placedBox.bottom > zone.top + 1e-6;
}

export function alignApprovedBaseline(
  original: LayoutTransform, requested: number, contactY: number | null, margin: number, mark?: Rect | null, clipped = false,
): { readonly transform: LayoutTransform; readonly evidence: BaselineEvidence } {
  const { canvas, placedBox, scale, translateY } = original;
  const unavailable = (reason: Extract<BaselineEvidence, { status: 'unavailable' }>['reason']) => ({
    transform: original, evidence: { status: 'unavailable' as const, requested, reason, sourceContactY: contactY },
  });
  const existingMarkOverlap = mark && overlapsMarkClearance(placedBox, mark, canvas);
  if (clipped || contactY === null) return unavailable(existingMarkOverlap ? 'mark-clearance' : clipped ? 'source-clip' : 'contact-uncertain');

  const contact = scale * contactY + translateY;
  const desired = requested * canvas.height - contact;
  const lo = canvas.height * margin - placedBox.top;
  const hi = canvas.height * (1 - margin) - placedBox.bottom;
  const clamp = (low: number, high: number) => Math.min(high, Math.max(low, desired));
  if (lo > hi + 1e-6) return unavailable('contact-uncertain');
  let offset = clamp(lo, hi);
  if (mark) {
    const zone = markClearanceZone(mark, canvas);
    if (placedBox.left < zone.right - 1e-6 && placedBox.right > zone.left + 1e-6) {
      const above = Math.min(hi, zone.top - placedBox.bottom);
      const below = Math.max(lo, zone.bottom - placedBox.top);
      const before = lo <= above + 1e-6 ? clamp(lo, above) : null;
      const after = below <= hi + 1e-6 ? clamp(below, hi) : null;
      if (before === null && after === null) return unavailable('mark-clearance');
      offset = before !== null && (after === null || Math.abs(before - desired) <= Math.abs(after - desired)) ? before : after!;
    }
  }
  const actualY = contact + (Math.abs(offset) <= 1e-6 ? 0 : offset);
  return {
    transform: actualY === contact ? original : placeLayoutOnGroundline(original, contactY, actualY),
    evidence: { status: Math.abs(actualY - requested * canvas.height) <= 1e-6 ? 'aligned' : 'clamped',
      requested, actual: actualY / canvas.height, sourceContactY: contactY },
  };
}

function fullMarginBand(canvas: Size, margin: number, clipped?: ClippedEdges): Rect {
  if (!clipped) {
    return { x: canvas.width * margin, y: canvas.height * margin, width: canvas.width * (1 - 2 * margin), height: canvas.height * (1 - 2 * margin) };
  }
  const x0 = clipped.left ? 0 : canvas.width * margin;
  const x1 = clipped.right ? canvas.width : canvas.width * (1 - margin);
  const y0 = clipped.top ? 0 : canvas.height * margin;
  const y1 = clipped.bottom ? canvas.height : canvas.height * (1 - margin);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function placeSubjectInBand(
  box: Rect,
  canvas: Size,
  band: Rect,
  clipped: ClippedEdges | undefined,
  maxEnlargement: number,
  keepSize: boolean,
  forceNative = false,
): { readonly transform: LayoutTransform; readonly band: Rect; readonly clampedToNative: boolean } | null {
  if (band.width <= 1 || band.height <= 1) return null;
  const idealScale = Math.min(band.width / box.width, band.height / box.height);
  const clampedToNative = keepSize && (idealScale > maxEnlargement + 1e-6 || (forceNative && idealScale > 1 + 1e-6));
  const scale = clampedToNative ? 1 : idealScale;
  const width = box.width * scale, height = box.height * scale;
  if (width > band.width + 1e-5 || height > band.height + 1e-5) return null;
  if (!clipped) {
    const left = band.x + (band.width - width) / 2, top = band.y + (band.height - height) / 2;
    return {
      band,
      clampedToNative,
      transform: { scale, translateX: left - box.x * scale, translateY: top - box.y * scale, canvas, mode: 'centre',
        placedBox: { left, top, right: left + width, bottom: top + height } },
    };
  }
  const { left, right, top, bottom } = clipped;
  const xEdges = Number(left) + Number(right), yEdges = Number(top) + Number(bottom);
  if ((!xEdges && !yEdges) || xEdges + yEdges > 2) return null;
  // Opposite cuts can both stay flush only when the same scale fits the other axis without further cropping.
  if ((xEdges === 2 && Math.abs(width - band.width) > 1e-6) || (yEdges === 2 && Math.abs(height - band.height) > 1e-6)) return null;
  const x = left ? band.x : right ? band.x + band.width - width : band.x + (band.width - width) / 2;
  const y = top ? band.y : bottom ? band.y + band.height - height : band.y + (band.height - height) / 2;
  return {
    band,
    clampedToNative,
    transform: { scale, translateX: x - box.x * scale, translateY: y - box.y * scale, canvas, mode: 'centre',
      placedBox: { left: x, top: y, right: right ? band.x + band.width : x + width, bottom: bottom ? band.y + band.height : y + height } },
  };
}

function selectSubjectBand(box: Rect, source: Size, canvas: Size, margin: number, clipped?: ClippedEdges, options?: LocalMethodFramingOptions) {
  const maxEnlargement = options?.maxEnlargement ?? 1;
  const keepSize = options?.whenTooSmall === 'keep-size';
  const fullBand = fullMarginBand(canvas, margin, clipped);
  const full = !clipped && !options?.reservedMark && (!keepSize || (1 - 2 * margin) * Math.min(canvas.width / box.width, canvas.height / box.height) <= maxEnlargement + 1e-6)
    ? { transform: planLayout(box, source, { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: 1 - 2 * margin }, exportCanvas: canvas }), band: fullBand, clampedToNative: false }
    : placeSubjectInBand(box, canvas, fullBand, clipped, maxEnlargement, keepSize);
  if (!full || !options?.reservedMark || options.useFullBand) return full;
  const mark = options.reservedMark;
  if (!overlapsMarkClearance(full.transform.placedBox, mark, canvas)) return full;

  const zone = markClearanceZone(mark, canvas);
  const isBottom = mark.y + mark.height / 2 >= canvas.height / 2;
  const isRight = mark.x + mark.width / 2 >= canvas.width / 2;
  let vPlaced: NonNullable<ReturnType<typeof placeSubjectInBand>> | null = null;
  let hPlaced: NonNullable<ReturnType<typeof placeSubjectInBand>> | null = null;
  if (isBottom ? !clipped?.bottom : !clipped?.top) {
    const vBand: Rect = isBottom
      ? { x: fullBand.x, y: fullBand.y, width: fullBand.width, height: zone.top - fullBand.y }
      : { x: fullBand.x, y: zone.bottom, width: fullBand.width, height: fullBand.y + fullBand.height - zone.bottom };
    const placed = placeSubjectInBand(box, canvas, vBand, clipped, maxEnlargement, keepSize, full.clampedToNative);
    if (placed && placed.transform.scale >= full.transform.scale * 0.75 && !overlapsMarkClearance(placed.transform.placedBox, mark, canvas)) {
      vPlaced = placed;
    }
  }
  if (isRight ? !clipped?.right : !clipped?.left) {
    const hBand: Rect = isRight
      ? { x: fullBand.x, y: fullBand.y, width: zone.left - fullBand.x, height: fullBand.height }
      : { x: zone.right, y: fullBand.y, width: fullBand.x + fullBand.width - zone.right, height: fullBand.height };
    const placed = placeSubjectInBand(box, canvas, hBand, clipped, maxEnlargement, keepSize, full.clampedToNative);
    if (placed && placed.transform.scale >= full.transform.scale * 0.75 && !overlapsMarkClearance(placed.transform.placedBox, mark, canvas)) {
      hPlaced = placed;
    }
  }
  // When centring is preferred, trade at most 10% of the larger horizontal clearance scale for it.
  if (vPlaced && hPlaced) {
    if (options?.preferVerticalClearance) {
      return vPlaced.transform.scale >= hPlaced.transform.scale * 0.90 ? vPlaced : hPlaced;
    }
    const candidates = [vPlaced, hPlaced];
    candidates.sort((a, b) => (b.transform.scale - a.transform.scale) || (b.band.width * b.band.height - a.band.width * a.band.height));
    return candidates[0]!;
  }
  return vPlaced ?? hPlaced ?? full;
}

function chooseSubjectBand(box: Rect, source: Size, canvas: Size, margin: number, clipped?: ClippedEdges, options?: LocalMethodFramingOptions) {
  const kept = selectSubjectBand(box, source, canvas, margin, clipped, options);
  if (!kept || options?.whenTooSmall !== 'keep-size') return kept;
  // A clearance band can fit a larger product within the cap even when the full band triggers native size.
  const plain = selectSubjectBand(box, source, canvas, margin, clipped, { ...options, whenTooSmall: 'needs-check' });
  const maxEnlargement = options.maxEnlargement ?? 1;
  return plain && plain.transform.scale <= maxEnlargement + 1e-6 && plain.transform.scale > kept.transform.scale + 1e-6
    ? plain : kept;
}

export function planLocalMethodLayout(box: Rect, source: Size, canvas: Size, margin: number, clipped?: ClippedEdges, options?: LocalMethodFramingOptions): LayoutTransform | null {
  const base = chooseSubjectBand(box, source, canvas, margin, clipped, options)?.transform ?? null;
  // A ground line or a flush edge already says where the outline goes, and a full band is proved clear of the mark only as it is.
  if (!base || !options?.productBox || clipped || options.baseline || options.useFullBand) return base;
  const beside = placeProductBesideShadow(base, box, options.productBox, margin);
  return options.reservedMark && overlapsMarkClearance(beside.placedBox, options.reservedMark, canvas) ? base : beside;
}

export function isLocalMethodMarginAdjusted(box: Rect, source: Size, canvas: Size, margin: number, clipped?: ClippedEdges, options?: LocalMethodFramingOptions): boolean {
  return chooseSubjectBand(box, source, canvas, margin, clipped, options)?.clampedToNative === true;
}

/**
 * Under `whenTooSmall: 'keep-size'`, a photo kept at its native size is Ready only when the product's longer side
 * reaches at least `minFill` (default `KEEP_SIZE_MIN_FILL = 0.5`) of the space the look's margin leaves for it.
 */
export function keepSizeMeetsMinimumFill(
  box: Rect,
  canvas: Size,
  margin: number,
  clipped?: ClippedEdges,
  minFill = KEEP_SIZE_MIN_FILL,
): boolean {
  const band = fullMarginBand(canvas, margin, clipped);
  if (band.width <= 0 || band.height <= 0) return false;
  const fill = Math.max(box.width / band.width, box.height / band.height);
  return fill >= minFill - 1e-6;
}

function axisPositionError(start: number, end: number, flushStart: boolean, flushEnd: boolean): number {
  if (!flushStart && !flushEnd) return Math.abs(start - end) / 2;
  return Math.max(flushStart ? Math.abs(start) : 0, flushEnd ? Math.abs(end) : 0);
}

/** Least contrast (0..255) an outline pixel is counted with, so a white product on white still has visible ink. */
export const VISIBLE_INK_FLOOR = 8;
/** Most visible ink, as a share of the outline's area, that may sit alone beyond a gap without counting as product. */
const STRAY_INK_SHARE = 0.0001;

/** The framed outline in its source, as the runner's raster candidate carries it. */
interface FramedOutline {
  readonly source: Size & { readonly rgba: Uint8Array };
  readonly mask: Uint8Array;
  readonly transform: { readonly scale: number };
}

/**
 * How far (source px) the outline reaches past the last visible part of the product on each side: the empty gap and the
 * near-invisible pieces beyond it. Zero when the outermost piece is joined to the rest in projection, so thin straps and
 * aerials are never trimmed.
 */
function strayOutlineReach({ source, mask }: FramedOutline) {
  const { width, height, rgba } = source;
  const backdrop = mask.length === width * height ? cutoutBorderStatistics({ width, height, data: rgba }) : null;
  if (!backdrop) return null;
  const columns = new Float64Array(width), rows = new Float64Array(height);
  let area = 0;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    if (mask[i]! < 31) continue;
    const p = i * 4, cover = mask[i]! / 255;
    const ink = cover * Math.max(VISIBLE_INK_FLOOR, Math.abs(rgba[p]! - backdrop.mean[0]!), Math.abs(rgba[p + 1]! - backdrop.mean[1]!),
      Math.abs(rgba[p + 2]! - backdrop.mean[2]!)) / 255;
    area += cover; columns[x] = columns[x]! + ink; rows[y] = rows[y]! + ink;
  }
  const limit = area * STRAY_INK_SHARE;
  const reach = (line: Float64Array, from: number, step: 1 | -1): number => {
    let at = from;
    while (at >= 0 && at < line.length && !line[at]) at += step;
    const start = at;
    let trimmed = 0, ink = 0;
    for (; at >= 0 && at < line.length; at += step) {
      if (line[at]) { ink += line[at]!; if (ink > limit) return trimmed; continue; }
      while (at + step >= 0 && at + step < line.length && !line[at + step]) at += step;
      trimmed = Math.abs(at + step - start);
    }
    return 0;
  };
  return { left: reach(columns, 0, 1), right: reach(columns, width - 1, -1), top: reach(rows, 0, 1), bottom: reach(rows, height - 1, -1) };
}

/**
 * Check the rendered gutters against the method's margins and flush edges without trusting its transform. Given the
 * framed outline, the visible product is held to the same gutters: specks that widened the framing box also widened
 * `bounds`, so the outline alone cannot show that the product landed off centre.
 */
export function measureLocalMethodPlacement(bounds: Rect, canvas: Size & Partial<FramedOutline>, margin: number, clipped?: ClippedEdges, options?: LocalMethodFramingOptions) {
  const outline = measureOutlinePlacement(bounds, canvas, margin, clipped, options);
  const { source, mask, transform } = canvas;
  const stray = !clipped && source && mask && transform ? strayOutlineReach({ source, mask, transform }) : null;
  if (!stray || !transform || !(stray.left || stray.right || stray.top || stray.bottom)) return outline;
  const visible = measureOutlinePlacement({
    x: bounds.x + stray.left * transform.scale, y: bounds.y + stray.top * transform.scale,
    width: bounds.width - (stray.left + stray.right) * transform.scale, height: bounds.height - (stray.top + stray.bottom) * transform.scale,
  }, canvas, margin, clipped, options);
  return { positionError: Math.max(outline.positionError, visible.positionError), fillError: Math.max(outline.fillError, visible.fillError) };
}

function measureOutlinePlacement(bounds: Rect, canvas: Size, margin: number, clipped?: ClippedEdges, options?: LocalMethodFramingOptions) {
  const width = bounds.width / canvas.width, height = bounds.height / canvas.height;
  if (!options?.baseline && !options?.productBox && !options?.reservedMark && options?.whenTooSmall !== 'keep-size') {
    if (!clipped) return {
      positionError: Math.max(Math.abs((bounds.x + bounds.width / 2) / canvas.width - 0.5), Math.abs((bounds.y + bounds.height / 2) / canvas.height - 0.5)),
      fillError: Math.abs(Math.max(width, height) - (1 - 2 * margin)),
    };
    const left = bounds.x / canvas.width, right = (canvas.width - bounds.x - bounds.width) / canvas.width;
    const top = bounds.y / canvas.height, bottom = (canvas.height - bounds.y - bounds.height) / canvas.height;
    const maxWidth = 1 - (2 - Number(clipped.left) - Number(clipped.right)) * margin;
    const maxHeight = 1 - (2 - Number(clipped.top) - Number(clipped.bottom)) * margin;
    return {
      positionError: Math.max(axisPositionError(left, right, clipped.left, clipped.right), axisPositionError(top, bottom, clipped.top, clipped.bottom)),
      // Aspect ratio leaves slack on the non-limiting axis. Neither axis may go past its allotted space.
      fillError: Math.abs(Math.max(width - maxWidth, height - maxHeight)),
    };
  }
  const sourceBox = options.sourceBox ?? bounds;
  const reach = { width: Math.max(sourceBox.x + sourceBox.width, 1), height: Math.max(sourceBox.y + sourceBox.height, 1) };
  const expected = chooseSubjectBand(sourceBox, reach, canvas, margin, clipped, options);
  if (!expected) return { positionError: 1, fillError: 1 };
  const { band, clampedToNative } = expected;
  if (options.productBox && !clipped && !options.baseline) {
    const { left, right, top, bottom } = planLocalMethodLayout(sourceBox, reach, canvas, margin, clipped, options)!.placedBox;
    return {
      positionError: Math.max(Math.abs(bounds.x + bounds.width / 2 - (left + right) / 2) / canvas.width, Math.abs(bounds.y + bounds.height / 2 - (top + bottom) / 2) / canvas.height),
      fillError: Math.abs(Math.max(width, height) - Math.max((right - left) / canvas.width, (bottom - top) / canvas.height)),
    };
  }
  if (!clipped) {
    const baseline = options?.baseline;
    const mark = options?.useFullBand ? null : options?.reservedMark;
    const placed = baseline ? alignApprovedBaseline(expected.transform, baseline.fraction, baseline.contactY, margin, mark).transform.placedBox : null;
    const centerX = (band.x + band.width / 2) / canvas.width;
    const centerY = (placed ? (placed.top + placed.bottom) / 2 : band.y + band.height / 2) / canvas.height;
    const positionError = Math.max(Math.abs((bounds.x + bounds.width / 2) / canvas.width - centerX), Math.abs((bounds.y + bounds.height / 2) / canvas.height - centerY));
    const fillError = clampedToNative
      ? Math.abs(Math.max(width, height) - Math.max(sourceBox.width / canvas.width, sourceBox.height / canvas.height))
      : Math.abs(Math.max(bounds.width / band.width, bounds.height / band.height) - 1) * Math.max(band.width / canvas.width, band.height / canvas.height);
    return { positionError, fillError };
  }
  const left = (bounds.x - band.x) / canvas.width, right = (band.x + band.width - bounds.x - bounds.width) / canvas.width;
  const top = (bounds.y - band.y) / canvas.height, bottom = (band.y + band.height - bounds.y - bounds.height) / canvas.height;
  const targetWidth = clampedToNative ? sourceBox.width / canvas.width : band.width / canvas.width;
  const targetHeight = clampedToNative ? sourceBox.height / canvas.height : band.height / canvas.height;
  return {
    positionError: Math.max(axisPositionError(left, right, clipped.left, clipped.right), axisPositionError(top, bottom, clipped.top, clipped.bottom)),
    fillError: Math.abs(Math.max(width - targetWidth, height - targetHeight)),
  };
}
