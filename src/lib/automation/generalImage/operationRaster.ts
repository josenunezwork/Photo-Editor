import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { BrandMarkBox } from '@/lib/marketplace/brandMarks';
import { planGeneralImageFrame, renderGeneralImageFrame } from './framingRaster';
import { decodeGeneralImagePixels } from './pixels';
import type { GeneralImagePixels } from './types';

export interface GeneralImageCornerRepair {
  readonly grid: Size;
  readonly box: BrandMarkBox;
  readonly background: readonly [number, number, number];
  readonly replacement: GeneralImagePixels | null;
}

const BACKDROP_EDGE_TOLERANCE = 18;

export function repairGeneralImageCorner(source: RgbaImage, repair: GeneralImageCornerRepair): RgbaImage | null {
  const { box, grid, background, replacement } = repair;
  const x0 = Math.max(0, Math.floor(box.x * source.width / grid.width));
  const y0 = Math.max(0, Math.floor(box.y * source.height / grid.height));
  const x1 = Math.min(source.width, Math.ceil((box.x + box.width) * source.width / grid.width));
  const y1 = Math.min(source.height, Math.ceil((box.y + box.height) * source.height / grid.height));
  const matchesBackdrop = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= source.width || y >= source.height) return true;
    const i = (y * source.width + x) * 4;
    return source.data[i + 3] === 255
      && background.every((channel, index) => Math.abs(channel - source.data[i + index]!) <= BACKDROP_EDGE_TOLERANCE);
  };
  for (let x = x0; x < x1; x++) if (!matchesBackdrop(x, y0 - 1) || !matchesBackdrop(x, y1)) return null;
  for (let y = y0; y < y1; y++) if (!matchesBackdrop(x0 - 1, y) || !matchesBackdrop(x1, y)) return null;

  const width = x1 - x0, height = y1 - y0;
  const data = source.data.slice();
  let logo: Uint8Array | null = null, logoWidth = 0, logoHeight = 0;
  if (replacement) {
    const ink = decodeGeneralImagePixels(replacement);
    const scale = Math.min(width / replacement.width, height / replacement.height);
    logoWidth = Math.max(1, Math.floor(scale * replacement.width));
    logoHeight = Math.max(1, Math.floor(scale * replacement.height));
    const size = { width: logoWidth, height: logoHeight };
    const transform = planGeneralImageFrame({ width: replacement.width, height: replacement.height }, size, { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 }, null);
    if (!ink || !transform) return null;
    logo = renderGeneralImageFrame({ width: replacement.width, height: replacement.height, data: ink }, size, transform, null);
    if (!logo.some((value, index) => index % 4 === 3 && value > 0)) return null;
  }
  const logoX = Math.floor((width - logoWidth) / 2), logoY = Math.floor((height - logoHeight) / 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const output = ((y0 + y) * source.width + x0 + x) * 4;
      if (!replacement && data[output + 3] !== 255) return null;
      const insideLogo = logo && x >= logoX && x < logoX + logoWidth && y >= logoY && y < logoY + logoHeight;
      const logoOffset = ((y - logoY) * logoWidth + x - logoX) * 4;
      const alpha = insideLogo ? logo![logoOffset + 3]! / 255 : 0;
      for (let channel = 0; channel < 3; channel++) {
        data[output + channel] = alpha === 0 ? background[channel]!
          : encodeLinear(SRGB8_TO_LINEAR[logo![logoOffset + channel]!]! * alpha + SRGB8_TO_LINEAR[background[channel]!]! * (1 - alpha));
      }
      data[output + 3] = 255;
    }
  }
  return { width: source.width, height: source.height, data };
}
