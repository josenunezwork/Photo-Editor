import type { RectShape, PointShape } from '@/model/Selection';
import type { Document } from '@/model/Document';
import { constrainedRectFromPoints, resizeRectFromHandle, type RectResizeHandle } from '@/lib/rect';
import { rotatePointAround, layerRotationCenter } from '@/lib/layer/layerTransform';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { mapLayerMaskOffset } from '@/lib/document/documentReorientation';

/** Straighten turns a photo at most this far either way. */
export const MAX_STRAIGHTEN = Math.PI / 4;

/**
 * The straighten angle while a drag beside the box swings round the middle of the photo, the point it turns about.
 * Whole tenths of a degree, so the readout is exactly what is kept; Shift stops on every 15°.
 */
export function cropTurnAngle(baseAngle: number, start: PointShape, current: PointShape, size: { width: number; height: number }, shiftKey: boolean): number {
  const from = Math.atan2(start.y - size.height / 2, start.x - size.width / 2);
  const swing = Math.atan2(current.y - size.height / 2, current.x - size.width / 2) - from;
  const turned = baseAngle + Math.atan2(Math.sin(swing), Math.cos(swing));
  const step = Math.PI / (shiftKey ? 12 : 1800);
  return Math.max(-MAX_STRAIGHTEN, Math.min(MAX_STRAIGHTEN, Math.round(turned / step) * step)) || 0;
}

export function horizonCorrection(start: PointShape, end: PointShape): number {
  if (Math.hypot(end.x - start.x, end.y - start.y) < 2) return 0;
  let angle = Math.atan2(end.y - start.y, end.x - start.x);
  angle = ((angle + Math.PI * 5 / 4) % (Math.PI / 2)) - Math.PI / 4;
  return -angle;
}

/** The straighten angle that levels a line drawn over a photo already turned by `baseAngle`, kept within ±45°. */
export function horizonAngle(baseAngle: number, start: PointShape, end: PointShape): number {
  const angle = baseAngle + horizonCorrection(start, end);
  return Math.abs(angle) > Math.PI / 4 ? angle - Math.sign(angle) * Math.PI / 2 : angle;
}

/** Fits all four inverse-rotated corners inside the source while retaining the requested aspect. */
export function constrainRotatedCrop(rect: RectShape, size: { width: number; height: number }, angle: number): RectShape {
  if (!angle) return rect;
  const center = { x: size.width / 2, y: size.height / 2 };
  const requestedCenter = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  const sourceCenter = rotatePointAround(requestedCenter, center, -angle);
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const halfW = (c * rect.w + s * rect.h) / 2;
  const halfH = (s * rect.w + c * rect.h) / 2;
  const scale = Math.min(1, size.width / (2 * (Math.abs(sourceCenter.x - center.x) + halfW)), size.height / (2 * (Math.abs(sourceCenter.y - center.y) + halfH)));
  const cropCenter = { x: center.x + (requestedCenter.x - center.x) * scale, y: center.y + (requestedCenter.y - center.y) * scale };
  const w = rect.w * scale, h = rect.h * scale;
  return { x: cropCenter.x - w / 2, y: cropCenter.y - h / 2, w, h };
}

function rotatedCropFits(rect: RectShape, size: { width: number; height: number }, angle: number): boolean {
  const fitted = constrainRotatedCrop(rect, size, angle);
  return fitted.w === rect.w && fitted.h === rect.h;
}

/**
 * Arrow-key nudge of a straightened crop: slides the integer rect by up to
 * (dx, dy) whole pixels, stopping where a corner would leave the photo, so its
 * size never changes. Expects a rect that already fits (cropOutputRect).
 */
export function moveConstrainedRotatedCrop(rect: RectShape, dx: number, dy: number, size: { width: number; height: number }, angle: number): RectShape {
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  const at = (step: number) => ({ x: rect.x + Math.round(dx * step / steps), y: rect.y + Math.round(dy * step / steps), w: rect.w, h: rect.h });
  // The places a box fits form one convex region, so the fitting steps are one run from 0.
  let fits = 0, fails = steps + 1;
  while (fails - fits > 1) {
    const step = Math.floor((fits + fails) / 2);
    if (rotatedCropFits(at(step), size, angle)) fits = step; else fails = step;
  }
  return fits > 0 ? at(fits) : rect;
}

