import { nearestOf, type LineHole } from './bridgeLine';
import type { RestoreImage } from './restoreTypes';

/** How far the rim of a scratch reaches from its middle, and the ground behind it, in halves of the scratch's own width. */
const RIM = 3;
const GROUND = 1.5;
const BINS = 24;
/** The light of the dirt in a rim, in levels. */
const DIRT = 30;
/** The strength of the rim is read on this length of its way to each side, in pixels of a print 2500 long. */
const STRETCH = 50;
/** The part of its way on which a rim comes up at each end. */
const ENDS = 0.1;
/** A shade fainter than this is not there, and none is denser. */
const LEAST = 0.02;
const DENSEST = 0.75;

const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/**
 * The photo with the dark rim beside a scratch lifted. A rim is not paper but a shade over the photo, so what lies under it is
 * still there. How dense it is at each distance is read from the whole way, both sides together, where whatever the photo has there cancels out;
 * how strong it is changes slowly along the way.
 */
export function liftRim(picture: RestoreImage, { width, height, way, side, white, unit }: LineHole, isDamage: (x: number, y: number) => boolean): RestoreImage {
  if (!white) return picture;
  const { middle, half: seen } = white, half = seen.map((value) => Math.max(1, value)), { data } = picture, count = way.length, stride = Math.max(1, Math.round(unit)), places: { at: number; dense: (number | null)[] }[] = [];
  const lightAt = (i: number, off: number): number | null => {
    const x = Math.floor(way[i]!.x + side[i]!.x * off), y = Math.floor(way[i]!.y + side[i]!.y * off), at = (y * width + x) * 4;
    return x < 0 || y < 0 || x >= width || y >= height || data[at + 3] !== 255 || isDamage(x, y) ? null : 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
  };
  const mean = (i: number, from: number, to: number): number | null => {
    let sum = 0, n = 0;
    for (const sign of [-1, 1]) for (let t = from; t < Math.max(to, from + 1); t += 1) { const light = lightAt(i, middle[i]! + sign * t); if (light === null) return null; sum += light; n += 1; }
    return sum / n;
  };
  for (let i = 0; i < count; i += stride) {
    const own = half[i]!, ground = mean(i, RIM * own, (RIM + GROUND) * own + 2);
    if (ground === null || ground < 2 * DIRT) continue;
    places.push({ at: i, dense: Array.from({ length: BINS }, (_, b) => {
      const from = own * (1 + ((RIM - 1) * b) / BINS), light = from < own + 1 ? null : mean(i, from, from + (own * (RIM - 1)) / BINS);
      return light === null ? null : Math.max(-DENSEST, Math.min(DENSEST, (ground - light) / (ground - DIRT)));
    }) });
  }
  const shade = Array.from({ length: BINS }, (_, b) => { const some = places.flatMap(({ dense }) => dense[b] ?? []); return some.length > 20 ? Math.max(0, middleOf(some)) : -1; });
  // Right beside the white nothing can be read: there it is as dense as at the next place.
  for (let b = BINS - 2; b >= 0; b -= 1) if (shade[b]! < 0) shade[b] = Math.max(0, shade[b + 1]!);
  if (Math.max(...shade) < LEAST) return picture;

  const top = new Float64Array(count), below = new Float64Array(count), wide = STRETCH * unit;
  for (const { at, dense } of places) dense.forEach((value, b) => { if (value !== null) { top[at]! += value * shade[b]!; below[at]! += shade[b]! ** 2; } });
  const usual = below.reduce((sum, value) => sum + value, 0) / Math.max(1, places.length), strength = new Float32Array(count);
  let sumTop = 0, sumBelow = 0, first = 0, last = 0;
  for (let i = 0; i < count; i += 1) {
    while (last < count && last <= i + wide) { sumTop += top[last]!; sumBelow += below[last]!; last += 1; }
    while (first < i - wide) { sumTop -= top[first]!; sumBelow -= below[first]!; first += 1; }
    const share = Math.min(1, Math.min(i, count - 1 - i) / (ENDS * count));
    strength[i] = Math.max(0, Math.min(1.6 * share, (sumTop + 4 * usual * share) / (sumBelow + 4 * usual)));
  }

  const out = new Uint8Array(data), nearest = nearestOf({ width, height, way }, RIM * Math.max(...half) + Math.max(...middle.map(Math.abs)) + 1);
  for (let p = 0; p < nearest.length; p += 1) {
    const i = nearest[p]!;
    if (i < 0 || isDamage(p % width, Math.floor(p / width))) continue;
    const off = ((p % width) + 0.5 - way[i]!.x) * side[i]!.x + (Math.floor(p / width) + 0.5 - way[i]!.y) * side[i]!.y - middle[i]!, bin = ((Math.abs(off) / half[i]! - 1) / (RIM - 1)) * BINS - 0.5;
    if (bin < -1 || bin >= BINS - 0.5) continue;
    const low = Math.max(0, Math.floor(bin)), high = Math.min(BINS - 1, low + 1), share = Math.max(0, bin - low), dense = Math.min(DENSEST, strength[i]! * (shade[low]! * (1 - share) + (bin > BINS - 1 ? 0 : shade[high]!) * share));
    for (let c = p * 4; c < p * 4 + 3; c += 1) out[c] = Math.max(0, Math.min(255, Math.round((data[c]! - Math.min(DIRT, data[c]!) * dense) / (1 - dense))));
  }
  return { width, height, data: out };
}
