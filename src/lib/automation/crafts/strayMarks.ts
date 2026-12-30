/**
 * Marks that nobody named: a logo, caption or badge in a photo, on the ground or over the edge of the product (`logoOn`), and
 * more of what was just taken away, left standing elsewhere (`moreLikeRemoved`). Both say where to look; neither is a verdict.
 */
import { scaled, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { labCurve, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { labelComponents, type MaskComponent } from '@/lib/pixelOps/connectedComponents';

/** 1 where a cell of `to` holds at least `least` of the mask on average. */
function shrunk(mask: ArrayLike<number>, from: Size, to: Size, least: number): Uint8Array {
  const out = new Uint8Array(to.width * to.height), kx = from.width / to.width, ky = from.height / to.height;
  for (let y = 0; y < to.height; y += 1) for (let x = 0; x < to.width; x += 1) {
    const x0 = Math.floor(x * kx), x1 = Math.max(x0 + 1, Math.min(from.width, Math.floor((x + 1) * kx))), y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.min(from.height, Math.floor((y + 1) * ky)));
    let sum = 0;
    for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) sum += mask[v * from.width + u]!;
    if (sum >= least * (x1 - x0) * (y1 - y0)) out[y * to.width + x] = 1;
  }
  return out;
}
const enlarged = ({ bottom, left, right, top }: Box, from: Size, to: Size): Box => { const kx = to.width / from.width, ky = to.height / from.height; return within({ left: left * kx, top: top * ky, right: right * kx, bottom: bottom * ky }, to); };
function boxAround(places: readonly number[], width: number): Box {
  let left = width, top = Infinity, right = 0, bottom = 0;
  for (const p of places) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return { left, top, right, bottom };
}

// ── A logo nobody taught ──

/** `product`: it reaches the product or runs over its edge, so a cut-out keeps it. `frame`: the edge of the photo cuts it. */
export interface Logo { readonly where: 'ground' | 'frame' | 'product'; readonly box: Box }

/** At this size a letter's stroke is two to ten pixels wide whatever the camera; every number down to PLATE_OUT is in its pixels and was read off shop photos. */
const LOGO_EDGE = 1000;
/** The product's soft edge; strokes closer than twice JOIN are one mark; within NEAR lies the contact shadow; within REACHES a mark may go on over the product. */
const HALO = 4, JOIN = 4, NEAR = 24, REACHES = 40;
const WAYS = [[1, 0], [0, 1], [1, 1], [1, -1]] as const, STROKE_REACH = [4, 7] as const;
/** A drawn edge is even on both sides; a shadow goes on changing. */
const EDGE_NEAR = 3, EDGE_FAR = 7, EDGE_EVEN = 0.35;
/** Times the ground's own grain, and the least in levels. */
const GRAIN = 5, FAINTEST = 4;
/** Share of its height that a drawn edge steps within two pixels: a cast shadow, also a tight one, stays below. */
const DRAWN = 0.85;
/** No higher than this it is the edge of a table; more once the grain is smoothed away. */
const LINE = 8, SMOOTH_LINE = 11;
const INK_CONTRAST = 30, INK_FLAT = 10, INK_SAME = 8, AT_OUTLINE = 10;
const PLATE_EVEN = 4, PLATE_LEAST = 0.0012, PLATE_MOST = 0.25, PLATE_STEP = 14, PLATE_EDGED = 0.9, PLATE_OUT = 0.2;

/** How far each pixel stands above, or below, what lies on both of its sides. */
function strokesOf({ data, height, width }: Pixels, skip: Uint8Array | null, only: Uint8Array | null): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let p = 0; p < out.length; p += 1) {
    if (skip?.[p] || (only && !only[p])) continue;
    const x = p % width, y = (p - x) / width;
    let best = 0;
    for (const reach of STROKE_REACH) for (const [dx, dy] of WAYS) {
      const sx = dx * reach, sy = dy * reach, up = Math.abs(sy);
      if (x < sx || x + sx >= width || y < up || y + up >= height) continue;
      const a = p + sy * width + sx, b = p - sy * width - sx;
      if (skip && (skip[a] || skip[b])) continue;
      for (let c = 0; c < 3; c += 1) { const v = data[p * 4 + c]!, one = v - data[a * 4 + c]!, other = v - data[b * 4 + c]!; if (one * other > 0) best = Math.max(best, Math.min(Math.abs(one), Math.abs(other))); }
    }
    out[p] = best;
  }
  return out;
}

