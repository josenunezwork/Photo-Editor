// Where the thing in focus stands, and how far the ground behind it reaches. On level ground the softness of a lens grows
// evenly with the height in the picture, from the line where the thing stands up to where the ground ends; whatever
// stands on the ground is as soft as the place where it stands.

/** Straight sRGB RGBA from the top, and how much of each pixel belongs to the thing that stays sharp, 0 to 255. */
export interface BlurPhoto {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly sharp: Uint8Array;
}

/** How soft each place gets, 0 to 1. */
export interface Depth {
  /** Share of the height from the top where the thing stands, and where the ground is as far away as anything gets. Null: all is equally far. */
  readonly ground: { readonly line: number; readonly far: number; /** The same for the foot of what stands behind, from left to right. */ readonly ends: Float32Array } | null;
}

/** This share of the thing's lowest part may hang below the line: a strap, a doubt of the finder. */
const BELOW = 0.001;
/** The thing runs out of the picture when it is this wide, against its own width, at the lower edge. */
const CUT_OFF = 0.25;
const SOLID = 128;

/** Where the thing stands, as a share of the height from the top. Null when it runs out of the picture at the bottom. */
export function whereItStands({ height, sharp, width }: BlurPhoto): number | null {
  const rows = new Float64Array(height);
  let left = width, right = -1, all = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (sharp[y * width + x]! < SOLID) continue;
      rows[y]! += 1;
      if (x < left) left = x;
      if (x > right) right = x;
    }
    all += rows[y]!;
  }
  if (all === 0) return null;
  let edge = 0;
  for (let y = Math.floor(height * 0.99); y < height; y += 1) edge = Math.max(edge, rows[y]!);
  if (edge > (right - left + 1) * CUT_OFF) return null;
  let y = height - 1;
  for (let below = 0; y > 0; y -= 1) {
    below += rows[y]!;
    if (below > all * BELOW) break;
  }
  return Math.min(1, (y + 1) / height);
}

/** A change of color along the ground up to this size is its grain; what goes beyond it adds up, and from `ENDS` on the ground has ended. */
const GRAIN = 0.02, ENDS = 0.12;
/** The higher up, the less it takes to end the ground: it hardly ever reaches this share of the height above the line. */
const HIGHEST = 0.7;
/** The ground may look otherwise for this share of the height, a line on it or a shadow, and go on. */
const BRIDGED = 0.03;
/** Ground never ends nearer to the line than this. */
const NEAREST = 0.06;

/** Follows the ground up from the line, by its color, until something else begins. `photo` is small, some 200 pixels wide. */
export function groundFrom({ height, rgba, sharp, width }: BlurPhoto, line: number): NonNullable<Depth['ground']> {
  const color = softened(rgba, width, height), start = Math.min(height - 1, Math.max(1, Math.round(line * height) - 1));
  const cost = new Float32Array(width * height).fill(Infinity);
  const step = (a: number, b: number): number => {
    const change = Math.hypot(color[a * 3]! - color[b * 3]!, color[a * 3 + 1]! - color[b * 3 + 1]!, color[a * 3 + 2]! - color[b * 3 + 2]!);
    return Math.max(0, change - GRAIN);
  };
  const isThing = (at: number): boolean => sharp[at]! >= 16;
  const ends = (y: number): number => ENDS * (1 - (start - y) / height / HIGHEST);
  for (let y = start; y >= 0; y -= 1) {
    for (let x = 0, at = y * width; x < width; x += 1, at += 1) {
      if (isThing(at)) continue;
      if (y >= start - 1) { cost[at] = 0; continue; }
      for (let beside = Math.max(0, x - 1); beside <= Math.min(width - 1, x + 1); beside += 1) {
        const from = at + width + beside - x;
        if (cost[from]! < ends(y + 1)) cost[at] = Math.min(cost[at]!, cost[from]! + step(at, from));
      }
    }
    for (let x = 1, at = y * width + 1; x < width; x += 1, at += 1) if (!isThing(at) && !isThing(at - 1)) cost[at] = Math.min(cost[at]!, cost[at - 1]! + step(at, at - 1));
    for (let x = width - 2, at = y * width + x; x >= 0; x -= 1, at -= 1) if (!isThing(at) && !isThing(at + 1)) cost[at] = Math.min(cost[at]!, cost[at + 1]! + step(at, at + 1));
  }
  const found: number[] = [];
  for (let x = 0; x < width; x += 1) {
    let end = -1, other = 0;
    for (let y = start; y >= 0; y -= 1) {
      const at = y * width + x;
      if (isThing(at)) continue;
      if (cost[at]! < ends(y)) { end = y; other = 0; } else if ((other += 1) > height * BRIDGED) break;
    }
    found.push(end < 0 || behindThing(sharp, width, x, end, start) ? NaN : end);
  }
  const known = found.filter((end) => !Number.isNaN(end)).sort((a, b) => a - b);
  const far = Math.min(line - NEAREST, (known[Math.floor(known.length * 0.25)] ?? start - height * 0.3) / height);
  return { line, far, ends: evened(found, far * height).map((end) => Math.min(line, Math.max(far, end / height))) };
}

