import { evenPoints, type HandPoint } from './snapPath';

/** Where a stroke works and how much, as numbers from 0 to 1 over a rectangle of the photo. */
export interface HandRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface HandCover { readonly rect: HandRect; readonly data: Float32Array }

interface Size { readonly width: number; readonly height: number }
/** `press` thins a stroke at this point, 1 is its full width. `lifted`: the pen came here through the air. */
export interface PressedPoint extends HandPoint { readonly press?: number; readonly lifted?: boolean }

export function rectAround(points: readonly HandPoint[], margin: number, { width, height }: Size): HandRect | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) { left = Math.min(left, p.x); top = Math.min(top, p.y); right = Math.max(right, p.x); bottom = Math.max(bottom, p.y); }
  const x = Math.max(0, Math.floor(left - margin)), y = Math.max(0, Math.floor(top - margin)), w = Math.min(width, Math.ceil(right + margin)) - x, h = Math.min(height, Math.ceil(bottom + margin)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

export const cornersOf = ({ x, y, w, h }: HandRect): HandPoint[] => [{ x, y }, { x: x + w, y: y + h }];

/** The part of a cover that lies within `to`, or null. */
export function cropped({ rect, data }: HandCover, to: HandRect): HandCover | null {
  const x = Math.max(rect.x, to.x), y = Math.max(rect.y, to.y), w = Math.min(rect.x + rect.w, to.x + to.w) - x, h = Math.min(rect.y + rect.h, to.y + to.h) - y;
  if (!(w > 0 && h > 0)) return null;
  const part = new Float32Array(w * h);
  for (let v = 0, from = (y - rect.y) * rect.w + x - rect.x; v < h; v += 1, from += rect.w) part.set(data.subarray(from, from + w), v * w);
  return { rect: { x, y, w, h }, data: part };
}

/** The place on the line from `a` to `b` that is nearest to `p`, and how much of the way there it is. */
export function nearestOn(p: HandPoint, a: HandPoint, b: HandPoint): HandPoint & { readonly share: number } {
  const dx = b.x - a.x, dy = b.y - a.y, share = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { x: a.x + dx * share, y: a.y + dy * share, share };
}

/** A felt line as a hand draws it: it follows the thing, but not each jump of the felt edge. Its ends stay, and a line that comes back to its start stays closed. */
export function steadied<P extends HandPoint>(line: readonly P[], by: number): readonly P[] {
  const n = line.length, a = line[0], b = line[n - 1];
  if (!a || !b || n < 5) return line;
  const long = line.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - line[i - 1]!.x, p.y - line[i - 1]!.y) : 0), 0), step = long / (n - 1) || 1, closed = Math.hypot(a.x - b.x, a.y - b.y) < step;
  const wide = Math.min(n >> 3, Math.round(2.5 * by / step)), round = n - 1, weights = Array.from({ length: wide + 1 }, (_, k) => Math.exp(-((k * step / by) ** 2) / 2));
  return line.map((p, i) => {
    let x = p.x, y = p.y, all = 1;
    for (let k = 1; k <= (closed ? wide : Math.min(wide, i, round - i)); k += 1) {
      const q = line[(i - k + round) % round]!, r = line[closed ? (i + k) % round : i + k]!, w = weights[k]!;
      x += (q.x + r.x) * w; y += (q.y + r.y) * w; all += 2 * w;
    }
    return { ...p, x: x / all, y: y / all };
  });
}

/** An outline made wider and higher. What it stands on stays where it is. */
export function grown(path: readonly HandPoint[], [wide, high]: readonly [number, number]): HandPoint[] {
  const xs = path.map((p) => p.x), middle = (Math.min(...xs) + Math.max(...xs)) / 2, foot = Math.max(...path.map((p) => p.y));
  return path.map((p) => ({ x: middle + (p.x - middle) * wide, y: foot + (p.y - foot) * high }));
}

