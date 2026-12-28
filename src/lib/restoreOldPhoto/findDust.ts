import type { SpeckFind } from '@/lib/specks/findSpecks';

import type { RestoreImage } from './restoreTypes';

/** The two rings a mark has to stand out from, in pixels of the picture looked at, at how many of their places, and by how many levels. */
const RINGS = [5, 9] as const;
const PLACES = Array.from({ length: 16 }, (_, k) => [Math.cos((k * Math.PI) / 8), Math.sin((k * Math.PI) / 8)] as const);
const ENOUGH = 14;
const LEAST = 12;
/** The most pixels a mark has, how long it may be, and how wide the frame is in which its ground is read, past a gap for its soft rim. */
const MOST = 150;
const LONGEST = 18;
const FRAME = 6;
const GAP = 2;
/** Where between its ground and its own light a mark is cut out. Where it runs together with something light beside it at the first, the next is tried. */
const CUTS = [0.5, 0.65, 0.8] as const;
/** How much a mark stands out from its ground, from the lightest tenth of it, and in units of how much that ground changes. Less is not looked at further, but what is by `alone` lighter than all that lies around it is. */
const PLAIN = { ground: 16, lightest: 5, changes: 1.2, alone: 25 } as const;
/** From this logarithm of its odds on a mark is cleaned: on a dusty print about five small things of the photo with some thirty marks. */
const SURE = 1;
/**
 * One that is by so many levels lighter, or darker, than all that lies around it catches the eye at once. Left behind it does more harm than a small light of the photo that goes.
 */
const GLARING = { over: 60, sure: -0.9 } as const;
/** The score of a mark that is cleaned from a dusty print, but does not tell that it is one: it glares, runs together with something beside it, or lies on lively ground. */
const LESS = 0.5;
/** A light mark of so many pixels with a rim this soft glows: it is a lamp in the photo. It costs one of a hundred marks of dust. */
const GLOW = { size: 14, steep: 0.8 } as const;

/** `crowd` is how many marks of its kind lie around it: leaves, stitches and lights come in crowds. */
interface DustLook {
  readonly isDark: boolean; readonly contrast: number; readonly spread: number; readonly peak: number; readonly size: number; readonly aspect: number; readonly fill: number;
  readonly steep: number; readonly over: number; readonly warm: number; readonly tint: number; readonly ground: number; readonly crowd: number;
}

/** Fitted on 70 dusty prints by two hands, each photo judged by weights fitted without it. */
function oddsOf({ isDark, contrast, spread, peak, size, aspect, fill, steep, warm, tint, ground, crowd }: DustLook): number {
  const own = isDark ? -5.24 * peak - 4.08 * tint : -3.47 * peak + 5.6 * tint - 6.72 * Math.abs(warm - 0.05);
  return -2.8 + own + 4.94 * Math.log(contrast / 20) - 3.38 * Math.log((3 + spread) / 10) - 0.25 * Math.log(size / 12) - 0.51 * Math.abs(Math.log(size / 12)) + 1.37 * Math.log(aspect) - 1.79 * fill + 2.01 * steep + 6.65 * ground - 0.7 * Math.log(1 + crowd);
}

interface Mark { readonly x: number; readonly y: number; readonly pixels: readonly number[]; readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly isPlain: boolean; readonly look: Omit<DustLook, 'crowd'> }

const middleOf = (values: readonly number[]): number => values.slice().sort((a, b) => a - b)[values.length >> 1] ?? 0;

/**
 * The dust of a print that is known to be dusty and scratched, light and dark, also on lively ground, where `findSpecks` leaves
 * every mark alone: on other photos it is a leaf or a light. `up` is how much larger the page is than the picture looked at.
 */
export function findDust(look: RestoreImage, up: number): SpeckFind[] {
  const marks = [...marksOf(look, false), ...marksOf(look, true)], near = Math.max(look.width, look.height) / 25;
  return marks.flatMap((mark) => {
    if (!mark.look.isDark && mark.look.size >= GLOW.size && mark.look.steep < GLOW.steep) return [];
    const crowd = marks.filter((other) => other !== mark && other.look.isDark === mark.look.isDark && Math.hypot(other.x - mark.x, other.y - mark.y) < near && other.look.contrast > 0.5 * mark.look.contrast && other.look.size < 4 * mark.look.size).length;
    const odds = oddsOf({ ...mark.look, crowd });
    const isSure = odds >= SURE;
    return isSure || (mark.look.over >= GLARING.over && odds >= GLARING.sure) ? [onPage(mark, look.width, up, isSure && mark.isPlain ? 1 : LESS)] : [];
  });
}

interface Grown { readonly pixels: readonly number[]; readonly own: ReadonlySet<number>; readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** All that hangs together with `start` and has at least the value `least`. Null where that is too large for dust. */
function grow(value: Float32Array, w: number, h: number, start: number, least: number): Grown | null {
  const pixels = [start], own = new Set(pixels);
  let left = start % w, right = left, top = Math.floor(start / w), bottom = top;
  for (let k = 0; k < pixels.length; k += 1) for (const by of [-1, 1, -w, w]) {
    const to = pixels[k]! + by, x = to % w, y = Math.floor(to / w);
    if (own.has(to) || !(value[to]! >= least)) continue;
    if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2 || pixels.length >= MOST) return null;
    own.add(to); pixels.push(to); left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    if (Math.max(right - left, bottom - top) > LONGEST) return null;
  }
  return { pixels, own, left, top, right, bottom };
}