/** Whether the ground was last seen below the thing: behind it nothing is known. */
function behindThing(sharp: Uint8Array, width: number, x: number, end: number, start: number): boolean {
  for (let y = end - 1; y >= Math.max(0, end - 3); y -= 1) if (sharp[y * width + x]! >= 16) return true;
  return end >= start - 1 && sharp[Math.max(0, end - 1) * width + x]! >= 16;
}

/** Colors from 0 to 1, each the mean of the nine around it. */
function softened(rgba: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y * width + x) * 3;
    let count = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) {
      count += 1;
      for (let channel = 0; channel < 3; channel += 1) out[at + channel]! += rgba[(v * width + u) * 4 + channel]! / 255;
    }
    for (let channel = 0; channel < 3; channel += 1) out[at + channel]! /= count;
  }
  return out;
}

/** The unknown ends lie between their neighbors, single outliers go, and no step is left that would show as a line in the picture. */
function evened(found: readonly number[], fallback: number): Float32Array {
  const count = found.length, whole = new Float32Array(count);
  let last = -1;
  for (let x = 0; x <= count; x += 1) {
    if (x < count && Number.isNaN(found[x]!)) continue;
    const before = last < 0 ? (x < count ? found[x]! : fallback) : found[last]!, after = x < count ? found[x]! : before;
    for (let u = last + 1; u < Math.min(x + 1, count); u += 1) whole[u] = before + (after - before) * (last < 0 ? 1 : (u - last) / Math.max(1, x - last));
    last = x;
  }
  const reach = Math.max(1, Math.round(count * 0.025));
  const middle = whole.map((_, x) => [...whole.subarray(Math.max(0, x - reach), x + reach + 1)].sort((a, b) => a - b)[Math.min(reach, x)]!);
  return middle.map((_, x) => {
    const near = middle.subarray(Math.max(0, x - reach * 2), x + reach * 2 + 1);
    return near.reduce((sum, end) => sum + end, 0) / near.length;
  });
}

/** In front of the line things soften this much more slowly than behind it, and never more than `FRONT_MOST`. */
const FRONT = 0.6, FRONT_MOST = 0.6;
/** What stands on the ground is mostly as soft as its foot; this share still grows with the height, in case the ground was lost too early. */
const LEANS = 0.4;
/** Around the line this share of the way to the far end stays fully sharp. */
const IN_FOCUS = 0.04;

/** How soft the photo gets in one row, for pixels whose middles lie `step` of the full width apart. `y` is a share of the height. */
export function softnessOfRow({ ground }: Depth, y: number, out: Float32Array): void {
  if (!ground) { out.fill(1); return; }
  const { ends, far, line } = ground, way = line - far;
  if (y >= line) { out.fill(Math.min(FRONT_MOST, Math.max(0, (y - line) / way - IN_FOCUS) * FRONT)); return; }
  const here = Math.min(1, (line - y) / way);
  for (let x = 0; x < out.length; x += 1) {
    const u = Math.min(ends.length - 1, Math.max(0, (x + 0.5) / out.length * ends.length - 0.5)), left = Math.floor(u);
    const end = ends[left]! + (ends[Math.min(ends.length - 1, left + 1)]! - ends[left]!) * (u - left);
    const foot = (line - end) / way, soft = y >= end ? here : foot + (here - foot) * LEANS;
    out[x] = Math.max(0, soft - IN_FOCUS) / (1 - IN_FOCUS);
  }
}
