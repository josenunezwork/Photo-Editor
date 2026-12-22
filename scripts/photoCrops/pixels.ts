import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { resampleSourceOpaque } from '@/lib/marketplace/resample';
import type { Raster } from '../graphicsPack/decode';
import { checkPixels, type FitPlan } from '../graphicsPack/render';
import { crop } from '../studioAssets/images';
import type { Box } from './geometry';
import { demand, type Target } from './contract';

/**
 * `planFit` for a crop that already has the target's exact shape, so nothing is padded. It is separate because
 * `planFit` refuses sources over 16 MP; the memory here is the crop copy plus a few rows of filter state.
 */
export function planCrop(source: { width: number; height: number }, target: Target): FitPlan {
  const { width: dw, height: dh } = target, { width: sw, height: sh } = source, scale = Math.min(dw / sw, dh / sh);
  demand(scale <= 1, 'upscale-required');
  const span = Math.ceil(2 / scale) + 1;
  const translateX = Math.floor(Math.max(0, (dw - sw * scale) / 2)), translateY = Math.floor(Math.max(0, (dh - sh * scale) / 2));
  return { work: dh * Math.min(sh, span) * sw + dw * Math.min(sw, span) * dh, scratchBytes: sw * sh * 4 + dw * dh * 16,
    transform: { scale, translateX, translateY, canvas: { width: dw, height: dh }, mode: 'centre',
      placedBox: { left: translateX, top: translateY, right: translateX + sw * scale, bottom: translateY + sh * scale } } };
}
/**
 * Whether a crop slices something the marks missed: a second item, or part of the product outside a poor mask. Only a
 * photo on a plain backdrop can tell; there, a line of backdrop is all that a new edge should cross.
 */
export function cutsThrough({ data, width, height }: Raster, box: Box): boolean {
  const line = (x0: number, y0: number, x1: number, y1: number): number[] => {
    const at: number[] = []; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) at.push((y * width + x) * 4); return at;
  };
  const frame = [...line(0, 0, width - 1, 0), ...line(0, height - 1, width - 1, height - 1), ...line(0, 0, 0, height - 1), ...line(width - 1, 0, width - 1, height - 1)];
  const backdrop = [0, 1, 2].map(c => frame.map(i => data[i + c]!).sort((a, b) => a - b)[frame.length >> 1]!);
  const away = (i: number, by: number): boolean => backdrop.some((v, c) => Math.abs(data[i + c]! - v) > by);
  if (frame.filter(i => away(i, 24)).length > frame.length * 0.1) return false;
  const { left, top, right, bottom } = box, edges: number[][] = [];
  if (left > 0) edges.push(line(left, top, left, bottom - 1)); if (right < width) edges.push(line(right - 1, top, right - 1, bottom - 1));
  if (top > 0) edges.push(line(left, top, right - 1, top)); if (bottom < height) edges.push(line(left, bottom - 1, right - 1, bottom - 1));
  return edges.some(edge => edge.filter(i => away(i, 40)).length > edge.length * 0.015);
}
export function releaseRaster(raster: Raster): void {
  const { buffer, byteOffset, byteLength } = raster.data;
  if (buffer instanceof ArrayBuffer && byteOffset === 0 && byteLength === buffer.byteLength) structuredClone(buffer, { transfer: [buffer] });
}
export function renderCrop(source: Raster, box: Box, target: Target) {
  const width = box.right - box.left, height = box.bottom - box.top;
  demand(Object.values(box).every(Number.isSafeInteger) && box.left >= 0 && box.top >= 0 && box.right <= source.width
    && box.bottom <= source.height && width >= target.width && height >= target.height
    && width * target.height === height * target.width, 'unsafe-render-region');
  const raster: Raster = { format: 'png', ...crop(source, { x: box.left, y: box.top, width, height }) };
  const t = { id: target.name, width: target.width, height: target.height, background: 'white' as const };
  const plan = planCrop(raster, target);
  demand(plan.transform.translateX === 0 && plan.transform.translateY === 0, 'unexpected-crop-padding');
  const data = resampleSourceOpaque(raster, plan.transform);
  const bytes = Buffer.from(encodeRgba8Png({ width: target.width, height: target.height, data }));
  const checks = checkPixels(bytes, data, raster, t, plan);
  demand(checks.paddingPixels === 0, 'outside-crop-sample');
  releaseRaster(raster);
  return { bytes, checks, work: plan.work };
}