/** The grain goes; a stroke of three pixels and every badge stay. */
function smoothed({ data, height, width }: Pixels): Pixels {
  const out = new Uint8ClampedArray(data), row = width * 4;
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) for (let c = 0; c < 3; c += 1) {
    const at = (y * width + x) * 4 + c;
    let sum = 0;
    for (let q = at - row; q <= at + row; q += row) sum += data[q - 4]! + data[q]! + data[q + 4]!;
    out[at] = sum / 9;
  }
  return { width, height, data: out };
}

function edgesOf({ data, height, width }: Pixels, halo: Uint8Array): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let p = 0; p < out.length; p += 1) {
    if (halo[p]) continue;
    const x = p % width, y = (p - x) / width;
    for (const [d, room] of [[1, Math.min(x, width - 1 - x)], [width, Math.min(y, height - 1 - y)]] as const) {
      if (room < EDGE_FAR || halo[p - EDGE_FAR * d] || halo[p + EDGE_FAR * d]) continue;
      for (let c = 0; c < 3; c += 1) {
        const at = (k: number): number => data[(p + k * d) * 4 + c]!, a = at(-EDGE_NEAR), b = at(EDGE_NEAR), step = Math.abs(a - b);
        if (step > out[p]! && Math.max(Math.abs(at(-EDGE_FAR) - a), Math.abs(at(EDGE_FAR) - b)) <= step * EDGE_EVEN) out[p] = step;
      }
    }
  }
  return out;
}

function usualOf(heights: Uint8Array, halo: Uint8Array): number {
  const counts = new Uint32Array(256);
  let all = 0, seen = 0;
  for (let p = 0; p < heights.length; p += 1) if (!halo[p]) { counts[heights[p]!]! += 1; all += 1; }
  for (let v = 0; v < 256; v += 1) { seen += counts[v]!; if (seen * 2 >= all) return v; }
  return 0;
}

function stepNear({ data, height, width }: Pixels, p: number): number {
  const x = p % width, y = (p - x) / width, row = width * 4;
  let step = 0;
  for (let v = Math.max(1, y - 2); v <= Math.min(height - 2, y + 2); v += 1) for (let u = Math.max(1, x - 2); u <= Math.min(width - 2, x + 2); u += 1) for (let c = 0; c < 3; c += 1) {
    const at = (v * width + u) * 4 + c;
    step = Math.max(step, Math.abs(data[at - 4]! - data[at + 4]!), Math.abs(data[at - row]! - data[at + row]!));
  }
  return step;
}

interface Mark { readonly box: Box; readonly count: number; readonly near: number; /** Mean step at its strokes, as a share of their height. */ readonly drawn: number; /** Of its box. */ readonly share: number; readonly places: readonly number[] }
function marksIn(on: Pixels, heights: Uint8Array, least: number, near: Uint8Array, isNearLeftOut: boolean): Mark[] {
  const { height, width } = on, hits = heights.map((v, p) => Number(v > least && !(isNearLeftOut && near[p]))), { labels } = labelComponents(dilate(hits, width, height, JOIN), width, height), all = new Map<number, number[]>();
  for (let p = 0; p < hits.length; p += 1) if (hits[p]) { const own = all.get(labels[p]!); if (own) own.push(p); else all.set(labels[p]!, [p]); }
  return [...all.values()].filter(({ length }) => length >= 100).map((places) => {
    const box = boxAround(places, width), count = places.length;
    let beside = 0, drawn = 0;
    for (const p of places) { beside += near[p]!; drawn += stepNear(on, p) / heights[p]!; }
    return { box, count, near: beside, drawn: drawn / count, share: count / ((box.right - box.left) * (box.bottom - box.top)), places };
  }).sort((one, other) => other.count - one.count);
}

