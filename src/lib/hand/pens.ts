import type { HandPen } from './contract';
import { coverAlong, diceFor, linesOf, type HandCover, type PressedPoint } from './shape';
import { evenPoints } from './snapPath';

interface Size { readonly width: number; readonly height: number }
type Line = readonly (PressedPoint & { readonly press: number })[];

const smooth = (from: number, to: number, v: number): number => { const t = Math.min(1, Math.max(0, (v - from) / (to - from))); return t * t * (3 - 2 * t); };
const calmed = (list: readonly number[], reach: number): number[] => list.map((_, i) => { let sum = 0, n = 0; for (let k = Math.max(0, i - reach); k <= Math.min(list.length - 1, i + reach); k += 1) { sum += list[k]!; n += 1; } return sum / n; });
const started = (line: readonly PressedPoint[]): PressedPoint[] => line.map((p, i) => ({ ...p, lifted: i === 0 }));

/**
 * A soft pointed brush. It spreads where the hand is slow, in bends and on the way down, runs thin where the hand is fast,
 * and at a fast end it comes apart into its hairs.
 */
function brushed(raw: Line, size: number): PressedPoint[] {
  const line = evenPoints(raw, Math.max(1.2, size / 7), false), n = line.length;
  if (n < 4) return started(line);
  const step = Math.hypot(line[1]!.x - line[0]!.x, line[1]!.y - line[0]!.y) || 1, long = step * (n - 1), near = Math.max(2, Math.round(size * 0.85 / step)), at = (i: number) => line[Math.min(n - 1, Math.max(0, i))]!;
  const fast = calmed(calmed(line.map((p, i) => {
    const a = at(i - near), b = at(i + near), l = Math.hypot(p.x - a.x, p.y - a.y), m = Math.hypot(b.x - p.x, b.y - p.y);
    const bend = l && m ? Math.acos(Math.min(1, Math.max(-1, ((p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y)) / (l * m)))) / ((l + m) / 2) : 0;
    return (0.18 + 0.82 / (1 + 1.85 * bend * size) * (0.45 + 0.55 * smooth(0, Math.min(long * 0.16, size * 1.8), i * step))) * (0.35 + 0.65 * smooth(size * 1.4, size * 5.5, long));
  }), near), near);
  // Never flick or fade out a closed loop, and keep open brush strokes solid until their final tip.
  const loop = Math.hypot(line[0]!.x - line.at(-1)!.x, line[0]!.y - line.at(-1)!.y) <= Math.max(size * 3, long * 0.12);
  const flick = !loop && raw.at(-1)!.press > 0.9 ? smooth(size * 2.8, size * 7, long) * smooth(5, 12, size) : 0, last = Math.round(n * (1 - 0.08 * flick));
  const wide = line.map((p, i) => {
    const a = at(i - near), b = at(i + near), down = (b.y - a.y) / (Math.hypot(b.x - a.x, b.y - a.y) || 1), t = i / (n - 1);
    const ends = !loop && raw.at(-1)!.press > 0.9 ? (0.62 + 0.38 * smooth(0, 0.08, t)) * (0.28 + 0.72 * smooth(0, 0.1 + 0.1 * fast[i]!, (last - i) / n) ** 0.75) : 1;
    return p.press * (1.28 - 0.68 * fast[i]!) * (1 + 0.15 * down) * (flick ? (0.62 + 0.38 * smooth(0, 0.08, t)) * (i >= last ? 0 : 1) : ends);
  });
  if (!flick) return started(line.map((p, i) => ({ ...p, press: wide[i]! })));
  // The hairs leave the full brush one after another, the outer ones first.
  const dice = diceFor('hairs', line[0]!), hairs = Math.round(Math.min(15, 5 + size / 3)), full = wide[Math.max(0, Math.round(last * 0.88) - 1)]!, out: PressedPoint[] = [];
  for (let k = 0; k < hairs; k += 1) {
    const across = (k + 0.5) / hairs * 2 - 1 + (dice() - 0.5) * 0.6 / hairs, from = Math.round(n * (0.76 + 0.06 * dice())), to = Math.min(n, Math.round(n * (0.9 + 0.1 * dice() * (1 - across * across) + 0.01 * dice())));
    const hair: PressedPoint[] = [];
    for (let i = from; i < to; i += 1) {
      const a = at(i - 2), b = at(i + 2), l = Math.hypot(b.x - a.x, b.y - a.y) || 1, t = (i - from) / Math.max(1, to - from), off = across * size / 2 * full * (1 - 0.35 * t);
      hair.push({ x: line[i]!.x - (b.y - a.y) / l * off, y: line[i]!.y + (b.x - a.x) / l * off, press: full / hairs * (1.9 - 1.3 * t * t) });
    }
    out.push(...started(hair));
  }
  const body = Math.round(n * 0.86);
  return [...started(line.slice(0, body).map((p, i) => ({ ...p, press: wide[i]! }))), ...out];
}

