import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { cropOutputForV1, cropRectFromOperationV1 } from '@/lib/automation/agent/creativePartner/cropOperationRect';
import { reachesPastPhoto, setGeometryOf, setMatchRedrawOf, type SetMatchRedraw } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { CropOperation } from '@/lib/document/documentGeometry';
import { CROP_TIP_FOCAL, cropOutputRect } from '@/tools/cropOutput';
import { redrawForSet } from './redrawForSet';

type Size = Readonly<{ width: number; height: number }>;
/** A frame, with what a set match changes in the pixels while cutting it. */
export type AskSetFrame = CropOperation & { readonly redraw?: SetMatchRedraw };

/**
 * The frame a set draft's crop and straighten leave of a photo, or null when they leave it whole. The tile's preview,
 * the 100% view and Keep all read it from here, each at its own size, so none can cut a different place from the
 * others: `reviewed` is the size the operations were written in, `target` the size being cut.
 */
export function askSetFrame(target: Size, operations: readonly CreativeAssignmentOperationValueV1[], reviewed: Size = target): AskSetFrame | null {
  const { crop, straighten } = setGeometryOf(operations);
  if (!crop && !straighten) return null;
  const angle = straighten ? (straighten.angleMillidegrees * Math.PI) / 180_000 : 0;
  const tip = straighten ? ((straighten.tipMillidegrees ?? 0) * Math.PI) / 180_000 : 0;
  const scaleX = target.width / reviewed.width, scaleY = target.height / reviewed.height;
  const redraw = crop && setMatchRedrawOf(crop);
  if (crop && !straighten && (redraw || reachesPastPhoto(crop))) {
    const x = Math.round(crop.leftPixels * scaleX), y = Math.round(crop.topPixels * scaleY);
    return { kind: 'crop', x, y, width: target.width - Math.round(crop.rightPixels * scaleX) - x, height: target.height - Math.round(crop.bottomPixels * scaleY) - y, ...(redraw ? { redraw } : {}) };
  }
  const rect = cropRectFromOperationV1(reviewed, crop);
  const out = cropOutputRect({ x: rect.x * scaleX, y: rect.y * scaleY, w: rect.w * scaleX, h: rect.h * scaleY }, target, angle, true, tip);
  if (crop && crop.aspectWidth > 0 && crop.aspectWidth === crop.aspectHeight && out.w !== out.h) {
    // Rounding each edge alone can leave a square one pixel off, which a square output size would refuse.
    const side = Math.min(out.w, out.h);
    out.x += Math.floor((out.w - side) / 2);
    out.y += Math.floor((out.h - side) / 2);
    out.w = out.h = side;
  }
  const square = crop?.outputSquarePixels ?? 0;
  if (!angle && !tip && !square && out.x === 0 && out.y === 0 && out.w === target.width && out.h === target.height) return null;
  return { kind: 'crop', x: out.x, y: out.y, width: out.w, height: out.h, ...(angle ? { angle } : {}), ...(tip ? { tip } : {}), ...cropOutputForV1(out, crop) };
}

/** The pixels themselves change, and not only which of them the frame shows. */
export const frameRedraws = ({ x, y, width, height, redraw }: AskSetFrame, size: Size): boolean => redraw !== undefined || x < 0 || y < 0 || x + width > size.width || y + height > size.height;

/** The frame cut from a photo's pixels, for a preview. An unturned frame copies pixels; a turned or tipped one samples them in linear light. */
export function cutAskSetFrame(rgba: Uint8Array, size: Size, frame: AskSetFrame): { readonly width: number; readonly height: number; readonly data: Uint8Array; readonly torn?: boolean } {
  const { x: left, y: top, width, height } = frame;
  if (frameRedraws(frame, size)) return { width, height, ...redrawForSet(rgba, size, frame) };
  const data = new Uint8Array(width * height * 4);
  const angle = frame.angle ?? 0, tip = frame.tip ?? 0;
  if (!angle && !tip) {
    for (let y = 0; y < height; y += 1) {
      const from = ((top + y) * size.width + left) * 4;
      data.set(rgba.subarray(from, from + width * 4), y * width * 4);
    }
    return { width, height, data };
  }
  const cos = Math.cos(-angle), sin = Math.sin(-angle);
  const sinTip = Math.sin(tip), cosTip = Math.cos(tip);
  const focal = CROP_TIP_FOCAL * Math.max(size.width, size.height);
  const cx = size.width / 2, cy = size.height / 2;
  const linear = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let dx = left + x + 0.5 - cx, dy = top + y + 0.5 - cy;
      if (tip) {
        const w = 1 + (sinTip / focal) * dy;
        if (!(w > 1e-6)) continue;
        dx /= w;
        dy = (dy * cosTip) / w;
      }
      const sx = Math.max(0, Math.min(size.width - 1, cx + dx * cos - dy * sin - 0.5));
      const sy = Math.max(0, Math.min(size.height - 1, cy + dx * sin + dy * cos - 0.5));
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = Math.min(size.width - 1, x0 + 1), y1 = Math.min(size.height - 1, y0 + 1);
      const fx = sx - x0, fy = sy - y0;
      let r = 0, g = 0, b = 0, a = 0;
      for (const [px, py, weight] of [[x0, y0, (1 - fx) * (1 - fy)], [x1, y0, fx * (1 - fy)], [x0, y1, (1 - fx) * fy], [x1, y1, fx * fy]] as const) {
        const p = (py * size.width + px) * 4;
        const alpha = rgba[p + 3]! / 255 * weight;
        r += linear[rgba[p]!]! * alpha;
        g += linear[rgba[p + 1]!]! * alpha;
        b += linear[rgba[p + 2]!]! * alpha;
        a += alpha;
      }
      const p = (y * width + x) * 4;
      if (a <= 0) continue;
      data[p] = Math.round(linearToSrgbChannel(r / a) * 255);
      data[p + 1] = Math.round(linearToSrgbChannel(g / a) * 255);
      data[p + 2] = Math.round(linearToSrgbChannel(b / a) * 255);
      data[p + 3] = Math.round(a * 255);
    }
  }
  return { width, height, data };
}
