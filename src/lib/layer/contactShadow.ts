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

  // A backrest or a lid can be cut loose from the rest: what stands over or under the main part belongs to it.
  const parts = new Set(components.filter(({ box, pixels: size }) => size >= largest.pixels * 0.02
    && box.x < largest.box.x + largest.box.width && box.x + box.width > largest.box.x).map(({ id }) => id));
  const footprint: { x: number; y: number }[] = [];
  let top = canvas.height, bottom = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!parts.has(labels[y * width + x]!)) continue;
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
  // The floor lies below the eye. What ends this high hangs, or is fixed to the wall.
  if (bottom < canvas.height * HIGHEST_FLOOR) return null;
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
      blur: Math.min(300, Math.max(0.7, poolH * 0.2)),
    };
  }
  const base = findBase(footprint, bottom);
  const w = Math.max(4, (base.right.x - base.left.x) * 1.08);
  const thickness = Math.max(2, Math.min(w * 0.18, subjectHeight * 0.055));
  // Seen at an angle, the base runs up from its nearest corner to one at either side. Its middle is halfway between
  // those two, so the pool reaches all three, and the far part of it lies hidden behind the subject.
  const middle = (base.left.y + base.right.y) / 2;
  const h = Math.min(w * 0.6, 2 * (bottom - middle) + thickness);
  return {
    rect: { x: (base.left.x + base.right.x - w) / 2, y: middle - h / 2, w, h },
    blur: Math.min(300, Math.max(0.7, thickness * 0.4)),
  };
}

/** No floor reaches higher than this share of the photo's height, unless it is seen from right above. */
const HIGHEST_FLOOR = 0.4;
/** A base seen at an angle runs no steeper than this; what does is a stem, a leg's side or a handle. */
const STEEPEST_BASE = 0.6;
const FOOT_COLUMNS = 96;

type Spot = { readonly x: number; readonly y: number };

/** The lowest point in each column, from left to right. */
function lowerOutline(footprint: readonly Spot[]): Spot[] {
  let minX = Infinity, maxX = -Infinity;
  for (const point of footprint) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); }
  const step = Math.max(1e-6, (maxX - minX) / FOOT_COLUMNS);
  const lowest: (Spot | undefined)[] = [];
  for (const point of footprint) {
    const column = Math.min(FOOT_COLUMNS - 1, Math.floor((point.x - minX) / step));
    const known = lowest[column];
    if (!known || point.y > known.y) lowest[column] = point;
    // The outer ends of a level edge, not their column's first sample.
    else if (point.y === known.y && column === FOOT_COLUMNS - 1) lowest[column] = point.x > known.x ? point : known;
  }
  return lowest.filter((spot) => spot !== undefined);
}

/** From the lowest point outward, as a board leant against the underside would run: the last corner at either side. */
function findBase(footprint: readonly Spot[], bottom: number): { left: Spot; right: Spot } {
  const outline = lowerOutline(footprint);
  const start = outline.findIndex((spot) => spot.y === bottom);
  const reach = (direction: 1 | -1): Spot => {
    let at = start;
    for (;;) {
      let next = -1, flattest = STEEPEST_BASE;
      for (let index = at + direction; index >= 0 && index < outline.length; index += direction) {
        const slope = (outline[at]!.y - outline[index]!.y) / Math.abs(outline[index]!.x - outline[at]!.x);
        if (slope <= flattest) { flattest = slope; next = index; }
      }
      if (next < 0) return outline[at]!;
      at = next;
    }
  };
  return { left: reach(-1), right: reach(1) };
}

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