/** The broad flat tip of a marker, held at an angle: kept broad enough that rising diagonals stay legible in crosses and checks. */
const TIP = 0.5, TIP_ANGLE = -0.63;
function broad(line: Line, size: number): PressedPoint[] {
  const lines = 1 + Math.max(4, Math.ceil(size * (1 - TIP) / Math.sqrt(size * TIP))), out: PressedPoint[] = [];
  for (let k = 0; k < lines; k += 1) {
    const off = (k / (lines - 1) - 0.5) * size * (1 - TIP);
    out.push(...started(line.map((p) => ({ x: p.x + Math.cos(TIP_ANGLE) * off * p.press, y: p.y + Math.sin(TIP_ANGLE) * off * p.press, press: p.press }))));
  }
  return out;
}

/** Smooth noise from 0 to 1 with spots about `cell` pixels wide. */
function noise(seed: number, cell: number): (x: number, y: number) => number {
  const at = (x: number, y: number) => { let v = Math.imul(x, 374761393) + Math.imul(y, 668265263) + seed | 0; v = Math.imul(v ^ (v >>> 13), 1274126177); return ((v ^ (v >>> 16)) >>> 0) / 4294967296; };
  // Turned, so that its grid does not line up with the pixels.
  const c = Math.cos(seed) / cell, d = Math.sin(seed) / cell;
  return (px, py) => {
    const gx = px * c - py * d, gy = px * d + py * c, x = Math.floor(gx), y = Math.floor(gy), u = gx - x, v = gy - y, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
    return (at(x, y) * (1 - s) + at(x + 1, y) * s) * (1 - t) + (at(x, y + 1) * (1 - s) + at(x + 1, y + 1) * s) * t;
  };
}

/** Chalk leaves its dust on what stands out of a rough ground: closed in the middle of the stroke, broken towards its rim. */
function dusted({ rect, data }: HandCover, start: PressedPoint, size: number): HandCover {
  const cell = Math.max(1, size ** 0.5 * 0.36), fine = noise(7, cell), rough = noise(31, cell * 2.7);
  return { rect, data: data.map((v, i) => {
    if (!(v > 0)) return 0;
    const x = rect.x + i % rect.w - start.x, y = rect.y + Math.floor(i / rect.w) - start.y, grain = 0.6 * fine(x, y) + 0.4 * rough(x, y);
    return smooth(-0.16, 0.16, grain - (0.84 - 0.7 * v)) * (0.6 + 0.4 * v) * (0.78 + 0.22 * grain);
  }) };
}

/** Where a pen leaves color along `path`, `size` wide. */
export function coverOfPen(pen: HandPen, path: Line, size: number, soft: number, photo: Size): HandCover | null {
  if (pen === 'fine') return coverAlong(path, size, soft, photo);
  if (pen === 'brush') return coverAlong(linesOf(path).flatMap((line) => brushed(line, size)), size, soft, photo);
  if (pen === 'marker') return coverAlong(linesOf(path).flatMap((line) => broad(line, size)), size * TIP, soft, photo);
  const cover = coverAlong(path, size * 1.06, Math.max(soft, Math.min(size * 0.44, 4 + size * 0.18)), photo);
  return cover && dusted(cover, path[0]!, size);
}
