import type { RectShape, PointShape } from '@/model/Selection';
import type { Document } from '@/model/Document';
import { constrainedRectFromPoints, resizeRectFromHandle, type RectResizeHandle } from '@/lib/rect';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { constrainRotatedCrop, cropMapPoint, cropOutputRect, MAX_CROP_TIP } from './cropOutput';
import { layerDocumentCorners, rotatePointAround, layerRotationCenter } from '@/lib/layer/layerTransform';
import { homographyFromRect, invertHomography } from '@/lib/homography';
import { composeHomography, rebaseAdjustmentAreas, unitRectMap } from '@/model/AdjustmentArea';
import { moveAddedLight } from '@/model/AddedLight';
import { layerQuadFromCorners, quadTransform } from '@/lib/layer/layerQuad';
import { layerWithMappedAreas, rotationMap } from '@/lib/layer/layerSetTransform';
import { mapLayerMaskOffset } from '@/lib/document/documentReorientation';

export { constrainRotatedCrop, cropOutputRect };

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

function rotatedCropFits(rect: RectShape, size: { width: number; height: number }, angle: number, tip = 0): boolean {
  const fitted = constrainRotatedCrop(rect, size, angle, tip);
  return fitted.w === rect.w && fitted.h === rect.h;
}

/**
 * Arrow-key nudge of a straightened crop: slides the integer rect by up to
 * (dx, dy) whole pixels, stopping where a corner would leave the photo, so its
 * size never changes. Expects a rect that already fits (cropOutputRect).
 */
export function moveConstrainedRotatedCrop(rect: RectShape, dx: number, dy: number, size: { width: number; height: number }, angle: number, tip = 0): RectShape {
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  const at = (step: number) => ({ x: rect.x + Math.round(dx * step / steps), y: rect.y + Math.round(dy * step / steps), w: rect.w, h: rect.h });
  // The places a box fits form one convex region, so the fitting steps are one run from 0.
  let fits = 0, fails = steps + 1;
  while (fails - fits > 1) {
    const step = Math.floor((fits + fails) / 2);
    if (rotatedCropFits(at(step), size, angle, tip)) fits = step; else fails = step;
  }
  return fits > 0 ? at(fits) : rect;
}

/** A pointer drag of a straightened crop: as the nudge, then along whichever axis still has room, so the box follows the edge. */
export function slideRotatedCrop(rect: RectShape, dx: number, dy: number, size: { width: number; height: number }, angle: number, tip = 0): RectShape {
  const target = { x: rect.x + Math.round(dx), y: rect.y + Math.round(dy) };
  const direct = moveConstrainedRotatedCrop(rect, target.x - rect.x, target.y - rect.y, size, angle, tip);
  const across = moveConstrainedRotatedCrop(direct, target.x - direct.x, 0, size, angle, tip);
  return moveConstrainedRotatedCrop(across, 0, target.y - across.y, size, angle, tip);
}

/**
 * Grows or shrinks a straightened crop from `base` (which fits) towards `target`, stopping each side at the photo.
 * Refitting `target` with constrainRotatedCrop instead would scale it about its centre and drag the anchored side along.
 */