/** Chance that stays the same for the same words and place, so that nothing changes when a stroke is drawn again. */
export function diceFor(text: string, { x, y }: HandPoint): () => number {
  let seed = Math.round(x) * 7919 + Math.round(y);
  for (const letter of text) seed = Math.imul(seed ^ letter.codePointAt(0)!, 16777619);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let v = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    v = (v + Math.imul(v ^ (v >>> 7), 61 | v)) ^ v;
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

/** The lines of a path between two lifts of the pen. */
export function linesOf<T extends PressedPoint>(path: readonly T[]): T[][] {
  const lines: T[][] = [];
  for (const p of path) { if (!lines.length || p.lifted) lines.push([]); lines.at(-1)!.push(p); }
  return lines;
}

/**
 * One smooth curve through a few points, the way a hand would draw it: no kink at a point, no loop where two points lie
 * close together (centripetal Catmull-Rom). `step` is the longest piece of the result.
 */
export function curveThrough(points: readonly PressedPoint[], closed: boolean, step = 2): (HandPoint & { readonly press: number })[] {
  const line = points.map((p) => ({ x: p.x, y: p.y, press: p.press ?? 1 })).filter((p, i, all) => i === 0 || Math.hypot(p.x - all[i - 1]!.x, p.y - all[i - 1]!.y) > 0.01);
  if (line.length < 3) return line;
  const n = line.length, at = (i: number) => (closed ? line[((i % n) + n) % n]! : line[i] ?? mirror(i)), out: (HandPoint & { readonly press: number })[] = [];
  // Past an open end the curve goes on as it came.
  const mirror = (i: number) => { const end = i < 0 ? line[0]! : line[n - 1]!, before = i < 0 ? line[1]! : line[n - 2]!; return { x: 2 * end.x - before.x, y: 2 * end.y - before.y, press: end.press }; };
  for (let i = 0; i < (closed ? n : n - 1); i += 1) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const gap = (p: HandPoint, q: HandPoint) => Math.max(1e-3, Math.sqrt(Math.hypot(q.x - p.x, q.y - p.y)));
    const t1 = gap(a, b), t2 = t1 + gap(b, c), t3 = t2 + gap(c, d), pieces = Math.max(1, Math.ceil(Math.hypot(c.x - b.x, c.y - b.y) / step));
    for (let k = 0; k < pieces; k += 1) {
      const t = t1 + (t2 - t1) * k / pieces, mix = (p: number, q: number, from: number, to: number) => (p * (to - t) + q * (t - from)) / (to - from);
      const along = (u: 'x' | 'y') => {
        const p = mix(a[u], b[u], 0, t1), q = mix(b[u], c[u], t1, t2), r = mix(c[u], d[u], t2, t3);
        return mix(mix(p, q, 0, t2), mix(q, r, t1, t3), t1, t2);
      };
      out.push({ x: along('x'), y: along('y'), press: b.press + (c.press - b.press) * k / pieces });
    }
  }
  if (!closed) out.push(line[n - 1]!);
  return out;
}

/** The same path with its ends thinned out: `start` and `end` are the shares of its length that they take. */
export function thinEnds<T extends HandPoint & { readonly press: number }>(path: readonly T[], [start, end]: readonly [number, number]): T[] {
  if (!(start > 0 || end > 0) || path.length < 2) return [...path];
  const at = [0];
  for (let i = 1; i < path.length; i += 1) at.push(at[i - 1]! + Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y));
  const all = at.at(-1)!;
  if (!(all > 0)) return [...path];
  const ease = (t: number) => Math.sin(Math.min(1, Math.max(0, t)) * Math.PI / 2);
  return path.map((p, i) => ({ ...p, press: p.press * (start > 0 ? ease(at[i]! / all / start) : 1) * (end > 0 ? ease((1 - at[i]! / all) / end) : 1) }));
}

