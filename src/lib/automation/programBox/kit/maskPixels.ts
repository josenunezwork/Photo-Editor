/** What a mask is worked with, on plain covers of 0 to 255. A pixel is thing from HALF on; what is softer goes along with the thing next to it. */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export const HALF = 128;
export interface Size { readonly width: number; readonly height: number }
type Cover = Uint8Array;

/** For each pixel the nearest one that is set, as steps across and down; `far` is squared, and Infinity where none is set within about `most`. `skips`: pixels nobody asks about, and that no way to one leads through. */
export interface Nearest { readonly dx: Int16Array; readonly dy: Int16Array; readonly far: (p: number) => number }
const NONE = 16_000;
export function nearestSet(is: ArrayLike<number>, { height, width }: Size, most = Infinity, skips: Uint8Array | null = null): Nearest {
  const dx = new Int16Array(width * height).fill(NONE), dy = new Int16Array(width * height).fill(NONE);
  for (let p = 0; p < dx.length; p += 1) if (is[p]) { dx[p] = 0; dy[p] = 0; }
  // Only what is asked about is walked, row by row: a line in a large photo is a small part of it.
  const asked = new Int32Array(width * height), rows = new Int32Array(height + 1);
  let many = 0;
  for (let y = 0, p = 0; y < height; y += 1) { for (let x = 0; x < width; x += 1, p += 1) if (!is[p] && !skips?.[p]) { asked[many] = p; many += 1; } rows[y + 1] = many; }
  // A little farther than asked for: a way that bends comes round a corner of the grid.
  const cap = (most + 3) ** 2;
  const sweep = (from: number, to: number, on: 1 | -1): void => {
    for (let y = from; y !== to; y += on) {
      const row = y * width, hasRow = y !== from, first = rows[y]!, end = rows[y + 1]!, begin = on > 0 ? first : end - 1, stop = on > 0 ? end : first - 1;
      for (let n = begin; n !== stop; n += on) {
        const p = asked[n]!, x = p - row;
        let a = dx[p]!, b = dy[p]!, best = a * a + b * b;
        if (on > 0 ? x > 0 : x < width - 1) { const q = p - on, u = dx[q]! - on, v = dy[q]!, d = u * u + v * v; if (d < best && dx[q] !== NONE) { best = d; a = u; b = v; } }
        if (hasRow) {
          const up = p - on * width;
          for (let s = -1; s <= 1; s += 1) { if (x + s < 0 || x + s >= width) continue; const q = up + s; if (dx[q] === NONE) continue; const u = dx[q]! + s, v = dy[q]! - on, d = u * u + v * v; if (d < best) { best = d; a = u; b = v; } }
        }
        if (best <= cap) { dx[p] = a; dy[p] = b; }
      }
      for (let n = on > 0 ? end - 1 : first; n !== (on > 0 ? first - 1 : end); n -= on) {
        const p = asked[n]!, q = p + on, x = p - row;
        if ((on > 0 ? x === width - 1 : x === 0) || dx[q] === NONE) continue;
        const u = dx[q]! + on, v = dy[q]!;
        if (u * u + v * v < dx[p]! * dx[p]! + dy[p]! * dy[p]!) { dx[p] = u; dy[p] = v; }
      }
    }
  };
  sweep(0, height, 1); sweep(height - 1, -1, -1);
  return { dx, dy, far: (p) => (dx[p] === NONE ? Infinity : dx[p]! * dx[p]! + dy[p]! * dy[p]!) };
}
/** The same within `most`, and NONE or farther elsewhere: what lies so far from all that is set is not walked through. The walk itself goes three pixels beyond `most`, and a step is at most one and a half long. */
export function nearestWithin(is: Uint8Array, size: Size, most: number): Nearest & { readonly isFar: Uint8Array } {
  const isFar = apartFrom(is, size, Math.ceil(most) + 5);
  return { ...nearestSet(is, size, most, isFar), isFar };
}
const bodyOf = (cover: Cover): Uint8Array => { const out = new Uint8Array(cover.length); for (let p = 0; p < out.length; p += 1) out[p] = cover[p]! >= HALF ? 1 : 0; return out; };
const inverse = (cover: Cover): Cover => { const out = new Uint8Array(cover.length); for (let p = 0; p < out.length; p += 1) out[p] = 255 - cover[p]!; return out; };