/** A pointer drag of a straightened crop: as the nudge, then along whichever axis still has room, so the box follows the edge. */
export function slideRotatedCrop(rect: RectShape, dx: number, dy: number, size: { width: number; height: number }, angle: number): RectShape {
  const target = { x: rect.x + Math.round(dx), y: rect.y + Math.round(dy) };
  const direct = moveConstrainedRotatedCrop(rect, target.x - rect.x, target.y - rect.y, size, angle);
  const across = moveConstrainedRotatedCrop(direct, target.x - direct.x, 0, size, angle);
  return moveConstrainedRotatedCrop(across, 0, target.y - across.y, size, angle);
}

/**
 * Grows or shrinks a straightened crop from `base` (which fits) towards `target`, stopping each side at the photo.
 * Refitting `target` with constrainRotatedCrop instead would scale it about its centre and drag the anchored side along.
 */
export function resizeRotatedCrop(base: RectShape, target: RectShape, size: { width: number; height: number }, angle: number, keepRatio: boolean): RectShape {
  if (!rotatedCropFits(base, size, angle)) return target;
  const goal = [target.x, target.y, target.x + target.w, target.y + target.h];
  let edges = [base.x, base.y, base.x + base.w, base.y + base.h];
  const rectOf = ([left, top, right, bottom]: number[]) => ({ x: left!, y: top!, w: right! - left!, h: bottom! - top! });
  for (const moving of keepRatio ? [[0, 1, 2, 3]] : [[0, 1, 2, 3], [0, 2], [1, 3]]) {
    const from = edges;
    const at = (t: number) => from.map((edge, index) => (moving.includes(index) ? edge + (goal[index]! - edge) * t : edge));
    if (rotatedCropFits(rectOf(at(1)), size, angle)) { edges = at(1); continue; }
    let fits = 0, fails = 1;
    for (let step = 0; step < 24; step++) {
      const t = (fits + fails) / 2;
      if (rotatedCropFits(rectOf(at(t)), size, angle)) fits = t; else fails = t;
    }
    edges = at(fits);
  }
  // Whole-pixel sides, rounded inwards, so a side that is not being dragged never flickers by a pixel.
  const inward = (value: number, round: (value: number) => number) => (Math.abs(value - Math.round(value)) < 1e-6 ? Math.round(value) : round(value));
  const left = inward(edges[0]!, Math.ceil), top = inward(edges[1]!, Math.ceil);
  return { x: left, y: top, w: Math.max(1, inward(edges[2]!, Math.floor) - left), h: Math.max(1, inward(edges[3]!, Math.floor) - top) };
}

interface CropDragOptions {
  /** The locked ratio, or null for Free. A lock always wins: Shift only makes a Free box square (drawn) or keeps its shape (resized). */
  ratio: number | null;
  shiftKey: boolean;
  /** Alt: from the centre outward. */
  altKey: boolean;
  size: { width: number; height: number };
  /** The straighten angle the corners must respect; 0 when empty corners are allowed. */
  angle: number;
}

/** The box a drag from `start` to `end` draws. A locked ratio stops at the photo's edge whole instead of being cut to another shape. */
export function drawnCropRect(start: PointShape, end: PointShape, { ratio, shiftKey, altKey, size, angle }: CropDragOptions): RectShape {
  const locked = ratio ?? (shiftKey ? 1 : null);
  const rect = constrainedRectFromPoints(start, end, { aspectRatio: locked, fromCenter: altKey });
  const inside = start.x >= 0 && start.y >= 0 && start.x <= size.width && start.y <= size.height;
  if (!inside || rect.w === 0 || rect.h === 0) return rect;
  let target = rect;
  if (locked) {
    const roomW = altKey ? 2 * Math.min(start.x, size.width - start.x) : rect.x < start.x ? start.x : size.width - start.x;
    const roomH = altKey ? 2 * Math.min(start.y, size.height - start.y) : rect.y < start.y ? start.y : size.height - start.y;
    const scale = Math.min(1, roomW / rect.w, roomH / rect.h);
    target = { x: start.x + (rect.x - start.x) * scale, y: start.y + (rect.y - start.y) * scale, w: rect.w * scale, h: rect.h * scale };
  }
  return angle ? resizeRotatedCrop({ x: start.x, y: start.y, w: 0, h: 0 }, target, size, angle, locked !== null) : target;
}

