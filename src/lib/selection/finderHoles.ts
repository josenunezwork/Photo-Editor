// The holes in what a finder that knows things tells of one: it has some where it was not sure, as in the wax of a candle, and
// others because the ground shows there, as in a mug's handle.

import type { ObjectOutline } from './objectMark';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** A gap in the thing shows the ground, perhaps in the thing's shade: its light as a share of that beside the thing, and how far its hue may drift, in levels. */
const DARKEST = 0.55, LIGHTEST = 1.1, SAME_HUE = 16;
/** The same drift where `darkest` lets in deeper shade: there little color is left, and a gray-green sofa is not its wall's shadow. */
const SAME_HUE_DARK = 6;
/** Side of the squares the ground's color is averaged in. */
const TILE = 24;

/** Tells a cell that shows the ground, by the mean color of the ground near it: that of the squares up to `far` away, or, without that, of the nearest ones that have enough of it. */
export function groundOf({ data, height: h, width: w }: Photo, isOutside: (i: number) => boolean, far?: number, darkest = DARKEST): (i: number) => boolean {
  const tw = Math.ceil(w / TILE), th = Math.ceil(h / TILE), sums = new Float64Array(tw * th * 4);
  for (let i = 0; i < w * h; i += 1) if (isOutside(i)) {
    const t = (Math.floor(i / w / TILE) * tw + Math.floor(i % w / TILE)) * 4;
    for (let c = 0; c < 3; c += 1) sums[t + c]! += data[i * 4 + c]!;
    sums[t + 3]! += 1;
  }
  // No ground at all, as beside a wall that fills the photo: nothing to look for, further and further out, at every cell.
  if (!sums.some((v, t) => t % 4 === 3 && v > 0)) return () => false;
  return (i) => {
    const cx = Math.floor(i % w / TILE), cy = Math.floor(i / w / TILE);
    for (let reach = far ?? 1; reach <= (far ?? Math.max(tw, th)); reach += 1) {
      let r = 0, g = 0, b = 0, count = 0;
      for (let y = Math.max(0, cy - reach); y <= Math.min(th - 1, cy + reach); y += 1) for (let x = Math.max(0, cx - reach); x <= Math.min(tw - 1, cx + reach); x += 1) {
        const t = (y * tw + x) * 4;
        r += sums[t]!; g += sums[t + 1]!; b += sums[t + 2]!; count += sums[t + 3]!;
      }
      if (count < TILE * TILE / 4) continue;
      r /= count; g /= count; b /= count;
      const pr = data[i * 4]!, pg = data[i * 4 + 1]!, pb = data[i * 4 + 2]!, level = (r * pr + g * pg + b * pb) / Math.max(1, r * r + g * g + b * b);
      return level >= darkest && level <= LIGHTEST && Math.max(Math.abs(pr - r * level), Math.abs(pg - g * level), Math.abs(pb - b * level)) <= (level >= DARKEST ? SAME_HUE : SAME_HUE_DARK);
    }
    return false;
  };
}

/** The finder's outline without the holes it has where it was not sure, as in the wax of a candle: only one that shows the ground stays open. */
export function closeFinderHoles({ alpha, height: h, width: w }: ObjectOutline, photo: Photo): ObjectOutline {
  const n = w * h, out = alpha.slice(), outside = new Uint8Array(n), seen = new Uint8Array(n);
  const spread = (from: number[], taken: Uint8Array): number[] => {
    for (const i of from) taken[i] = 1;
    for (const i of from) for (const j of [i % w ? i - 1 : i, i % w < w - 1 ? i + 1 : i, i - w, i + w]) if (j >= 0 && j < n && !taken[j] && !alpha[j]) { taken[j] = 1; from.push(j); }
    return from;
  };
  spread(Array.from({ length: n }, (_, i) => i).filter(i => !alpha[i] && (i < w || i >= n - w || i % w === 0 || i % w === w - 1)), outside);
  // What reaches all four sides is the ground itself: what stands on it is no hole.
  const reaches = (from: number, by: number, many: number): boolean => Array.from({ length: many }, (_, k) => from + k * by).some(i => alpha[i]);
  if (reaches(0, 1, w) && reaches(n - w, 1, w) && reaches(0, w, h) && reaches(w - 1, w, h)) return { alpha: out, width: w, height: h };
  const { data, height, width } = photo, cellOf = (i: number): number => Math.floor((Math.floor(i / w) + 0.5) * height / h) * width + Math.floor((i % w + 0.5) * width / w);
  const shown = new Uint8Array(n * 4);
  for (let i = 0; i < n; i += 1) shown.set(data.subarray(cellOf(i) * 4, cellOf(i) * 4 + 4), i * 4);
  const isGround = groundOf({ width: w, height: h, data: shown }, i => outside[i] === 1);
  for (let start = 0; start < n; start += 1) if (!alpha[start] && !outside[start] && !seen[start]) {
    const hole = spread([start], seen);
    if (hole.filter(isGround).length * 2 < hole.length) for (const i of hole) out[i] = 255;
  }
  return { alpha: out, width: w, height: h };
}
