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
const PERIMETER_SMOOTH_RADIUS = 2;
const PERIMETER_TREND_RADIUS = 8;
const PERIMETER_FLAT_SPREAD_LIMIT = 3;
const PERIMETER_OUTLIER_DIP_LIMIT = 4;

function percentileSorted(sorted: readonly number[], fraction: number, fallback: number): number {
  if (sorted.length === 0) return fallback;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)));
  return sorted[index]!;
}

function medianChannel(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  values.sort((a, b) => a - b);
  return values[values.length >> 1]!;
}

function smoothedEdgeRgb(
  source: RgbaImage,
  coords: readonly (readonly [number, number])[],
  fallback: readonly [number, number, number],
): Uint8Array {
  const n = coords.length;
  const out = new Uint8Array(n * 3);
  if (n === 0) return out;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - PERIMETER_SMOOTH_RADIUS);
    const end = Math.min(n - 1, i + PERIMETER_SMOOTH_RADIUS);
    const wideStart = Math.max(0, i - PERIMETER_TREND_RADIUS);
    const wideEnd = Math.min(n - 1, i + PERIMETER_TREND_RADIUS);
    for (let channel = 0; channel < 3; channel++) {
      const sample: number[] = [];
      for (let j = start; j <= end; j++) {
        const [x, y] = coords[j]!;
        sample.push(source.data[(y * source.width + x) * 4 + channel]!);
      }
      const local = medianChannel(sample, fallback[channel]!);
      const wideSample: number[] = [];
      for (let j = wideStart; j <= wideEnd; j++) {
        const [x, y] = coords[j]!;
        wideSample.push(source.data[(y * source.width + x) * 4 + channel]!);
      }
      const trend = medianChannel(wideSample, fallback[channel]!);
      // Suppress localized product-leg antialias or shadow dips along a single edge so they
      // never extrude into a vertical or horizontal streak across the repaired corner.
      out[i * 3 + channel] = Math.abs(local - trend) > PERIMETER_OUTLIER_DIP_LIMIT ? trend : local;
    }
  }
  return out;
}

export function repairGeneralImageCorner(source: RgbaImage, repair: GeneralImageCornerRepair): RgbaImage | null {
  const { box, grid, background, replacement } = repair;
  const x0 = Math.max(0, Math.floor(box.x * source.width / grid.width));
  const y0 = Math.max(0, Math.floor(box.y * source.height / grid.height));
  const x1 = Math.min(source.width, Math.ceil((box.x + box.width) * source.width / grid.width));
  const y1 = Math.min(source.height, Math.ceil((box.y + box.height) * source.height / grid.height));
  if (x1 <= x0 || y1 <= y0) return null;
  const matchesBackdrop = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= source.width || y >= source.height) return true;
    const i = (y * source.width + x) * 4;
    return source.data[i + 3] === 255
      && background.every((channel, index) => Math.abs(channel - source.data[i + index]!) <= BACKDROP_EDGE_TOLERANCE);
  };
  for (let x = x0; x < x1; x++) if (!matchesBackdrop(x, y0 - 1) || !matchesBackdrop(x, y1)) return null;
  for (let y = y0; y < y1; y++) if (!matchesBackdrop(x0 - 1, y) || !matchesBackdrop(x1, y)) return null;

  const width = x1 - x0, height = y1 - y0;
  // Sample the clean exterior perimeter right outside the repair box so studio gradients and
  // outer-frame JPEG ringing near a badge tagline never leave a flat tinted patch border.
  const topCoords: [number, number][] = y0 > 0 ? Array.from({ length: width }, (_, dx) => [x0 + dx, y0 - 1]) : [];
  const bottomCoords: [number, number][] = y1 < source.height ? Array.from({ length: width }, (_, dx) => [x0 + dx, y1]) : [];
  const leftCoords: [number, number][] = x0 > 0 ? Array.from({ length: height }, (_, dy) => [x0 - 1, y0 + dy]) : [];
  const rightCoords: [number, number][] = x1 < source.width ? Array.from({ length: height }, (_, dy) => [x1, y0 + dy]) : [];
  const perimeterChannels: [number[], number[], number[]] = [[], [], []];
  for (const edge of [topCoords, bottomCoords, leftCoords, rightCoords]) {
    for (const [x, y] of edge) {
      const i = (y * source.width + x) * 4;
      perimeterChannels[0].push(source.data[i]!);
      perimeterChannels[1].push(source.data[i + 1]!);
      perimeterChannels[2].push(source.data[i + 2]!);
    }
  }
  const perimeterBg: [number, number, number] = [
    medianChannel(perimeterChannels[0], background[0]),
    medianChannel(perimeterChannels[1], background[1]),
    medianChannel(perimeterChannels[2], background[2]),
  ];
  const perimeterSpread = Math.max(
    percentileSorted(perimeterChannels[0], 0.85, perimeterBg[0]) - percentileSorted(perimeterChannels[0], 0.15, perimeterBg[0]),
    percentileSorted(perimeterChannels[1], 0.85, perimeterBg[1]) - percentileSorted(perimeterChannels[1], 0.15, perimeterBg[1]),
    percentileSorted(perimeterChannels[2], 0.85, perimeterBg[2]) - percentileSorted(perimeterChannels[2], 0.15, perimeterBg[2]),
  );
  // On a flat studio backdrop, fill directly with the median perimeter colour so a localized
  // antialiased product leg or faint shadow pixel touching one perimeter edge never extrudes
  // into a visible vertical or horizontal streak across the repaired corner.
  const flatBackdrop = perimeterSpread <= PERIMETER_FLAT_SPREAD_LIMIT;
  const topEdge = flatBackdrop ? new Uint8Array(0) : smoothedEdgeRgb(source, topCoords, perimeterBg);
  const bottomEdge = flatBackdrop ? new Uint8Array(0) : smoothedEdgeRgb(source, bottomCoords, perimeterBg);
  const leftEdge = flatBackdrop ? new Uint8Array(0) : smoothedEdgeRgb(source, leftCoords, perimeterBg);
  const rightEdge = flatBackdrop ? new Uint8Array(0) : smoothedEdgeRgb(source, rightCoords, perimeterBg);
  const clampToPerimeter = (value: number, channel: number) =>
    Math.max(0, Math.min(255, Math.max(perimeterBg[channel]! - 6, Math.min(perimeterBg[channel]! + 6, Math.round(value)))));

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
        let weighted = 0, weightSum = 0;
        if (topEdge.length > 0) { const w = 1 / (y + 1); weighted += topEdge[x * 3 + channel]! * w; weightSum += w; }
        if (bottomEdge.length > 0) { const w = 1 / (height - y); weighted += bottomEdge[x * 3 + channel]! * w; weightSum += w; }
        if (leftEdge.length > 0) { const w = 1 / (x + 1); weighted += leftEdge[y * 3 + channel]! * w; weightSum += w; }
        if (rightEdge.length > 0) { const w = 1 / (width - x); weighted += rightEdge[y * 3 + channel]! * w; weightSum += w; }
        const fill = weightSum > 0 ? clampToPerimeter(weighted / weightSum, channel) : perimeterBg[channel]!;
        data[output + channel] = alpha === 0 ? fill
          : encodeLinear(SRGB8_TO_LINEAR[logo![logoOffset + channel]!]! * alpha + SRGB8_TO_LINEAR[fill]! * (1 - alpha));
      }
      data[output + 3] = 255;
    }
  }
  return { width: source.width, height: source.height, data };
}
