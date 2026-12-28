/** What an eye finds wrong where something was taken out, each fault by a measure of its own. */
import type { HandPhoto } from '@/lib/hand/snapPath';
import type { Box } from './removeScene';

export interface Faults {
  /** A patch of the wrong brightness or color, in levels beyond what the ground itself varies by. */
  readonly light: number;
  /** The same in its worst small place: a leftover piece of something. */
  readonly scrap: number;
  /** The same outside the marked area: a shadow or rim left behind. */
  readonly left: number;
  /** The share of long edges running into the hole that do not go on in it. */
  readonly broken: number;
  /** Long edges in the hole that were never there, in lengths of the hole. */
  readonly invented: number;
  /** A step along the hole's border, in levels. */
  readonly seam: number;
  /** Fine texture against that of the true ground, in doublings: below zero is blurred. */
  readonly texture: number;
  /** The share of the hole made of pieces that show three times or more. */
  readonly repeated: number;
  /** Share of the photo (in percent) in the largest patch outside the mark that moved more than 12 levels. */
  readonly outside: number;
}

interface Plane { readonly w: number; readonly h: number; readonly data: Float32Array }

/** Light and two colors of a part of the photo, `f` pixels to one. */
function planes(photo: HandPhoto, { x0, y0, x1, y1 }: Box, f: number): Plane[] {
  const w = Math.floor((x1 - x0) / f), h = Math.floor((y1 - y0) / f), out = [0, 1, 2].map(() => ({ w, h, data: new Float32Array(w * h) }));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < f; v += 1) for (let u = 0; u < f; u += 1) { const p = ((y0 + y * f + v) * photo.width + x0 + x * f + u) * 4; r += photo.data[p]!; g += photo.data[p + 1]!; b += photo.data[p + 2]!; }
    const n = f * f, light = (0.3 * r + 0.59 * g + 0.11 * b) / n, at = y * w + x;
    out[0]!.data[at] = light; out[1]!.data[at] = 0.6 * (r / n - light); out[2]!.data[at] = 0.6 * (b / n - light);
  }
  return out;
}

/** Three box blurs, near enough to a soft round one. */
function blurred({ w, h, data }: Plane, radius: number): Plane {
  let from = data;
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return { w, h, data };
  for (let pass = 0; pass < 2; pass += 1) for (const [n, m, step, row] of [[w, h, 1, w], [h, w, w, 1]] as const) {
    const to = new Float32Array(w * h);
    for (let j = 0; j < m; j += 1) {
      let sum = 0;
      const at = (i: number) => from[j * row + Math.min(n - 1, Math.max(0, i)) * step]!;
      for (let i = -r; i <= r; i += 1) sum += at(i);
      for (let i = 0; i < n; i += 1) { to[j * row + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
    }
    from = to;
  }
  return { w, h, data: from };
}

const at = (list: number[], share: number): number => (list.length ? list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(share * list.length))]! : 0);

interface Edges { readonly gx: Float32Array; readonly gy: Float32Array; readonly size: Float32Array }
function edges({ w, h, data }: Plane): Edges {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), size = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { const p = y * w + x; gx[p] = data[p + 1]! - data[p - 1]!; gy[p] = data[p + w]! - data[p - w]!; size[p] = Math.hypot(gx[p]!, gy[p]!); }
  return { gx, gy, size };
}

/** Edges that go on for `least` pixels or more, as the ridge of their slope. */
function longEdges({ gx, gy, size }: Edges, w: number, h: number, strong: number, least: number): Uint8Array {
  const ridge = new Uint8Array(w * h), long = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const p = y * w + x, s = size[p]!;
    if (s < strong) continue;
    const step = Math.abs(gx[p]!) > Math.abs(gy[p]!) ? 1 : w;
    if (s >= size[p - step]! && s >= size[p + step]!) ridge[p] = 1;
  }
  const list: number[] = [];
  for (let start = 0; start < ridge.length; start += 1) {
    if (ridge[start] !== 1) continue;
    list.length = 0; list.push(start); ridge[start] = 2;
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (let n = 0; n < list.length; n += 1) {
      const p = list[n]!, x = p % w, y = (p - x) / w;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (let v = -2; v <= 2; v += 1) for (let u = -2; u <= 2; u += 1) {
        const q = p + v * w + u;
        if (ridge[q] === 1 && (gx[p]! * gx[q]! + gy[p]! * gy[q]!) > 0.8 * size[p]! * size[q]!) { ridge[q] = 2; list.push(q); }
      }
    }
    if (Math.hypot(x1 - x0, y1 - y0) >= least) for (const p of list) long[p] = 1;
  }
  return long;
}