/** Everything within half of `size` of a line, fading out over `soft` pixels around that rim. Where a stroke crosses itself it covers no more. */
export function coverAlong(path: readonly PressedPoint[], size: number, soft: number, photo: Size): HandCover | null {
  const fade = Math.max(1, soft), widest = path.reduce((most, p) => Math.max(most, p.press ?? 1), 0), rect = rectAround(path, (size * widest + fade) / 2 + 1, photo);
  if (!rect) return null;
  const data = new Float32Array(rect.w * rect.h);
  for (const line of linesOf(path)) {
    const spaced = evenPoints(line, Math.max(1.5, size / 14), false);
    for (let i = 0; i < Math.max(1, spaced.length - 1); i += 1) {
      const a = spaced[i]!, b = spaced[i + 1] ?? a, half = size / 2 * a.press, more = size / 2 * b.press - half, far = half + Math.max(0, more) + fade / 2;
      const dx = b.x - a.x, dy = b.y - a.y, long = dx * dx + dy * dy;
      const x0 = Math.max(rect.x, Math.floor(Math.min(a.x, b.x) - far)), x1 = Math.min(rect.x + rect.w, Math.ceil(Math.max(a.x, b.x) + far) + 1);
      const y0 = Math.max(rect.y, Math.floor(Math.min(a.y, b.y) - far)), y1 = Math.min(rect.y + rect.h, Math.ceil(Math.max(a.y, b.y) + far) + 1);
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
        const px = x + 0.5 - a.x, py = y + 0.5 - a.y, t = long > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / long)) : 0, own = half + more * t;
        const u = Math.min(1, Math.max(0, (own + fade / 2 - Math.hypot(px - dx * t, py - dy * t)) / fade)), at = (y - rect.y) * rect.w + x - rect.x;
        // A hard rim is the share of the pixel that is covered, and a line thinner than a pixel never fills one.
        const v = Math.min(1, 2 * own) * (fade > 1.5 ? u * u * (3 - 2 * u) : u);
        if (v > data[at]!) data[at] = v;
      }
    }
  }
  return { rect, data };
}

/** Everything inside an outline, fading out over `soft` pixels around it. */
export function coverInside(outline: readonly HandPoint[], soft: number, photo: Size): HandCover | null {
  const rect = rectAround(outline, Math.max(1, soft) + 1, photo);
  if (!rect) return null;
  const { w, h } = rect, rows = 4, hard = new Float32Array(w * h), n = outline.length;
  for (let line = 0; line < h * rows; line += 1) {
    const y = rect.y + (line + 0.5) / rows, crossings: number[] = [];
    for (let i = 0; i < n; i += 1) {
      const a = outline[i]!, b = outline[(i + 1) % n]!;
      if ((a.y <= y) !== (b.y <= y)) crossings.push(a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y) - rect.x);
    }
    crossings.sort((p, q) => p - q);
    const row = Math.floor(line / rows) * w;
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, crossings[k]!), to = Math.min(w, crossings[k + 1]!);
      for (let x = Math.floor(from); x < to; x += 1) hard[row + x] += (Math.min(to, x + 1) - Math.max(from, x)) / rows;
    }
  }
  return { rect, data: soft > 1 ? fadeOver(hard, w, h, soft, true) : hard };
}

/**
 * Softens a shape so that its rim fades out over about `soft` pixels: three running means are nearly a bell curve.
 * Where the shape is cut off by the photo's border it goes on beyond it and does not fade.
 */
export function fadeOver(shape: Float32Array, w: number, h: number, soft: number, inPlace = false): Float32Array {
  const radius = Math.max(1, Math.round(soft / 5.4)), inv = 1 / (2 * radius + 1);
  const out = inPlace ? shape : shape.slice(), line = new Float32Array(Math.max(w, h));
  for (let round = 0; round < 3; round += 1) {
    for (let y = 0; y < h; y += 1) {
      const base = y * w;
      for (let x = 0; x < w; x += 1) line[x] = out[base + x]!;
      const first = line[0]!, last = line[w - 1]!;
      let sum = first * radius;
      for (let i = 0; i < radius; i += 1) sum += line[i < w ? i : w - 1]!;
      for (let x = 0; x < w; x += 1) {
        sum += x + radius < w ? line[x + radius]! : last;
        out[base + x] = sum * inv;
        sum -= x >= radius ? line[x - radius]! : first;
      }
    }
    for (let x = 0; x < w; x += 1) {
      for (let y = 0; y < h; y += 1) line[y] = out[y * w + x]!;
      const first = line[0]!, last = line[h - 1]!;
      let sum = first * radius;
      for (let i = 0; i < radius; i += 1) sum += line[i < h ? i : h - 1]!;
      for (let y = 0; y < h; y += 1) {
        sum += y + radius < h ? line[y + radius]! : last;
        out[y * w + x] = sum * inv;
        sum -= y >= radius ? line[y - radius]! : first;
      }
    }
  }
  // The last traces of a rim change nothing that is seen, and a fill would take each such pixel for unknown.
  for (let i = 0; i < out.length; i += 1) { const v = out[i]!; out[i] = v < 0.002 ? 0 : v > 1 ? 1 : v; }
  return out;
}