/** The share of 24 directions out of its middle in which it has an edge: a badge is closed, a crease is not. */
function roundness({ box: { bottom, left, right, top }, places }: Mark, near: Uint8Array, { height, width }: Size): number {
  const cx = (left + right - 1) / 2, cy = (top + bottom - 1) / 2, rx = (right - left) / 2, ry = (bottom - top) / 2, met = new Set<number>();
  for (const p of places) { const x = p % width, dx = (x - cx) / rx, dy = ((p - x) / width - cy) / ry; if (Math.hypot(dx, dy) >= 0.6) met.add(Math.floor((Math.atan2(dy, dx) / Math.PI + 1) * 11.9999)); }
  // Where the product's surround hides the edge nothing speaks against a badge; that alone makes none.
  if (met.size >= 12) for (let k = 0; k < 24; k += 1) {
    const turn = ((k + 0.5) / 12 - 1) * Math.PI, x = Math.round(cx + rx * 1.1 * Math.cos(turn)), y = Math.round(cy + ry * 1.1 * Math.sin(turn));
    if (x >= 0 && y >= 0 && x < width && y < height && near[y * width + x]) met.add(k);
  }
  return met.size / 24;
}

/** One flat ink in thin strokes that the outline took in with the product. */
function inkOver(on: Pixels, inside: Uint8Array): Box | null {
  const { data, height, width } = on, heights = strokesOf(on, null, inside), ink: number[] = [], bins = new Map<number, number[]>();
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const p = y * width + x;
    if (heights[p]! < INK_CONTRAST) continue;
    let isFlat = true;
    for (let c = 0; c < 3 && isFlat; c += 1) {
      let low = 255, high = 0;
      for (let v = -width; v <= width; v += width) for (let u = -1; u <= 1; u += 1) { const value = data[(p + v + u) * 4 + c]!; low = Math.min(low, value); high = Math.max(high, value); }
      isFlat = high - low <= INK_FLAT;
    }
    if (!isFlat) continue;
    const key = ((data[p * 4]! >> 3) << 10) | ((data[p * 4 + 1]! >> 3) << 5) | (data[p * 4 + 2]! >> 3), bin = bins.get(key);
    ink.push(p);
    if (bin) bin.push(p); else bins.set(key, [p]);
  }
  let lead: number[] = [];
  for (const bin of bins.values()) if (bin.length > lead.length) lead = bin;
  if (lead.length < 100) return null;
  const tone = [0, 1, 2].map((c) => lead.map((p) => data[p * 4 + c]!).sort((a, b) => a - b)[lead.length >> 1]!), same = ink.filter((p) => tone.every((v, c) => Math.abs(data[p * 4 + c]! - v) <= INK_SAME));
  // Burned-out white is flat by itself, as on a sole or a glaze.
  if (same.length < (Math.min(...tone) >= 235 ? 1500 : 900) || same.length < ink.length / 2) return null;
  // A number on a door lies well inside and is the product's own; a mark drawn over the outline is also at it.
  const deep = erode(inside, width, height, AT_OUTLINE);
  return same.filter((p) => !deep[p]).length >= same.length * 0.15 ? boxAround(same, width) : null;
}

/** From one side of the product to the other, with the outline going straight on beside it: a stripe of the product. */
function isOwnBand(plate: readonly number[], inside: Uint8Array, { height, width }: Size): boolean {
  type Span = readonly [number, number];
  const isSame = (a: Span | null, b: Span | null): boolean => a !== null && b !== null && Math.abs(a[0] - b[0]) <= HALO && Math.abs(a[1] - b[1]) <= HALO;
  return [false, true].some((isDown) => {
    const lines = isDown ? width : height, long = isDown ? height : width, spans = new Map<number, Span>();
    for (const p of plate) { const x = p % width, y = (p - x) / width, line = isDown ? x : y, at = isDown ? y : x, span = spans.get(line); spans.set(line, span ? [Math.min(span[0], at), Math.max(span[1], at)] : [at, at]); }
    const product = (line: number): Span | null => {
      if (line < 0 || line >= lines) return null;
      const has = (at: number): boolean => inside[isDown ? at * width + line : line * width + at] === 1;
      let from = 0, to = long - 1;
      while (from < long && !has(from)) from += 1;
      while (to > from && !has(to)) to -= 1;
      return from < long ? [from, to] : null;
    };
    const across = [...spans].filter(([line, span]) => isSame(span, product(line))).length, first = Math.min(...spans.keys()), last = Math.max(...spans.keys());
    return across >= spans.size * PLATE_EDGED && (isSame(product(first), product(first - AT_OUTLINE)) || isSame(product(last), product(last + AT_OUTLINE)));
  });
}

