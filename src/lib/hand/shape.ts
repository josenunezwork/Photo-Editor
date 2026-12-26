import type { HandPoint } from './snapPath';

/** Where a stroke works and how much, as numbers from 0 to 1 over a rectangle of the photo. */
export interface HandRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface HandCover { readonly rect: HandRect; readonly data: Float32Array }

interface Size { readonly width: number; readonly height: number }
interface PressedPoint extends HandPoint { readonly press?: number }

export function rectAround(points: readonly HandPoint[], margin: number, { width, height }: Size): HandRect | null {
  const x = Math.max(0, Math.floor(Math.min(...points.map((p) => p.x)) - margin)), y = Math.max(0, Math.floor(Math.min(...points.map((p) => p.y)) - margin));
  const w = Math.min(width, Math.ceil(Math.max(...points.map((p) => p.x)) + margin)) - x, h = Math.min(height, Math.ceil(Math.max(...points.map((p) => p.y)) + margin)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/**
 * One smooth curve through a few points, the way a hand would draw it: no kink at a point, no loop where two points lie
 * close together (centripetal Catmull-Rom). `step` is the longest piece of the result.
 */
export function curveThrough(points: readonly PressedPoint[], closed: boolean, step = 2): Required<PressedPoint>[] {
  const line = points.map((p) => ({ x: p.x, y: p.y, press: p.press ?? 1 })).filter((p, i, all) => i === 0 || Math.hypot(p.x - all[i - 1]!.x, p.y - all[i - 1]!.y) > 0.01);
  if (line.length < 3) return line;
  const n = line.length, at = (i: number) => (closed ? line[((i % n) + n) % n]! : line[i] ?? mirror(i)), out: Required<PressedPoint>[] = [];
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
export function thinEnds(path: readonly Required<PressedPoint>[], [start, end]: readonly [number, number]): Required<PressedPoint>[] {
  if (!(start > 0 || end > 0) || path.length < 2) return [...path];
  const at = [0];
  for (let i = 1; i < path.length; i += 1) at.push(at[i - 1]! + Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y));
  const all = at.at(-1)!;
  if (!(all > 0)) return [...path];
  const ease = (t: number) => Math.sin(Math.min(1, Math.max(0, t)) * Math.PI / 2);
  return path.map((p, i) => ({ ...p, press: p.press * (start > 0 ? ease(at[i]! / all / start) : 1) * (end > 0 ? ease((1 - at[i]! / all) / end) : 1) }));
}

/** Resamples `line` at even arc-length spacing while interpolating `press` along the path. */
function evenPressed(line: readonly PressedPoint[], spacing: number): Required<PressedPoint>[] {
  const first = { x: line[0]!.x, y: line[0]!.y, press: line[0]!.press ?? 1 };
  if (line.length < 2) return [first];
  const at = [0];
  for (let i = 1; i < line.length; i += 1) at.push(at[i - 1]! + Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.y - line[i - 1]!.y));
  const total = at.at(-1)!;
  if (!(total > 0)) return [first];
  const steps = Math.max(1, Math.round(total / spacing)), out: Required<PressedPoint>[] = [];
  for (let k = 0, i = 1; k <= steps; k += 1) {
    const want = total * k / steps;
    while (i < line.length - 1 && at[i]! < want) i += 1;
    const span = at[i]! - at[i - 1]!, t = span > 0 ? (want - at[i - 1]!) / span : 0, a = line[i - 1]!, b = line[i]!;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, press: (a.press ?? 1) + ((b.press ?? 1) - (a.press ?? 1)) * t });
  }
  return out;
}

/** Everything within half of `size` of a line, fading out over `soft` pixels around that rim. */
export function coverAlong(line: readonly PressedPoint[], size: number, soft: number, photo: Size): HandCover | null {
  const fade = Math.max(1, soft), reach = size / 2 + fade / 2, rect = rectAround(line, reach + 1, photo);
  if (!rect) return null;
  const spaced = evenPressed(line, Math.max(1.5, size / 14)), data = new Float32Array(rect.w * rect.h);
  for (let i = 0; i < Math.max(1, spaced.length - 1); i += 1) {
    const a = spaced[i]!, b = spaced[i + 1] ?? a, half = size / 2 * a.press, more = size / 2 * b.press - half, far = half + Math.max(0, more) + fade / 2;
    const dx = b.x - a.x, dy = b.y - a.y, long = dx * dx + dy * dy;
    const x0 = Math.max(rect.x, Math.floor(Math.min(a.x, b.x) - far)), x1 = Math.min(rect.x + rect.w, Math.ceil(Math.max(a.x, b.x) + far) + 1);
    const y0 = Math.max(rect.y, Math.floor(Math.min(a.y, b.y) - far)), y1 = Math.min(rect.y + rect.h, Math.ceil(Math.max(a.y, b.y) + far) + 1);
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
      const px = x + 0.5 - a.x, py = y + 0.5 - a.y, t = long > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / long)) : 0;
      const u = Math.min(1, Math.max(0, (half + more * t + fade / 2 - Math.hypot(px - dx * t, py - dy * t)) / fade)), v = u * u * (3 - 2 * u), at = (y - rect.y) * rect.w + x - rect.x;
      if (v > data[at]!) data[at] = v;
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