export function resizeRotatedCrop(base: RectShape, target: RectShape, size: { width: number; height: number }, angle: number, keepRatio: boolean, tip = 0): RectShape {
  if (!rotatedCropFits(base, size, angle, tip)) return target;
  const goal = [target.x, target.y, target.x + target.w, target.y + target.h];
  let edges = [base.x, base.y, base.x + base.w, base.y + base.h];
  const rectOf = ([left, top, right, bottom]: number[]) => ({ x: left!, y: top!, w: right! - left!, h: bottom! - top! });
  for (const moving of keepRatio ? [[0, 1, 2, 3]] : [[0, 1, 2, 3], [0, 2], [1, 3]]) {
    const from = edges;
    const at = (t: number) => from.map((edge, index) => (moving.includes(index) ? edge + (goal[index]! - edge) * t : edge));
    if (rotatedCropFits(rectOf(at(1)), size, angle, tip)) { edges = at(1); continue; }
    let fits = 0, fails = 1;
    for (let step = 0; step < 24; step++) {
      const t = (fits + fails) / 2;
      if (rotatedCropFits(rectOf(at(t)), size, angle, tip)) fits = t; else fails = t;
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
  /** The vertical pitch correction the corners must respect; 0 when empty corners are allowed. */
  tip?: number;
}

/** The box a drag from `start` to `end` draws. A locked ratio stops at the photo's edge whole instead of being cut to another shape. */
export function drawnCropRect(start: PointShape, end: PointShape, { ratio, shiftKey, altKey, size, angle, tip = 0 }: CropDragOptions): RectShape {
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
  return angle || tip ? resizeRotatedCrop({ x: start.x, y: start.y, w: 0, h: 0 }, target, size, angle, locked !== null, tip) : target;
}

/** The box after its `handle` was dragged by (dx, dy) from `base`. */
export function resizedCropRect(base: RectShape, dx: number, dy: number, handle: RectResizeHandle, { ratio, shiftKey, altKey, size, angle, tip = 0 }: CropDragOptions): RectShape {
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
  return angle || tip ? resizeRotatedCrop(base, target, size, angle, locked !== null, tip) : target;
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

/** True when a document-grid or offset raster mask would detach because tipped crop commit does not yet resample it. */
export function documentHasMaskIncompatibleWithTip(document: Document): boolean {
  return document.layers.some(layer => {
    if (!layer.hasMask) return false;
    if (layer.type !== 'raster') return true;
    const offset = layer.maskProperties?.offset;
    return Boolean(offset && (offset.x !== 0 || offset.y !== 0));
  });
}

/**
 * True when every raster layer stays in front of the horizon with an invertible quad and Reveal All bounds inside
 * `MAX_PROJECT_DIMENSION`, and no mask would detach on commit.
 */
export function canApplyCropTip(document: Document, angle: number, tip: number): boolean {
  if (!tip) return true;
  if (!Number.isFinite(tip) || Math.abs(tip) > MAX_CROP_TIP || documentHasMaskIncompatibleWithTip(document)) return false;
  let minX = 0, minY = 0, maxX = document.width, maxY = document.height;
  for (const layer of document.layers) {
    if (layer.type !== 'raster') continue;
    const mapped = layerDocumentCorners(layer).map(point => cropMapPoint(point, document, angle, tip));
    const quad = layerQuadFromCorners(mapped);
    if (!quad || !quadTransform({ size: layer.size, quad })) return false;
    for (const point of mapped) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  return maxX - minX <= MAX_PROJECT_DIMENSION && maxY - minY <= MAX_PROJECT_DIMENSION;
}

const rotationPreviews = new WeakMap<Document, { angle: number; tip: number; preview: Document }>();

/** Layer transforms retain native resources; the same metadata renders a preview and the kept crop. */
export function documentForCropRotation(document: Document, angle: number, tip = 0): Document {
  if (!angle && !tip) return document;
  const cached = rotationPreviews.get(document);
  if (cached?.angle === angle && cached.tip === tip) return cached.preview;
  const center = { x: document.width / 2, y: document.height / 2 };
  const map = (point: PointShape) => cropMapPoint(point, document, angle, tip);
  const activeTip = tip && document.layers.every(layer => {
    if (layer.type !== 'raster') return true;
    const quad = layerQuadFromCorners(layerDocumentCorners(layer).map(map));
    return Boolean(quad && quadTransform({ size: layer.size, quad }));
  }) ? tip : 0;
  const effectiveMap = activeTip ? map : (point: PointShape) => rotatePointAround(point, center, angle);
  const unit = unitRectMap(0, 0, document.width, document.height);
  const tipForward = activeTip ? homographyFromRect(document.width, document.height, [
    effectiveMap({ x: 0, y: 0 }), effectiveMap({ x: document.width, y: 0 }),
    effectiveMap({ x: document.width, y: document.height }), effectiveMap({ x: 0, y: document.height }),
  ]) : null;
  const tipBack = tipForward ? invertHomography(tipForward) : null;
  const preview = {
    ...document,
    layers: document.layers.map(source => {
      const layer = !activeTip ? layerWithMappedAreas(source, rotationMap(center, angle), document)
        : source.type === 'raster' ? source
          : {
              ...source,
              ...(tipBack ? { effects: rebaseAdjustmentAreas(source.effects, unit, composeHomography(tipBack, unit)) } : {}),
              ...(source.addedLight ? { addedLight: moveAddedLight(source.addedLight, effectiveMap, { w: document.width, h: document.height }, { w: document.width, h: document.height }) } : {}),
            };
      // A look has no place of its own in the photo, but its mask turns with it.
      if (layer.type !== 'raster' && !layer.hasMask) return layer;
      const masked = mapLayerMaskOffset(layer, offset => rotatePointAround(offset, { x: 0, y: 0 }, angle));
      if (activeTip) {
        const quad = layerQuadFromCorners(layerDocumentCorners(layer).map(effectiveMap));
        return quad && quadTransform({ size: layer.size, quad }) ? { ...masked, quad } : masked;
      }
      if (layer.quad) {
        const quad = layerQuadFromCorners(layer.quad.corners.map(point => rotatePointAround(point, center, angle)));
        return { ...masked, quad: quad ?? layer.quad };
      }
      const mapped = rotatePointAround(layerRotationCenter(layer), center, angle);
      return { ...masked, offset: { x: mapped.x - layer.size.w / 2, y: mapped.y - layer.size.h / 2 }, rotation: layer.rotation + angle };
    }),
    annotations: document.annotations.map(point => ({ ...point, ...effectiveMap(point) })),
  };
  rotationPreviews.set(document, { angle, tip, preview });
  return preview;
}
