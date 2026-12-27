import { LINEAR } from './photoStatistics';

/** The edge of the shade is looked for around the middle: Ask can brighten a half, not a strip. */
const MIDDLE = [0.44, 0.56] as const;
/** What lies this close to the edge is half shade; beside it a narrow band is read, before other things begin. Shares of the width. */
const GAP = 0.06, BAND = 0.03;
/** Rows whose step is this close to the middle row's say the same, in stops. */
const SAME_STEP = 0.35;
/** The bands still hold a little of the soft edge, which hides about this much. */
const SOFT_EDGE_STOPS = 0.25;
/** Below this the step may as well be the things themselves; a wrong side made brighter is worse than shadows lifted a little. */
const LEAST_STOPS = 1.05, MOST_STOPS = 2.25;

/**
 * Which side of the photo lies in shade and how much of the light is missing there, in stops. Things differ from row to row,
 * but a shadow's edge takes the same share of the light in most of them: the step that the most rows agree on is the shade's.
 */
export function sideInShade({ data, width, height }: Readonly<{ data: ArrayLike<number>; width: number; height: number }>): Readonly<{ side: 'left' | 'right'; stops: number }> | null {
  const rows = Array.from({ length: height }, (_, y) => {
    const sums = new Float64Array(width + 1);
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      sums[x + 1] = sums[x]! + Math.log2(0.004 + 0.2126 * LINEAR[data[at]!]! + 0.7152 * LINEAR[data[at + 1]!]! + 0.0722 * LINEAR[data[at + 2]!]!);
    }
    return sums;
  });
  const gap = Math.max(1, Math.round(width * GAP)), band = Math.max(1, Math.round(width * BAND));
  let step = 0, most = 0;
  for (let x = Math.ceil(width * MIDDLE[0]); x <= width * MIDDLE[1]; x++) {
    const steps = rows.map(sums => (sums[x + gap + band]! - sums[x + gap]! - sums[x - gap]! + sums[x - gap - band]!) / band).sort((a, b) => a - b);
    const middle = steps[height >> 1]!, agreed = Math.abs(middle) * steps.filter(value => Math.abs(value - middle) < SAME_STEP).length;
    if (agreed > most) { most = agreed; step = middle; }
  }
  const stops = Math.abs(step) + SOFT_EDGE_STOPS;
  return stops < LEAST_STOPS ? null : { side: step > 0 ? 'left' : 'right', stops: Math.min(MOST_STOPS, stops) };
}