/** Fur ends in strands: so many pixels further into the thing there is less of it again, by this much, on more than this share of its soft rim. A rim that is even gets only fuller there, however soft it is. */
const STRAND = 5, LESS = 40, STRANDS = 0.005, /** Fewer soft pixels tell nothing. */ TELLING = 400;
function isLoose(cover: Cover, size: Size): boolean {
  let soft = 0;
  for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= 8 && cover[p]! <= 247) soft += 1;
  if (soft <= TELLING) return false;
  const { height, width } = size, body = bodyOf(cover), out = nearestWithin(body.map((is) => 1 - is), size, SOFTEST), into = nearestWithin(body, size, SOFTEST), reach = SOFTEST ** 2;
  let all = 0, many = 0;
  for (let p = 0; p < cover.length; p += 1) {
    if (cover[p]! < 8 || cover[p]! > 247) continue;
    const to = body[p] ? out : into, far = to.far(p), by = (body[p] ? -STRAND : STRAND) / Math.sqrt(far), x = Math.round(p % width + to.dx[p]! * by), y = Math.round(Math.floor(p / width) + to.dy[p]! * by);
    if (far > reach || x < 0 || y < 0 || x >= width || y >= height) continue;
    all += 1; if (cover[y * width + x]! < cover[p]! - LESS) many += 1;
  }
  return all > TELLING && many > all * STRANDS;
}
/** Around strands one closed, even line: each of them moved outward would be a cloud of its own, with the ground between them. */
function closedAround(cover: Cover, size: Size, by: number): Cover {
  // It first grows further than it is to be, and may run over the end of what is given there.
  const more = by / 2, pad = Math.ceil(more) + 3, width = size.width + pad * 2, all = { width, height: size.height + pad * 2 }, body = new Uint8Array(width * all.height), out = cover.slice();
  for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= HALF) body[(Math.floor(p / size.width) + pad) * width + p % size.width + pad] = 1;
  const near = nearestSet(body, all, by + more + 2), outside = nearestSet(body.map((_, p) => (near.far(p) > (by + more) ** 2 ? 1 : 0)), all, more + 3), line = softened(body.map((_, p) => Math.min(1, Math.max(0, Math.sqrt(outside.far(p)) - more)) * 255), all, 2);
  for (let p = 0; p < out.length; p += 1) out[p] = Math.max(out[p]!, line[(Math.floor(p / size.width) + pad) * width + p % size.width + pad]!);
  return out;
}

/** The rim moves outward as it is, soft or hard; only a loose one becomes one line. */
export const grown = (cover: Cover, size: Size, by: number): Cover => (by >= 1 && isLoose(cover, size) ? closedAround(cover, size, by) : movedOut(cover, size, by));
function movedOut(cover: Cover, size: Size, by: number): Cover {
  const { height, width } = size, near = nearestWithin(bodyOf(cover), size, by + SOFTEST), { isFar } = near, out = cover.slice(), reach = (by + SOFTEST) ** 2;
  const at = (x: number, y: number): number => {
    const u = Math.min(width - 1, Math.max(0, x)), v = Math.min(height - 1, Math.max(0, y)), l = Math.floor(u), t = Math.floor(v), a = u - l, b = v - t, p = t * width + l, r = l + 1 < width ? 1 : 0, d = t + 1 < height ? width : 0;
    return (cover[p]! * (1 - a) + cover[p + r]! * a) * (1 - b) + (cover[p + d]! * (1 - a) + cover[p + d + r]! * a) * b;
  };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x;
    if (isFar[p] || cover[p] === 255) continue;
    const far = near.far(p);
    if (far > reach) continue;
    const u = near.dx[p]!, v = near.dy[p]!, long = Math.sqrt(far);
    // Its own soft rim: the way inward is the way to the most covered side.
    if (long === 0) { let best = cover[p]!; for (const [a, b] of ROUND) best = Math.max(best, at(x + a * by, y + b * by)); out[p] = best; continue; }
    const share = by / long;
    out[p] = Math.max(cover[p]!, at(x + u * share, y + v * share), long <= by ? cover[p + v * width + u]! : 0, long <= by ? at(x + u * (1 + share) / 2, y + v * (1 + share) / 2) : 0);
  }
  return out;
}
/** A rim softer than this many pixels does not move as one. */
const SOFTEST = 48;
const ROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const;
/** Where the photo ends the thing there is no rim, and nothing moves. */
export const shrunk = (cover: Cover, size: Size, by: number): Cover => inverse(movedOut(inverse(cover), size, by));

