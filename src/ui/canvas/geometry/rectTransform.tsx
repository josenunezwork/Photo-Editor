import { useState } from 'react';

import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { VectorShapeKind } from '@/model/VectorContent';
import { layerDocumentCorners, type LayerGeometry } from '@/lib/layer/layerTransform';
import { constrainedRectFromPoints, type RectResizeHandle } from '@/lib/rect';
import { NumberInput } from '@/ui/primitives/NumberInput';

export interface LocalPoint {
  x: number;
  y: number;
}

export type RectDragKind = 'draw' | 'move' | RectResizeHandle;

export function normalizedRect(a: LocalPoint, b: LocalPoint, shiftKey: boolean, altKey: boolean, aspectRatio: number | null = null): RectShape {
  return constrainedRectFromPoints(a, b, { aspectRatio, fromCenter: altKey, square: shiftKey });
}

/** tan(22.5°): a Shift line within this slope of an axis snaps to that axis. */
const LINE_AXIS_SNAP_SLOPE = Math.SQRT2 - 1;

/**
 * One pointer step of a Shape or Text-box placement drag. With Space held the
 * box slides with the pointer at its current size (signed line rects keep their
 * sign); without it the box sizes from `start`, so releasing Space resumes
 * sizing from wherever the slide left the start corner.
 */
