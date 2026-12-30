import { groundHasFootShadow, hasPreservedCutoutShadow } from '@/lib/layer/contactShadow';
import { prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Layer } from '@/model/Layer';
import type { Size } from '@/model/types';
import type { ShadowPixels } from '@/state/slices/addFromAnotherPhoto';

import type { Picture } from './fitToPlace';

/** The share of its light that the ground loses where a thing touches it, and how fast that fades, as a share of the thing's size. Measured on twelve photos. */
const DARKEST = 0.9, FADE = 0.039;
/** So many times that far away nothing is left of it. */
const GONE = 5;
/** The ground is seen at an angle: a shadow reaches this much farther across than down. */
const ACROSS = 2;
/** Between feet that stand apart lies the softer shadow of what is above them. */
const BETWEEN = 0.35;
/** From one place that touches the ground to the next it runs no steeper than this; what does is a stem, a handle or the side of a leg. Nor does anything above the lowest third touch it. */
const STEEPEST = 0.6, LOWEST = 1 / 3;
/** How far off that line still counts, as a share of the height. */
const NEARLY = 0.01;
/** No floor reaches higher than this share of the photo's height, unless it is seen from right above. */
const HIGHEST_FLOOR = 0.4;
/** Parts smaller than this share of the largest are crumbs. */
const CRUMB = 0.02;
const COLUMNS = 192, LONGEST = 512;

interface Outline {
  /** The lowest point in each column, in photo pixels; -Infinity where there is none. */
  readonly lowest: Float64Array;
  readonly left: number;
  readonly step: number;
  readonly top: number;
}

function outlineOf(layer: Layer, { data, height, width }: Picture): Outline | null {
  const { components, labels } = labelComponents(Uint8Array.from({ length: width * height }, (_, at) => Number(data[at * 4 + 3]! > 127)), width, height);
  const crumb = Math.max(0, ...components.map(({ pixels }) => pixels)) * CRUMB, parts = new Set(components.filter(({ pixels }) => pixels >= crumb).map(({ id }) => id));
  const place = prepareSourceToDocumentPoint(layer), point = { x: 0, y: 0 }, across = layer.sourceSize.w / width, down = layer.sourceSize.h / height;
  const scan = (visit: () => void) => {
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (parts.has(labels[y * width + x]!) && place((x + 0.5) * across, (y + 0.5) * down, point)) visit();
  };
  let left = Infinity, right = -Infinity, top = Infinity;
  scan(() => { left = Math.min(left, point.x); right = Math.max(right, point.x); top = Math.min(top, point.y); });
  if (right <= left) return null;
  place(0, 0, point);
  const { x, y } = point;
  place(across, 0, point);
  const pixel = Math.hypot(point.x - x, point.y - y), step = Math.max((right - left) / COLUMNS, pixel);
  const lowest = new Float64Array(Math.floor((right - left) / step) + 1).fill(-Infinity);
  scan(() => { const column = Math.floor((point.x - left) / step); lowest[column] = Math.max(lowest[column]!, point.y + pixel / 2); });
  return { left, lowest, step, top };
}

/** The runs of columns that touch the ground, first and last. */
function feetIn({ lowest, step }: Outline, bottom: number, height: number): [first: number, last: number][] {
  const ground = Float64Array.from(lowest), feet: [number, number][] = [];
  for (let at = 1; at < ground.length; at += 1) ground[at] = Math.max(ground[at]!, ground[at - 1]! - STEEPEST * step);
  for (let at = ground.length - 2; at >= 0; at -= 1) ground[at] = Math.max(ground[at]!, ground[at + 1]! - STEEPEST * step);
  for (const [at, y] of lowest.entries()) {
    if (y < bottom - height * LOWEST || ground[at]! - y > Math.max(step, height * NEARLY)) continue;
    const last = feet.at(-1);
    if (last && at - last[1] <= 2) last[1] = at; else feet.push([at, at]);
  }
  return feet;
}

/**
 * The shadow of a thing that stands on the ground in soft light: dark where the two touch, and soon gone. Null when the
 * thing hangs high on the wall, the photo's edge cuts its foot off, or a shadow is already present. `size` asks for that
 * many pixels.
 */
export function standingShadow(layer: Layer, thing: Picture, canvas: Size, size?: Size, ground?: Picture): ShadowPixels | null {
  if (hasPreservedCutoutShadow(layer, thing)) return null;
  const outline = outlineOf(layer, thing);
  if (!outline) return null;
  const { left, lowest, step, top } = outline, bottom = Math.max(...lowest), tall = bottom - top;
  if (bottom >= canvas.h - 2 || bottom < canvas.h * HIGHEST_FLOOR) return null;
  const feet = feetIn(outline, bottom, tall).map(([first, last]) => ({
    fade: FADE * Math.sqrt((last - first + 1) * step * tall),
    points: Array.from({ length: last - first + 1 }, (_, n) => ({ x: left + (first + n + 0.5) * step, y: lowest[first + n]! })).filter(({ y }) => y > -Infinity),
  }));
  const touching = feet.flatMap(({ points }) => points), reach = Math.max(...feet.map(({ fade }) => fade)) * GONE;
  if (!touching.length) return null;
  if (ground) {
    const fullFoot = Array.from({ length: lowest.length }, (_, n) => ({ x: left + (n + 0.5) * step, y: lowest[n]! })).filter(({ y }) => y >= bottom - tall * LOWEST);
    if (groundHasFootShadow(ground, canvas, touching) || (fullFoot.length >= 2 && groundHasFootShadow(ground, canvas, fullFoot))) return null;
  }
  const x = Math.floor(touching[0]!.x - reach * ACROSS), y = Math.floor(Math.min(...touching.map((point) => point.y)) - reach);
  const at = { x, y, w: Math.ceil(touching.at(-1)!.x + reach * ACROSS) - x, h: Math.ceil(bottom + reach) - y };
  const smaller = Math.max(1, at.w / LONGEST, at.h / LONGEST), width = size?.w ?? Math.max(1, Math.round(at.w / smaller)), height = size?.h ?? Math.max(1, Math.round(at.h / smaller));
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) for (let column = 0; column < width; column += 1) {
    const u = (column + 0.5) / width, v = (row + 0.5) / height, spotX = at.x + u * at.w, spotY = at.y + v * at.h;
    let light = feet.length > 1 ? 1 - BETWEEN * Math.max(0, 1 - (2 * u - 1) ** 2 - (2 * v - 1) ** 2) ** 2 : 1;
    for (const { fade, points } of feet) {
      let nearest = Infinity;
      for (const point of points) nearest = Math.min(nearest, ((spotX - point.x) / ACROSS) ** 2 + (spotY - point.y) ** 2);
      light *= 1 - DARKEST * Math.exp(-Math.sqrt(nearest) / fade);
    }
    data[(row * width + column) * 4 + 3] = Math.round(Math.min(DARKEST, 1 - light) * 255);
  }
  return { at, data, height, width };
}