/** A flat badge without fine strokes over the product's edge. A real surface shades off somewhere. */
function plateOver({ data, height, width }: Pixels, inside: Uint8Array): Box | null {
  const owner = new Int32Array(width * height), product = inside.reduce((sum, one) => sum + one, 0);
  const off = (p: number, q: number): number => Math.max(Math.abs(data[p * 4]! - data[q * 4]!), Math.abs(data[p * 4 + 1]! - data[q * 4 + 1]!), Math.abs(data[p * 4 + 2]! - data[q * 4 + 2]!));
  for (let seed = 0; seed < owner.length; seed += 1) {
    if (!inside[seed] || owner[seed]) continue;
    const plate = [seed], rim: number[] = [], mine = seed + 1;
    owner[seed] = mine;
    for (let n = 0; n < plate.length; n += 1) {
      const p = plate[n]!, x = p % width;
      let isEdge = false;
      for (const q of [x < width - 1 ? p + 1 : -1, x ? p - 1 : -1, p + width, p - width]) {
        if (q < 0 || q >= owner.length || !inside[q] || off(q, seed) > PLATE_EVEN || (owner[q] && owner[q] !== mine)) { isEdge = true; continue; }
        if (!owner[q]) { owner[q] = mine; plate.push(q); }
      }
      if (isEdge) rim.push(p);
    }
    // Burned-out white and drowned black are even by themselves.
    const color = [data[seed * 4]!, data[seed * 4 + 1]!, data[seed * 4 + 2]!];
    if (plate.length < width * height * PLATE_LEAST || plate.length > product * PLATE_MOST || Math.min(...color) >= 240 || Math.max(...color) <= 16) continue;
    let edged = 0, out = 0;
    for (const p of rim) {
      const x = p % width, y = (p - x) / width;
      let step = 0, isOut = false;
      for (let v = Math.max(0, y - 3); v <= Math.min(height - 1, y + 3); v += 1) for (let u = Math.max(0, x - 3); u <= Math.min(width - 1, x + 3); u += 1) { const q = v * width + u; step = Math.max(step, off(q, seed)); if (!inside[q]) isOut = true; }
      if (step >= PLATE_STEP) edged += 1;
      if (isOut) out += 1;
    }
    if (edged >= rim.length * PLATE_EDGED && out >= rim.length * PLATE_OUT && !isOwnBand(plate, inside, { width, height })) return boxAround(plate, width);
  }
  return null;
}

/** `cover`: 0 to 255, what of the photo is product, in the photo's size. Of several marks the one that reaches the product is told, for only that one stays in a cut-out. Print wholly on the product is taken for its own. */
export function logoOn(photo: Pixels, cover: Uint8Array): Logo | null {
  const on = scaled(photo, LOGO_EDGE), { height, width } = on, inside = shrunk(cover, photo, on, 16);
  for (let at = 3; at < on.data.length; at += 4) if (on.data[at]! < 255) return null;
  const halo = dilate(inside, width, height, HALO), near = dilate(inside, width, height, NEAR), reach = dilate(inside, width, height, REACHES), smooth = smoothed(on);
  const told = (where: Logo['where'], box: Box): Logo => ({ where, box: enlarged(box, on, photo) }), isReaching = ({ places }: Mark): boolean => places.some((p) => reach[p] === 1);
  const raw = strokesOf(on, halo, null), grain = usualOf(raw, halo);
  let seen: Logo | null = null;
  // Rough plaster is as strong as pale lettering once the grain is gone, but never as dense.
  for (const [heights, dense, line] of [[raw, 0.08, LINE], [strokesOf(smooth, halo, null), 0.16, SMOOTH_LINE]] as const) {
    const drawn = marksIn(on, heights, Math.max(FAINTEST, GRAIN * usualOf(heights, halo)), near, true).filter(({ box, drawn: sharp, share }) => sharp >= DRAWN && share >= dense && Math.min(box.right - box.left, box.bottom - box.top) > line), over = drawn.find(isReaching);
    if (over) return told('product', over.box);
    if (drawn[0]) seen ??= told('ground', drawn[0].box);
  }
  const close = marksIn(on, raw, Math.max(FAINTEST, GRAIN * grain), near, false).find((one) => one.near >= one.count * 0.3 && one.drawn >= 1.1 && one.share >= 0.2 && one.count >= 300);
  if (close) return told('product', close.box);
  // A strong badge on uneven ground hangs together with the ground's own faint edges, so each round asks for stronger ones.
  const edges = edgesOf(smooth, halo);
  for (let least = Math.max(FAINTEST, 2.5 + 1.5 * grain); least < 128; least *= 2) for (const one of marksIn(on, edges, least, near, true)) {
    const { bottom, left, right, top } = one.box, isAtFrame = left < 12 || top < 12 || right > width - 12 || bottom > height - 12;
    if (Math.min(right - left, bottom - top) < width * 0.03 || one.drawn < 0.9 || one.share < 0.05 || roundness(one, near, on) < (isAtFrame ? 0.6 : 0.8)) continue;
    if (isReaching(one)) return told('product', one.box);
    seen ??= told(isAtFrame ? 'frame' : 'ground', one.box);
  }
  const over = inkOver(on, inside) ?? plateOver(on, inside);
  return over ? told('product', over) : seen;
}

