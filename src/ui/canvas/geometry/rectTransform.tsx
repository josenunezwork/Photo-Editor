import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { constrainedRectFromPoints, type RectResizeHandle } from '@/lib/rect';

export interface LocalPoint {
  x: number;
  y: number;
}

export type RectDragKind = 'draw' | 'move' | RectResizeHandle;

export function normalizedRect(a: LocalPoint, b: LocalPoint, shiftKey: boolean, altKey: boolean, aspectRatio: number | null = null): RectShape {
  return constrainedRectFromPoints(a, b, { aspectRatio, fromCenter: altKey, square: shiftKey });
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

export function rotatedRectCorners(rect: RectShape, rotation: number): LocalPoint[] {
  const center = rectCenter(rect);
  return [
    rotateAround({ x: rect.x, y: rect.y }, center, rotation),
    rotateAround({ x: rect.x + rect.w, y: rect.y }, center, rotation),
    rotateAround({ x: rect.x + rect.w, y: rect.y + rect.h }, center, rotation),
    rotateAround({ x: rect.x, y: rect.y + rect.h }, center, rotation),
  ];
}

export function pointInTransformedRect(point: LocalPoint, rect: RectShape, rotation: number): boolean {
  const center = rectCenter(rect);
  const local = rotateAround(point, center, -rotation);
  return local.x >= rect.x && local.y >= rect.y && local.x <= rect.x + rect.w && local.y <= rect.y + rect.h;
}

export function rotateHandlePoints(rect: RectShape, rotation: number, zoom: number): LocalPoint[] {
  const center = rectCenter(rect);
  const distance = 24 / Math.max(zoom, 0.001);

  return rotatedRectCorners(rect, rotation).map((corner) => {
    const dx = corner.x - center.x;
    const dy = corner.y - center.y;
    const length = Math.max(1e-6, Math.hypot(dx, dy));

    return {
      x: corner.x + (dx / length) * distance,
      y: corner.y + (dy / length) * distance,
    };
  });
}

export function shouldRotateTransform(layer: Layer, point: LocalPoint, zoom: number): boolean {
  const rect = layerRect(layer);
  const rotation = layer.rotation;
  const hitRadius = 12 / Math.max(zoom, 0.001);
  const cornerRadius = 44 / Math.max(zoom, 0.001);

  if (rotateHandlePoints(rect, rotation, zoom).some((handle) => Math.hypot(point.x - handle.x, point.y - handle.y) <= hitRadius)) {
    return true;
  }

  return !pointInTransformedRect(point, rect, rotation) &&
    rotatedRectCorners(rect, rotation).some((corner) => Math.hypot(point.x - corner.x, point.y - corner.y) <= cornerRadius);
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
  const handleRadius = 8 / Math.max(zoom, 0.001);

  for (const handle of CROP_RESIZE_HANDLES) {
    const handlePoint = cropHandlePoint(rect, handle);

    if (Math.abs(point.x - handlePoint.x) <= handleRadius && Math.abs(point.y - handlePoint.y) <= handleRadius) {
      return handle;
    }
  }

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
  label,
  max,
  onValue,
  value,
}: {
  label: string;
  max: number;
  onValue: (value: number) => void;
  value: number;
}) {
  return (
    <label className="flex items-center gap-1 text-[10px] text-muted">
      <span>{label}</span>
      <input
        className="focus-ring numeric h-7 w-14 rounded border border-border bg-input px-1.5 text-right text-[11px] text-primary transition-colors duration-150 ease-pro hover:bg-hover"
        max={max}
        min={0}
        onChange={(event) => {
          const nextValue = event.currentTarget.valueAsNumber;

          if (Number.isFinite(nextValue)) {
            onValue(nextValue);
          }
        }}
        step={1}
        type="number"
        value={value}
      />
    </label>
  );
}