/** Only the pixels whose nearest solid one `isKept`; soft ones go with it. */
function keeping(cover: Cover, size: Size, isKept: (p: number) => boolean): Cover {
  const out = new Uint8Array(cover.length);
  if (!cover.some((one) => one > 0 && one < HALF)) { for (let p = 0; p < out.length; p += 1) if (cover[p] && isKept(p)) out[p] = cover[p]!; return out; }
  const near = nearestSet(bodyOf(cover), size);
  for (let p = 0; p < out.length; p += 1) if (cover[p] && near.dx[p] !== NONE && isKept(p + near.dy[p]! * size.width + near.dx[p]!)) out[p] = cover[p]!;
  return out;
}
export function biggest(cover: Cover, size: Size, many: number): Cover {
  const { components, labels } = labelComponents(bodyOf(cover), size.width, size.height, 8), stay = new Set([...components].sort((a, b) => b.pixels - a.pixels).slice(0, many).map(({ id }) => id));
  return components.length <= many ? cover : keeping(cover, size, (p) => stay.has(labels[p]!));
}
/** Only what hangs together with a spot. The spot itself may be a grain of another color: what most of the pixels round it belong to counts. */
export function hangingTogether(cover: Cover, { height, width }: Size, [x, y]: readonly [number, number]): Cover {
  const { labels } = labelComponents(cover, width, height, 8), many = new Map<number, number>(), out = new Uint8Array(cover.length);
  for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u += 1) { const id = labels[v * width + u]!; if (id) many.set(id, (many.get(id) ?? 0) + 1); }
  const own = [...many].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (own !== undefined) for (let p = 0; p < out.length; p += 1) if (labels[p] === own) out[p] = cover[p]!;
  return out;
}
/** What is thinner than `px` goes; a corner is not thin, though no round fits into it. */
export function withoutThin(cover: Cover, size: Size, px: number): Cover {
  const { height, width } = size, body = bodyOf(cover), half = px / 2, bare = body.map((is) => 1 - is), clear = nearestSet(bare, size, half + 2, apartFrom(bare, size, Math.ceil(half) + 5)), core = new Uint8Array(body.length);
  for (let p = 0; p < core.length; p += 1) if (body[p]) core[p] = clear.far(p) > (half + 0.5) ** 2 ? 1 : 0;
  // What lies farther from the core than `px` is far enough, however far.
  const near = nearestSet(core, size, px + 1, apartFrom(core, size, Math.ceil(px) + 4)), off = new Uint8Array(body.length), least = (half + 1) ** 2;
  for (let p = 0; p < off.length; p += 1) if (body[p] && near.far(p) > least) off[p] = 1;
  const { components, labels } = labelComponents(off, width, height, 8), out = new Uint8Array(components.length + 1);
  for (let p = 0; p < off.length; p += 1) if (off[p] && near.far(p) > px * px) out[labels[p]!] = 1;
  return out.some(Boolean) ? keeping(cover, size, (p) => !off[p] || !out[labels[p]!]) : cover;
}
/** Closed clear places of at most `most` pixels, with their soft rim. */
export function holesFilled(cover: Cover, size: Size, most: number): Cover {
  const { height, width } = size, { components, labels } = labelComponents(bodyOf(cover).map((is) => 1 - is), width, height, 4), out = cover.slice(), fills = components.filter(({ pixels, touchesFrame }) => !touchesFrame && pixels <= most);
  for (const { box, id } of fills) {
    const has = new Uint8Array((box.width + RIM * 2) * (box.height + RIM * 2)), wide = box.width + RIM * 2;
    for (let y = 0; y < box.height; y += 1) for (let x = 0; x < box.width; x += 1) if (labels[(y + box.y) * width + x + box.x] === id) for (let v = 0; v <= RIM * 2; v += 1) has.fill(1, (y + v) * wide + x, (y + v) * wide + x + RIM * 2 + 1);
    // Only pixels of the thing around it: beside a hole the outer rim may lie near, and that stays soft.
    has.forEach((is, n) => { const x = n % wide + box.x - RIM, y = Math.floor(n / wide) + box.y - RIM, p = y * width + x; if (is && x >= 0 && y >= 0 && x < width && y < height && (labels[p] === id || cover[p]! >= HALF)) out[p] = 255; });
  }
  return out;
}
const RIM = 3;

