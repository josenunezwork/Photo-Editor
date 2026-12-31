/** The main colors of a part of a photo, to tell what is thing and what is ground. */
/** From this distance on two colors are told apart; with less the line itself is the edge. */
export const APART = 14;
/** So many colors each side has at most, and so many pixels tell them. Light counts less than hue: a thing has its shadows. */
const COLORS = 6, SAMPLES = 3000, LIGHT = 0.5;

export type Tone = readonly [number, number, number];
export const toneOf = (r: number, g: number, b: number): Tone => [(r * 0.3 + g * 0.59 + b * 0.11) * LIGHT, (r - g) * 0.8, (b - g) * 0.8];
export const far = (one: Tone, other: Tone): number => Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]);
const square = (one: Tone, other: Tone): number => { const a = one[0] - other[0], b = one[1] - other[1], c = one[2] - other[2]; return a * a + b * b + c * c; };
export function nearest(tone: Tone, all: readonly Tone[]): number {
  let best = 0, least = Infinity;
  for (let n = 0; n < all.length; n += 1) { const off = square(tone, all[n]!); if (off < least) { least = off; best = n; } }
  return best;
}
/** So many of the pixels of a list are looked at: every so manieth. */
export const everyOf = (count: number): number => Math.max(1, Math.floor(count / SAMPLES));
/** The main colors of some pixels, started from those that lie farthest apart. `least`: a color with a smaller share is none. */
export function mainOf(all: readonly Tone[], least = 0.01): Tone[] {
  const every = everyOf(all.length), some = every === 1 ? all : all.filter((_, n) => n % every === 0), out: Tone[] = some.length ? [some[some.length >> 1]!] : [], offs = new Float64Array(some.length).fill(Infinity);
  while (out.length < COLORS && out.length < some.length) {
    const last = out.at(-1)!;
    let next = 0;
    for (let n = 0; n < some.length; n += 1) { const off = square(some[n]!, last); if (off < offs[n]!) offs[n] = off; if (offs[n]! > offs[next]!) next = n; }
    if (Math.sqrt(offs[next]!) < APART) break;
    out.push(some[next]!);
  }
  let means = out;
  for (let turn = 0; turn < 6; turn += 1) { const sum = means.map(() => [0, 0, 0, 0]); for (const one of some) { const into = sum[nearest(one, means)]!; into[0]! += one[0]; into[1]! += one[1]; into[2]! += one[2]; into[3]! += 1; } means = means.flatMap((_, n) => { const [a, b, c, count] = sum[n]!; return count! > some.length * least ? [[a! / count!, b! / count!, c! / count!] as const] : []; }); }
  return means;
}