/** The share of `marked` pixels inside the hole with no such edge near them in `other`. */
function missing(marked: Uint8Array, own: Edges, other: Edges, inside: Uint8Array, w: number, h: number, reach: number): { readonly all: number; readonly gone: number } {
  let all = 0, gone = 0;
  for (let p = 0; p < marked.length; p += 1) {
    if (!marked[p] || !inside[p]) continue;
    const x = p % w, y = (p - x) / w;
    let found = false;
    for (let v = -reach; v <= reach && !found; v += 1) for (let u = -reach; u <= reach && !found; u += 1) {
      if (x + u < 0 || y + v < 0 || x + u >= w || y + v >= h) continue;
      const q = p + v * w + u;
      found = other.size[q]! >= 0.5 * own.size[p]! && own.gx[p]! * other.gx[q]! + own.gy[p]! * other.gy[q]! > 0.75 * own.size[p]! * other.size[q]!;
    }
    all += 1;
    if (!found) gone += 1;
  }
  return { all, gone };
}

/** `hole` is what the person marked, a byte for every pixel of the photo; `box` lies around it. */
export function faultsOf(truth: HandPhoto, result: HandPhoto, hole: Uint8Array, box: Box, checkOutside = false): Faults {
  const pad = Math.round(16 + 0.3 * Math.max(box.x1 - box.x0, box.y1 - box.y0));
  const view: Box = { x0: Math.max(0, box.x0 - pad), y0: Math.max(0, box.y0 - pad), x1: Math.min(truth.width, box.x1 + pad), y1: Math.min(truth.height, box.y1 + pad) };
  let pixels = 0;
  for (let y = box.y0; y < box.y1; y += 1) for (let x = box.x0; x < box.x1; x += 1) if (hole[y * truth.width + x]) pixels += 1;
  // A long line is looked at as the whole photo on a screen is.
  const f = Math.max(1, Math.round(Math.sqrt(pixels) / 160), Math.ceil(Math.sqrt((view.x1 - view.x0) * (view.y1 - view.y0) / 1_200_000))), was = planes(truth, view, f), is = planes(result, view, f), { w, h } = was[0]!;
  const inside = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) inside[y * w + x] = hole[(view.y0 + y * f + (f >> 1)) * truth.width + view.x0 + x * f + (f >> 1)] ? 1 : 0;
  const size = Math.sqrt(inside.reduce((sum, v) => sum + v, 0));

  // Light and color, seen from so far away that texture does not count.
  const soft = Math.min(9, Math.max(2, size / 14)), a = was.map((p) => blurred(p, soft)), b = is.map((p) => blurred(p, soft));
  const reach = Math.round(2.5 * soft), offs: number[] = [], beside: number[] = [], own: number[] = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = y * w + x, off = Math.hypot(...a.map((plane, c) => b[c]!.data[p]! - plane.data[p]!));
    if (inside[p]) offs.push(off); else beside.push(off);
    if (x >= reach && y >= reach) own.push(Math.max(Math.abs(a[0]!.data[p]! - a[0]!.data[p - reach]!), Math.abs(a[0]!.data[p]! - a[0]!.data[p - reach * w]!)));
  }
  const varies = at(own, 0.7);

  // Lines: a little softened, so that grain is none.
  const ea = edges(blurred(was[0]!, 1)), eb = edges(blurred(is[0]!, 1)), strong = Math.max(7, 3.5 * at([...ea.size], 0.5)), least = Math.max(10, 0.3 * size);
  const lost = missing(longEdges(ea, w, h, strong, least), ea, eb, inside, w, h, 4), added = missing(longEdges(eb, w, h, strong, least), eb, ea, inside, w, h, 4);

  // The border, a stretch at a time: the mean of what differs in the first pixels inside.
  const cells = new Map<number, number[]>(), wide = 10;
  for (let y = 3; y < h - 3; y += 1) for (let x = 3; x < w - 3; x += 1) {
    const p = y * w + x;
    if (!inside[p] || (inside[p - 3] && inside[p + 3] && inside[p - 3 * w] && inside[p + 3 * w])) continue;
    const key = Math.floor(y / wide) * w + Math.floor(x / wide), cell = cells.get(key) ?? [0, 0, 0, 0, 0];
    for (let c = 0; c < 3; c += 1) cell[c] = cell[c]! + is[c]!.data[p]! - was[c]!.data[p]!;
    cell[3] = cell[3]! + (is[0]!.data[p]! - was[0]!.data[p]!) ** 2; cell[4] = cell[4]! + 1;
    cells.set(key, cell);
  }
  const steps: number[] = [];
  for (const cell of cells.values()) if (cell[4]! >= 8) { const n = cell[4]!; steps.push(Math.max(0, Math.hypot(cell[0]! / n, cell[1]! / n, cell[2]! / n) - Math.sqrt(cell[3]! / n) / Math.sqrt(n / 4))); }

  // Texture at full size, in tiles.
  const fine = [planes(truth, box, 1)[0]!, planes(result, box, 1)[0]!].map((plane) => { const smooth = blurred(plane, 1); return plane.data.map((v, p) => v - smooth.data[p]!); });
  const bw = box.x1 - box.x0, tile = Math.max(8, Math.round(Math.sqrt(pixels) / 12)), sharper: number[] = [];
  for (let y = 0; y + tile <= box.y1 - box.y0; y += tile) for (let x = 0; x + tile <= bw; x += tile) {
    let n = 0;
    const sum = [0, 0];
    for (let v = 0; v < tile; v += 1) for (let u = 0; u < tile; u += 1) if (hole[(box.y0 + y + v) * truth.width + box.x0 + x + u]) { n += 1; const p = (y + v) * bw + x + u; sum[0]! += fine[0]![p]! ** 2; sum[1]! += fine[1]![p]! ** 2; }
    if (n > 0.6 * tile * tile) sharper.push(Math.log2((Math.sqrt(sum[1]! / n) + 0.7) / (Math.sqrt(sum[0]! / n) + 0.7)));
  }
  const middle = at(sharper, 0.5);

  return {
    light: Math.max(0, at(offs, 0.95) - varies), scrap: Math.max(0, at(offs, 0.997) - 1.5 * varies), left: at(beside, 0.985), seam: at(steps, 0.85),
    broken: lost.all < 0.25 * size ? 0 : lost.gone / lost.all, invented: added.gone / Math.max(1, size),
    texture: middle, repeated: repeatedShare(is[0]!, was[0]!, inside),
    outside: checkOutside ? outsidePatchPercent(truth, result, hole) : 0,
  };
}

