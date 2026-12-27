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

/** Unions one or more covers into their shared bounding box, taking the largest share at each pixel. */
export function mergeCovers(covers: readonly HandCover[]): HandCover | null {
  if (!covers.length) return null;
  if (covers.length === 1) return covers[0]!;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { rect: r } of covers) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
  const w = x1 - x0, h = y1 - y0, data = new Float32Array(w * h);
  for (const { rect: r, data: src } of covers) for (let y = 0; y < r.h; y += 1) {
    const dst = (y + r.y - y0) * w + r.x - x0, row = y * r.w;
    for (let x = 0; x < r.w; x += 1) if (src[row + x]! > data[dst + x]!) data[dst + x] = src[row + x]!;
  }
  return { rect: { x: x0, y: y0, w, h }, data };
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
  const rw = rect.w, rx = rect.x, ry = rect.y, rRight = rx + rw, rBottom = ry + rect.h;
  const data = new Float32Array(rw * rect.h), fadeHalf = fade * 0.5, invFade = 1 / fade, softFade = fade > 1.5;
  for (const line of linesOf(path)) {
    const spaced = evenPoints(line, Math.max(1.5, size / 14), false);
    const segs = Math.max(1, spaced.length - 1);
    for (let i = 0; i < segs; i += 1) {
      const a = spaced[i]!, b = spaced[i + 1] ?? a, half = size * 0.5 * a.press, more = size * 0.5 * b.press - half;
      const maxOwn = half + (more > 0 ? more : 0), far = maxOwn + fadeHalf, far2 = far * far;
      const ax = a.x, ay = a.y, dx = b.x - ax, dy = b.y - ay, long = dx * dx + dy * dy, invLong = long > 0 ? 1 / long : 0;
      const x0 = Math.max(rx, Math.floor((ax < b.x ? ax : b.x) - far)), x1 = Math.min(rRight, Math.ceil((ax > b.x ? ax : b.x) + far) + 1);
      const y0 = Math.max(ry, Math.floor((ay < b.y ? ay : b.y) - far)), y1 = Math.min(rBottom, Math.ceil((ay > b.y ? ay : b.y) + far) + 1);
      const constOwn = Math.abs(more) < 1e-6, thinScale = constOwn ? Math.min(1, 2 * half) : 0;
      for (let y = y0; y < y1; y += 1) {
        const py = y + 0.5 - ay, rowOff = (y - ry) * rw - rx;
        for (let x = x0; x < x1; x += 1) {
          const at = rowOff + x;
          if (data[at]! >= 1) continue;
          const px = x + 0.5 - ax;
          let t = invLong > 0 ? (px * dx + py * dy) * invLong : 0;
          if (t < 0) t = 0; else if (t > 1) t = 1;
          const ex = px - dx * t, ey = py - dy * t, d2 = ex * ex + ey * ey;
          if (d2 >= far2) continue;
          const own = constOwn ? half : half + more * t;
          const raw = (own + fadeHalf - Math.sqrt(d2)) * invFade;
          if (!(raw > 0)) continue;
          const u = raw >= 1 ? 1 : raw;
          // A hard rim is the share of the pixel that is covered, and a line thinner than a pixel never fills one.
          const scale = constOwn ? thinScale : own >= 0.5 ? 1 : 2 * own;
          const v = scale * (softFade ? u * u * (3 - 2 * u) : u);
          if (v > data[at]!) data[at] = v;
        }
      }
    }
  }
  return { rect, data };
}