export function stepPlacementDrag(options: {
  kind: VectorShapeKind | 'text';
  start: LocalPoint;
  current: LocalPoint;
  rect: RectShape;
  nextDocPoint: LocalPoint;
  spacePressed: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): { start: LocalPoint; current: LocalPoint; rect: RectShape } {
  const { kind, start, current, rect, nextDocPoint, spacePressed, shiftKey, altKey } = options;

  if (spacePressed) {
    const dx = nextDocPoint.x - current.x;
    const dy = nextDocPoint.y - current.y;
    return {
      start: { x: start.x + dx, y: start.y + dy },
      current: nextDocPoint,
      rect: { x: rect.x + dx, y: rect.y + dy, w: rect.w, h: rect.h },
    };
  }

  return {
    start,
    current: nextDocPoint,
    rect: kind === 'text'
      ? normalizedRect(start, nextDocPoint, shiftKey, altKey)
      : shapeDragRect(kind, start, nextDocPoint, shiftKey, altKey),
  };
}

/**
 * The Shape tool's drag box, which is both the rubber band and the committed
 * shape (`shapePathFromRect` reads it for the preview and the store reads it
 * for the commit).
 *
 * Closed kinds get the normalized box, with Shift for a square and Alt to draw
 * from the centre. A line is signed instead, because `shapePathFromRect` draws
 * it from `(x, y)` to `(x + w, y + h)`: `(x, y)` is the press point and the
 * far corner is where the pointer is, so a drag up and to the right rises to
 * the right. Shift snaps the line to the nearest multiple of 45° (a diagonal
 * takes the longer of the two legs, as the square does), and Alt centres it on
 * the press point. Both keep the direction of the drag.
 */
export function shapeDragRect(kind: VectorShapeKind, start: LocalPoint, current: LocalPoint, shiftKey: boolean, altKey: boolean): RectShape {
  if (kind !== 'line') {
    return normalizedRect(start, current, shiftKey, altKey);
  }

  let dx = current.x - start.x;
  let dy = current.y - start.y;

  if (shiftKey) {
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    if (absDy <= absDx * LINE_AXIS_SNAP_SLOPE) {
      dy = 0;
    } else if (absDx <= absDy * LINE_AXIS_SNAP_SLOPE) {
      dx = 0;
    } else {
      const leg = Math.max(absDx, absDy);
      dx = Math.sign(dx) * leg;
      dy = Math.sign(dy) * leg;
    }
  }

  return altKey
    ? { x: start.x - dx, y: start.y - dy, w: dx * 2, h: dy * 2 }
    : { x: start.x, y: start.y, w: dx, h: dy };
}

/**
 * Whether a Shape drag box makes a visible shape. A closed shape needs area;
 * a line needs length only, so a horizontal or vertical line still counts.
 */
export function shapeDragHasExtent(kind: VectorShapeKind, rect: RectShape): boolean {
  return kind === 'line' ? Math.hypot(rect.w, rect.h) >= 1 : rectHasArea(rect);
}

export function layerRect(layer: Layer): RectShape {
  return {
    x: layer.offset.x,
    y: layer.offset.y,
    w: layer.size.w,
    h: layer.size.h,
  };
}

export function rectCenter(rect: RectShape): LocalPoint {
  return {
    x: rect.x + rect.w * 0.5,
    y: rect.y + rect.h * 0.5,
  };
}

export function rotateAround(point: LocalPoint, center: LocalPoint, angle: number): LocalPoint {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const x = point.x - center.x;
  const y = point.y - center.y;

  return {
    x: center.x + c * x - s * y,
    y: center.y + s * x + c * y,
  };
}

/**
 * Transform-tool handle model. Everything below works on the layer's four
 * document-space corners rather than an axis-aligned rect, so a rotated layer, a
 * perspective quad, and a plain box are all the same case
 * (`docs/adr/0012-layer-quad-transform.md`).
 */

/** Document-space corners in TL, TR, BR, BL order. */
export type TransformCorners = readonly [LocalPoint, LocalPoint, LocalPoint, LocalPoint];

export type TransformHandleKind = 'corner' | 'edge' | 'rotate' | 'body';

export interface TransformHandle {
  kind: TransformHandleKind;
  /** Corner index, or edge index where edge `i` runs from corner `i` to corner `i + 1`. */
  index: number;
}

// Screen-pixel slop. A press this close to a handle grabs it at any zoom, so
// the 7 px squares never have to be hit exactly.
const CORNER_HIT_RADIUS = 11;
const EDGE_HIT_RADIUS = 10;
/** The whole side stretches, not only its midpoint diamond. */
const EDGE_LINE_HIT_DISTANCE = 6;
const ROTATE_HIT_RADIUS = 12;
const ROTATE_HANDLE_DISTANCE = 24;
const ROTATE_FALLBACK_RADIUS = 44;

function scaled(value: number, zoom: number): number {
  return value / Math.max(zoom, 0.001);
}

export function transformCorners(layer: LayerGeometry): TransformCorners {
  return layerDocumentCorners(layer) as TransformCorners;
}

export function quadCentroid(corners: TransformCorners): LocalPoint {
  return {
    x: (corners[0].x + corners[1].x + corners[2].x + corners[3].x) * 0.25,
    y: (corners[0].y + corners[1].y + corners[2].y + corners[3].y) * 0.25,
  };
}

export function transformEdgeMidpoints(corners: TransformCorners): LocalPoint[] {
  return corners.map((corner, index) => {
    const next = corners[(index + 1) % 4] as LocalPoint;
    return { x: (corner.x + next.x) * 0.5, y: (corner.y + next.y) * 0.5 };
  });
}

export function transformRotateHandles(corners: TransformCorners, zoom: number): LocalPoint[] {
  const center = quadCentroid(corners);
  const distance = scaled(ROTATE_HANDLE_DISTANCE, zoom);

  return corners.map((corner) => {
    const dx = corner.x - center.x;
    const dy = corner.y - center.y;
    const length = Math.max(1e-6, Math.hypot(dx, dy));

    return { x: corner.x + (dx / length) * distance, y: corner.y + (dy / length) * distance };
  });
}

/** Convex-quad containment: every edge must keep the point on the same side. */
export function pointInQuad(point: LocalPoint, corners: TransformCorners): boolean {
  let sign = 0;

  for (let index = 0; index < 4; index += 1) {
    const a = corners[index] as LocalPoint;
    const b = corners[(index + 1) % 4] as LocalPoint;
    const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x);

    if (cross === 0) {
      continue;
    }

    const currentSign = cross > 0 ? 1 : -1;

    if (sign === 0) {
      sign = currentSign;
    } else if (sign !== currentSign) {
      return false;
    }
  }

  return true;
}

function distanceToSegment(point: LocalPoint, a: LocalPoint, b: LocalPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared)) : 0;
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

/**
 * Handle priority: corners first, then edge midpoints, then the rotate arcs,
 * then anywhere along a side, then the body. The outside-the-quad rotate
 * fallback is the pre-quad behavior, preserved.
 */
