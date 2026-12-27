import type { PointShape, RectShape } from '@/model/Selection';
import { rotatePointAround } from '@/lib/layer/layerTransform';

// Apart from cropGeometry so a worker can cut a crop without the crop tool's own imports.

/** Assumed focal length as a share of the photo's longer side (~30 mm equivalent), so tipping keeps proportions true. */
export const CROP_TIP_FOCAL = 0.85;
/** Steepest vertical pitch a crop may correct; keeps every corner well clear of the horizon. */
export const MAX_CROP_TIP = 25 * Math.PI / 180;

/** Maps a source point through turn (`angle`) then vertical pitch correction (`tip`) about the middle of `size`. */
export function cropMapPoint(point: PointShape, size: { width: number; height: number }, angle = 0, tip = 0): PointShape {
  const center = { x: size.width / 2, y: size.height / 2 };
  const turned = angle ? rotatePointAround(point, center, angle) : point;
  if (!tip) return turned;
  const focal = CROP_TIP_FOCAL * Math.max(size.width, size.height);
  const dx = turned.x - center.x, dy = turned.y - center.y;
  const w = 1 - (Math.tan(tip) / focal) * dy;
  if (!(w > 1e-6)) return { x: NaN, y: NaN };
  return { x: center.x + dx / w, y: center.y + (dy / Math.cos(tip)) / w };
}

/** Inverse of `cropMapPoint`; null if `point` lies on or past the horizon. */
export function cropInversePoint(point: PointShape, size: { width: number; height: number }, angle = 0, tip = 0): PointShape | null {
  const center = { x: size.width / 2, y: size.height / 2 };
  let unTipped = point;
  if (tip) {
    const focal = CROP_TIP_FOCAL * Math.max(size.width, size.height);
    const dx = point.x - center.x, dy = point.y - center.y;
    const w = 1 + (Math.sin(tip) / focal) * dy;
    if (!(w > 1e-6)) return null;
    unTipped = { x: center.x + dx / w, y: center.y + (dy * Math.cos(tip)) / w };
  }
  return angle ? rotatePointAround(unTipped, center, -angle) : unTipped;
}

function tippedRectFits(rect: RectShape, size: { width: number; height: number }, angle: number, tip: number): boolean {
  const corners: readonly PointShape[] = [
    { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y },
    { x: rect.x + rect.w, y: rect.y + rect.h }, { x: rect.x, y: rect.y + rect.h },
  ];
  return corners.every(corner => {
    const src = cropInversePoint(corner, size, angle, tip);
    return src !== null && src.x >= -1e-9 && src.y >= -1e-9 && src.x <= size.width + 1e-9 && src.y <= size.height + 1e-9;
  });
}

/** Fits all four inverse-mapped corners inside the source while retaining the requested aspect. */
export function constrainRotatedCrop(rect: RectShape, size: { width: number; height: number }, angle: number, tip = 0): RectShape {
  if (!angle && !tip) return rect;
  const center = { x: size.width / 2, y: size.height / 2 };
  const requestedCenter = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  if (!tip) {
    const sourceCenter = rotatePointAround(requestedCenter, center, -angle);
    const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
    const halfW = (c * rect.w + s * rect.h) / 2;
    const halfH = (s * rect.w + c * rect.h) / 2;
    const scale = Math.min(1, size.width / (2 * (Math.abs(sourceCenter.x - center.x) + halfW)), size.height / (2 * (Math.abs(sourceCenter.y - center.y) + halfH)));
    const cropCenter = { x: center.x + (requestedCenter.x - center.x) * scale, y: center.y + (requestedCenter.y - center.y) * scale };
    const w = rect.w * scale, h = rect.h * scale;
    return { x: cropCenter.x - w / 2, y: cropCenter.y - h / 2, w, h };
  }
  if (tippedRectFits(rect, size, angle, tip)) return rect;
  const at = (scale: number): RectShape => {
    const cropCenter = { x: center.x + (requestedCenter.x - center.x) * scale, y: center.y + (requestedCenter.y - center.y) * scale };
    const w = rect.w * scale, h = rect.h * scale;
    return { x: cropCenter.x - w / 2, y: cropCenter.y - h / 2, w, h };
  };
  let low = 0, high = 1;
  for (let step = 0; step < 28; step += 1) {
    const mid = (low + high) / 2;
    if (tippedRectFits(at(mid), size, angle, tip)) low = mid; else high = mid;
  }
  return at(low);
}

/** Integer edges keep the visible pixel readout identical to the eventual History command. */
export function cropOutputRect(rect: RectShape, size: { width: number; height: number }, angle = 0, constrain = true, tip = 0): RectShape {
  if (![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || rect.w <= 0 || rect.h <= 0) return { x: 0, y: 0, w: 0, h: 0 };
  const fitted = constrain ? constrainRotatedCrop(rect, size, angle, tip) : rect;
  const inward = constrain && (angle !== 0 || tip !== 0);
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