/** Everything inside an outline, fading out over `soft` pixels around it. */
export function coverInside(outline: readonly HandPoint[], soft: number, photo: Size): HandCover | null {
  const rect = rectAround(outline, Math.max(1, soft) + 1, photo);
  if (!rect) return null;
  const { w, h, x: rx, y: ry } = rect, rows = 4, invRows = 1 / rows, hard = new Float32Array(w * h), n = outline.length;
  // Build active-edge table sorted by top y so complex 24 MP outlines test only the few edges crossing each scanline.
  interface Edge { readonly y0: number; readonly y1: number; readonly x0: number; readonly slope: number }
  const edges: Edge[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = outline[i]!, b = outline[(i + 1) % n]!;
    if (a.y === b.y) continue;
    const up = a.y < b.y, p = up ? a : b, q = up ? b : a;
    if (q.y <= ry || p.y >= ry + h) continue;
    edges.push({ y0: p.y, y1: q.y, x0: p.x - rx, slope: (q.x - p.x) / (q.y - p.y) });
  }
  edges.sort((a, b) => a.y0 - b.y0);
  const active: Edge[] = [], crossings: number[] = [];
  let nextEdge = 0;
  for (let line = 0; line < h * rows; line += 1) {
    const y = ry + (line + 0.5) * invRows;
    while (nextEdge < edges.length && edges[nextEdge]!.y0 <= y) {
      const e = edges[nextEdge]!;
      if (e.y1 > y) active.push(e);
      nextEdge += 1;
    }
    crossings.length = 0;
    for (let i = active.length - 1; i >= 0; i -= 1) {
      const e = active[i]!;
      if (e.y1 <= y) { active[i] = active[active.length - 1]!; active.pop(); continue; }
      crossings.push(e.x0 + (y - e.y0) * e.slope);
    }
    if (crossings.length < 2) continue;
    if (crossings.length === 2) {
      if (crossings[0]! > crossings[1]!) { const tmp = crossings[0]!; crossings[0] = crossings[1]!; crossings[1] = tmp; }
    } else crossings.sort((p, q) => p - q);
    const row = (line >> 2) * w;
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = crossings[k]! < 0 ? 0 : crossings[k]!, to = crossings[k + 1]! > w ? w : crossings[k + 1]!;
      if (!(to > from)) continue;
      const xStart = Math.floor(from), xEnd = Math.ceil(to) - 1;
      if (xStart === xEnd) {
        hard[row + xStart]! += (to - from) * invRows;
      } else {
        hard[row + xStart]! += (xStart + 1 - from) * invRows;
        for (let x = xStart + 1; x < xEnd; x += 1) hard[row + x]! += invRows;
        hard[row + xEnd]! += (to - xEnd) * invRows;
      }
    }
  }
  return { rect, data: soft > 1 ? fadeOver(hard, w, h, soft, true) : hard };
}

/**
 * Separable box blur of radius `radius` over `rounds` passes, clamping beyond the edges.
 * Uses a row-major vertical pass with a small ring buffer so large 24 MP planes stay cache-friendly.
 */
export function boxBlurPlane(shape: Float32Array, w: number, h: number, radius: number, rounds = 3, inPlace = false): Float32Array {
  const out = inPlace ? shape : shape.slice();
  if (w <= 0 || h <= 0 || radius <= 0) return out;
  let uniform = true;
  for (let i = 1, first = out[0]!; i < out.length; i += 1) if (out[i] !== first) { uniform = false; break; }
  if (uniform) return out;
  const inv = 1 / (2 * radius + 1), rowBuf = new Float32Array(w), colSum = new Float32Array(w);
  const ringRows = Math.min(h, radius + 1), ring = new Float32Array(w * ringRows), lastRow = new Float32Array(w);
  for (let round = 0; round < rounds; round += 1) {
    for (let y = 0; y < h; y += 1) {
      const base = y * w, first = out[base]!;
      let same = true;
      for (let x = 1; x < w; x += 1) if (out[base + x] !== first) { same = false; break; }
      if (same) continue;
      rowBuf.set(out.subarray(base, base + w));
      const last = rowBuf[w - 1]!;
      let sum = first * radius;
      for (let i = 0; i < radius; i += 1) sum += rowBuf[i < w ? i : w - 1]!;
      for (let x = 0; x < w; x += 1) {
        sum += x + radius < w ? rowBuf[x + radius]! : last;
        out[base + x] = sum * inv;
        sum -= x >= radius ? rowBuf[x - radius]! : first;
      }
    }
    for (let x = 0; x < w; x += 1) colSum[x] = out[x]! * radius;
    for (let i = 0; i < radius; i += 1) {
      const srcOff = (i < h ? i : h - 1) * w;
      for (let x = 0; x < w; x += 1) colSum[x]! += out[srcOff + x]!;
    }
    rowBuf.set(out.subarray(0, w));
    lastRow.set(out.subarray((h - 1) * w, h * w));
    for (let y = 0; y < h; y += 1) {
      const curOff = y * w, slot = (y % ringRows) * w;
      ring.set(out.subarray(curOff, curOff + w), slot);
      const addOff = (y + radius) * w, addLast = y + radius >= h;
      const subSlot = ((y - radius) % ringRows) * w, subFirst = y < radius;
      for (let x = 0; x < w; x += 1) {
        const s = colSum[x]! + (addLast ? lastRow[x]! : out[addOff + x]!);
        out[curOff + x] = s * inv;
        colSum[x] = s - (subFirst ? rowBuf[x]! : ring[subSlot + x]!);
      }
    }
  }
  return out;
}

/**
 * Softens a shape so that its rim fades out over about `soft` pixels: three running means are nearly a bell curve.
 * Where the shape is cut off by the photo's border it goes on beyond it and does not fade.
 */
export function fadeOver(shape: Float32Array, w: number, h: number, soft: number, inPlace = false): Float32Array {
  const out = boxBlurPlane(shape, w, h, Math.max(1, Math.round(soft / 5.4)), 3, inPlace);
  // The last traces of a rim change nothing that is seen, and a fill would take each such pixel for unknown.
  for (let i = 0; i < out.length; i += 1) { const v = out[i]!; if (v < 0.002) out[i] = 0; else if (v > 1) out[i] = 1; }
  return out;
}
