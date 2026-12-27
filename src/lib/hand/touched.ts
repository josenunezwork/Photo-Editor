import type { HandCover } from './shape';
import type { HandPoint } from './snapPath';

/** The finder's marks end up to this share of the photo short of its border. */
const SHORT = 0.0055;

/** The part of a mark that hangs together under a touch, cut out of it: a spoon beside a cup is a thing of its own. */
export function touched(mark: Float32Array, width: number, touch: HandPoint): HandCover | null {
  const height = mark.length / width, short = Math.ceil(Math.max(width, height) * SHORT), from: number[] = [], to: number[] = [], row: number[] = [], part: number[] = [];
  const first = (run: number): number => { let i = run; while (part[i] !== i) i = part[i]!; part[run] = i; return i; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (y >= short && y < height - short && x === short) x = width - short;
    const at = y * width + x, inner = mark[Math.min(height - 1 - short, Math.max(short, y)) * width + Math.min(width - 1 - short, Math.max(short, x))]!;
    if (inner > mark[at]!) mark[at] = inner;
  }
  // Row by row, each run of marked pixels joins those of the row above that it meets.
  for (let y = 0, above = 0; y < height; y += 1) {
    const start = from.length;
    for (let x = 0; x < width; x += 1) if (mark[y * width + x]! >= 0.5) {
      const left = x, me = from.length;
      while (x < width && mark[y * width + x]! >= 0.5) x += 1;
      from.push(left); to.push(x); row.push(y); part.push(me);
      while (above < start && to[above]! < left) above += 1;
      for (let k = above; k < start && from[k]! <= x; k += 1) part[first(k)] = first(me);
    }
    above = start;
  }
  let near = -1, least = Infinity;
  for (let i = 0; i < from.length; i += 1) {
    const d = Math.hypot(Math.max(0, from[i]! - touch.x, touch.x - to[i]!), Math.max(0, row[i]! - touch.y, touch.y - row[i]! - 1));
    if (d < least) { least = d; near = i; }
  }
  if (near < 0) return null;
  const mine = from.map((_, i) => i).filter((i) => first(i) === first(near)), y = row[mine[0]!]!, h = row[mine.at(-1)!]! + 1 - y;
  const x = mine.reduce((least, i) => Math.min(least, from[i]!), width), rect = { x, y, w: mine.reduce((most, i) => Math.max(most, to[i]!), 0) - x, h }, data = new Float32Array(rect.w * rect.h);
  for (const i of mine) data.fill(1, (row[i]! - rect.y) * rect.w + from[i]! - rect.x, (row[i]! - rect.y) * rect.w + to[i]! - rect.x);
  return { rect, data };
}
