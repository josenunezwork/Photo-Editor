import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

/** Corner radius in layer-local px for a frame of this size. */
export function designCornerRadiusPixelsV2(radiusPm: number, width: number, height: number): number {
  return (radiusPm * Math.min(width, height)) / 20_000;
}

function channels(hex: string): readonly [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * A resolved token as straight-sRGB RGBA bytes — the form the background layer
 * is filled with. Straight, not premultiplied, because that is what every raster
 * layer in this editor carries and what `renderTextToPixels` produces.
 */
export function designColorBytesV2(hex: string, alphaBp: number): readonly [number, number, number, number] {
  const [red, green, blue] = channels(hex);
  return [red, green, blue, Math.round((Math.max(0, Math.min(10_000, alphaBp)) * 255) / 10_000)];
}

/**
 * The midpoint of two colours in linear light.
 *
 * This is the honest single colour to stand in for a two-stop gradient: it is
 * what the gradient averages to, so a contrast or palette measurement taken over
 * the fallback lands where the real gradient's mean would. Mixing the sRGB bytes
 * instead would come out visibly dark, which would make the fallback look like a
 * third colour nobody chose.
 */
export function mixDesignColorsInLinearV2(from: string, to: string): string {
  const a = channels(from);
  const b = channels(to);
  let out = '#';
  for (let index = 0; index < 3; index += 1) {
    const linear = (srgbToLinearChannel(a[index]! / 255) + srgbToLinearChannel(b[index]! / 255)) / 2;
    const byte = Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(linear))) * 255);
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}
