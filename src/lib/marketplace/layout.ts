/**
 * Fit, centre and pad: one uniform scale plus a translation from the source
 * grid to the export canvas.
 *
 * Coordinates are continuous pixel edges: source pixel `i` covers [i, i + 1),
 * and a source point `p` lands on the canvas at `scale · p + translate`. The
 * subject extent (`alphaExtent`: where the interpolated matte crosses 0.5,
 * to a fraction of a pixel) is scaled so its longest
 * relative side is `targetFill` of the canvas, then either centred on both
 * axes or, in groundline mode, centred horizontally with its bottom edge at a
 * fixed fraction of the canvas height so a set shares one floor line.
 */
import type { MarketplaceProfile } from './profiles';
import type { Rect, Size } from './types';

export interface LayoutTransform {
  readonly scale: number;
  readonly translateX: number;
  readonly translateY: number;
  readonly canvas: Size;
  /** The bbox's continuous extent on the canvas after the transform. */
  readonly placedBox: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  readonly mode: LayoutMode;
}

export type LayoutMode = 'centre' | 'groundline';

export interface LayoutOptions {
  /** Defaults to the profile's `fill.layoutTarget`. */
  readonly targetFill?: number;
  readonly mode?: LayoutMode;
  /** Groundline mode: the bbox bottom as a fraction of the canvas height. Default 0.92. */
  readonly groundline?: number;
  /** Overrides the profile's export canvas. */
  readonly canvas?: Size;
}

export const DEFAULT_GROUNDLINE = 0.92;

function groundlineTranslation(scale: number, sourceY: number, canvasY: number): number {
  return canvasY - scale * sourceY;
}

/** Move an existing fit vertically without changing its scale or horizontal placement. */
export function placeLayoutOnGroundline(layout: LayoutTransform, sourceY: number, canvasY: number): LayoutTransform {
  const translateY = groundlineTranslation(layout.scale, sourceY, canvasY);
  const offset = translateY - layout.translateY;
  const { top, bottom } = layout.placedBox;
  return { ...layout, mode: 'groundline', translateY, placedBox: { ...layout.placedBox, top: top + offset, bottom: bottom + offset } };
}

