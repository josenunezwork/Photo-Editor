/**
 * Where canvas chrome may sit while a frame with handles is up: the grab zones
 * of the Free Transform and Crop frames, and the seats for the readouts that
 * go beside them. Pure geometry in canvas CSS pixels; `handleChromeYield`
 * applies the same zones to the DOM controls floating over the canvas.
 */
import type { CanvasSeatRect } from '@/lib/shell/canvasFitInsets';
import {
  cropHandlePoint,
  CROP_RESIZE_HANDLES,
  TRANSFORM_HIT_RADIUS,
  transformEdgeMidpoints,
  transformRotateHandles,
  type LocalPoint,
  type TransformCorners,
} from '@/ui/canvas/geometry/rectTransform';
import { cropGripPaths, type ScreenBox } from './cropFramePainters';

interface LabelSize { readonly width: number; readonly height: number }

/** Half the box a hand and its cursor cover while they hold a handle. */
const POINTER_REACH = 26;
/** Air between a readout and the frame: the first clears a side's own handle, the second the rotate handles of a small frame. */
const LABEL_GAPS = [14, 44] as const;
/** Where along a side the readout may sit, best first. */
const LABEL_STOPS = [0.5, 0.25, 0.75] as const;
const LABEL_EDGE_INSET = 8;
const PILL_GAPS = [14, 34] as const;

function boxAround({ x, y }: LocalPoint, reach: number): CanvasSeatRect {
  return { left: x - reach, right: x + reach, top: y - reach, bottom: y + reach };
}

function overlapArea(a: CanvasSeatRect, b: CanvasSeatRect): number {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
    * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}

export function boxesOverlap(a: CanvasSeatRect, b: CanvasSeatRect): boolean {
  return overlapArea(a, b) > 0;
}

/** The eight resize handles and four rotate handles, for corners already in canvas pixels. */
export function transformHandleZones(corners: TransformCorners): CanvasSeatRect[] {
  return [
    ...corners.map((point) => boxAround(point, TRANSFORM_HIT_RADIUS.corner)),
    ...transformEdgeMidpoints(corners).map((point) => boxAround(point, TRANSFORM_HIT_RADIUS.edge)),
    ...transformRotateHandles(corners, 1).map((point) => boxAround(point, TRANSFORM_HIT_RADIUS.rotate)),
  ];
}

/** The crop frame's eight grab points and the grips drawn on them. */
export function cropHandleZones(frame: ScreenBox): CanvasSeatRect[] {
  const grips = cropGripPaths(frame).map(({ points }) => {
    const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
    return { left: Math.min(...xs) - 4, right: Math.max(...xs) + 4, top: Math.min(...ys) - 4, bottom: Math.max(...ys) + 4 };
  });
  return [...CROP_RESIZE_HANDLES.map((handle) => boxAround(cropHandlePoint(frame, handle), 10)), ...grips];
}

export function cropFrameCorners({ x, y, w, h }: ScreenBox): TransformCorners {
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

/** A lone click target, such as the point that closes a lasso. */
export function pointZone(point: LocalPoint): CanvasSeatRect {
  return boxAround(point, 10);
}

/** What the hand covers during a drag. */
export function pointerZone(pointer: LocalPoint): CanvasSeatRect {
  return boxAround(pointer, POINTER_REACH);
}

/** A bar may lap over the outermost edge of a grab zone: the handle as drawn and most of its zone stay free. */
const BAR_LAP = 3;
/** Air a bar keeps to the control beside it. */
const BAR_AIR = 6;
/** A bar's 36 px and its air: where the next row starts. */
const BAR_ROW = 44;

function grown({ left, right, top, bottom }: CanvasSeatRect, by: number): CanvasSeatRect {
  return { left: left - by, right: right + by, top: top - by, bottom: bottom + by };
}

/**
 * How far a bar moves so that no handle lies under it: along its row to the
 * nearest free place, else one row further into the canvas. Null when neither
 * row has room.
 */
export function stepBeside(
  bar: CanvasSeatRect,
  handles: readonly CanvasSeatRect[],
  controls: readonly CanvasSeatRect[],
  canvas: CanvasSeatRect,
): LocalPoint | null {
  const grips = handles.map((zone) => grown(zone, -BAR_LAP));
  if (!grips.some((zone) => boxesOverlap(bar, zone))) return { x: 0, y: 0 };
  const taken = controls.map((box) => grown(box, BAR_AIR));
  const width = bar.right - bar.left;
  const inward = bar.top + bar.bottom > canvas.top + canvas.bottom ? -BAR_ROW : BAR_ROW;
  for (const y of [0, inward]) {
    const at = (left: number): CanvasSeatRect => ({ left, right: left + width, top: bar.top + y, bottom: bar.bottom + y });
    const beside = [...handles, ...taken].flatMap(({ left, right }) => [Math.ceil(right), Math.floor(left - width)]);
    const place = [bar.left, ...beside]
      .filter((left) => left >= canvas.left + LABEL_EDGE_INSET && left + width <= canvas.right - LABEL_EDGE_INSET)
      .sort((a, b) => Math.abs(a - bar.left) - Math.abs(b - bar.left))
      .find((left) => ![...grips, ...taken].some((zone) => boxesOverlap(at(left), zone)));
    if (place !== undefined) return { x: place - bar.left, y };
  }
  return null;
}

/** The first candidate that is on the canvas and clear of everything; failing that, the one that covers least. */
function bestSeat(candidates: readonly LocalPoint[], size: LabelSize, bounds: CanvasSeatRect, avoid: readonly CanvasSeatRect[]): LocalPoint {
  const maxX = Math.max(bounds.left, bounds.right - size.width);
  const maxY = Math.max(bounds.top, bounds.bottom - size.height);
  let best: LocalPoint = { x: bounds.left, y: bounds.top };
  let least = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const at = {
      x: Math.round(Math.min(maxX, Math.max(bounds.left, candidate.x))),
      y: Math.round(Math.min(maxY, Math.max(bounds.top, candidate.y))),
    };
    const box = { left: at.x, right: at.x + size.width, top: at.y, bottom: at.y + size.height };
    const covered = avoid.reduce((sum, zone) => sum + overlapArea(box, zone), 0);
    if (covered < least) {
      best = at;
      least = covered;
    }
    // A clamped candidate has moved off its side, so only one that needed no clamping ends the search early.
    if (covered === 0 && Math.abs(at.x - candidate.x) < 1 && Math.abs(at.y - candidate.y) < 1) return at;
  }
  return best;
}

