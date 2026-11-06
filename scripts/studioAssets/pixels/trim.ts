import { AssetHold, dimensions, raster, trimOptions, type Box, type Raster, type TrimOptions } from './contract';

export type TrimResult = {
  image: Raster;
  sourceBox: Box;
  placement: Box;
  discardedTransparentPixels: number;
  discardedHiddenRgbPixels: number;
};

/** Alpha defines the extent; all four bytes inside that rectangle survive. See STUDIO_PIXEL_RULES.md. */
export function trimAsset(source: Raster, options: TrimOptions): TrimResult {
  trimOptions(options);
  raster(source);
  let left = source.width, top = source.height, right = -1, bottom = -1;
  let hasAlphaSignal = false;
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      const alpha = source.data[(y * source.width + x) * 4 + 3]!;
      if (alpha < 255) hasAlphaSignal = true;
      if (alpha === 0) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
  }
  if (right < 0) throw new AssetHold('empty-asset');
  if (!hasAlphaSignal) throw new AssetHold('opaque-asset');
  const sourceBox = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  const minimumWidth = sourceBox.width + 2 * options.padding;
  const minimumHeight = sourceBox.height + 2 * options.padding;
  const width = options.canvas?.width ?? minimumWidth;
  const height = options.canvas?.height ?? minimumHeight;
  if (width < minimumWidth || height < minimumHeight) throw new AssetHold('canvas-too-small');
  dimensions(width, height);
  const placement = {
    x: Math.floor((width - sourceBox.width) / 2), y: Math.floor((height - sourceBox.height) / 2),
    width: sourceBox.width, height: sourceBox.height,
  };
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < sourceBox.height; y++) {
    const start = ((top + y) * source.width + left) * 4;
    data.set(source.data.subarray(start, start + sourceBox.width * 4), ((placement.y + y) * width + placement.x) * 4);
  }
  let discardedHiddenRgbPixels = 0;
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      if (x >= left && x <= right && y >= top && y <= bottom) continue;
      const i = (y * source.width + x) * 4;
      if (source.data[i] !== 0 || source.data[i + 1] !== 0 || source.data[i + 2] !== 0) discardedHiddenRgbPixels++;
    }
  }
  return { image: { width, height, data }, sourceBox, placement, discardedHiddenRgbPixels,
    discardedTransparentPixels: source.width * source.height - sourceBox.width * sourceBox.height };
}
