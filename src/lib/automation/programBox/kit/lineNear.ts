/** The line of print that a writer means, near the place where it was read off: a small picture is off by a line easily. */
import type { Box } from './pictures';
import { patches } from './things';

/** A piece of ink, a letter or a part of one. */
interface Piece extends Box { readonly pixels: number }
const highOf = ({ bottom, top }: Box): number => bottom - top, wideOf = ({ left, right }: Box): number => right - left;
const around = (all: readonly Box[]): Box => ({ left: Math.min(...all.map(({ left }) => left)), top: Math.min(...all.map(({ top }) => top)), right: Math.max(...all.map(({ right }) => right)), bottom: Math.max(...all.map(({ bottom }) => bottom)) });
const overlap = (one: Box, other: Box): number => Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
const gap = (one: Box, other: Box): number => Math.max(one.left, other.left) - Math.min(one.right, other.right);
/** A run of words, with its letters. */
export interface Run extends Box { readonly letters: readonly Box[] }
const runOf = (letters: readonly Box[]): Run => ({ ...around(letters), letters });
/** Not more runs of words than this are looked at. */
const MOST = 90;

/** Every line, and every run of words in one, that could be the one meant. `isOff`: 1 where something stands out from the ground. `high`: about how tall the line is. */
export function linesIn(isOff: Uint8Array, width: number, height: number, high: number): { readonly lines: readonly Box[]; readonly runs: readonly Run[] } {
  const { map, sizes } = patches(isOff, width, height, true), boxes = sizes.map(() => ({ left: width, top: height, right: 0, bottom: 0 }));
  for (let p = 0; p < map.length; p += 1) { const box = boxes[map[p]!]!; if (!map[p]) continue; const x = p % width, y = (p - x) / width; if (x < box.left) box.left = x; if (x >= box.right) box.right = x + 1; if (y < box.top) box.top = y; if (y >= box.bottom) box.bottom = y + 1; }
  const all = boxes.flatMap((box, n): Piece[] => (n && sizes[n]! >= 3 && highOf(box) < high * 2.2 && wideOf(box) < high * 14 ? [{ ...box, pixels: sizes[n]! }] : [])), large = all.filter((one) => highOf(one) > high * 0.28).slice(0, 700), small = all.filter((one) => highOf(one) <= high * 0.28 && highOf(one) > high * 0.05);
  // Letters beside each other at one height are one line.
  const lines: Piece[][] = [];
  for (const one of large.sort((a, b) => a.left - b.left)) {
    const near = lines.filter((line) => line.some((each) => overlap(each, one) > Math.min(highOf(each), highOf(one)) * 0.55 && highOf(one) < highOf(each) * 2.4 && highOf(each) < highOf(one) * 2.4 && gap(each, one) < Math.max(highOf(each), highOf(one)) * 1.6)), joined = [one, ...near.flat()];
    for (const line of near) lines.splice(lines.indexOf(line), 1);
    lines.push(joined);
  }
  const runs = lines.flatMap((line) => {
    const box = around(line), tall = highOf(box), whole = [...line, ...small.filter((dot) => overlap(dot, box) > highOf(dot) * 0.6 && dot.left > box.left - tall * 0.4 && dot.right < box.right + tall * 0.4)].sort((a, b) => a.left - b.left), words: Piece[][] = [];
    let end = -Infinity;
    for (const one of whole) { if (one.left - end > tall * 0.2) words.push([]); words.at(-1)!.push(one); end = Math.max(end, one.right); }
    const runs: Run[] = [];
    for (let from = 0; from < words.length; from += 1) for (let to = from; to < words.length; to += 1) if (runs.length < MOST) runs.push(runOf(words.slice(from, to + 1).flat()));
    return words.length > 12 ? [runOf(whole), ...runs.slice(0, MOST - 1)] : runs;
  });
  return { runs, lines: lines.filter((line) => line.length > 1).map(around) };
}
