import type { Point } from '@/model/types';

import type { RestoreImage } from './restoreTypes';

/** How far to each side the shade of a fold reaches, and the ground behind it that tells the picture's own light, in rings. */
const REACH = 2.1;
const GROUND = 0.5;
/** The length of way over which the strength of the shade is read, in rings, and how far it may be from the usual one. */
const STRETCH = 3;
const WEAKEST = 0.25;
const STRONGEST = 1.7;
/** A share of light that nobody sees. */
const LEAST = 0.03;
/** Tones from here on may be cut off: how light they were is not known. */
const WHITE = 249;

const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
/** The value up to which half of all weight lies. */
function weightedMiddle(values: readonly (readonly [value: number, weight: number])[]): number {
  const sorted = values.slice().sort((a, b) => a[0] - b[0]), half = sorted.reduce((sum, [, weight]) => sum + weight, 0) / 2;
  let sum = 0;
  return sorted.find(([, weight]) => (sum += weight) >= half)?.[0] ?? 1;
}

/**
 * The photo with the light and the shade beside a fold evened out. One profile across the fold holds for its whole way: the
 * middle of what all its places show, so that whatever the picture has there cancels out. How strong it is changes slowly
 * along the way. `crack` is half the width of the white line itself, which is filled afterwards. Null when there is no shade.
 */
