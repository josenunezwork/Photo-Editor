import type { RectShape, PointShape } from '@/model/Selection';
import type { Document } from '@/model/Document';
import { rotatePointAround, layerRotationCenter } from '@/lib/layer/layerTransform';
import { layerQuadFromCorners } from '@/lib/layer/layerQuad';

export function horizonCorrection(start: PointShape, end: PointShape): number {
  if (Math.hypot(end.x - start.x, end.y - start.y) < 2) return 0;
  let angle = Math.atan2(end.y - start.y, end.x - start.x);
  angle = ((angle + Math.PI * 5 / 4) % (Math.PI / 2)) - Math.PI / 4;
  return -angle;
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

/** Layer transforms retain native resources; the same metadata renders a preview and the kept crop. */
export function documentForCropRotation(document: Document, angle: number): Document {
  if (!angle) return document;
  const center = { x: document.width / 2, y: document.height / 2 };
  return {
    ...document,
    layers: document.layers.map(layer => {
      if (layer.type !== 'raster') return layer;
      if (layer.quad) {
        const quad = layerQuadFromCorners(layer.quad.corners.map(point => rotatePointAround(point, center, angle)));
        return { ...layer, quad: quad ?? layer.quad };
      }
      const mapped = rotatePointAround(layerRotationCenter(layer), center, angle);
      return { ...layer, offset: { x: mapped.x - layer.size.w / 2, y: mapped.y - layer.size.h / 2 }, rotation: layer.rotation + angle };
    }),
    annotations: document.annotations.map(point => ({ ...point, ...rotatePointAround(point, center, angle) })),
  };
}
