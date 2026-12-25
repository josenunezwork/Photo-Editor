import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';

type Sample = { readonly width: number; readonly height: number; readonly data: Uint8Array };

export interface ContactShadow {
  readonly rect: { x: number; y: number; w: number; h: number };
  readonly blur: number;
}

export function measureContactShadow(layer: Layer, pixels: Sample, mask: Sample | null, canvas: { width: number; height: number }): ContactShadow | null {
  const { width, height } = pixels;
  const occupied = new Uint8Array(width * height);
  let open = false;
  for (let y = 0; y < height; y++) {
    const maskY = mask ? Math.min(mask.height - 1, Math.floor((y + 0.5) * mask.height / height)) : 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const maskX = mask ? Math.min(mask.width - 1, Math.floor((x + 0.5) * mask.width / width)) : 0;
      const maskValue = mask ? mask.data[(maskY * mask.width + maskX) * 4]! / 255 : 1;
      occupied[i] = pixels.data[i * 4 + 3]! * maskValue >= 128 ? 1 : 0;
      if (occupied[i] === 0) open = true;
    }
  }
  if (!open) return null;
  const { labels, components } = labelComponents(occupied, width, height);
  const largest = components.reduce<(typeof components)[number] | null>((main, candidate) =>
    !main || candidate.pixels > main.pixels ? candidate : main, null);
  if (!largest || largest.pixels < 4) return null;

  const footprint: { x: number; y: number }[] = [];
  let top = canvas.height, bottom = 0;
  for (let y = largest.box.y; y < largest.box.y + largest.box.height; y++) {
    for (let x = largest.box.x; x < largest.box.x + largest.box.width; x++) {
      if (labels[y * width + x] !== largest.id) continue;
      const point = trySourceToDocumentPoint(layer, {
        x: (x + 0.5) * layer.sourceSize.w / width,
        y: (y + 0.5) * layer.sourceSize.h / height,
      });
      if (!point || point.x < 0 || point.y < 0 || point.x >= canvas.width || point.y >= canvas.height) continue;
      footprint.push(point);
      top = Math.min(top, point.y);
      bottom = Math.max(bottom, point.y);
    }
  }
  const subjectHeight = bottom - top;
  if (subjectHeight <= 0 || bottom >= canvas.height - 2) return null;
  const floorBand = Math.max(2, subjectHeight * 0.08);
  const feet = findFeet(footprint, subjectHeight, bottom);
  const back = Math.min(...feet.map((foot) => foot.y));
  if (feet.length > 1 && bottom - back > floorBand) {
    // Legs that end at different heights stand at different depths: one soft pool lies under them all. Measured at the
    // lowest edge alone, a chair would get a speck under its nearest leg.
    const footLeft = Math.min(...feet.map((foot) => foot.left));
    const footRight = Math.max(...feet.map((foot) => foot.right));
    const poolW = Math.max(4, (footRight - footLeft) * 1.16);
    const poolH = Math.min(poolW * 0.6, (bottom - back) * 1.3 + subjectHeight * 0.03);
    return {
      rect: { x: (footLeft + footRight - poolW) / 2, y: (back + bottom - poolH) / 2, w: poolW, h: poolH },
      blur: Math.min(300, Math.max(0.7, poolH * 0.16)),
    };
  }
  let left = canvas.width, right = 0;
  for (const point of footprint) {
    if (point.y < bottom - floorBand) continue;
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
  }
  const w = Math.max(4, (right - left) * 1.12);
  const h = Math.max(2, Math.min(w * 0.18, subjectHeight * 0.055));
  return {
    rect: { x: (left + right - w) / 2, y: bottom - h * 0.35, w, h },
    blur: Math.min(300, Math.max(0.7, h * 0.45)),
  };
}

const FOOT_COLUMNS = 96;

/**
 * Where the subject reaches down to the floor: the low points of its lower outline, each parted from the next by a rise.
 * Only the lowest third counts, so a handle, an armrest or a hanging hand is no foot.
 */
function findFeet(footprint: readonly { x: number; y: number }[], subjectHeight: number, bottom: number): { left: number; right: number; y: number }[] {
  let minX = Infinity, maxX = -Infinity;
  for (const point of footprint) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); }
  const step = Math.max(1e-6, (maxX - minX) / FOOT_COLUMNS);
  const outline = new Float64Array(FOOT_COLUMNS).fill(-Infinity);
  for (const point of footprint) {
    const column = Math.min(FOOT_COLUMNS - 1, Math.floor((point.x - minX) / step));
    outline[column] = Math.max(outline[column]!, point.y);
  }
  const rise = subjectHeight * 0.08;
  const lows: number[] = [];
  let low = -1, gap = Infinity;
  for (let column = 0; column < FOOT_COLUMNS; column++) {
    const y = outline[column]!;
    // A small subject can leave a column without a sample.
    if (y === -Infinity) continue;
    if (low < 0) {
      gap = Math.min(gap, y);
      if (y > gap + rise || lows.length === 0) low = column;
    } else if (y > outline[low]!) {
      low = column;
    } else if (y < outline[low]! - rise) {
      lows.push(low);
      low = -1;
      gap = y;
    }
  }
  if (low >= 0) lows.push(low);
  return lows.filter((column) => outline[column]! >= bottom - subjectHeight * 0.33).map((column) => {
    const y = outline[column]!;
    let first = column, last = column;
    while (first > 0 && outline[first - 1]! >= y - rise / 2) first--;
    while (last < FOOT_COLUMNS - 1 && outline[last + 1]! >= y - rise / 2) last++;
    return { left: minX + first * step, right: minX + (last + 1) * step, y };
  });
}
