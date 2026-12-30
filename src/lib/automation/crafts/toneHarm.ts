/**
 * What a change of light or color broke without anybody asking: tones cut off at an end, a cast on what was gray, soft slopes
 * turned into steps. It tells facts and gives no verdict: "on pure white" cuts off tones, too, and is right.
 */
import type { Pixels } from '@/lib/automation/askChain/types';

export interface Harm {
  readonly kind: 'light' | 'dark' | 'color' | 'cast' | 'bands';
  /** A share of what was looked at; of a cast, how much further red or blue is from green, as a ratio. */
  readonly much: number;
  /** A part of a sentence, for the one who wrote the change. */
  readonly words: string;
}

/** About so many pixels are read, on an even grid. */
const SAMPLES = 400_000;
/** Of the stored light and not the linear one, times 10,000: in linear light an ordinary dark gray like #101010 would count as cut off. */
const WHITE = 253 * 10_000, BLACK = 2 * 10_000;
/** From this share on it is told. */
const CUT = 0.01;
/** Red, green and blue so far apart are a color; less, at an end, is a tinted white or black. */
const COLORFUL = 35;
/** Gray: so little color, at least this light (0.08 in linear light), and near white only with this small a range. So much of the picture must be gray before it tells of a cast. */
const GRAY = 0.12, LEAST_LIGHT = 80, NEAR_WHITE = 250, WHITE_RANGE = 12, GRAY_SHARE = 0.12;
/** 250 of 10,000 on the old scale, on which 5,000 was a ratio of 1. */
const CAST = 0.05;
/** Neighbors at most `FINE` apart are a slope or grain. More contrast makes all of them larger, less makes many equal; only steps do both: many equal, and some far apart. */
const FINE = 2, JUMP = 6, JUMPED = 0.005, FLAT = 0.5;
/** Steps come from the tones alone: the same value before is nearly the same after. Past this spread, squared, something else was drawn there. */
const REDRAWN = 12 * 12;
/** So much may lie past the ends that `endsOf` gives. Taken over as it was tuned: half of what one end alone was allowed. */
const TAIL = 0.0055;

const gridOf = ({ height, width }: Pixels): number => Math.max(1, Math.ceil(Math.sqrt(width * height / SAMPLES)));
const percent = (share: number): string => `${(share * 100).toFixed(1)} %`;
const hex = (sums: readonly number[], count: number): string => `#${sums.map((sum) => Math.round(sum / count).toString(16).padStart(2, '0')).join('')}`;

/** Which end a pixel is cut off at: 0 none, 1 white, 2 black, 3 a color that can go no further. */
function endAt(r: number, g: number, b: number): 0 | 1 | 2 | 3 {
  const light = r * 2126 + g * 7152 + b * 722, most = Math.max(r, g, b), least = Math.min(r, g, b);
  return light >= WHITE ? 1 : light <= BLACK ? 2 : most - least >= COLORFUL && (most === 255 || least === 0) ? 3 : 0;
}
const isGray = (r: number, g: number, b: number): boolean => {
  const most = Math.max(r, g, b), range = most - Math.min(r, g, b);
  return range <= most * GRAY && r * 0.2126 + g * 0.7152 + b * 0.0722 >= LEAST_LIGHT && (most < NEAR_WHITE || range <= WHITE_RANGE);
};