export function hitTransformHandle(corners: TransformCorners, point: LocalPoint, zoom: number): TransformHandle | null {
  const cornerRadius = scaled(CORNER_HIT_RADIUS, zoom);

  for (let index = 0; index < 4; index += 1) {
    const corner = corners[index] as LocalPoint;

    if (Math.hypot(point.x - corner.x, point.y - corner.y) <= cornerRadius) {
      return { kind: 'corner', index };
    }
  }

  const edgeRadius = scaled(EDGE_HIT_RADIUS, zoom);
  const midpoints = transformEdgeMidpoints(corners);

  for (let index = 0; index < 4; index += 1) {
    const midpoint = midpoints[index] as LocalPoint;

    if (Math.hypot(point.x - midpoint.x, point.y - midpoint.y) <= edgeRadius) {
      return { kind: 'edge', index };
    }
  }

  const rotateRadius = scaled(ROTATE_HIT_RADIUS, zoom);
  const rotateHandles = transformRotateHandles(corners, zoom);

  for (let index = 0; index < 4; index += 1) {
    const handle = rotateHandles[index] as LocalPoint;

    if (Math.hypot(point.x - handle.x, point.y - handle.y) <= rotateRadius) {
      return { kind: 'rotate', index };
    }
  }

  const edgeLineDistance = scaled(EDGE_LINE_HIT_DISTANCE, zoom);

  for (let index = 0; index < 4; index += 1) {
    if (distanceToSegment(point, corners[index] as LocalPoint, corners[(index + 1) % 4] as LocalPoint) <= edgeLineDistance) {
      return { kind: 'edge', index };
    }
  }

  const inside = pointInQuad(point, corners);

  if (!inside) {
    const fallbackRadius = scaled(ROTATE_FALLBACK_RADIUS, zoom);
    const nearCorner = corners.findIndex((corner) => Math.hypot(point.x - corner.x, point.y - corner.y) <= fallbackRadius);

    return nearCorner >= 0 ? { kind: 'rotate', index: nearCorner } : null;
  }

  return { kind: 'body', index: 0 };
}

/** `map` loses the arity; building the four slots explicitly keeps the tuple type. */
function mapCorners(corners: TransformCorners, fn: (corner: LocalPoint, position: number) => LocalPoint): TransformCorners {
  return [fn(corners[0], 0), fn(corners[1], 1), fn(corners[2], 2), fn(corners[3], 3)];
}

/** Replaces one corner. Callers validate the result before committing it. */
export function cornersWithMovedCorner(corners: TransformCorners, index: number, point: LocalPoint): TransformCorners {
  return mapCorners(corners, (corner, position) => (position === index ? { x: point.x, y: point.y } : { x: corner.x, y: corner.y }));
}

/** Resize in the edge basis so rotated handles follow the photo's axes. */
export function cornersScaledFromHandle(
  corners: TransformCorners, kind: 'corner' | 'edge', index: number,
  dx: number, dy: number, lockAspect: boolean, fromCenter: boolean,
): TransformCorners {
  const ux = (corners[1].x - corners[0].x + corners[2].x - corners[3].x) / 2;
  const uy = (corners[1].y - corners[0].y + corners[2].y - corners[3].y) / 2;
  const vx = (corners[3].x - corners[0].x + corners[2].x - corners[1].x) / 2;
  const vy = (corners[3].y - corners[0].y + corners[2].y - corners[1].y) / 2;
  const det = ux * vy - uy * vx;
  if (Math.abs(det) < 1e-9) return corners;
  const a = (dx * vy - dy * vx) / det;
  const b = (dy * ux - dx * uy) / det;
  const xSign = kind === 'corner' ? (index === 0 || index === 3 ? -1 : 1) : index === 1 ? 1 : index === 3 ? -1 : 0;
  const ySign = kind === 'corner' ? (index < 2 ? -1 : 1) : index === 2 ? 1 : index === 0 ? -1 : 0;
  const multiplier = fromCenter ? 2 : 1;
  let sx = 1 + a * xSign * multiplier;
  let sy = 1 + b * ySign * multiplier;
  if (kind === 'corner' && lockAspect) sx = sy = Math.abs(sx - 1) > Math.abs(sy - 1) ? sx : sy;
  sx = Math.max(0.001, sx);
  sy = Math.max(0.001, sy);
  const pivot = fromCenter ? quadCentroid(corners) : kind === 'corner'
    ? corners[(index + 2) % 4]!
    : transformEdgeMidpoints(corners)[(index + 2) % 4]!;
  return mapCorners(corners, (p) => {
    const x = p.x - pivot.x;
    const y = p.y - pivot.y;
    const localX = (x * vy - y * vx) / det * sx;
    const localY = (y * ux - x * uy) / det * sy;
    return { x: pivot.x + localX * ux + localY * vx, y: pivot.y + localX * uy + localY * vy };
  });
}