export function evenFold({ width, height, data }: RestoreImage, points: readonly Point[], radius: number, crack: number): Uint8Array | null {
  const reach = Math.round(radius * REACH), ground = Math.round(radius * GROUND), out = reach + ground, inner = Math.ceil(crack) + 1, across = 2 * reach + 1;
  const way: { x: number; y: number }[] = [];
  points.slice(1).forEach((to, i) => { const from = points[i]!, far = Math.max(1, Math.round(Math.hypot(to.x - from.x, to.y - from.y))); for (let d = 0; d < far; d += 1) way.push({ x: from.x + ((to.x - from.x) * d) / far, y: from.y + ((to.y - from.y) * d) / far }); });
  const rows = way.length, near = Math.max(4, Math.round(radius / 2));
  if (rows < radius * STRETCH) return null;
  const side = way.map((_, i) => { const a = way[Math.max(0, i - near)]!, b = way[Math.min(rows - 1, i + near)]!, far = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (a.y - b.y) / far, y: (b.x - a.x) / far }; });
  const lightOf = (at: number): number => Math.log(0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]! + 6);
  const lightAt = (row: number, t: number): number => {
    const x = Math.round(way[row]!.x + side[row]!.x * t), y = Math.round(way[row]!.y + side[row]!.y * t);
    return x < 0 || y < 0 || x >= width || y >= height ? NaN : lightOf((y * width + x) * 4);
  };
  /** What the ground is on each side behind the shade. */
  const behind = way.map((_, row) => [-1, 1].map((to) => { let sum = 0, count = 0; for (let t = reach; t < out; t += 2) { const light = lightAt(row, to * t); if (!Number.isNaN(light)) { sum += light; count += 1; } } return count ? sum / count : NaN; }) as [number, number]);
  const groundAt = (row: number, t: number): number => { const [left, right] = behind[row]!, share = (t + reach) / (2 * reach); return Number.isNaN(left) ? right : Number.isNaN(right) ? left : left + (right - left) * share; };
  const off = new Float32Array(rows * across);
  for (let row = 0; row < rows; row += 1) for (let t = -reach; t <= reach; t += 1) off[row * across + t + reach] = lightAt(row, t) - groundAt(row, t);

  const raw = Array.from({ length: across }, (_, k) => { const some: number[] = []; for (let row = 0; row < rows; row += 2) { const value = off[row * across + k]!; if (!Number.isNaN(value)) some.push(value); } return middleOf(some); });
  const profile = raw.map((_, k) => {
    const t = k - reach, to = Math.sign(t) || 1, from = Math.max(inner, Math.abs(t)), room = Math.max(2, Math.round((from - inner) / 3));
    let sum = 0, count = 0;
    for (let u = Math.max(inner, from - room); u <= Math.min(reach, from + room); u += 1) { sum += raw[reach + to * u]!; count += 1; }
    // It runs out where the ground begins.
    return sum / count * Math.min(1, (reach - Math.abs(t)) / (reach * 0.25));
  });
  const depth = [-1, 1].map((to) => Math.max(...Array.from({ length: reach - inner }, (_, i) => Math.abs(profile[reach + to * (inner + i)]!))));
  if (Math.max(...depth) < LEAST) return null;

  const long = Math.round(radius * STRETCH), stretches = Math.max(1, Math.round(rows / long));
  /** How strong the shade is in each stretch, on each side; where the picture says something else, the usual strength. */
  const strengths = [-1, 1].map((to, s) => {
    if (depth[s]! < LEAST) return Array.from({ length: stretches }, () => 0);
    const found = Array.from({ length: stretches }, (_, stretch) => {
      const said: [number, number][] = [];
      for (let row = Math.floor(rows * stretch / stretches); row < Math.floor(rows * (stretch + 1) / stretches); row += 2) for (let u = inner; u < reach; u += 2) {
        const k = reach + to * u, usual = profile[k]!, value = off[row * across + k]!;
        if (Math.abs(usual) > LEAST / 2 && !Number.isNaN(value)) said.push([value / usual, Math.abs(usual)]);
      }
      const strength = said.length ? weightedMiddle(said) : 1;
      return strength > WEAKEST && strength < STRONGEST ? strength : NaN;
    });
    return found.map((strength, i) => { const some = [found[i - 1], strength, found[i + 1]].filter((value): value is number => value !== undefined && !Number.isNaN(value)); return some.length ? some.reduce((sum, value) => sum + value, 0) / some.length : 1; });
  });

  // Each pixel takes its place from the nearest point of the way.
  const nearest = new Float32Array(width * height).fill(Infinity), place = new Int32Array(width * height), even = new Uint8Array(data);
  for (let row = 0; row < rows; row += 1) for (let half = -2 * reach; half <= 2 * reach; half += 1) {
    const t = half / 2, x = Math.floor(way[row]!.x + side[row]!.x * t), y = Math.floor(way[row]!.y + side[row]!.y * t);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const at = y * width + x;
    if (Math.abs(t) < nearest[at]!) { nearest[at] = Math.abs(t); place[at] = row * across + Math.round(t) + reach; }
  }
  // Where the way turns, single pixels lie between two of its places: they go with the one beside them.
  for (let at = 1; at < nearest.length - 1; at += 1) if (nearest[at] === Infinity) for (const by of [-1, 1, -width, width]) if ((nearest[at + by] ?? Infinity) < reach - 1) { nearest[at] = reach; place[at] = place[at + by]!; break; }
  for (let at = 0; at < nearest.length; at += 1) {
    if (nearest[at] === Infinity) continue;
    const k = place[at]! % across, row = (place[at]! - k) / across, t = k - reach, on = strengths[t < 0 ? 0 : 1]!;
    const along = Math.max(0, Math.min(stretches - 1, (row / rows) * stretches - 0.5)), low = Math.floor(along), strength = on[low]! + ((on[low + 1] ?? on[low]!) - on[low]!) * (along - low);
    const shade = profile[k]! * strength, factor = Math.exp(-shade), light = Math.exp(groundAt(row, t)) - 6;
    for (let c = at * 4; c < at * 4 + 3; c += 1) {
      const value = data[c]!, now = (value + 6) * factor - 6;
      // Light on white paper is cut off: it is as white as the ground behind it.
      even[c] = Math.max(0, Math.min(255, Math.round(shade > 0 && value >= WHITE ? Math.max(now, Math.min(value, light)) : now)));
    }
  }
  return even;
}
