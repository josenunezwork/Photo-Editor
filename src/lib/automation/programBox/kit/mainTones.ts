/** The main colors of a part of a photo, to tell what is thing and what is ground. */
/** From this distance on two colors are told apart; with less the line itself is the edge. */
export const APART = 14;
/** So many colors each side has at most, and so many pixels tell them. Light counts less than hue: a thing has its shadows. */
const COLORS = 6, SAMPLES = 3000, LIGHT = 0.5;

export type Tone = readonly [number, number, number];
export const toneOf = (r: number, g: number, b: number): Tone => [(r * 0.3 + g * 0.59 + b * 0.11) * LIGHT, (r - g) * 0.8, (b - g) * 0.8];
export const far = (one: Tone, other: Tone): number => Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]);
export const nearest = (tone: Tone, all: readonly Tone[]): number => all.reduce((best, one, n) => (far(tone, one) < far(tone, all[best]!) ? n : best), 0);
/** The main colors of some pixels, started from those that lie farthest apart. `least`: a color with a smaller share is none. */
export function mainOf(all: readonly Tone[], least = 0.01): Tone[] {
  const some = all.filter((_, n) => n % Math.max(1, Math.floor(all.length / SAMPLES)) === 0), out: Tone[] = some.length ? [some[some.length >> 1]!] : [];
  while (out.length < COLORS && out.length < some.length) { const next = some.reduce((best, one) => (far(one, out[nearest(one, out)]!) > far(best, out[nearest(best, out)]!) ? one : best)); if (far(next, out[nearest(next, out)]!) < APART) break; out.push(next); }
  let means = out;
  for (let turn = 0; turn < 6; turn += 1) { const sum = means.map(() => [0, 0, 0, 0]); for (const one of some) { const into = sum[nearest(one, means)]!; for (let c = 0; c < 3; c += 1) into[c]! += one[c]!; into[3]! += 1; } means = means.flatMap((_, n) => { const [a, b, c, count] = sum[n]!; return count! > some.length * least ? [[a! / count!, b! / count!, c! / count!] as const] : []; }); }
  return means;
}
