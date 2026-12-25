import type { RectShape } from '@/model/Selection';
import { rotatePointAround } from '@/lib/layer/layerTransform';

// Apart from cropGeometry so a worker can cut a crop without the crop tool's own imports.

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

/** Integer edges keep the visible pixel readout identical to the eventual History command. */
export function cropOutputRect(rect: RectShape, size: { width: number; height: number }, angle = 0, constrain = true): RectShape {
  if (![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || rect.w <= 0 || rect.h <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const fitted = constrain ? constrainRotatedCrop(rect, size, angle) : rect;
  const inward = constrain && angle !== 0;
  const x = Math.max(0, Math.min(size.width - 1, inward ? Math.ceil(fitted.x) : Math.round(fitted.x)));
  const y = Math.max(0, Math.min(size.height - 1, inward ? Math.ceil(fitted.y) : Math.round(fitted.y)));
  const right = Math.max(x + 1, Math.min(size.width, inward ? Math.floor(fitted.x + fitted.w) : Math.round(fitted.x + fitted.w)));
  const bottom = Math.max(y + 1, Math.min(size.height, inward ? Math.floor(fitted.y + fitted.h) : Math.round(fitted.y + fitted.h)));
  const w = right - x, h = bottom - y;
  if (!inward) return { x, y, w, h };
  // Each side lost a different fraction of a pixel: the longer one gives up the rest, so 4:5 stays 4:5.
  const keptW = Math.max(1, Math.min(w, Math.round(h * rect.w / rect.h))), keptH = Math.max(1, Math.min(h, Math.round(w * rect.h / rect.w)));
  return { x: x + Math.floor((w - keptW) / 2), y: y + Math.floor((h - keptH) / 2), w: keptW, h: keptH };
}
