import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { resampleSourceOpaque } from '@/lib/marketplace/resample';
import { decodeSource, type Raster } from '../graphicsPack/decode';
import { planFit, checkPixels } from '../graphicsPack/render';
import { crop } from '../studioAssets/images';
import type { Box } from './geometry';
import { demand, type Target } from './contract';

export async function admit(bytes: Buffer): Promise<Raster> {
  const image = await decodeSource(bytes);
  for (let i = 3; i < image.data.length; i += 4) demand(image.data[i] === 255, 'source-alpha-not-opaque');
  return image;
}
export function renderCrop(source: Raster, box: Box, target: Target) {
  const width = box.right - box.left, height = box.bottom - box.top;
  demand(Object.values(box).every(Number.isSafeInteger) && box.left >= 0 && box.top >= 0 && box.right <= source.width
    && box.bottom <= source.height && width >= target.width && height >= target.height
    && width * target.height === height * target.width, 'unsafe-render-region');
  const raster: Raster = { format: 'png', ...crop(source, { x: box.left, y: box.top, width, height }) };
  const t = { id: target.name, width: target.width, height: target.height, background: 'white' as const };
  const plan = planFit(raster, t);
  demand(plan.transform.translateX === 0 && plan.transform.translateY === 0, 'unexpected-crop-padding');
  const data = resampleSourceOpaque(raster, plan.transform);
  const bytes = Buffer.from(encodeRgba8Png({ width: target.width, height: target.height, data }));
  const checks = checkPixels(bytes, data, raster, t, plan);
  demand(checks.paddingPixels === 0, 'outside-crop-sample');
  return { bytes, checks, work: plan.work };
}