/** Largest 8-connected patch outside `hole` whose pixels moved by more than 12 levels, in percent of the photo. */
function outsidePatchPercent(truth: HandPhoto, result: HandPhoto, hole: Uint8Array): number {
  const { width: w, height: h, data: td } = truth, rd = result.data, total = w * h;
  const moved = new Uint8Array(total);
  let any = 0;
  for (let p = 0; p < total; p += 1) {
    if (hole[p]) continue;
    const q = p * 4;
    if (rd[q] === td[q] && rd[q + 1] === td[q + 1] && rd[q + 2] === td[q + 2]) continue;
    if (Math.abs(rd[q]! - td[q]!) > 12 || Math.abs(rd[q + 1]! - td[q + 1]!) > 12 || Math.abs(rd[q + 2]! - td[q + 2]!) > 12) {
      moved[p] = 1;
      any += 1;
    }
  }
  if (any === 0) return 0;
  const queue = new Int32Array(any);
  let largest = 0;
  for (let start = 0; start < total; start += 1) {
    if (!moved[start]) continue;
    let head = 0, tail = 0;
    moved[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      const cur = queue[head++]!, x = cur % w, y = (cur - x) / w;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const np = ny * w + nx;
        if (moved[np]) { moved[np] = 0; queue[tail++] = np; }
      }
    }
    if (tail > largest) largest = tail;
  }
  return (100 * largest) / total;
}

/** Pieces with something to see in them that show three times or more in the result, and did not in the truth. */
function repeatedShare(is: Plane, was: Plane, inside: Uint8Array): number {
  const { w, h } = is, side = 14, step = 7, spread = (data: Float32Array, x: number, y: number): readonly [number, number] => {
    let sum = 0, square = 0, n = 0;
    for (let v = 0; v < side; v += 2) for (let u = 0; u < side; u += 2) { const d = data[(y + v) * w + x + u]!; sum += d; square += d * d; n += 1; }
    return [sum / n, Math.sqrt(Math.max(0, square / n - (sum / n) ** 2))];
  };
  const usual: number[] = [];
  for (let y = 0; y + side < h; y += step) for (let x = 0; x + side < w; x += step) usual.push(spread(was.data, x, y)[1]);
  const least = Math.max(5, 1.3 * at(usual, 0.5));
  const copies = (data: Float32Array, x: number, y: number): number => {
    const [mean, sd] = spread(data, x, y), found: (readonly [number, number])[] = [];
    for (let j = 0; j + side < h; j += 1) for (let i = 0; i + side < w; i += 1) {
      if (Math.abs(i - x) < side && Math.abs(j - y) < side || found.some(([a, b]) => Math.abs(i - a) < side && Math.abs(j - b) < side)) continue;
      let off = 0;
      const limit = (0.35 * sd) ** 2 * 49;
      for (let v = 0; v < side && off < limit; v += 2) for (let u = 0; u < side; u += 2) off += (data[(j + v) * w + i + u]! - data[(y + v) * w + x + u]!) ** 2;
      if (off < limit && Math.abs(data[(j + 7) * w + i + 7]! - mean) < 4 * sd) found.push([i, j]);
    }
    return found.length;
  };
  let all = 0, often = 0;
  for (let y = 0; y + side < h; y += step) for (let x = 0; x + side < w; x += step) {
    if (!inside[(y + 7) * w + x + 7] || !inside[y * w + x] || !inside[(y + side) * w + x + side]) continue;
    all += 1;
    if (spread(is.data, x, y)[1] > least && copies(is.data, x, y) >= 2 && copies(was.data, x, y) < 2) often += 1;
  }
  return all ? often / all : 0;
}