function marksOf({ width: w, height: h, data }: RestoreImage, isDark: boolean): Mark[] {
  const value = new Float32Array(w * h), rings = RINGS.map((r) => PLACES.map(([x, y]) => Math.round(y * r) * w + Math.round(x * r))), edge = RINGS[1] + 1;
  // The color that tells least of the mark counts, as for lines.
  for (let i = 0; i < value.length; i += 1) value[i] = isDark ? 255 - Math.max(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!) : Math.min(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
  const starts: number[] = [];
  for (let y = edge; y < h - edge; y += 1) for (let x = edge; x < w - edge; x += 1) {
    const i = y * w + x, own = value[i]!;
    if (own < value[i - 1]! || own < value[i + 1]! || own < value[i - w]! || own < value[i + w]!) continue;
    if (rings.some((ring) => ring.filter((by) => own - value[i + by]! >= LEAST).length >= ENOUGH)) starts.push(i);
  }
  const seen = new Uint8Array(w * h), marks: Mark[] = [];
  for (const start of starts.sort((a, b) => value[b]! - value[a]!)) {
    if (seen[start]) continue;
    const base = middleOf(rings.flatMap((ring) => ring.map((by) => value[start + by]!)));
    const cuts = CUTS.map((cut) => base + (value[start]! - base) * cut), first = grow(value, w, h, start, cuts[0]!), grown = first ?? cuts.slice(1).reduce<Grown | null>((found, least) => found ?? grow(value, w, h, start, least), null);
    if (!grown || grown.pixels.length < 3) continue;
    const { pixels, own, left, right, top, bottom } = grown;
    for (const at of pixels) seen[at] = 1;
    const around: number[] = [];
    for (let y = Math.max(0, top - FRAME); y <= Math.min(h - 1, bottom + FRAME); y += 1) for (let x = Math.max(0, left - FRAME); x <= Math.min(w - 1, right + FRAME); x += 1) {
      if (x < left - GAP || x > right + GAP || y < top - GAP || y > bottom + GAP) around.push(value[y * w + x]!);
    }
    around.sort((a, b) => a - b);
    const part = (share: number): number => around[Math.floor(share * (around.length - 1))]!, meanOf = (each: (at: number) => number): number => pixels.reduce((sum, at) => sum + each(at), 0) / pixels.length;
    const mean = meanOf((at) => value[at]!), contrast = mean - part(0.5), spread = part(0.85) - part(0.15);
    if (contrast < PLAIN.ground || mean - part(0.9) < PLAIN.lightest || (contrast < PLAIN.changes * spread && mean - part(0.9) < PLAIN.alone)) continue;
    const isPlain = first !== null && contrast >= PLAIN.changes * spread;
    const x = meanOf((at) => at % w), y = meanOf((at) => Math.floor(at / w)), xx = meanOf((at) => (at % w - x) ** 2), yy = meanOf((at) => (Math.floor(at / w) - y) ** 2), xy = meanOf((at) => (at % w - x) * (Math.floor(at / w) - y));
    const sum = xx + yy + 1 / 6, apart = Math.hypot(xx - yy, 2 * xy), color = [0, 1, 2].map((c) => meanOf((at) => data[at * 4 + c]!)) as [number, number, number];
    let fall = 0, sides = 0;
    for (const at of pixels) for (const by of [-1, 1, -w, w]) if (!own.has(at + by)) { fall += value[at]! - value[at + 2 * by]!; sides += 1; }
    marks.push({ x, y, pixels, left, top, right, bottom, isPlain, look: {
      isDark, contrast, spread, peak: value[start]! / 255, size: pixels.length, aspect: Math.sqrt((sum + apart) / Math.max(0.08, sum - apart)), fill: pixels.length / ((right - left + 1) * (bottom - top + 1)),
      steep: fall / Math.max(1, sides) / contrast, over: mean - part(0.9), warm: (color[0] - color[2]) / 255, tint: (Math.max(...color) - Math.min(...color)) / 255, ground: part(0.5) / 255,
    } });
  }
  return marks;
}

/** The mark on the page itself, a pixel of the small picture wider all round: its soft rim was not counted. */
function onPage({ x, y, pixels, left, top, right, bottom }: Mark, w: number, up: number, score: number): SpeckFind {
  const from = { x: Math.max(0, Math.floor((left - 1) * up)), y: Math.max(0, Math.floor((top - 1) * up)) }, width = Math.ceil((right + 2) * up) - from.x, height = Math.ceil((bottom + 2) * up) - from.y, mask = new Uint8Array(width * height);
  for (const at of pixels) {
    const cx = (at % w + 0.5) * up - from.x, cy = (Math.floor(at / w) + 0.5) * up - from.y, reach = 1.4 * up;
    for (let j = Math.max(0, Math.floor(cy - reach)); j < Math.min(height, cy + reach); j += 1) for (let i = Math.max(0, Math.floor(cx - reach)); i < Math.min(width, cx + reach); i += 1) if ((i + 0.5 - cx) ** 2 + (j + 0.5 - cy) ** 2 <= reach ** 2) mask[j * width + i] = 1;
  }
  const half = Math.hypot(width, height) / 2;
  return { kind: 'speck', x: (x + 0.5) * up, y: (y + 0.5) * up, halfLength: half, halfWidth: half, angle: 0, score, left: from.x, top: from.y, width, height, mask };
}
