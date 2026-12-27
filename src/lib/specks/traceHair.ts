/** Follows a mark from end to end, to tell a hair or a thread from a letter, a loop or a branch, however it curls. */
import { LEVEL, alike, ramp, type Mark } from './mark';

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

/** The two ends of a line, each with the way it points outward. */
function tipsOf(mark: Mark, w: number): readonly { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number }[] {
  const cos = Math.cos(mark.angle), sin = Math.sin(mark.angle);
  return [-1, 1].map((side) => {
    let far = -Infinity, x = 0, y = 0;
    for (const p of mark.pixels) {
      const px = p % w, py = (p - px) / w, along = side * (px * cos + py * sin);
      if (along > far) { far = along; x = px; y = py; }
    }
    return { x, y, dx: side * cos, dy: side * sin };
  });
}

/** Pale lines that are one line with gaps in it: a scratch that skips a pore. Each comes with its parts, and with their pixels and those of the gaps. */
export function brokenLines(lines: readonly Mark[], w: number, thickest: number): readonly { readonly parts: readonly Mark[]; readonly pixels: Int32Array }[] {
  const slim = lines.filter((one) => !one.dark && one.thickness <= thickest && one.halfLength >= 2 * one.halfWidth).map((mark) => ({ mark, tips: tipsOf(mark, w) }));
  const chains = new Map<Mark, { readonly parts: Mark[]; readonly pixels: number[] }>();
  slim.forEach((one, index) => {
    for (const other of slim.slice(index + 1)) {
      if (!alike(one.mark.thickness, other.mark.thickness, 2) || !alike(one.mark.peak, other.mark.peak, 1.6)) continue;
      for (const a of one.tips) for (const b of other.tips) {
        const x = b.x - a.x, y = b.y - a.y, gap = Math.hypot(x, y), wide = Math.max(one.mark.thickness, other.mark.thickness);
        if (gap > 3 * wide || a.dx * b.dx + a.dy * b.dy > -0.94 || Math.abs(x * a.dy - y * a.dx) > wide || x * a.dx + y * a.dy < -wide) continue;
        const own = chains.get(one.mark) ?? { parts: [one.mark], pixels: [...one.mark.pixels] }, its = chains.get(other.mark) ?? { parts: [other.mark], pixels: [...other.mark.pixels] };
        if (own === its) continue;
        own.parts.push(...its.parts);
        own.pixels.push(...its.pixels, ...Array.from({ length: Math.ceil(gap) }, (_, i) => Math.round(a.y + (y * i) / gap) * w + Math.round(a.x + (x * i) / gap)));
        for (const part of own.parts) chains.set(part, own);
      }
    }
  });
  return [...new Set(chains.values())].map(({ parts, pixels }) => ({ parts, pixels: Int32Array.from(new Set(pixels)) }));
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
export function liesOnTop(hair: Hair, dark: boolean, luma: Int16Array, w: number, h: number): number {
  const { clear, ends, uneven } = lineOnGround(hair, dark, luma, w, h);
  return ramp(clear, 0.6, 0.85) * (1 - ramp(uneven, 0.18, 0.3)) * (1 - ramp(ends, 0.3, 0.5));
}

/**
 * How surely a traced pale line is a scratch on skin, 0 to 1: with skin all along both sides and past both ends. A face is
 * round and has freckles, so less of the way need be calm than for a hair; a fold, a strand and the rim of a lip still
 * end at something, or differ from one side to the other.
 */
export function isScratchOnSkin(hair: Hair, luma: Int16Array, w: number, h: number, isSkinAt: (x: number, y: number) => boolean, isBroken = false): number {
  const { path, thickness } = hair;
  // Close by, and farther out too: the handle of a mug has the color of skin, and air on both sides.
  for (const [aside, least] of [[thickness / 2 + 6, 0.85], [Math.max(8 * thickness, 0.02 * Math.max(w, h)), 0.7]] as const) {
    let onSkin = 0, all = 0;
    for (let i = 1; i < path.length - 1; i += 1) {
      const a = path[i - 1]!, { x, y } = path[i]!, c = path[i + 1]!, step = Math.max(1e-6, Math.hypot(c.x - a.x, c.y - a.y));
      for (const side of [-aside, aside]) { all += 1; if (isSkinAt(x + (a.y - c.y) / step * side, y + (c.x - a.x) / step * side)) onSkin += 1; }
    }
    if (onSkin < least * all) return 0;
  }
  const { boldEnds, clear, ends, unevenInside } = lineOnGround(hair, false, luma, w, h);
  // Where pores broke the line in pieces there are pores past its ends too: nothing to end at, as long as they are fainter than the line.
  const isFree = Math.max(1 - ramp(ends, 0.3, 0.5), isBroken ? ramp(clear, 0.65, 0.72) * (1 - ramp(boldEnds, 0.1, 0.25)) : 0);
  return ramp(clear, 0.4, 0.6) * (1 - ramp(unevenInside, 0.22, 0.32)) * isFree;
}

/** Of a traced line: the share of its way with calm ground on both sides, how much its boldness changes, and how much of what lies past its ends is not the ground (`boldEnds`: is nearly as strong as the line). */
function lineOnGround({ path, thickness }: Hair, dark: boolean, luma: Int16Array, w: number, h: number): { readonly clear: number; readonly uneven: number; readonly unevenInside: number; readonly ends: number; readonly boldEnds: number } {
  const at = (x: number, y: number) => {
    const u = Math.round(x), v = Math.round(y);
    return u < 0 || v < 0 || u >= w || v >= h ? -1 : luma[v * w + u]!;
  };
  let clear = 0, sum = 0, squares = 0;
  const inside: number[] = [];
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
    if (i > points * 0.12 && i < points * 0.88) inside.push(contrast);
    const stray = Math.max(...beside[0]!.map((value) => Math.abs(value - left)), ...beside[1]!.map((value) => Math.abs(value - right))) / LEVEL;
    if (contrast >= BOLD && Math.abs(left - right) / LEVEL < 0.25 * contrast && stray < 0.35 * contrast) clear += 1;
  }
  const mean = sum / points, uneven = Math.sqrt(Math.max(0, squares / points - mean * mean)) / Math.max(1, mean);
  /** The same without the tips, which run out, without the slow change that the light on a round face brings, and with its grain calmed. */
  const half = (inside.length - 1) / 2, middle = inside.reduce((all, value) => all + value, 0) / Math.max(1, inside.length);
  const slope = inside.reduce((all, value, i) => all + (i - half) * value, 0) / Math.max(1, inside.reduce((all, _, i) => all + (i - half) ** 2, 0));
  const off = inside.map((value, i) => value - middle - slope * (i - half)), calmed = off.map((value, i) => (value + (off[i - 1] ?? value) + (off[i + 1] ?? value)) / 3);
  const unevenInside = Math.sqrt(calmed.reduce((all, value) => all + value * value, 0) / Math.max(1, inside.length)) / Math.max(1, middle);
  /** How much of what lies past an end is not the ground beside it. */
  const blocked = (tip: number, inner: number, beside: number, share: number) => {
    const { x, y } = path[tip]!, back = path[inner]!, step = Math.max(1e-6, Math.hypot(x - back.x, y - back.y));
    const dx = (x - back.x) / step, dy = (y - back.y) / step;
    let other = 0;
    for (let far = 0; far < 5; far += 1) for (let side = -2; side <= 2; side += 1) {
      const on = thickness / 2 + 6 + 2 * far, value = at(x + dx * on - dy * side * 1.5, y + dy * on + dx * side * 1.5);
      if (value < 0 || Math.abs(value - beside) / LEVEL > share * mean) other += 1;
    }
    return other / 25;
  };
  if (ground.length < 2 || isRuled(path)) return { clear: 0, ends: 1, boldEnds: 1, uneven: 1, unevenInside: 1 };
  const [ends, boldEnds] = [0.35, 0.8].map((share) => Math.max(blocked(0, 2, ground[0]!, share), blocked(path.length - 1, path.length - 3, ground.at(-1)!, share))) as [number, number];
  return { clear: clear / points, ends, boldEnds, uneven, unevenInside };
}