/** Integer bbox of `alpha ≥ threshold`, or `null` when nothing reaches it. */
export function alphaBoundingBox(alpha: ArrayLike<number>, size: Size, threshold = 0.5): Rect | null {
  let minX = size.width, minY = size.height, maxX = -1, maxY = -1;
  for (let y = 0; y < size.height; y += 1) {
    const row = y * size.width;
    for (let x = 0; x < size.width; x += 1) {
      if (alpha[row + x]! < threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Continuous extent of the `alpha = 0.5` contour: on each row and column, the
 * outermost pixel at or above the threshold, moved outwards by the linear
 * crossing towards its neighbour (the frame counts as alpha 0). This is where
 * the resampled matte crosses 0.5 again, so a layout planned from it lands the
 * canvas bbox on the target fill to within a canvas pixel at any scale; the
 * integer bbox would overshoot by about one source pixel when enlarging.
 */
export function alphaExtent(alpha: ArrayLike<number>, size: Size, threshold = 0.5): Rect | null {
  const { width, height } = size;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= width || y >= height ? 0 : alpha[y * width + x]!);
  const crossing = (inside: number, outside: number): number => (inside === outside ? 0.5 : Math.min(0.5, (inside - threshold) / (inside - outside)));
  for (let y = 0; y < height; y += 1) {
    let first = -1, last = -1;
    for (let x = 0; x < width; x += 1) if (alpha[y * width + x]! >= threshold) { if (first < 0) first = x; last = x; }
    if (first < 0) continue;
    left = Math.min(left, first + 0.5 - crossing(at(first, y), at(first - 1, y)));
    right = Math.max(right, last + 0.5 + crossing(at(last, y), at(last + 1, y)));
  }
  if (left === Infinity) return null;
  for (let x = 0; x < width; x += 1) {
    let first = -1, last = -1;
    for (let y = 0; y < height; y += 1) if (alpha[y * width + x]! >= threshold) { if (first < 0) first = y; last = y; }
    if (first < 0) continue;
    top = Math.min(top, first + 0.5 - crossing(at(x, first), at(x, first - 1)));
    bottom = Math.max(bottom, last + 0.5 + crossing(at(x, last), at(x, last + 1)));
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** `bbox` may be fractional (see `alphaExtent`); it must lie inside the source. */
export function planLayout(bbox: Rect, sourceSize: Size, profile: Pick<MarketplaceProfile, 'fill' | 'exportCanvas'>, options: LayoutOptions = {}): LayoutTransform {
  if (!(bbox.width > 0) || !(bbox.height > 0) || bbox.x < 0 || bbox.y < 0
    || bbox.x + bbox.width > sourceSize.width || bbox.y + bbox.height > sourceSize.height) {
    throw new RangeError('Layout bbox must be a non-empty rectangle inside the source.');
  }
  const canvas = options.canvas ?? profile.exportCanvas;
  const targetFill = options.targetFill ?? profile.fill.layoutTarget;
  if (!(targetFill > 0 && targetFill <= 1)) throw new RangeError('Layout target fill must be in (0, 1].');
  const mode = options.mode ?? 'centre';
  const scale = targetFill * Math.min(canvas.width / bbox.width, canvas.height / bbox.height);
  const translateX = canvas.width / 2 - scale * (bbox.x + bbox.width / 2);
  let translateY: number;
  if (mode === 'groundline') {
    const groundline = options.groundline ?? DEFAULT_GROUNDLINE;
    if (!(groundline > 0 && groundline <= 1)) throw new RangeError('Groundline must be in (0, 1].');
    translateY = groundlineTranslation(scale, bbox.y + bbox.height, groundline * canvas.height);
  } else {
    translateY = canvas.height / 2 - scale * (bbox.y + bbox.height / 2);
  }
  const placedBox = {
    left: scale * bbox.x + translateX,
    top: scale * bbox.y + translateY,
    right: scale * (bbox.x + bbox.width) + translateX,
    bottom: scale * (bbox.y + bbox.height) + translateY,
  };
  if (placedBox.top < 0) throw new RangeError('Groundline places the subject above the canvas top; lower the fill or the groundline.');
  return { scale, translateX, translateY, canvas, placedBox, mode };
}

/** Why `chooseExportCanvas` picked its canvas. */
export type CanvasChoiceReason = 'fixed' | 'full' | 'reduced' | 'minimum';

export interface CanvasChoice {
  readonly canvas: Size;
  /** The layout scale the profile's full export canvas would need. */
  readonly fullScale: number;
  /** The layout scale on the chosen canvas. */
  readonly scale: number;
  /**
   * `fixed`: the profile does not adapt its canvas (an exact size, such as Shopify's 2048 × 2048).
   * `full`: the full export canvas already keeps the enlargement within the limit.
   * `reduced`: a smaller canvas, at or above the marketplace minimum, keeps the enlargement at the limit.
   * `minimum`: even the marketplace minimum needs more enlargement than the limit; the minimum binds.
   */
  readonly reason: CanvasChoiceReason;
}

/**
 * Picks the export canvas for one image, between the profile's minimum and its
 * export (recommended) size, so the product is enlarged by at most
 * `profile.subject.enlargementWarn` where the marketplace minimum allows.
 *
 * A small source (a 1024 px photo whose product spans 600 px) would otherwise
 * be blown up 3x to fill a 2000 px canvas. Enlarging cannot add detail, so a
 * smaller canvas is the honest image: the size rule then reports it against
 * the recommended size, and the enlargement rule stays quiet. The marketplace
 * minimum (`size.minLongest`) always binds. The canvas keeps the profile's
 * aspect ratio and is rounded down, so the chosen scale never exceeds the
 * limit unless the minimum forces it.
 */
export function chooseExportCanvas(
  bbox: Rect,
  profile: Pick<MarketplaceProfile, 'fill' | 'exportCanvas' | 'size' | 'subject' | 'adaptiveCanvas'>,
  options: Pick<LayoutOptions, 'targetFill'> = {},
): CanvasChoice {
  const full = profile.exportCanvas;
  const targetFill = options.targetFill ?? profile.fill.layoutTarget;
  const scaleFor = (canvas: Size): number => targetFill * Math.min(canvas.width / bbox.width, canvas.height / bbox.height);
  const fullScale = scaleFor(full);
  const limit = profile.subject.enlargementWarn;
  if (!profile.adaptiveCanvas || profile.size.exact) return { canvas: full, fullScale, scale: fullScale, reason: 'fixed' };
  if (fullScale <= limit) return { canvas: full, fullScale, scale: fullScale, reason: 'full' };
  const fullLongest = Math.max(full.width, full.height);
  const minLongest = Math.min(fullLongest, profile.size.minLongest ?? 1);
  let factor = limit / fullScale;
  let reason: CanvasChoiceReason = 'reduced';
  if (Math.floor(fullLongest * factor) < minLongest) { factor = minLongest / fullLongest; reason = 'minimum'; }
  const round = reason === 'minimum' ? Math.ceil : Math.floor;
  const canvas = { width: Math.max(1, round(full.width * factor)), height: Math.max(1, round(full.height * factor)) };
  return { canvas, fullScale, scale: scaleFor(canvas), reason };
}
