import { nearestOf, type LineHole } from './bridgeLine';
import type { RestoreImage } from './restoreTypes';

/** How far the rim of a scratch reaches from its middle, and the ground behind it, in halves of the scratch's own width. */
const RIM = 3;
const GROUND = 1.5;
const BINS = 24;
/** The light of the dirt in a rim, in levels. */
const DIRT = 30;
/** The part of its way on which a rim comes up at each end. */
const ENDS = 0.1;
/** A shade fainter than this is not there, and no single reading counts for more than the densest. */
const LEAST = 0.02;
const DENSEST = 0.75;
/** Rims are 0.27 to 0.39 dense. What reads denser than this is a thing in the photo, and what can be read on less of its way than this is not known. */
const NO_RIM = 0.5;
const READ = 0.25;

const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Minimal geometry `liftRim` reads from a line hole (lets multi-line passes lift rims without holding 2D cover buffers). */
export type RimHole = Pick<LineHole, 'width' | 'height' | 'way' | 'side' | 'unit'> & {
  readonly white: Pick<NonNullable<LineHole['white']>, 'middle' | 'half'> | null;
};

/**
 * Reads the dark rim profile beside a scratch and returns a function that lifts it from a target photo, or `null` where
 * the rim cannot be told. Splitting read from apply lets crossing passes check all scratches before mutating any pixels.
 */
export function readRim(
  picture: RestoreImage,
  { width, height, way, side, white, unit }: RimHole,
  isOther: (x: number, y: number) => boolean,
): ((target: RestoreImage, skip: (x: number, y: number) => boolean) => RestoreImage) | null {
  if (!white) return null;
  const { middle, half: seen } = white, half = seen.map((value) => Math.max(1, value)), count = way.length, stride = Math.max(1, Math.round(unit)), places: (number | null)[][] = [];
  let data: RestoreImage['data'] | null = picture.data;
  const lightAt = (i: number, off: number): number | null => {
    const x = Math.floor(way[i]!.x + side[i]!.x * off), y = Math.floor(way[i]!.y + side[i]!.y * off), at = (y * width + x) * 4;
    return x < 0 || y < 0 || x >= width || y >= height || data![at + 3] !== 255 || isOther(x, y) ? null : 0.2126 * data![at]! + 0.7152 * data![at + 1]! + 0.0722 * data![at + 2]!;
  };
  const mean = (i: number, from: number, to: number): number | null => {
    let sum = 0, n = 0;
    for (const sign of [-1, 1]) for (let t = from; t < Math.max(to, from + 1); t += 1) { const light = lightAt(i, middle[i]! + sign * t); if (light === null) return null; sum += light; n += 1; }
    return sum / n;
  };
  for (let i = 0; i < count; i += stride) {
    const own = half[i]!, ground = mean(i, RIM * own, (RIM + GROUND) * own + 2);
    if (ground === null || ground < 2 * DIRT) { places.push([]); continue; }
    places.push(Array.from({ length: BINS }, (_, b) => {
      const from = own * (1 + ((RIM - 1) * b) / BINS), light = from < own + 1 ? null : mean(i, from, from + (own * (RIM - 1)) / BINS);
      return light === null ? null : Math.max(-DENSEST, Math.min(DENSEST, (ground - light) / (ground - DIRT)));
    }));
  }
  data = null;
  const shade = Array.from({ length: BINS }, (_, b) => { const some = places.flatMap((dense) => dense[b] ?? []); return some.length > 20 ? Math.max(0, middleOf(some)) : -1; });
  // Right beside the white nothing can be read: there it is as dense as at the next place.
  for (let b = BINS - 2; b >= 0; b -= 1) if (shade[b]! < 0) shade[b] = Math.max(0, shade[b + 1]!);
  if (places.filter((dense) => dense.length).length < READ * places.length || Math.max(...shade) > NO_RIM) return null;
  if (Math.max(...shade) < LEAST) return (target) => target;

  // At a tip the rim runs out with the scratch, at the edge of the photo it does not: how much of it there is on the last part of the way tells which.
  const zone = Math.max(1, ENDS * places.length), tips = [places.slice(0, zone), places.slice(-zone)].map((some) => {
    let top = 0, all = 0;
    for (const dense of some) dense.forEach((value, b) => { if (value !== null) { top += value * shade[b]!; all += shade[b]! ** 2; } });
    return Math.max(0, Math.min(1, (2 * top) / (all || 1) - 1));
  }) as [number, number];
  const comesUp = (i: number): number => { const far = Math.min(1, Math.min(i, count - 1 - i) / (ENDS * count)), tip = tips[i < count / 2 ? 0 : 1]!; return tip + (1 - tip) * far; };
  return (target, skip) => {
    const src = target.data, out = new Uint8Array(src), nearest = nearestOf({ width, height, way }, RIM * Math.max(...half) + Math.max(...middle.map(Math.abs)) + 1);
    for (let p = 0; p < nearest.length; p += 1) {
      const i = nearest[p]!;
      if (i < 0 || skip(p % width, Math.floor(p / width))) continue;
      const dx = (p % width) + 0.5 - way[i]!.x, dy = Math.floor(p / width) + 0.5 - way[i]!.y, off = dx * side[i]!.x + dy * side[i]!.y - middle[i]!, bin = ((Math.abs(off) / half[i]! - 1) / (RIM - 1)) * BINS - 0.5;
      // Past the end of the scratch there is no rim.
      if ((i === 0 || i === count - 1) && Math.abs(dx * side[i]!.y - dy * side[i]!.x) > 1) continue;
      if (bin < -1 || bin >= BINS - 0.5) continue;
      const low = Math.max(0, Math.floor(bin)), high = Math.min(BINS - 1, low + 1), share = Math.max(0, bin - low), dense = Math.min(DENSEST, comesUp(i) * (shade[low]! * (1 - share) + (bin > BINS - 1 ? 0 : shade[high]!) * share));
      for (let c = p * 4; c < p * 4 + 3; c += 1) out[c] = Math.max(0, Math.min(255, Math.round((src[c]! - Math.min(DIRT, src[c]!) * dense) / (1 - dense))));
    }
    return { width, height, data: out };
  };
}

/**
 * The photo with the dark rim beside a scratch lifted. A rim is not paper but a shade over the photo, so what lies under it is
 * still there. How dense it is at each distance is read from the whole way, both sides together, where whatever the photo has there cancels out.
 * Null where that cannot be told, as on ground that is nearly as dark as the rim.
 * `isOther` tells of other lines and of what is mended already: no rim is read or lifted there.
 */
export function liftRim(picture: RestoreImage, hole: RimHole, isOther: (x: number, y: number) => boolean): RestoreImage | null {
  return readRim(picture, hole, isOther)?.(picture, isOther) ?? null;
}
