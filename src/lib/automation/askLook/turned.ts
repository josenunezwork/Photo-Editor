/** Whether a finished picture is a given one that was turned or mirrored, by our own measure: to the eye that compares the two it looks like a fault. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { back, type Way } from '@/lib/automation/programBox/kit/lineWays';

const GRID = 24, LAST = GRID - 1;
/** Of 255, on average: more apart than this it is another picture. */
const MOST_APART = 25;
interface Turn { readonly how: string; readonly isQuarter: boolean; /** Where a place of the finished picture lay before. */ readonly from: (x: number, y: number) => readonly [number, number] }
const TURNS: readonly Turn[] = [
  { how: 'turned a quarter to the right', isQuarter: true, from: (x, y) => [y, LAST - x] },
  { how: 'turned a quarter to the left', isQuarter: true, from: (x, y) => [LAST - y, x] },
  { how: 'turned upside down', isQuarter: false, from: (x, y) => [LAST - x, LAST - y] },
  { how: 'mirrored left to right', isQuarter: false, from: (x, y) => [LAST - x, y] },
  { how: 'mirrored top to bottom', isQuarter: false, from: (x, y) => [x, LAST - y] },
];

const colorAt = ({ data, height, width }: Pixels, x: number, y: number, channel: number): number => data[(Math.floor((y + 0.5) / GRID * height) * width + Math.floor((x + 0.5) / GRID * width)) * 4 + channel]!;
function apart(was: Pixels, now: Pixels, from: Turn['from']): number {
  let sum = 0;
  for (let y = 0; y < GRID; y += 1) for (let x = 0; x < GRID; x += 1) { const [left, top] = from(x, y); for (let channel = 0; channel < 3; channel += 1) sum += Math.abs(colorAt(now, x, y, channel) - colorAt(was, left, top, channel)); }
  return sum / (GRID * GRID * 3);
}
const isShape = (one: number, other: number): boolean => Math.abs(one / other - 1) < 0.02;

/** From the photo to the picture, read off three corners: `from` counts in squares, from middle to middle. */
function wayOf(from: Turn['from'], was: Pixels, now: Pixels): Way {
  const at = (x: number, y: number): readonly [number, number] => { const [u, v] = from(x, y); return [(u + 0.5) / GRID * was.width, (v + 0.5) / GRID * was.height]; }, [c, f] = at(-0.5, -0.5), [a, d] = at(LAST + 0.5, -0.5), [b, e] = at(-0.5, LAST + 0.5);
  return back([(a - c) / now.width, (b - c) / now.height, c, (d - f) / now.width, (e - f) / now.height, f]);
}
export interface Turned { /** For whoever looks. */ readonly words: string; readonly way: Way }
/** Null when it is not turned. */
export function turnedFrom(was: Pixels, now: Pixels): Turned | null {
  const shape = now.width / now.height, old = was.width / was.height, asItWas = isShape(shape, old) ? apart(was, now, (x, y) => [x, y]) : Infinity;
  const [best] = TURNS.filter(({ isQuarter }) => isShape(shape, isQuarter ? 1 / old : old)).map(({ from, how }) => ({ from, how, by: apart(was, now, from) })).sort((one, other) => one.by - other.by);
  return best && best.by < MOST_APART && best.by * 2 < asItWas ? { way: wayOf(best.from, was, now), words: `A program measured: the finished picture is a photo they gave, ${best.how}. That was done on purpose and is no fault in itself. Look only whether it stands now as they asked.` } : null;
}
