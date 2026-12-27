import type { Point } from '@/model/types';
import type { ScratchCover } from '@/tools/paint/healScratch';

import type { RestoreImage } from './restoreTypes';

/** The length of one looked-at stretch, and how wide the ground beside the mended strip is, both in pixels of a print of 2500. */
const STRETCH = 36;
const GROUND = 7;
const UNIT = 2500;
/** From this many levels on, over what the photo itself has right beside, a person sees where a line was. */
export const SHOWS = 1.5;
/** A strip with less of the grain than this share of its ground looks smooth. */
const SMOOTH = 0.7;

/** How far to each side of its way a cover reaches, on most of it. */
export function reachOf({ cover }: ScratchCover, points: readonly Point[]): number {
  const long = points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y), 0);
  return cover.reduce((sum, value) => sum + value, 0) / Math.max(1, long) / 2;
}

/**
 * What still tells of a line after it was mended, in levels: how far each stretch of the filled strip is lighter or darker than the
 * ground on both its sides, and how much smoother, over what two such strips of the photo beside it are.
 */
export function remainsAlong({ width, height, data }: RestoreImage, points: readonly Point[], reach: number, longEdge: number): number {
  const unit = Math.max(1, longEdge / UNIT), wide = Math.max(2, Math.round(reach)), ground = Math.round(GROUND * unit), aside = 2 * (wide + ground), length = Math.round(STRETCH * unit), way: { x: number; y: number; nx: number; ny: number }[] = [];
  points.slice(1).forEach((to, i) => {
    const from = points[i]!, far = Math.hypot(to.x - from.x, to.y - from.y) || 1, dx = (to.x - from.x) / far, dy = (to.y - from.y) / far;
    for (let d = 0; d < far; d += 1) way.push({ x: from.x + dx * d, y: from.y + dy * d, nx: -dy, ny: dx });
  });
  /** One strip of a stretch: how far it stands out, and how much of the grain it lacks. */
  const look = (part: typeof way, off: number): number | null => {
    let most = 0, smooth = 0;
    for (let c = 0; c < 3; c += 1) {
      const sums = new Float64Array(5), counts = new Float64Array(5), grain = [0, 0], grains = [0, 0];
      for (const { x, y, nx, ny } of part) {
        let last = -1;
        for (let t = -wide - ground; t <= wide + ground; t += 1) {
          const u = Math.floor(x + nx * (off + t)), v = Math.floor(y + ny * (off + t));
          if (u < 0 || v < 0 || u >= width || v >= height) return null;
          const value = data[(v * width + u) * 4 + c]!, isIn = Math.abs(t) <= wide, to = t < -wide ? 0 : t > wide ? 4 : 1 + Math.min(2, Math.floor(((t + wide) * 3) / (2 * wide + 1)));
          sums[to]! += value; counts[to]! += 1;
          if (last >= 0) { grain[isIn ? 0 : 1]! += Math.abs(value - last); grains[isIn ? 0 : 1]! += 1; }
          last = value;
        }
      }
      const means = sums.map((sum, k) => sum / Math.max(1, counts[k]!)), step = [1, 2, 3].map((k) => means[k]! - (means[0]! + ((means[4]! - means[0]!) * k) / 4));
      most += Math.max(...step.map(Math.abs)) / 3;
      smooth += Math.max(0, (SMOOTH * grain[1]!) / Math.max(1, grains[1]!) - grain[0]! / Math.max(1, grains[0]!)) / 3;
    }
    return most + smooth;
  };
  let sum = 0, all = 0;
  for (let start = 0; start + length / 2 < way.length; start += length) {
    const part = way.slice(start, start + length), own = look(part, 0), beside = [look(part, -aside), look(part, aside)].filter((value) => value !== null);
    if (own === null || !beside.length) continue;
    sum += Math.max(0, own - Math.max(...beside)) * part.length; all += part.length;
  }
  return all ? sum / all : 0;
}
