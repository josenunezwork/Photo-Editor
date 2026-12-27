import type { Point } from '@/model/types';

/** Structural RGBA buffer view accepted by both `RestoreImage` (`Uint8Array`) and `HandPhoto` (`Uint8ClampedArray`). */
export interface ScratchRimImage {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayLike<number>;
}

/** Radius of the ring that a person would lead along a scratch, as part of the photo's long edge. */
export const RIM_RING = 0.0105;
export const LEAST_RIM_RING = 14;
/** A rim is darker than the ground by more levels than this. */
export const RIM_DROP = 1.5;
/** A rim is a shade of its ground. What is darker than this share of it is a thing with a shine on it: the arm of a lamp. */
const DARKEST_RIM = 0.55;
/** From this share of the ring up a scratch is so wide that it has pushed up a rim. A hair-thin one has none, and what lies beside it belongs to the photo. */
export const WIDE_SCRATCH = 0.12;

function lightAt({ width, height, data }: ScratchRimImage, x: number, y: number): number {
  const at = (Math.max(0, Math.min(height - 1, Math.floor(y))) * width + Math.max(0, Math.min(width - 1, Math.floor(x)))) * 4;
  return 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
}

/**
 * Whether the ground from `inner` to `outer` pixels beside the line is darker than that farther out, all along: the rim of a
 * scratch, or the shadow of a bent corner. Both sides are taken together, so that a slope of the picture cancels out. `least`
 * is by how much, and `share` on how much of the way.
 */
export function hasRim(image: ScratchRimImage, points: readonly Point[], inner: number, outer: number, least = RIM_DROP, share = 0.5): boolean {
  const wide = Math.max(2, outer - inner), out = outer + 2;
  const steps: number[] = [];
  points.slice(1).forEach((to, i) => {
    const from = points[i]!, far = Math.hypot(to.x - from.x, to.y - from.y) || 1, dx = (to.x - from.x) / far, dy = (to.y - from.y) / far;
    for (let d = 0; d < far; d += 3) {
      const mean = (start: number, end: number, side: 1 | -1): number => {
        let sum = 0, count = 0;
        for (let off = start; off < end; off += 1) { sum += lightAt(image, from.x + dx * d - dy * side * off, from.y + dy * d + dx * side * off); count += 1; }
        return sum / count;
      };
      const beside = mean(inner, inner + wide, 1) + mean(inner, inner + wide, -1), ground = mean(out, out + Math.max(4, wide), 1) + mean(out, out + Math.max(4, wide), -1);
      steps.push(beside > DARKEST_RIM * ground ? beside - ground : 0);
    }
  });
  return steps.length > 0 && steps.filter((step) => step < -least).length >= share * steps.length;
}

/**
 * How far to each side of its middle a line differs from the ground, light or dark, on a quarter of its way: a deep scratch has pushed
 * up a dark rim that its white middle does not tell of, and what is left of it would stay as a scar. At least `own`, at most `most`.
 */
export function reachBeside(image: ScratchRimImage, points: readonly Point[], own: number, most: number): number {
  const far = Math.ceil(most), out = far + 6, offs = Array.from({ length: far + 1 }, (): number[] => []);
  points.slice(1).forEach((to, i) => {
    const from = points[i]!, long = Math.hypot(to.x - from.x, to.y - from.y) || 1, dx = (to.x - from.x) / long, dy = (to.y - from.y) / long;
    for (let d = 0; d < long; d += 3) {
      const x = from.x + dx * d, y = from.y + dy * d, both = (off: number): number => (lightAt(image, x - dy * off, y + dx * off) + lightAt(image, x + dy * off, y - dx * off)) / 2;
      let ground = 0;
      for (let off = far + 1; off <= out; off += 1) ground += both(off) / (out - far);
      for (let off = 0; off <= far; off += 1) offs[off]!.push(both(off) - ground);
    }
  });
  for (const values of offs) values.sort((a, b) => a - b);
  // Its width and light change along the way, so that in the middle of its lights a dark rim and a white place cancel out. The quarters tell both.
  const [dark, light] = [0.25, 0.75].map((part) => offs.map((values) => values[Math.floor(values.length * part)] ?? 0)) as [number[], number[]];
  const calm = Math.ceil(far * 0.75), rest = (values: readonly number[]): number => values.slice(calm).reduce((sum, value) => sum + value, 0) / (far + 1 - calm);
  const darkRest = rest(dark), lightRest = rest(light), least = Math.max(RIM_DROP, 0.05 * Math.max(...light));
  let reach = Math.floor(own);
  while (reach < calm && (dark[reach + 1]! < darkRest - least || light[reach + 1]! > lightRest + least)) reach += 1;
  return Math.max(own, reach > own ? reach + 1 : 0);
}
