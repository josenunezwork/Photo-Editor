/**
 * The gleam on a pale thing. White is as far as a photo goes, so of a gleam on white paint only its foot is there, and above that it is cut off flat.
 * A gleam is light that is added to the color of a thing, so on a dark color its foot can be the same one; what was cut off is drawn on, as steep as
 * the gleam rises where it reaches white and flatter toward its middle. A lamp that ends at a hard line in the photo ends at one in the new color, too.
 */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { nearestSet } from './maskPixels';

/** From this light on, in OKLab, a pixel is burnt out. So few of them are noise. */
const BURNT = 0.985, LEAST = 4;
/** How steep a gleam is, is read so far outside of what is burnt, as a share of the shorter side; and no gleam is drawn on by more than MOST, in linear light. */
const BESIDE = 1 / 250, MOST = 0.6;
/** So many cells along the shorter side; what is brighter than all around it over no more than twice NARROW of them is a gleam, and what is wider is a side in the light. */
const CELLS = 40, NARROW = 5;
/** A gleam runs out so many times farther than its burnt middle is wide. So much of the rest, in shares, may be lighter than the lit side, as in thingTone. */
const FOOT = 2.5, LIT = 0.98;

/** Is the lit side nearly as light as white, nobody can tell a gleam from it: less light than the first between the two, and nothing is told; from the second on all of it. */
const ROOM = [0.1, 0.18] as const;

/** With so much of a thing burnt out, as a share of it, that is its lit side and no gleam: from the first share on ever less is taken for one, past the second nothing. */
const SIDE = [0.04, 0.08] as const;

interface Seen { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }
export interface Gleams {
  /** How far what is so light can be told for a gleam, 0 to 1. */
  readonly isTold: number;
  /** How light the lit side is without its gleams. */
  readonly lit: number;
  /** The light that lies under a gleam at this pixel, never less than `lit`. */
  readonly under: (x: number, y: number) => number;
  /** For each pixel the linear light that white cut off there; null where nothing did. */
  readonly cutOff: Float32Array | null;
}

/** For each cell the least, or the most, of those around it, along rows and then along columns. A cell with nothing in it says nothing. */
function widened(cells: Float32Array, wide: number, high: number, pick: (one: number, other: number) => number): Float32Array {
  const along = (from: Float32Array, step: number, sideOf: (p: number) => number, side: number): Float32Array => from.map((own, p) => {
    if (Number.isNaN(own)) return own;
    let best = own;
    for (let by = -NARROW; by <= NARROW; by += 1) { const to = sideOf(p) + by, other = to < 0 || to >= side ? NaN : from[p + by * step]!; if (!Number.isNaN(other)) best = pick(best, other); }
    return best;
  });
  return along(along(cells, 1, (p) => p % wide, wide), wide, (p) => Math.floor(p / wide), high);
}

export function gleamsOn({ data, height, width }: Seen, lightAt: (r: number, g: number, b: number) => number, usualLit: number): Gleams | null {
  const area = width * height, light = new Float32Array(area), is = new Uint8Array(area), by = Math.max(1, Math.min(width, height) / CELLS), wide = Math.ceil(width / by), high = Math.ceil(height / by), sums = new Float64Array(wide * high), counts = new Uint32Array(wide * high);
  let many = 0, whole = 0;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0, row = Math.floor(y / by) * wide; x < width; x += 1, p += 1) {
    if (data[p * 4 + 3]! <= 200) continue;
    const one = lightAt(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!), cell = row + Math.floor(x / by);
    whole += 1; light[p] = one; sums[cell]! += one; counts[cell]! += 1;
    if (one >= BURNT) { is[p] = 1; many += 1; }
  }
  const isSpot = Math.min(1, Math.max(0, (SIDE[1] - many / Math.max(1, whole)) / (SIDE[1] - SIDE[0])));
  if (isSpot === 0) return null;
  const cells = Float32Array.from(sums, (sum, cell) => (counts[cell] ? sum / counts[cell]! : NaN)), ground = widened(widened(cells, wide, high, Math.min), wide, high, Math.max);
  let lit = usualLit, cutOff: Float32Array | null = null;
  const told = (): number => isSpot * Math.min(1, Math.max(0, (1 - lit ** 3 - ROOM[0]) / (ROOM[1] - ROOM[0])));
  const under = (x: number, y: number): number => {
    // Between the middles of four cells, as far as there is something in them.
    const u = Math.max(0, (x + 0.5) / by - 0.5), v = Math.max(0, (y + 0.5) / by - 0.5), x0 = Math.floor(u), y0 = Math.floor(v);
    let sum = 0, all = 0;
    for (let n = 0; n < 4; n += 1) { const a = Math.min(wide - 1, x0 + (n & 1)), b = Math.min(high - 1, y0 + (n >> 1)), one = ground[b * wide + a]!; if (Number.isNaN(one)) continue; const weight = ((n & 1) ? u - x0 : 1 - u + x0) * ((n >> 1) ? v - y0 : 1 - v + y0); sum += one * weight; all += weight; }
    return Math.max(lit, all > 0 ? sum / all : lit);
  };
  if (many < LEAST) return { isTold: told(), lit, under, cutOff };

  const { components, labels } = labelComponents(is, width, height), beside = Math.max(2, Math.round(Math.min(width, height) * BESIDE)), drops = new Float64Array(components.length + 1), seen = new Uint32Array(components.length + 1), deepest = new Float32Array(components.length + 1), inner = nearestSet(is.map((one) => 1 - one), { width, height });
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    const one = labels[p]!;
    if (!one) continue;
    const far = inner.far(p);
    deepest[one] = Math.max(deepest[one]!, Math.sqrt(far));
    if (far > 1) continue;
    for (const [u, v] of [[beside, 0], [-beside, 0], [0, beside], [0, -beside]] as const) {
      const q = p + v * width + u;
      if (x + u < 0 || y + v < 0 || x + u >= width || y + v >= height || is[q] || !light[q]) continue;
      drops[one]! += (BURNT ** 3 - light[q]! ** 3) / beside; seen[one]! += 1;
    }
  }
  // The gleam itself does not count for the lit side it lies on.
  const most = Math.max(...deepest), near = nearestSet(is, { width, height }, most * FOOT), rest: number[] = [], every = Math.max(1, Math.floor(area / 48_000));
  for (let p = 0; p < area; p += every) if (light[p]! > 0 && !is[p]) { const far = near.far(p), core = far === Infinity ? 0 : deepest[labels[p + near.dy[p]! * width + near.dx[p]!]!]!; if (far > (core * FOOT) ** 2) rest.push(light[p]!); }
  rest.sort((one, other) => one - other);
  lit = Math.min(usualLit, rest[Math.floor(rest.length * LIT)] ?? usualLit);
  const isTold = told();
  if (isTold === 0) return null;
  cutOff = new Float32Array(area);
  for (let p = 0; p < area; p += 1) {
    const one = labels[p]!;
    if (!one || components[one - 1]!.pixels < LEAST || !seen[one]) continue;
    const foot = Math.max(0.02, 1 - under(p % width, Math.floor(p / width)) ** 3), deep = deepest[one]!, far = Math.min(deep, Math.sqrt(inner.far(p))), rise = foot * (Math.exp(Math.min(20, drops[one]! / seen[one]! * (2 * deep * far - far * far) / (2 * deep * foot))) - 1);
    cutOff[p] = MOST * (1 - Math.exp(-rise / MOST));
  }
  return { isTold, lit, under, cutOff };
}