const ONES = 0x01010101;
/** 1 where nothing that is set lies within `by` pixels across or down. `is` holds 0 and 1. */
export function apartFrom(is: Uint8Array, { height, width }: Size, by: number): Uint8Array {
  // Rows begin at every fourth byte, so that four pixels are looked at in one.
  const fours = Math.ceil(width / 4), row = fours * 4, near = new Uint8Array(row * height), from = is.byteOffset % 4 ? is.slice() : is, some = new Uint32Array(from.buffer, from.byteOffset, from.length >> 2);
  for (let y = 0; y < height; y += 1) {
    const start = y * width, end = start + width, to = y * row - start;
    for (let p = start, done = start; p < end;) {
      if (!from[p]) { p += p % 4 === 0 && some[p >> 2] === 0 ? 4 : 1; continue; }
      const first = p;
      while (p < end && from[p]) p += p % 4 === 0 && some[p >> 2] === ONES ? 4 : 1;
      p = Math.min(p, end);
      const last = Math.min(end, p + by);
      near.fill(1, Math.max(done, first - by) + to, last + to);
      done = last;
    }
  }
  // For each stretch of rows as long as the window: what lies from each of them to its end, and then from its end on. Both together are the window.
  const all = new Uint32Array(near.buffer), many = by * 2 + 1, toEnd = new Uint32Array(many * fours), onward = new Uint32Array(fours), padded = new Uint8Array(row * height), out = new Uint32Array(padded.buffer);
  for (let start = 0; start < height; start += many) {
    for (let n = many - 1; n >= 0; n -= 1) {
      const y = start + n - by, to = n * fours, isThere = y >= 0 && y < height;
      for (let x = 0; x < fours; x += 1) toEnd[to + x] = (n < many - 1 ? toEnd[to + fours + x]! : 0) | (isThere ? all[y * fours + x]! : 0);
    }
    onward.fill(0);
    for (let y = start; y < Math.min(height, start + many); y += 1) {
      const next = y + by;
      if (y > start && next < height) for (let x = 0; x < fours; x += 1) onward[x] = onward[x]! | all[next * fours + x]!;
      for (let x = 0, to = y * fours, end = (y - start) * fours; x < fours; x += 1) out[to + x] = (toEnd[end + x]! | onward[x]!) ^ ONES;
    }
  }
  if (row === width) return padded;
  const made = new Uint8Array(is.length);
  for (let y = 0; y < height; y += 1) made.set(padded.subarray(y * row, y * row + width), y * width);
  return made;
}

/** Two passes of a mean, so that no corner of its square shows. */
export function softened(cover: Cover, { height, width }: Size, px: number): Cover {
  const by = Math.max(1, Math.round(px / 2)), many = by * 2 + 1;
  let from = new Uint16Array(cover.length), to = new Uint16Array(from.length);
  for (let p = 0; p < from.length; p += 1) from[p] = cover[p]! * 256;
  const swap = (): void => { [from, to] = [to, from]; };
  for (let turn = 0; turn < 2; turn += 1) {
    for (let y = 0; y < height; y += 1) {
      const row = y * width, end = row + width - 1;
      let sum = 0;
      for (let k = -by; k <= by; k += 1) sum += from[Math.min(end, Math.max(row, row + k))]!;
      for (let p = row; p <= end; p += 1) { to[p] = sum / many; sum += from[Math.min(end, p + by + 1)]! - from[Math.max(row, p - by)]!; }
    }
    swap();
    // Row by row down the columns: a walk down each of them would wait for memory at every step.
    const sums = new Float64Array(width), rowAt = (y: number): number => Math.min(height - 1, Math.max(0, y)) * width;
    for (let k = -by; k <= by; k += 1) for (let x = 0, p = rowAt(k); x < width; x += 1, p += 1) sums[x]! += from[p]!;
    for (let y = 0; y < height; y += 1) for (let x = 0, p = y * width, next = rowAt(y + by + 1), last = rowAt(y - by); x < width; x += 1, p += 1, next += 1, last += 1) { to[p] = sums[x]! / many; sums[x]! += from[next]! - from[last]!; }
    swap();
  }
  const out = new Uint8Array(from.length);
  for (let p = 0; p < out.length; p += 1) out[p] = (from[p]! + 128) >> 8;
  return out;
}

/** A stroke along points, `wide` pixels wide, its edge one pixel soft. */
export function stroke(points: readonly (readonly number[])[], { height, width }: Size, wide: number): Cover {
  const out = new Uint8Array(width * height), half = wide / 2;
  points.forEach(([x0, y0], n) => {
    const [x1, y1] = points[Math.min(points.length - 1, n + 1)]!, u = x1! - x0!, v = y1! - y0!, long = u * u + v * v;
    for (let y = Math.max(0, Math.floor(Math.min(y0!, y1!) - half - 1)); y < Math.min(height, Math.max(y0!, y1!) + half + 1); y += 1) for (let x = Math.max(0, Math.floor(Math.min(x0!, x1!) - half - 1)); x < Math.min(width, Math.max(x0!, x1!) + half + 1); x += 1) {
      const t = long ? Math.min(1, Math.max(0, ((x + 0.5 - x0!) * u + (y + 0.5 - y0!) * v) / long)) : 0, is = half + 0.5 - Math.hypot(x + 0.5 - x0! - t * u, y + 0.5 - y0! - t * v), p = y * width + x;
      if (is > 0) out[p] = Math.max(out[p]!, Math.min(1, is) * 255);
    }
  });
  return out;
}
