/** Follows a mark from end to end, to tell a hair or a thread from a letter, a loop or a branch, however it curls. */
import { LEVEL, ramp, type Mark } from './mark';

export interface Hair {
  /** Points down its middle, a few pixels apart. */
  readonly path: readonly { readonly x: number; readonly y: number }[];
  readonly length: number;
  readonly thickness: number;
}

/** Pixels between two points of the path. */
const STEP = 5;
/** The least contrast of a hair, in levels. */
const BOLD = 35;

/** The hair `mark` is, or null when it is no single thin line with two ends. */
export function traceHair(mark: Mark, w: number, thickest: number): Hair | null {
  const across = mark.x1 - mark.x0 + 3, down = mark.y1 - mark.y0 + 3;
  const steps = new Int32Array(across * down).fill(-1);
  const cells = Int32Array.from(mark.pixels, (p) => { const x = p % w; return ((p - x) / w - mark.y0 + 1) * across + x - mark.x0 + 1; });
  const order = new Int32Array(cells.length);
  /** Numbers every pixel by its steps from `from`, and returns the last one reached. */
  const walk = (from: number): number => {
    for (const cell of cells) steps[cell] = -2;
    order[0] = from; steps[from] = 0;
    let end = 1;
    for (let at = 0; at < end; at += 1) {
      const cell = order[at]!;
      for (let j = -across; j <= across; j += across) for (let i = -1; i <= 1; i += 1) {
        if (steps[cell + j + i] !== -2) continue;
        steps[cell + j + i] = steps[cell]! + 1;
        order[end] = cell + j + i;
        end += 1;
      }
    }
    return order[end - 1]!;
  };
  const last = walk(walk(cells[0]!)), levels = Math.floor(steps[last]! / STEP) + 1;
  if (levels < 4) return null;
  const count = new Float64Array(levels), sx = new Float64Array(levels), sy = new Float64Array(levels);
  const box = Array.from({ length: levels }, () => [Infinity, -Infinity, Infinity, -Infinity]);
  for (const cell of cells) {
    const level = Math.floor(steps[cell]! / STEP), x = cell % across, y = (cell - x) / across, b = box[level]!;
    count[level] = count[level]! + 1; sx[level] = sx[level]! + x; sy[level] = sy[level]! + y;
    b[0] = Math.min(b[0]!, x); b[1] = Math.max(b[1]!, x); b[2] = Math.min(b[2]!, y); b[3] = Math.max(b[3]!, y);
  }
  const path = Array.from(count, (n, level) => ({ x: sx[level]! / n + mark.x0 - 1, y: sy[level]! / n + mark.y0 - 1 }));
  let length = STEP;
  for (let i = 1; i < levels; i += 1) length += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
  const thickness = mark.pixels.length / length;
  if (thickness > thickest || length < 8 * thickness) return null;
  // Two arms at the same distance from the end lie far apart: a loop, a fork, or a letter.
  let apart = 0, turns = 0;
  for (const [x0, x1, y0, y1] of box) if (Math.max(x1! - x0!, y1! - y0!) > STEP + 2.5 * thickness + 2) apart += 1;
  for (let i = 2; i < levels - 2; i += 1) {
    const a = path[i - 2]!, b = path[i]!, c = path[i + 2]!;
    const cos = ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / Math.max(1e-6, Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y));
    if (cos < 0.4) turns += 1;
  }
  return apart > levels * 0.12 || turns > Math.max(2, levels * 0.06) ? null : { path, length, thickness };
}

/** Whether a line runs exactly straight across or down nearly all its way: the bar of a barcode, a ruled line. */
function isRuled(path: Hair['path']): boolean {
  const a = path[Math.floor(path.length * 0.1)]!, b = path[Math.floor(path.length * 0.9)]!;
  const x = b.x - a.x, y = b.y - a.y, length = Math.max(1e-6, Math.hypot(x, y));
  const off = path.filter((p) => Math.abs((p.x - a.x) * y - (p.y - a.y) * x) > length).length;
  return Math.min(Math.abs(x), Math.abs(y)) < 0.03 * length && off <= 0.2 * path.length;
}

/**
 * How surely a traced line is a hair lying on the photo, 0 to 1: bold, just as bold all along, with calm ground on both
 * sides and past both ends. A crack or a ripple fades, thickens, or has an edge or its like beside it; a rail, a spoke or a
 * strand on a head ends at the thing it is fixed to.
 */
export function liesOnTop({ path, thickness }: Hair, dark: boolean, luma: Int16Array, w: number, h: number): number {
  const at = (x: number, y: number) => {
    const u = Math.round(x), v = Math.round(y);
    return u < 0 || v < 0 || u >= w || v >= h ? -1 : luma[v * w + u]!;
  };
  let clear = 0, sum = 0, squares = 0;
  const ground: number[] = [];
  const points = path.length - 2;
  for (let i = 1; i <= points; i += 1) {
    const a = path[i - 1]!, { x, y } = path[i]!, c = path[i + 1]!, step = Math.max(1e-6, Math.hypot(c.x - a.x, c.y - a.y));
    const nx = (a.y - c.y) / step, ny = (c.x - a.x) / step;
    const middle = [-1, 0, 1].map((k) => at(x + nx * k, y + ny * k)), own = dark ? Math.min(...middle) : Math.max(...middle);
    const beside = [-1, 1].map((side) => Array.from({ length: 5 }, (_, k) => { const far = side * (thickness / 2 + 3 + 1.5 * k); return at(x + nx * far, y + ny * far); }));
    if (beside.some((side) => side.some((value) => value < 0))) continue;
    const [left, right] = beside.map((side) => side.reduce((all, value) => all + value, 0) / side.length) as [number, number];
    const contrast = (((left + right) / 2 - own) * (dark ? 1 : -1)) / LEVEL;
    ground.push((left + right) / 2);
    sum += contrast; squares += contrast * contrast;
    const stray = Math.max(...beside[0]!.map((value) => Math.abs(value - left)), ...beside[1]!.map((value) => Math.abs(value - right))) / LEVEL;
    if (contrast >= BOLD && Math.abs(left - right) / LEVEL < 0.25 * contrast && stray < 0.35 * contrast) clear += 1;
  }
  const mean = sum / points, uneven = Math.sqrt(Math.max(0, squares / points - mean * mean)) / Math.max(1, mean);
  /** How much of what lies past an end is not the ground beside it. */
  const blocked = (tip: number, inner: number, beside: number) => {
    const { x, y } = path[tip]!, back = path[inner]!, step = Math.max(1e-6, Math.hypot(x - back.x, y - back.y));
    const dx = (x - back.x) / step, dy = (y - back.y) / step;
    let other = 0;
    for (let far = 0; far < 5; far += 1) for (let side = -2; side <= 2; side += 1) {
      const on = thickness / 2 + 6 + 2 * far, value = at(x + dx * on - dy * side * 1.5, y + dy * on + dx * side * 1.5);
      if (value < 0 || Math.abs(value - beside) / LEVEL > 0.35 * mean) other += 1;
    }
    return other / 25;
  };
  if (ground.length < 2 || isRuled(path)) return 0;
  const ends = Math.max(blocked(0, 2, ground[0]!), blocked(path.length - 1, path.length - 3, ground.at(-1)!));
  return ramp(clear / points, 0.6, 0.85) * (1 - ramp(uneven, 0.18, 0.3)) * (1 - ramp(ends, 0.3, 0.5));
}
