import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { AssetHold, markOptions, raster, VISIBILITY_RULE, type Box, type MarkOptions, type Raster } from './contract';

export type MarkResult = { image: Raster; placement: Box; visibleChangedPixels: number };

const linearBytes = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinearChannel(byte / 255));

export function compositeByte(before: number, mark: number, alpha: number): number {
  const linear = linearBytes[mark]! * alpha + linearBytes[before]! * (1 - alpha);
  return Math.round(255 * linearToSrgbChannel(linear));
}

export function markPlacement(source: Pick<Raster, 'width' | 'height'>, mark: Pick<Raster, 'width' | 'height'>, options: MarkOptions): Box {
  const x = options.anchor.endsWith('left') ? options.inset : source.width - mark.width - options.inset;
  const y = options.anchor.startsWith('top') ? options.inset : source.height - mark.height - options.inset;
  if (x < 0 || y < 0 || x + mark.width > source.width || y + mark.height > source.height) {
    throw new AssetHold('placement-out-of-bounds');
  }
  return { x, y, width: mark.width, height: mark.height };
}

/** Native source-over on opaque photos; zero-alpha logo pixels never enter color math. */
export function markPhoto(source: Raster, mark: Raster, options: MarkOptions): MarkResult {
  markOptions(options);
  raster(source); raster(mark);
  for (let i = 3; i < source.data.length; i += 4) {
    if (source.data[i] !== 255) throw new AssetHold('nonopaque-photo');
  }
  let coveredPixels = 0;
  for (let i = 3; i < mark.data.length; i += 4) if (mark.data[i] !== 0) coveredPixels++;
  if (coveredPixels === 0) throw new AssetHold('empty-mark');
  const placement = markPlacement(source, mark, options);
  const { x, y } = placement;
  // Uint8Array construction copies even when the caller supplies a Node Buffer view.
  const data = new Uint8Array(source.data);
  const opacity = options.opacity / 100;
  let changedPixels = 0, visibleChangedPixels = 0;
  for (let my = 0; my < mark.height; my++) {
    for (let mx = 0; mx < mark.width; mx++) {
      const mi = (my * mark.width + mx) * 4;
      if (mark.data[mi + 3] === 0) continue;
      const alpha = (mark.data[mi + 3]! / 255) * opacity;
      const si = ((y + my) * source.width + x + mx) * 4;
      let delta = 0;
      for (let c = 0; c < 3; c++) {
        const before = source.data[si + c]!;
        const after = compositeByte(before, mark.data[mi + c]!, alpha);
        data[si + c] = after;
        delta = Math.max(delta, Math.abs(after - before));
      }
      if (delta > 0) changedPixels++;
      if (delta >= VISIBILITY_RULE.channelDelta) visibleChangedPixels++;
    }
  }
  if (changedPixels === 0) throw new AssetHold('no-realized-change');
  if (visibleChangedPixels < Math.max(1, Math.ceil(coveredPixels * VISIBILITY_RULE.coverageFraction))) {
    throw new AssetHold('insufficient-visible-change');
  }
  return { image: { width: source.width, height: source.height, data }, placement, visibleChangedPixels };
}
