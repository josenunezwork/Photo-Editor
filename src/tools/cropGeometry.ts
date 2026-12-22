import type { RectShape, PointShape } from '@/model/Selection';
import type { Document } from '@/model/Document';
import { rotatePointAround, layerRotationCenter } from '@/lib/layer/layerTransform';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';
import { mapLayerMaskOffset } from '@/lib/document/documentReorientation';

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

/**
 * Arrow-key nudge of a straightened crop: slides the integer rect by up to
 * (dx, dy) whole pixels, stopping where a corner would leave the photo, so its
 * size never changes. Expects a rect that already fits (cropOutputRect).
 */
export function moveConstrainedRotatedCrop(rect: RectShape, dx: number, dy: number, size: { width: number; height: number }, angle: number): RectShape {
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  for (let step = steps; step > 0; step--) {
    const candidate = { x: rect.x + Math.round(dx * step / steps), y: rect.y + Math.round(dy * step / steps), w: rect.w, h: rect.h };
    const fitted = constrainRotatedCrop(candidate, size, angle);
    if (fitted.w === candidate.w && fitted.h === candidate.h) return candidate;
  }
  return rect;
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

/**
 * The photo as Straighten Auto reads it: a look with a mask changes nothing. The straight edge of such a mask
 * is not a line in the photo, yet it can outweigh the horizon.
 */
export function documentForStraightenAuto(document: Document): Document {
  if (!document.layers.some(layer => layer.type === 'adjustment' && layer.hasMask)) return document;
  return { ...document, layers: document.layers.map(layer => layer.type === 'adjustment' && layer.hasMask ? { ...layer, effects: [] } : layer) };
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