// ── More of what was taken away ──

const LIKE_EDGE = 1400, MOST_TOLD = 6;
/** Off saved live clean-ups: a single object leaves hundreds of stray bits beside it, and what is learned from those fits any grain. So at least so many pieces of so many pixels, none of them more than this share of all. */
const LEAST_PIECES = 3, LEAST_PIXELS = 9, MOST_OF_ALL = 0.5;
/** In Delta E 1976. */
const LEAST_STEP = 2;
/** Eight radii: one piece is less than a twentieth of a tile and does not move its median. */
const TILE_RADII = 8, LEAST_TILE = 12, MOST_TILE = 64;
const Z_PIXEL = 3, Z_PEAK = 4.5, LEAST_SPREAD = 0.6;
/** The cosine alone is mostly lightness: a gray fleck scores 0.9 against brown crumbs, so the color must fit, too. */
const SAME_WAY = 0.75, COLOR_OFF = 0.5;
const SMALLEST = 0.35, LARGEST = 2.5, LONGEST = 4;
/** More than so many times what was taken away is the grain of the ground, and no miss. */
const CLUTTER = 2;
/** Without a mask of what stays, half of what was found lay on the highlights of a kept spoon: so it must lie on the same ground. This number is set, not measured. */
const SAME_GROUND = 12;

type Planes = readonly Float32Array[];
function labOf({ data, height, width }: Pixels): Planes {
  const l = new Float32Array(width * height), a = new Float32Array(l.length), b = new Float32Array(l.length);
  for (let p = 0; p < l.length; p += 1) {
    const red = SRGB8_TO_LINEAR[data[p * 4]!]!, green = SRGB8_TO_LINEAR[data[p * 4 + 1]!]!, blue = SRGB8_TO_LINEAR[data[p * 4 + 2]!]!;
    const x = labCurve((0.4124 * red + 0.3576 * green + 0.1805 * blue) / 0.95047), y = labCurve(0.2126 * red + 0.7152 * green + 0.0722 * blue), z = labCurve((0.0193 * red + 0.1192 * green + 0.9505 * blue) / 1.08883);
    l[p] = 116 * y - 16; a[p] = 500 * (x - y); b[p] = 200 * (y - z);
  }
  return [l, a, b];
}
function middle(of: ArrayLike<number>): number {
  const all = new Float32Array(of).sort(), half = all.length >> 1;
  return all.length % 2 ? all[half]! : (all[half - 1]! + all[half]!) / 2;
}