export function cornersTranslated(corners: TransformCorners, dx: number, dy: number): TransformCorners {
  return mapCorners(corners, (corner) => ({ x: corner.x + dx, y: corner.y + dy }));
}

/** Rotates every corner about a point. Used when a quad layer's rotate arc is dragged. */
export function cornersRotated(corners: TransformCorners, center: LocalPoint, angle: number): TransformCorners {
  return mapCorners(corners, (corner) => rotateAround(corner, center, angle));
}

const RESIZE_CURSOR_BY_OCTANT = ['cursor-crop-ew', 'cursor-crop-nwse', 'cursor-crop-ns', 'cursor-crop-nesw'] as const;

/**
 * The cursor that names what a press on `handle` would do. With `corners` the
 * resize arrow follows the handle's real direction from the centre, so a
 * rotated or flipped photo does not show an arrow pointing across its side.
 */
export function cursorClassForTransformHandle(handle: TransformHandle | null, corners?: TransformCorners): string | null {
  switch (handle?.kind) {
    case 'corner':
    case 'edge': {
      if (corners) {
        const center = quadCentroid(corners);
        const at = handle.kind === 'corner' ? corners[handle.index % 4]! : transformEdgeMidpoints(corners)[handle.index % 4]!;
        const dx = at.x - center.x;
        const dy = at.y - center.y;
        if (Math.hypot(dx, dy) > 1e-6) {
          const octant = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
          return RESIZE_CURSOR_BY_OCTANT[((octant % 4) + 4) % 4]!;
        }
      }
      if (handle.kind === 'corner') return handle.index === 0 || handle.index === 2 ? 'cursor-crop-nwse' : 'cursor-crop-nesw';
      return handle.index === 0 || handle.index === 2 ? 'cursor-crop-ns' : 'cursor-crop-ew';
    }
    case 'rotate':
      return 'cursor-transform-rotate';
    case 'body':
      return 'cursor-crop-move';
    default:
      return null;
  }
}

export function snappedRotation(angle: number, shiftKey: boolean): number {
  if (!shiftKey) {
    return angle;
  }

  const step = Math.PI / 12;
  return Math.round(angle / step) * step;
}

export function clampRectToDocument(rect: RectShape, document: EditorDocument): RectShape {
  const x0 = Math.max(0, Math.min(document.width, rect.x));
  const y0 = Math.max(0, Math.min(document.height, rect.y));
  const x1 = Math.max(0, Math.min(document.width, rect.x + rect.w));
  const y1 = Math.max(0, Math.min(document.height, rect.y + rect.h));

  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    w: Math.abs(x1 - x0),
    h: Math.abs(y1 - y0),
  };
}

export function rectHasArea(rect: RectShape): boolean {
  return rect.w >= 1 && rect.h >= 1;
}

const CROP_RESIZE_HANDLES: RectResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export function cropHandlePoint(rect: RectShape, handle: RectResizeHandle): LocalPoint {
  const centerX = rect.x + rect.w * 0.5;
  const centerY = rect.y + rect.h * 0.5;

  switch (handle) {
    case 'nw':
      return { x: rect.x, y: rect.y };
    case 'n':
      return { x: centerX, y: rect.y };
    case 'ne':
      return { x: rect.x + rect.w, y: rect.y };
    case 'e':
      return { x: rect.x + rect.w, y: centerY };
    case 'se':
      return { x: rect.x + rect.w, y: rect.y + rect.h };
    case 's':
      return { x: centerX, y: rect.y + rect.h };
    case 'sw':
      return { x: rect.x, y: rect.y + rect.h };
    case 'w':
      return { x: rect.x, y: centerY };
  }
}