/** Straight RGBA as stored. Nothing is told of pictures of different sizes: a crop has other shares of everything, and nothing is broken. */
export function harmsOf(before: Pixels, after: Pixels): Harm[] {
  const { height, width } = after, was = before.data, now = after.data, by = gridOf(after);
  if (before.width !== width || before.height !== height) return [];
  const ends = [0, 0, 0, 0], grayWas = [0, 0, 0], grayNow = [0, 0, 0], count = new Float64Array(768), sum = new Float64Array(768), square = new Float64Array(768);
  let seen = 0, gray = 0, fine = 0, flat = 0, jumped = 0;
  for (let y = 0; y < height; y += by) for (let x = 0; x < width; x += by) {
    const at = (y * width + x) * 4;
    if (was[at + 3]! < 128 || now[at + 3]! < 128) continue;
    seen += 1;
    ends[endAt(was[at]!, was[at + 1]!, was[at + 2]!)]! -= 1;
    ends[endAt(now[at]!, now[at + 1]!, now[at + 2]!)]! += 1;
    const wasGray = isGray(was[at]!, was[at + 1]!, was[at + 2]!);
    if (wasGray) gray += 1;
    for (let c = 0; c < 3; c += 1) {
      const old = was[at + c]!, own = now[at + c]!, level = c * 256 + old;
      if (wasGray) { grayWas[c]! += old; grayNow[c]! += own; }
      count[level]! += 1; sum[level]! += own; square[level]! += own * own;
      if (x + 1 >= width) continue;
      const step = Math.abs(was[at + 4 + c]! - old), next = now[at + 4 + c]!;
      // What is cut off is flat, too, and told already.
      if (step === 0 || step > FINE || own === 0 || own === 255 || next === 0 || next === 255) continue;
      fine += 1;
      if (next === own) flat += 1; else if (Math.abs(next - own) >= JUMP) jumped += 1;
    }
  }
  if (seen < 256) return [];
  const found: Harm[] = [], [, light, dark, color] = ends.map((more) => more / seen) as [number, number, number, number];
  if (light >= CUT) found.push({ kind: 'light', much: light, words: `${percent(light)} more of it is cut off to white` });
  if (dark >= CUT) found.push({ kind: 'dark', much: dark, words: `${percent(dark)} more of it is cut off to black` });
  if (color >= CUT) found.push({ kind: 'color', much: color, words: `in ${percent(color)} more of it a strong color can go no further and loses its drawing` });
  if (gray >= Math.max(8, seen * GRAY_SHARE)) {
    const off = (of: readonly number[], c: 0 | 2): number => Math.abs(of[c]! / Math.max(1, of[1]!) - 1), cast = Math.max(off(grayNow, 0) - off(grayWas, 0), off(grayNow, 2) - off(grayWas, 2));
    if (cast >= CAST) found.push({ kind: 'cast', much: cast, words: `what was gray, ${hex(grayWas, gray)} on average, is ${hex(grayNow, gray)} now` });
  }
  if (jumped > 0 && jumped >= fine * JUMPED && flat >= fine * FLAT) {
    let spread = 0;
    for (let level = 0; level < 768; level += 1) if (count[level]) spread += square[level]! - sum[level]! ** 2 / count[level]!;
    if (spread / (seen * 3) <= REDRAWN) found.push({ kind: 'bands', much: flat / fine, words: 'soft slopes have become visible steps' });
  }
  return found;
}

/** Between which values, 0 to 255, nearly all lies that is not cut off already: the room a change of light has. Null for a clear picture. */
export function endsOf(picture: Pixels): readonly [dark: number, light: number] | null {
  const { data, height, width } = picture, by = gridOf(picture), most = new Uint32Array(256), least = new Uint32Array(256);
  let seen = 0;
  for (let y = 0; y < height; y += by) for (let x = 0; x < width; x += by) {
    const at = (y * width + x) * 4, r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
    if (!data[at + 3]) continue;
    seen += 1;
    most[Math.max(r, g, b)]! += 1;
    // The lowest that is above 0: a deep red with no blue still has a green to lose.
    least[Math.min(r || 256, g || 256, b || 256) % 256]! += 1;
  }
  if (!seen) return null;
  let dark = 0, light = 255;
  for (let value = 1, past = 0; value < 256; value += 1) { past += least[value]!; if (past > seen * TAIL) { dark = value; break; } }
  for (let value = 254, past = 0; value >= 0; value -= 1) { past += most[value]!; if (past > seen * TAIL) { light = value; break; } }
  return [dark, light];
}