/** The median of each tile over the pixels that vote, soft between the tiles; null when no tile has enough of them. */
function slowOf(planes: Planes, votes: Uint8Array, { height, width }: Size, tile: number): Planes | null {
  const cols = Math.ceil(width / tile), rows = Math.ceil(height / tile), some = new Float32Array(tile * tile), out: Float32Array[] = [];
  for (const plane of planes) {
    let of: Float32Array = new Float32Array(cols * rows).fill(NaN), known = 0;
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
      const right = Math.min(width, (c + 1) * tile), bottom = Math.min(height, (r + 1) * tile);
      let n = 0;
      for (let y = r * tile; y < bottom; y += 1) for (let x = c * tile; x < right; x += 1) if (votes[y * width + x]) { some[n] = plane[y * width + x]!; n += 1; }
      if (n >= Math.max(8, Math.floor((right - c * tile) * (bottom - r * tile) * 0.15))) { of[r * cols + c] = middle(some.subarray(0, n)); known += 1; }
    }
    if (!known) return null;
    while (known < of.length) {
      const next = of.slice();
      for (let k = 0; k < of.length; k += 1) {
        if (!Number.isNaN(of[k]!)) continue;
        const c = k % cols, r = (k - c) / cols;
        let sum = 0, n = 0;
        for (let v = Math.max(0, r - 1); v <= Math.min(rows - 1, r + 1); v += 1) for (let u = Math.max(0, c - 1); u <= Math.min(cols - 1, c + 1); u += 1) { const value = of[v * cols + u]!; if (!Number.isNaN(value)) { sum += value; n += 1; } }
        if (n) { next[k] = sum / n; known += 1; }
      }
      of = next;
    }
    const full = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      const v = Math.min(rows - 1, Math.max(0, (y + 0.5) / tile - 0.5)), r0 = Math.floor(v), r1 = Math.min(rows - 1, r0 + 1), fy = v - r0;
      for (let x = 0; x < width; x += 1) {
        const u = Math.min(cols - 1, Math.max(0, (x + 0.5) / tile - 0.5)), c0 = Math.floor(u), c1 = Math.min(cols - 1, c0 + 1), fx = u - c0;
        full[y * width + x] = (of[r0 * cols + c0]! * (1 - fx) + of[r0 * cols + c1]! * fx) * (1 - fy) + (of[r1 * cols + c0]! * (1 - fx) + of[r1 * cols + c1]! * fx) * fy;
      }
    }
    out.push(full);
  }
  return out;
}

function placesOf({ box, id }: MaskComponent, labels: Int32Array, width: number): number[] {
  const out: number[] = [];
  for (let y = box.y; y < box.y + box.height; y += 1) for (let x = box.x; x < box.x + box.width; x += 1) if (labels[y * width + x] === id) out.push(y * width + x);
  return out;
}
const radiusOf = (pixels: number): number => Math.sqrt(pixels / Math.PI);

interface Piece { readonly step: readonly number[]; readonly ground: readonly number[]; readonly radius: number }
/** How it stood out from the ground around it, by its stronger half. */
function learned(places: readonly number[], lab: Planes, ground: Planes): Piece | null {
  const off = (p: number, c: number): number => lab[c]![p]! - ground[c]![p]!, much = places.map((p) => Math.hypot(off(p, 0), off(p, 1), off(p, 2))), peak = new Float32Array(much).sort()[Math.floor((much.length - 1) * 0.95)]!;
  if (peak < LEAST_STEP) return null;
  const core = places.filter((_, n) => much[n]! >= peak / 2);
  return { step: [0, 1, 2].map((c) => middle(core.map((p) => off(p, c)))), ground: [0, 1, 2].map((c) => middle(core.map((p) => ground[c]![p]!))), radius: radiusOf(core.length) };
}

/**
 * Where things like those that were taken away still are: the letters of a second stamp, the other crumbs. `changed`: 1 where
 * `after` differs from `before`, in their size; `keep`: 1 where nothing is looked for. The strongest first; empty when what
 * changed is one thing and no set, was only added, or when so much looks like it that it is the ground's own grain.
 */