/** The box after its `handle` was dragged by (dx, dy) from `base`. */
export function resizedCropRect(base: RectShape, dx: number, dy: number, handle: RectResizeHandle, { ratio, shiftKey, altKey, size, angle }: CropDragOptions): RectShape {
  const locked = ratio ?? (shiftKey ? base.w / base.h : null);
  let target: RectShape;
  if (altKey) {
    const center = { x: base.x + base.w / 2, y: base.y + base.h / 2 };
    const grown = resizeRectFromHandle(base, 2 * dx, 2 * dy, handle, { aspectRatio: locked });
    const maxW = 2 * Math.min(center.x, size.width - center.x), maxH = 2 * Math.min(center.y, size.height - center.y);
    const scale = locked ? Math.min(1, maxW / grown.w, maxH / grown.h) : 1;
    const w = Math.min(maxW, grown.w * scale), h = Math.min(maxH, grown.h * scale);
    target = { x: center.x - w / 2, y: center.y - h / 2, w, h };
  } else {
    target = resizeRectFromHandle(base, dx, dy, handle, { aspectRatio: locked, bounds: size });
  }
  return angle ? resizeRotatedCrop(base, target, size, angle, locked !== null) : target;
}

/** Integer edges keep the visible pixel readout identical to the eventual History command. */
export function cropOutputRect(rect: RectShape, size: { width: number; height: number }, angle = 0, constrain = true): RectShape {
  if (![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || rect.w <= 0 || rect.h <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const fitted = constrain ? constrainRotatedCrop(rect, size, angle) : rect;
  const inward = constrain && angle !== 0;
  const x = Math.max(0, Math.min(size.width - 1, inward ? Math.ceil(fitted.x) : Math.round(fitted.x)));
  const y = Math.max(0, Math.min(size.height - 1, inward ? Math.ceil(fitted.y) : Math.round(fitted.y)));
  const right = Math.max(x + 1, Math.min(size.width, inward ? Math.floor(fitted.x + fitted.w) : Math.round(fitted.x + fitted.w)));
  const bottom = Math.max(y + 1, Math.min(size.height, inward ? Math.floor(fitted.y + fitted.h) : Math.round(fitted.y + fitted.h)));
  return { x, y, w: right - x, h: bottom - y };
}

/** The photo without its looks that have a mask in use, for `proposeStraightenForDocument`. */
export function documentForStraightenAuto(document: Document): Document {
  const misleads = (layer: Document['layers'][number]) => layer.type === 'adjustment' && layer.hasMask && layer.maskEnabled !== false;
  if (!document.layers.some(misleads)) return document;
  return { ...document, layers: document.layers.map(layer => misleads(layer) ? { ...layer, effects: [] } : layer) };
}

/**
 * Reads the photo without its masked looks first: the straight edge of such a mask is not a line in the photo, yet
 * it can outweigh the horizon. When that shows no line, the look may be what makes it visible, so the photo is read as shown.
 */
export function proposeStraightenForDocument<Proposal>(document: Document, read: (document: Document) => Proposal | null): Proposal | null {
  const bare = documentForStraightenAuto(document);
  return read(bare) ?? (bare === document ? null : read(document));
}

const rotationPreviews = new WeakMap<Document, { angle: number; preview: Document }>();

/** Layer transforms retain native resources; the same metadata renders a preview and the kept crop. */
export function documentForCropRotation(document: Document, angle: number): Document {
  if (!angle) return document;
  const cached = rotationPreviews.get(document);
  if (cached?.angle === angle) return cached.preview;
  const center = { x: document.width / 2, y: document.height / 2 };
  const preview = {
    ...document,
    layers: document.layers.map(layer => {
      // A look has no place of its own in the photo, but its mask turns with it.
      if (layer.type !== 'raster' && !layer.hasMask) return layer;
      const masked = mapLayerMaskOffset(layer, offset => rotatePointAround(offset, { x: 0, y: 0 }, angle));
      if (layer.quad) {
        const quad = layerQuadFromCorners(layer.quad.corners.map(point => rotatePointAround(point, center, angle)));
        return { ...masked, quad: quad ?? layer.quad };
      }
      const mapped = rotatePointAround(layerRotationCenter(layer), center, angle);
      return { ...masked, offset: { x: mapped.x - layer.size.w / 2, y: mapped.y - layer.size.h / 2 }, rotation: layer.rotation + angle };
    }),
    annotations: document.annotations.map(point => ({ ...point, ...rotatePointAround(point, center, angle) })),
  };
  rotationPreviews.set(document, { angle, preview });
  return preview;
}
