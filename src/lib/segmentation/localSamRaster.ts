import { METHOD_SAM_MAX_DIMENSION, METHOD_SAM_MAX_PIXELS } from '@/lib/automation/generalImage/methodSamProtocol';

type SamRaster = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };

/** Area-average downscale so the SAM wire limits (4.19 MP, 8192 px) hold; returns the scale used. */
export function downscaleForSam(source: SamRaster): { raster: SamRaster; scale: number } {
  const scale = Math.min(1, Math.sqrt(METHOD_SAM_MAX_PIXELS / (source.width * source.height)), METHOD_SAM_MAX_DIMENSION / Math.max(source.width, source.height));
  if (scale >= 1) return { raster: source, scale: 1 };
  const width = Math.max(1, Math.floor(source.width * scale)); const height = Math.max(1, Math.floor(source.height * scale));
  const rgba = new Uint8Array(width * height * 4);
  const fx = source.width / width; const fy = source.height / height;
  for (let y = 0; y < height; y++) {
    const sy0 = Math.floor(y * fy); const sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < width; x++) {
      const sx0 = Math.floor(x * fx); const sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * fx));
      const sums = [0, 0, 0, 0]; let n = 0;
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) { const i = (sy * source.width + sx) * 4; sums[0]! += source.rgba[i]!; sums[1]! += source.rgba[i + 1]!; sums[2]! += source.rgba[i + 2]!; sums[3]! += source.rgba[i + 3]!; n += 1; }
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) rgba[o + c] = Math.round(sums[c]! / n);
    }
  }
  return { raster: { width, height, rgba }, scale: width / source.width };
}