export function hitCropTarget(rect: RectShape, point: LocalPoint, zoom: number): RectDragKind | null {
  const handleRadius = 10 / Math.max(zoom, 0.001);

  for (const handle of CROP_RESIZE_HANDLES) {
    const handlePoint = cropHandlePoint(rect, handle);

    if (Math.abs(point.x - handlePoint.x) <= handleRadius && Math.abs(point.y - handlePoint.y) <= handleRadius) {
      return handle;
    }
  }

  // Anywhere along a side resizes it, not only the midpoint square.
  const edgeDistance = EDGE_LINE_HIT_DISTANCE / Math.max(zoom, 0.001);
  const withinX = point.x >= rect.x && point.x <= rect.x + rect.w;
  const withinY = point.y >= rect.y && point.y <= rect.y + rect.h;
  if (withinX && Math.abs(point.y - rect.y) <= edgeDistance) return 'n';
  if (withinX && Math.abs(point.y - (rect.y + rect.h)) <= edgeDistance) return 's';
  if (withinY && Math.abs(point.x - rect.x) <= edgeDistance) return 'w';
  if (withinY && Math.abs(point.x - (rect.x + rect.w)) <= edgeDistance) return 'e';

  if (point.x >= rect.x && point.y >= rect.y && point.x <= rect.x + rect.w && point.y <= rect.y + rect.h) {
    return 'move';
  }

  return null;
}

export function isCropResizeHandle(kind: RectDragKind): kind is RectResizeHandle {
  return kind !== 'draw' && kind !== 'move';
}

export function cropCursorClass(target: RectDragKind | null): string | null {
  switch (target) {
    case 'move':
      return 'cursor-crop-move';
    case 'n':
    case 's':
      return 'cursor-crop-ns';
    case 'e':
    case 'w':
      return 'cursor-crop-ew';
    case 'ne':
    case 'sw':
      return 'cursor-crop-nesw';
    case 'nw':
    case 'se':
      return 'cursor-crop-nwse';
    case 'draw':
      return 'cursor-crosshair';
    default:
      return null;
  }
}

export function CropGeometryInput({
  accessibleLabel,
  invalidReasonId,
  label,
  max,
  min = 0,
  onClamp,
  onRefuse,
  onValue,
  value,
}: {
  accessibleLabel: string;
  /** Set while the typed number is refused: the id of the line that says why. */
  invalidReasonId?: string;
  label: string;
  max: number;
  /** The smallest number the box can hold: 0 for a position, 1 for a side. */
  min?: number;
  /** A typed number above `max`: the canvas keeps `kept`, so the strip can say why. */
  onClamp?: (typed: number, kept: number) => void;
  /**
   * A typed number below `min` (a negative width). The box is left alone and the
   * field keeps the text: forwarding it would redraw the field as the clamped
   * number mid-typing, so "-10" collapsed the crop to 1 px and then read "10".
   */
  onRefuse?: (typed: number) => void;
  onValue: (value: number) => void;
  value: number;
}) {
  const [unfinishedText, setUnfinishedText] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // A box drag or handle move replaces the value from outside: an unfocused
  // draft no longer describes the crop, so the field shows the box again.
  const [shownValue, setShownValue] = useState(value);
  if (value !== shownValue) {
    setShownValue(value);
    if (!focused && unfinishedText !== null) setUnfinishedText(null);
  }

  return (
    <div className="shrink-0 [&>label]:gap-1 [&>label>span]:min-w-0">
      <NumberInput
        aria-describedby={invalidReasonId}
        aria-invalid={invalidReasonId ? true : undefined}
        aria-label={accessibleLabel}
        className="!w-14 !px-1.5"
        label={label}
        max={max}
        min={min}
        onBlur={() => {
          setFocused(false);
          setUnfinishedText(null);
        }}
        onChange={(event) => {
          const nextValue = event.currentTarget.valueAsNumber;

          if (Number.isFinite(nextValue) && nextValue < min) {
            setUnfinishedText(event.currentTarget.value);
            onRefuse?.(nextValue);
          } else if (Number.isFinite(nextValue)) {
            setUnfinishedText(null);
            if (nextValue > max) onClamp?.(nextValue, max);
            onValue(nextValue);
          } else {
            setUnfinishedText(event.currentTarget.value);
          }
        }}
        onFocus={(event) => { setFocused(true); event.currentTarget.select(); }}
        onKeyDown={(event) => {
          // The browser steps by one whatever is held; Shift is ten here as in every other number field.
          if (!event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing
            || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
          event.preventDefault();
          const field = event.currentTarget;
          const typed = field.valueAsNumber;
          const next = Math.min(max, Math.max(min, (Number.isFinite(typed) ? typed : value) + (event.key === 'ArrowUp' ? 10 : -10)));
          if (field.value === String(next)) return;
          // Typed into the field, so the strip drops an old reason and the box follows as for any other edit.
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, String(next));
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }}
        step={1}
        value={unfinishedText ?? value}
      />
    </div>
  );
}
