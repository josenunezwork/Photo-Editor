/**
 * What else is on a found thing: the beige blanket and the wooden table that the finder gave together with the sofa, the coffee in the mug.
 * Told by hue, so that light and shade of one stuff are one; whoever leads reads the colors beside the number and names what stays.
 */
import { hueOf, LIGHT, offHue, toneOf, type Hue } from '@/lib/automation/programBox/kit/hues';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { stepsTo } from '@/lib/pixelOps/stepsTo';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

/** The copy it is told on. Darker or lighter than these, of 1, a spot has no hue to go by: a crease, a gleam. */
const COPY = 160, DIM = 0.3, BRIGHT = 0.95;
/** So far from its own hue another stuff begins, so far round its middle it goes, and so near are two that are one. */
const OTHER = 0.016, WITHIN = 0.012, /** One that takes this much of the thing stands so far off, or they are all the thing itself in light of several colors: a glaze that mirrors the table. */ PLAIN = 0.06, CLEAR = 0.04;
/** So much of the thing it is at least, in one piece that is no rim: so many steps deep. */
const LEAST = 0.02, DEEP = 2, MOST = 3;

const hex = (some: readonly number[]): string => `#${some.map((one) => Math.round(one).toString(16).padStart(2, '0')).join('')}`;
/** The colors of the other stuffs on it, the largest first. None where it is all of one. */
export function otherColors({ data, height, width }: Pixels, cover: Uint8Array, { bottom, left, right, top }: Box): string[] {
  const step = Math.max(1, Math.max(right - left, bottom - top) / COPY), wide = Math.max(1, Math.floor((right - left) / step)), high = Math.max(1, Math.floor((bottom - top) / step)), some = Math.max(1, Math.floor(step)), hues: (Hue | null)[] = [], colors: number[][] = [];
  let all = 0;
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const l = left + Math.floor(x * step), t = top + Math.floor(y * step), sum = [0, 0, 0]; let many = 0;
    for (let v = t; v < Math.min(height, t + some); v += 1) for (let u = l; u < Math.min(width, l + some); u += 1) { const p = v * width + u; if (cover[p]! < 250) continue; many += 1; for (let c = 0; c < 3; c += 1) sum[c]! += data[p * 4 + c]!; }
    const color = sum.map((one) => one / Math.max(1, many)), tone = toneOf(Math.round(color[0]!), Math.round(color[1]!), Math.round(color[2]!)), light = tone[0] / LIGHT, isIn = many * 2 > some * some;
    if (isIn) all += 1;
    hues.push(isIn && light > DIM && light < BRIGHT ? hueOf(tone) : null); colors.push(color);
  }
  const middle = (at: readonly number[], of: (p: number) => number): number => at.map(of).sort((a, b) => a - b)[at.length >> 1]!, near = (from: readonly number[], hue: Hue): number[] => from.filter((p) => offHue(hues[p]!, hue) < WITHIN);
  /** The hue with the most around it, then the middle of these. */
  const fullest = (from: readonly number[]): Hue => { const hop = Math.max(1, Math.floor(from.length / 150)), few = from.filter((_, n) => n % hop === 0); let best: Hue = hues[from[0]!]!, most = 0; for (const p of few) { const many = few.filter((q) => offHue(hues[q]!, hues[p]!) < WITHIN).length; if (many > most) { most = many; best = hues[p]!; } } const at = near(from, best); return [middle(at, (p) => hues[p]![0]), middle(at, (p) => hues[p]![1])]; };
  let rest = [...hues.keys()].filter((p) => hues[p]);
  if (rest.length < all * 0.3 || rest.length < 60) return [];
  const own = fullest(rest), out: string[] = []; let clearest = 0;
  rest = rest.filter((p) => offHue(hues[p]!, own) > OTHER);
  for (let turn = 0; turn < MOST * 2 && out.length < MOST && rest.length > all * LEAST; turn += 1) {
    const hue = fullest(rest), at = near(rest, hue), is = new Uint8Array(wide * high); for (const p of at) is[p] = 1;
    // A rim of light or of the ground runs round the thing and is thin; a stuff has some depth.
    const deep = stepsTo((p) => !is[p], wide, high, DEEP + 1), { components } = labelComponents(is.map((_, p) => Number(Math.min(deep[p]!, (p % wide) + 1, wide - (p % wide), Math.floor(p / wide) + 1, high - Math.floor(p / wide)) >= DEEP)), wide, high, 8);
    if (at.length > all * PLAIN) clearest = Math.max(clearest, offHue(hue, own));
    if (at.length > all * LEAST && Math.max(0, ...components.map(({ pixels }) => pixels)) > all * LEAST * 0.3) out.push(hex([0, 1, 2].map((c) => middle(at, (p) => colors[p]![c]!))));
    const taken = new Set(at); rest = rest.filter((p) => !taken.has(p));
  }
  return clearest > CLEAR ? out : [];
}
