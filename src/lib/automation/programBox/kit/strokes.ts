/** Letters, lines and fine marks in a place, whatever they stand on: what is thinner than its surroundings and darker or lighter than both sides of it. */
import type { Box, Picture } from './pictures';

/** A stroke stands out by at least so much, of 255; so much of the ink has to lie on a pixel; whatever hangs on it and has at least this much goes along: its soft rim, a glow, a thin end. */
const LEAST = 14, SURE = 0.45, ALONG = 0.12, NEXT = 3, STRONG = 0.97, CORE = 0.6;
/** Letters of one line are of one ink: what lies farther from every mixture of it and the ground is something else, a twig or a tap. */
const OFF = 8, OFF_MORE = 0.2;

/** The largest (or smallest) value within `by` steps, line by line and then column by column. */
function reach(from: Float32Array, width: number, height: number, by: number, isMost: boolean): Float32Array {
  let now = from;
  for (const [long, stride, lines, next] of [[width, 1, height, width], [height, width, width, 1]] as const) {
    const out = new Float32Array(now.length), queue = new Int32Array(long);
    for (let line = 0; line < lines; line += 1) {
      const start = line * next, at = (i: number): number => now[start + i * stride]!;
      let head = 0, tail = 0;
      for (let i = 0; i < long + by; i += 1) {
        if (i < long) { while (tail > head && (isMost ? at(queue[tail - 1]!) <= at(i) : at(queue[tail - 1]!) >= at(i))) tail -= 1; queue[tail] = i; tail += 1; }
        const to = i - by;
        if (to < 0) continue;
        while (queue[head]! < to - by) head += 1;
        out[start + to * stride] = at(queue[head]!);
      }
    }
    now = out;
  }
  return now;
}

/** A cover as large as the photo, 255 on the strokes in `box`; `px`: the widest stroke; `within`: they begin only there. Empty when there is none. */
export function strokesIn(photo: Picture, box: Box, px: number, within: Uint8Array | null = null): Uint8Array {
  const out = new Uint8Array(photo.width * photo.height), by = Math.max(2, Math.ceil(px / 2) + 1), left = Math.max(0, box.left - by * 2), top = Math.max(0, box.top - by * 2), right = Math.min(photo.width, box.right + by * 2), bottom = Math.min(photo.height, box.bottom + by * 2), width = right - left, height = bottom - top;
  if (width < 4 || height < 4) return out;
  const many = width * height, isIn = (p: number): boolean => { const x = p % width + left, y = Math.floor(p / width) + top; return x >= box.left && x < box.right && y >= box.top && y < box.bottom && (!within || within[y * photo.width + x]! >= 128); }, place = (p: number): number => (Math.floor(p / width) + top) * photo.width + p % width + left;
  const color = [0, 1, 2].map((c) => Float32Array.from({ length: many }, (_, p) => photo.data[place(p) * 4 + c]!));
  const middle = (at: readonly number[]): number[] => color.map((one) => at.map((p) => one[p]!).sort((a, b) => a - b)[at.length >> 1]!), usual = middle(Array.from({ length: many }, (_, p) => p).filter(isIn));
  /** The ground as it would run on behind dark strokes, or behind light ones; and how far each pixel is off it. */
  const both = [true, false].map((isDark) => {
    const ground = color.map((one) => reach(reach(one, width, height, by, isDark), width, height, by, !isDark)), hat = new Float32Array(many), some: number[] = [];
    for (let c = 0; c < 3; c += 1) for (let p = 0; p < many; p += 1) hat[p] = Math.max(hat[p]!, Math.abs(ground[c]![p]! - color[c]![p]!));
    for (let p = 0; p < many; p += 1) if (hat[p]! > LEAST && isIn(p)) some.push(hat[p]!);
    some.sort((a, b) => a - b);
    const peak = some.length < 8 ? 0 : some[Math.floor(some.length * STRONG)]!;
    const core: number[] = [];
    for (let p = 0; p < many; p += 1) if (hat[p]! > Math.max(LEAST, peak * CORE) && isIn(p)) core.push(p);
    const ink = peak ? middle(core) : usual;
    return { ground, hat, ink, apart: Math.hypot(...ink.map((one, c) => one - usual[c]!)) };
  });
  // What lies between dark letters is thin and lighter than both its sides, too: but it has the color that most of the place has.
  const { apart, ground, hat, ink } = both[0]!.apart >= both[1]!.apart ? both[0]! : both[1]!;
  if (apart < LEAST) return out;
  /** How much of the ink lies on that pixel; 0 where it is not that ink over that ground. */
  const share = Float32Array.from({ length: many }, (_, p) => {
    if (hat[p]! < LEAST / 2) return 0;
    const way = ink.map((one, c) => one - ground[c]![p]!), is = color.map((one, c) => one[p]! - ground[c]![p]!), long = way.reduce((sum, one) => sum + one * one, 0), t = long ? is.reduce((sum, one, c) => sum + one * way[c]!, 0) / long : 0;
    return Math.hypot(...is.map((one, c) => one - t * way[c]!)) < OFF + OFF_MORE * Math.hypot(...is) ? t : 0;
  });
  const is = new Uint8Array(many);
  let edge: number[] = [];
  for (let p = 0; p < many; p += 1) if (share[p]! > SURE && isIn(p)) { is[p] = 1; edge.push(p); }
  // A letter goes on past a box that was drawn too close.
  for (const p of edge) { const x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < many && !is[q] && share[q]! > SURE) { is[q] = 1; edge.push(q); } }
  // Only a rim: farther on begins what the stroke touches.
  for (let step = 0; step < NEXT + px / 12; step += 1) {
    const next: number[] = [];
    for (const p of edge) { const x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < many && !is[q] && share[q]! > ALONG) { is[q] = 1; next.push(q); } }
    edge = next;
  }
  for (let p = 0; p < many; p += 1) if (is[p]) out[place(p)] = 255;
  return out;
}