export function moreLikeRemoved(before: Pixels, after: Pixels, changed: Uint8Array, keep?: Uint8Array): Box[] {
  if (before.width !== after.width || before.height !== after.height) return [];
  const now = scaled(after, LIKE_EDGE), { height, width } = now, gone = shrunk(changed, after, now, 0.5), parts = labelComponents(gone, width, height);
  const all = parts.components.reduce((sum, { pixels }) => sum + pixels, 0), pieces = parts.components.filter(({ pixels }) => pixels >= LEAST_PIXELS), most = pieces.reduce((largest, { pixels }) => Math.max(largest, pixels), 0);
  if (pieces.length < LEAST_PIECES || most > all * MOST_OF_ALL) return [];
  const tile = Math.max(LEAST_TILE, Math.min(MOST_TILE, Math.round(TILE_RADII * radiusOf(most)))), beside = dilate(gone, width, height, 2), stays = keep && dilate(shrunk(keep, after, now, 0.5), width, height, 2), votes = beside.map((is, p) => Number(!is && !stays?.[p]));
  const was = labOf(scaled(before, LIKE_EDGE)), wasGround = slowOf(was, votes, now, tile);
  if (!wasGround) return [];
  const known = pieces.flatMap((one) => learned(placesOf(one, parts.labels, width), was, wasGround) ?? []);
  if (known.length < 2) return [];
  const step = [0, 1, 2].map((c) => middle(known.map((one) => one.step[c]!))) as [number, number, number], long = Math.hypot(...step), [sl, sa, sb] = step;
  if (long < LEAST_STEP) return [];
  const smallest = Math.max(1, SMALLEST * known.reduce((least, { radius }) => Math.min(least, radius), Infinity)), largest = LARGEST * known.reduce((top, { radius }) => Math.max(top, radius), 0);

  const lab = labOf(now), ground = slowOf(lab, votes, now, tile);
  if (!ground) return [];
  const along = new Float32Array(width * height), soft = new Float32Array(along.length);
  for (let p = 0; p < along.length; p += 1) if (votes[p]) along[p] = ((lab[0]![p]! - ground[0]![p]!) * sl + (lab[1]![p]! - ground[1]![p]!) * sa + (lab[2]![p]! - ground[2]![p]!) * sb) / long;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!votes[y * width + x]) continue;
    let sum = 0, n = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) if (votes[v * width + u]) { sum += along[v * width + u]!; n += 1; }
    soft[y * width + x] = sum / n;
  }
  // Grain and weave raise their own threshold.
  const center = slowOf([soft], votes, now, tile)?.[0], spread = center && slowOf([soft.map((value, p) => Math.abs(value - center[p]!))], votes, now, tile)?.[0];
  if (!center || !spread) return [];
  const sure = (p: number): number => (soft[p]! - center[p]!) / Math.max(LEAST_SPREAD, 1.4826 * spread[p]!), found = labelComponents(votes.map((is, p) => Number(is === 1 && soft[p]! >= LEAST_STEP / 2 && sure(p) >= Z_PIXEL)), width, height), like: { readonly box: Box; readonly by: number }[] = [];
  for (const one of found.components) {
    const places = placesOf(one, found.labels, width);
    let peak = 0, peakZ = 0;
    for (const p of places) { peak = Math.max(peak, along[p]!); peakZ = Math.max(peakZ, sure(p)); }
    // From the half that was not smoothed, as the pieces were learned: else a fleck of one pixel counts as nine.
    const core = places.filter((p) => along[p]! >= peak / 2), n = core.length, radius = radiusOf(n);
    if (peakZ < Z_PEAK || radius < smallest || radius > largest) continue;
    let l = 0, a = 0, b = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (const p of core) { const x = p % width, y = (p - x) / width; l += (lab[0]![p]! - ground[0]![p]!) / n; a += (lab[1]![p]! - ground[1]![p]!) / n; b += (lab[2]![p]! - ground[2]![p]!) / n; sx += x / n; sy += y / n; xx += x * x / n; yy += y * y / n; xy += x * y / n; }
    const contrast = Math.hypot(l, a, b), way = (l * sl + a * sa + b * sb) / long, times = way / long;
    if (contrast < LEAST_STEP || way < SAME_WAY * contrast || Math.hypot(a - times * sa, b - times * sb) > Math.max(LEAST_STEP, COLOR_OFF * times * Math.max(Math.hypot(sa, sb), long * 0.4))) continue;
    const cxx = xx - sx * sx + 1 / 12, cyy = yy - sy * sy + 1 / 12, cxy = xy - sx * sy, root = Math.hypot((cxx - cyy) / 2, cxy), mean = (cxx + cyy) / 2;
    if (Math.sqrt((mean + root) / Math.max(1e-6, mean - root)) > LONGEST) continue;
    const at = Math.round(sy) * width + Math.round(sx);
    if (!known.some((piece) => Math.hypot(...piece.ground.map((value, c) => value - ground[c]![at]!)) <= SAME_GROUND)) continue;
    like.push({ box: { left: one.box.x, top: one.box.y, right: one.box.x + one.box.width, bottom: one.box.y + one.box.height }, by: contrast * n });
  }
  return like.length > known.length * CLUTTER ? [] : like.sort((one, other) => other.by - one.by).slice(0, MOST_TOLD).map(({ box }) => enlarged(box, now, after));
}
