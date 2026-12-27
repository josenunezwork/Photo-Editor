import { LINEAR, type HandPatch } from './patch';
import type { HandTask } from './play';
import { cornersOf, rectAround, type HandCover } from './shape';
import type { HandPhoto } from './snapPath';

/** Traces below this show too rarely to do anything about them; a second try has to leave less than this share of them. */
const SHOWS = 2, CLEARLY = 0.5;
/** Light that changes by more than this from one step to the next, in units of which there are 100 from black to white, on more than a tenth of a strip is an edge of another thing. */
const EDGE = 2.5;
/** Right beside the first cover the line's own soft rim still shows. */
const NEXT_TO = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] as const;
/** Photos are looked at in steps of so many pixels, as `findTraces` does. */
const everyOf = (scale: number): number => Math.max(1, Math.round(scale / 1.5));
/** So many places tell what a strip is like. */
const PLACES = 6000;

/**
 * A healed line or spot, or a second and wider try at it. Beside many of them something of the thing stays, mostly its
 * soft shadow. On 600 scenes whose truth is known, wider was better there and worse nearly everywhere else: so `again`
 * runs only where the first try shows traces, and is kept only where they are clearly fewer. For filled areas no such
 * rule was found, and they are healed once.
 */
export async function cleanest({ photo, scale, ports, signal }: HandTask, first: HandPatch, again: () => Promise<HandPatch | null>): Promise<HandPatch> {
  const score = async (patch: HandPatch) => (await ports.traces?.(photo, patch, scale, signal))?.score ?? 0, shows = await score(first);
  const other = shows > SHOWS ? await again() : null;
  return other && await score(other) < CLEARLY * shows ? other : first;
}

/** Whether only open ground lies in the strip that `wider` covers beyond `cover`: a shadow's soft light, and no edge of another thing. */
export function liesOpen({ width, height, data }: HandPhoto, cover: HandCover, wider: HandCover, scale: number): boolean {
  const every = everyOf(scale), half = every >> 1, { rect } = wider, strip: number[] = [], jump = Math.ceil(every / 3);
  const covers = ({ rect: { x, y, w, h }, data: on }: HandCover, u: number, v: number) => u >= x && v >= y && u < x + w && v < y + h && on[(v - y) * w + u - x]! > 0;
  for (let y = rect.y + half; y < rect.y + rect.h; y += every) for (let x = rect.x + half; x < rect.x + rect.w; x += every) if (covers(wider, x, y) && !NEXT_TO.some(([u, v]) => covers(cover, x + u * every, y + v * every))) strip.push(x, y);
  const light = (x: number, y: number): number => {
    let sum = 0, n = 0;
    for (let v = 0; v < every; v += jump) for (let u = 0; u < every; u += jump) { const p = (Math.min(height - 1, Math.max(0, y + v)) * width + Math.min(width - 1, Math.max(0, x + u))) * 4; sum += 0.2126 * LINEAR[data[p]!]! + 0.7152 * LINEAR[data[p + 1]!]! + 0.0722 * LINEAR[data[p + 2]!]!; n += 1; }
    return 116 * Math.cbrt(sum / n);
  };
  const step = 2 * Math.ceil(strip.length / 2 / PLACES), across = [-1, -2, 0, 2, 1], even = [1, 4, 6, 4, 1];
  let edges = 0;
  for (let i = 0; i < strip.length; i += step) {
    let dx = 0, dy = 0;
    for (let v = 0; v < 5; v += 1) for (let u = 0; u < 5; u += 1) { const own = light(strip[i]! - half + (u - 2) * every, strip[i + 1]! - half + (v - 2) * every) / 128; dx += across[u]! * even[v]! * own; dy += across[v]! * even[u]! * own; }
    if (Math.hypot(dx, dy) > EDGE) edges += 1;
  }
  return strip.length > 0 && edges * step * 10 <= strip.length;
}

/** The part of the photo that is looked at to judge a patch, as a photo of its own: a worker is sent no more. */
export const roomToJudge = (photo: HandPhoto, { rect }: HandPatch, scale: number) => rectAround(cornersOf(rect), 48 * everyOf(scale), photo)!;
