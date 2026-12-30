/** Whether a finished picture is a given one that was turned or mirrored, by our own measure: to the eye that compares the two it looks like a fault. */
import type { Pixels } from '@/lib/automation/askChain/types';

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

/** In words for whoever looks; null when it is not turned. */
export function turnedFrom(was: Pixels, now: Pixels): string | null {
  const shape = now.width / now.height, old = was.width / was.height, asItWas = isShape(shape, old) ? apart(was, now, (x, y) => [x, y]) : Infinity;
  const [best] = TURNS.filter(({ isQuarter }) => isShape(shape, isQuarter ? 1 / old : old)).map(({ from, how }) => ({ how, by: apart(was, now, from) })).sort((one, other) => one.by - other.by);
  return best && best.by < MOST_APART && best.by * 2 < asItWas ? `A program measured: the finished picture is a photo they gave, ${best.how}. That was done on purpose and is no fault in itself. Look only whether it stands now as they asked.` : null;
}