/** The part of a side that is inside `bounds`, or null when none of it is. */
function visiblePart(a: LocalPoint, b: LocalPoint, bounds: CanvasSeatRect): readonly [LocalPoint, LocalPoint] | null {
  const dx = b.x - a.x, dy = b.y - a.y;
  let from = 0, to = 1;
  for (const [step, room] of [[-dx, a.x - bounds.left], [dx, bounds.right - a.x], [-dy, a.y - bounds.top], [dy, bounds.bottom - a.y]] as const) {
    if (step === 0) {
      if (room < 0) return null;
    } else if (step < 0) from = Math.max(from, room / step);
    else to = Math.min(to, room / step);
  }
  return from > to ? null : [{ x: a.x + dx * from, y: a.y + dy * from }, { x: a.x + dx * to, y: a.y + dy * to }];
}

/** Below the frame first, then above, then right, then left. */
function sideRank({ x, y }: LocalPoint): number {
  if (y > 0.3) return 0;
  if (y < -0.3) return 1;
  return x > 0 ? 2 : 3;
}

/**
 * The size readout's top-left corner. It goes outside the frame on the first
 * side with room, then inside against a side, then (a frame larger than the
 * view) at an edge of the view. `avoid` holds the handles, the pointer during
 * a drag and the floating controls.
 */
export function sizeLabelPlacement(
  corners: TransformCorners,
  size: LabelSize,
  view: CanvasSeatRect,
  avoid: readonly CanvasSeatRect[],
): LocalPoint {
  const bounds = {
    left: view.left + LABEL_EDGE_INSET, right: view.right - LABEL_EDGE_INSET,
    top: view.top + LABEL_EDGE_INSET, bottom: view.bottom - LABEL_EDGE_INSET,
  };
  const middle = { x: corners.reduce((sum, { x }) => sum + x, 0) / 4, y: corners.reduce((sum, { y }) => sum + y, 0) / 4 };
  const sides = corners.flatMap((a, index) => {
    const b = corners[(index + 1) % 4]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const part = length < 1 ? null : visiblePart(a, b, bounds);
    if (!part) return [];
    const normal = { x: (b.y - a.y) / length, y: (a.x - b.x) / length };
    // Corners run the other way round on a flipped frame, so "outside" is read off the middle.
    const outward = normal.x * ((a.x + b.x) / 2 - middle.x) + normal.y * ((a.y + b.y) / 2 - middle.y) < 0
      ? { x: -normal.x, y: -normal.y } : normal;
    return [{ part, outward }];
  }).sort((a, b) => sideRank(a.outward) - sideRank(b.outward) || b.outward.x - a.outward.x);

  const candidates: LocalPoint[] = [];
  for (const direction of [1, -1]) {
    for (const gap of LABEL_GAPS) {
      for (const { part: [from, to], outward } of sides) {
        const away = direction * (gap + (Math.abs(outward.x) * size.width + Math.abs(outward.y) * size.height) / 2);
        for (const stop of LABEL_STOPS) {
          candidates.push({
            x: from.x + (to.x - from.x) * stop + outward.x * away - size.width / 2,
            y: from.y + (to.y - from.y) * stop + outward.y * away - size.height / 2,
          });
        }
      }
    }
  }
  const centerX = (bounds.left + bounds.right - size.width) / 2;
  // The second row clears the floating controls along the bottom of the canvas.
  for (const y of [bounds.bottom - size.height, bounds.bottom - size.height - 48, bounds.top, bounds.top + 48]) {
    for (const x of [centerX, bounds.left, bounds.right - size.width]) candidates.push({ x, y });
  }
  return bestSeat(candidates, size, bounds, avoid);
}

/** A readout that follows the pointer: below-right of it, or the first other quarter that covers nothing. */
export function pointerPillPlacement(
  pointer: LocalPoint,
  size: LabelSize,
  view: CanvasSeatRect,
  avoid: readonly CanvasSeatRect[],
): LocalPoint {
  const candidates = PILL_GAPS.flatMap((gap) => [pointer.y + gap, pointer.y - gap - size.height]
    .flatMap((y) => [pointer.x + gap, pointer.x - gap - size.width].map((x) => ({ x, y }))));
  return bestSeat(candidates, size, { left: view.left + 6, right: view.right - 6, top: view.top + 6, bottom: view.bottom - 6 }, avoid);
}
