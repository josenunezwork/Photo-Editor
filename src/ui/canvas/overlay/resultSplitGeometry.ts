/**
 * Arithmetic for the before and after divider on the photo. The divider lives in the part of the photo the person can
 * see, so it stays reachable at any zoom and pan; positions are CSS pixels from the canvas area's top-left corner.
 */

export interface SplitCompareRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Below this much visible photo there is no room to compare. */
const SPLIT_COMPARE_MIN_SPAN = 48;
/** Where one press of the handle opens the divider. */
const SPLIT_COMPARE_OPEN_FRACTION = 0.5;
/** A drag released this close to the left edge closes the divider. */
const SPLIT_COMPARE_SNAP_PX = 8;
/** A press that moves less than this is a click, not a drag. */
export const SPLIT_COMPARE_DRAG_SLOP_PX = 3;
export const SPLIT_COMPARE_HANDLE = Object.freeze({ width: 24, height: 40, inset: 4 });
const LABEL_ROOM_PX = 72;

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/** Where the photo sits in the canvas area for a viewport. */
export function splitComparePhotoRect(
  viewport: Readonly<{ zoom: number; panX: number; panY: number }>,
  photo: Readonly<{ width: number; height: number }>,
): SplitCompareRect {
  return { left: viewport.panX, top: viewport.panY, width: photo.width * viewport.zoom, height: photo.height * viewport.zoom };
}

/**
 * The part of the photo the person can see in the canvas area, or null when too little of it shows to compare.
 * `cover` is what the rulers hide along the area's left and top edges.
 */
export function splitCompareVisibleSpan(
  photo: SplitCompareRect,
  area: Readonly<{ width: number; height: number }>,
  cover: Readonly<{ left: number; top: number }> = { left: 0, top: 0 },
): SplitCompareRect | null {
  const values = [photo.left, photo.top, photo.width, photo.height, area.width, area.height, cover.left, cover.top];
  if (!values.every(Number.isFinite)) return null;
  const left = Math.max(cover.left, photo.left), top = Math.max(cover.top, photo.top);
  const right = Math.min(area.width, photo.left + photo.width), bottom = Math.min(area.height, photo.top + photo.height);
  const width = right - left, height = bottom - top;
  return width >= SPLIT_COMPARE_MIN_SPAN && height >= SPLIT_COMPARE_MIN_SPAN ? { left, top, width, height } : null;
}

function splitCompareFraction(value: number): number {
  return Number.isFinite(value) ? clamp(value, 0, 1) : 0;
}

/** The divider's x for a fraction of the visible photo. */
export function splitCompareX(span: SplitCompareRect, fraction: number): number {
  return span.left + span.width * splitCompareFraction(fraction);
}

/** The fraction under a pointer at `x`. */
export function splitCompareFractionAt(span: SplitCompareRect, x: number): number {
  return splitCompareFraction((x - span.left) / span.width);
}

/** A released drag closes when it ends at the left edge. */
export function splitCompareRelease(span: SplitCompareRect, fraction: number): number {
  const clean = splitCompareFraction(fraction);
  return clean * span.width < SPLIT_COMPARE_SNAP_PX ? 0 : clean;
}

/** One press opens the divider at the middle, or closes it. */
export function splitCompareToggle(fraction: number): number {
  return fraction > 0 ? 0 : SPLIT_COMPARE_OPEN_FRACTION;
}

/** The slider keys: arrows step 2% (10% with Shift), Home and End go to the ends. Null for any other key. */
export function splitCompareKeyFraction(fraction: number, key: string, shift: boolean): number | null {
  const step = shift ? 0.1 : 0.02;
  switch (key) {
    case 'ArrowLeft': case 'ArrowDown': return splitCompareFraction(Math.round((fraction - step) * 100) / 100);
    case 'ArrowRight': case 'ArrowUp': return splitCompareFraction(Math.round((fraction + step) * 100) / 100);
    case 'Home': return 0;
    case 'End': return 1;
    default: return null;
  }
}

/** Clips the before picture (placed on the whole photo) to everything left of the divider. */
export function splitCompareBeforeClip(photo: SplitCompareRect, x: number): string {
  const right = clamp(photo.left + photo.width - x, 0, photo.width);
  return `inset(0 ${String(Math.round(right * 100) / 100)}px 0 0)`;
}

/** A side names itself only when it has room for its label. */
export function splitCompareLabels(span: SplitCompareRect, x: number): Readonly<{ before: boolean; after: boolean }> {
  return { before: x - span.left >= LABEL_ROOM_PX, after: span.left + span.width - x >= LABEL_ROOM_PX };
}

/** The handle rides the divider and never leaves the visible photo. */
export function splitCompareHandleLeft(span: SplitCompareRect, x: number): number {
  const { width, inset } = SPLIT_COMPARE_HANDLE;
  return clamp(x - width / 2, span.left + inset, span.left + span.width - width - inset);
}
