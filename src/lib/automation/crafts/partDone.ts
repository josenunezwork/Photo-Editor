/**
 * Two signs that a change went wrong which the colors of the whole picture cannot tell: a place that was left out though it looked
 * like its changed neighbor, and a thing that slid while it was changed. A sign is no verdict: it says where to look.
 */
import { apart, scaled, within } from '@/lib/automation/askChain/picture';
import { places } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export interface PartSign { readonly kind: 'left' | 'moved'; readonly box: Box; /** What was measured, for the one who looks. */ readonly words: string }

/** Every distance below was tuned on pictures of about a megapixel, so both are looked at in that size. */
const EDGE = 1200;
/** So far from a changed pixel its likeness still says something; gaps up to BRIDGE do not lead out of the change; a rim is at most RIM wide, and what lies beside it is looked for up to OUTWARD. */
const REACH = 24, BRIDGE = 28, RIM = 4, OUTWARD = 6;
/** Shares of the long side: smaller is a speck nobody sends back (a guess, not measured); larger does not fit in a close-up. */
const SPECK = 0.006, CLOSE = 0.1;
/** A tracked shift must fit so well, so much better than no shift, and so much better than any other: stripes fit in many places. */
const FITS = 0.78, OVER_STILL = 0.1, OVER_OTHERS = 0.08;
const STEEP = 12, POINTS = 1152;

const held = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));

/** Both pictures opaque and of one size. */
export function partSigns(before: Pixels, after: Pixels): PartSign[] {
  if (before.width !== after.width || before.height !== after.height) return [];
  const was = scaled(before, EDGE), now = scaled(after, EDGE), by = apart(was, now), many = new Uint32Array(256), k = before.width / was.width;
  for (const one of by) many[one]! += 1;
  // Under 6 it is saving, not changing. The limits follow the middle of the rest, so that a faint wish is measured by itself.
  const all = many.subarray(6).reduce((sum, one) => sum + one, 0);
  if (all < 16) return [];
  let middle = 6;
  for (let seen = many[6]!; seen < all / 2; seen += many[middle]!) middle += 1;
  const limit = held(Math.round(middle * 0.35), 8, 24), same = held(Math.round(limit * 0.45), 4, 10), sure = Math.max(limit, Math.round(middle * 0.55)), isNew = by.map((one) => Number(one >= limit));
  const large = ({ bottom, left, right, top }: Box): Box => within({ left: left * k, top: top * k, right: right * k, bottom: bottom * k }, before);
  const { inside, rim } = leftOut(was, now, by, isNew, same, sure);
  return [
    ...inside.slice(0, 2).map((box): PartSign => ({ kind: 'left', box: large(box), words: 'a patch that stayed as it was inside of what was changed, though it had the color of what is around it' })),
    ...rim.slice(0, 1).map((box): PartSign => ({ kind: 'left', box: large(box), words: 'a line along the edge of what was changed that kept its old color' })),
    ...slid(was, now, isNew).map(({ box, dx, dy }): PartSign => {
      const x = Math.round(dx * k), y = Math.round(dy * k), way = [x ? `${Math.abs(x).toString()} to the ${x > 0 ? 'right' : 'left'}` : '', y ? `${Math.abs(y).toString()} ${y > 0 ? 'down' : 'up'}` : ''].filter(Boolean).join(', ');
      return { kind: 'moved', box: large(box), words: `the lines of what was changed no longer lie where they lay: ${way}, in pixels` };
    }),
  ];
}

interface Piece { pixels: number; box: Box; first: number; deep: number; enclosed: number; open: number; strength: number }

/** Each unchanged pixel is compared with the nearest one that surely changed: alike before, unlike now, it was left out. The strongest first. */
function leftOut(was: Pixels, now: Pixels, by: Uint8Array, isNew: Uint8Array, same: number, sure: number): { readonly inside: Box[]; readonly rim: Box[] } {
  const { height, width } = was, count = by.length, long = Math.max(width, height), from = new Int32Array(count).fill(-1), far = new Uint8Array(count), queue = new Int32Array(count);
  let tail = 0;
  for (let p = 0; p < count; p += 1) {
    const x = p % width;
    if (isNew[p] && (by[p]! >= sure || (x > 0 && x < width - 1 && isNew[p - 1] && isNew[p + 1] && isNew[p - width] && isNew[p + width]))) { from[p] = p; queue[tail] = p; tail += 1; }
  }
  for (let head = 0; head < tail; head += 1) {
    const p = queue[head]!, x = p % width;
    if (far[p]! >= REACH) break;
    for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < count && from[q]! < 0) { from[q] = from[p]!; far[q] = far[p]! + 1; queue[tail] = q; tail += 1; }
  }

  const outside = (open: Uint8Array): Uint8Array => { const { components, labels } = labelComponents(open, width, height, 4), out = new Set(components.filter(({ touchesFrame }) => touchesFrame).map(({ id }) => id)); return Uint8Array.from(labels, (id) => Number(out.has(id))); };
  const open = isNew.map((one) => 1 - one), isOut = outside(open);
  const bridge = (start: number, step: number, length: number): void => {
    for (let i = 0, last = -1; i < length; i += 1) if (isNew[start + i * step]) { if (last >= 0 && i - last <= BRIDGE + 1) for (let between = last + 1; between < i; between += 1) open[start + between * step] = 0; last = i; }
  };
  for (let y = 0; y < height; y += 1) bridge(y * width, 1, width);
  for (let x = 0; x < width; x += 1) bridge(x, width, height);
  const isBeyond = outside(open);

  const off = ({ data }: Pixels, p: number, q: number, c: number): number => data[p * 4 + c]! - data[q * 4 + c]!;
  const most = (of: Pixels, p: number, q: number): number => Math.max(Math.abs(off(of, p, q, 0)), Math.abs(off(of, p, q, 1)), Math.abs(off(of, p, q, 2)));
  const light = (p: number, q: number): number => Math.abs(77 * off(was, p, q, 0) + 150 * off(was, p, q, 1) + 29 * off(was, p, q, 2)) / 256;
  const isLeft = (p: number): boolean => {
    const like = from[p]!;
    if (like < 0 || like === p) return false;
    const changed = by[like]!;
    if (by[p]! > Math.max(same, Math.round(changed * 0.42)) || most(now, p, like) < Math.max(14, Math.round(changed * 0.35))) return false;
    const r = off(was, p, like, 0), g = off(was, p, like, 1), b = off(was, p, like, 2);
    // Alike, or the same color in more or less light.
    return (most(was, p, like) <= 52 && Math.abs(r) + Math.abs(g) + Math.abs(b) <= 120) || (Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b)) <= 24 && light(p, like) <= 68);
  };
  /** Whether something else begins just beyond it, and it belongs to the thing and not to that: else a change that ends in the middle of a wall would have a rim. */
  const isRim = (p: number): boolean => {
    if (!isOut[p]) return true;
    const like = from[p]!, x = p % width, y = (p - x) / width, dx = x - like % width, dy = y - Math.floor(like / width), length = Math.hypot(dx, dy);
    for (let s = 1; s <= OUTWARD; s += 1) {
      const u = Math.round(x + dx / length * s), v = Math.round(y + dy / length * s), q = v * width + u;
      if (u < 0 || v < 0 || u >= width || v >= height || isNew[q]) return true;
      if ((most(was, q, like) >= 36 || light(q, like) >= 28) && most(was, p, like) < most(was, p, q)) return true;
    }
    return false;
  };

  const pieces = (is: Uint8Array): { readonly labels: Int32Array; readonly found: Piece[] } => {
    const { components, labels } = labelComponents(is, width, height), found = components.map(({ box: { height: h, width: w, x, y }, pixels }): Piece => ({ pixels, box: { left: x, top: y, right: x + w, bottom: y + h }, first: -1, deep: 0, enclosed: 0, open: 0, strength: 0 }));
    for (let p = 0; p < count; p += 1) {
      if (!labels[p]) continue;
      const one = found[labels[p]! - 1]!, x = p % width;
      if (one.first < 0) one.first = p;
      one.deep = Math.max(one.deep, far[p]!);
      one.strength += most(now, p, from[p]!);
      if (!isOut[p]) one.enclosed += 1;
      if ((x > 0 && isOut[p - 1]) || (x < width - 1 && isOut[p + 1]) || isOut[p - width] || isOut[p + width]) one.open += 1;
    }
    return { labels, found };
  };
  const side = ({ box }: Piece): number => Math.max(box.right - box.left, box.bottom - box.top);
  const boxes = (found: readonly Piece[]): Box[] => [...found].sort((a, b) => b.strength - a.strength).map((one) => {
    if (side(one) <= long * CLOSE) return one.box;
    // The middle of a large one shows nothing: at its upper edge both colors are seen.
    const x = one.first % width, y = Math.floor(one.first / width), room = long * CLOSE / 2;
    return within({ left: x - room, top: y - room, right: x + room, bottom: y + room }, was);
  });

  const inner = pieces(by.map((_, p) => Number(!isNew[p] && !isBeyond[p] && isLeft(p))));
  // What only runs along the outside of the change is no patch.
  const isPatch = inner.found.map((one) => one.pixels >= 6 && side(one) >= long * SPECK && !(one.enclosed === 0 && (one.deep <= 2 || one.open * 3 > one.pixels)) && (one.deep >= 2 || one.enclosed >= 6));
  const outer = pieces(by.map((_, p) => Number(far[p]! <= RIM && !(inner.labels[p] && isPatch[inner.labels[p]! - 1]) && isLeft(p) && isRim(p))));
  return { inside: boxes(inner.found.filter((_, n) => isPatch[n])), rim: boxes(outer.found.filter((one) => one.pixels >= 12 && side(one) >= Math.max(8, long * SPECK))) };
}

/** How steep the light is at each pixel: another color or light makes edges stronger or weaker, but does not move them. */
function steepOf({ data, height, width }: Pixels): Float32Array {
  const light = Float32Array.from({ length: width * height }, (_, p) => data[p * 4]! * 0.2126 + data[p * 4 + 1]! * 0.7152 + data[p * 4 + 2]! * 0.0722), out = new Float32Array(light.length);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const p = y * width + x; out[p] = Math.abs(light[p + 1]! - light[p - 1]!) + Math.abs(light[p + width]! - light[p - width]!); }
  return out;
}

const thinned = (all: readonly number[]): number[] => { const every = Math.max(1, Math.ceil(all.length / POINTS)); return all.filter((_, n) => n % every === 0); };

function slid(was: Pixels, now: Pixels, isNew: Uint8Array): { readonly box: Box; readonly dx: number; readonly dy: number }[] {
  const { height, width } = was, old = steepOf(was), fresh = steepOf(now);
  return places(isNew, width, 3).flatMap((box) => {
    const least = Math.min(box.right - box.left, box.bottom - box.top), steep: number[] = [], flat: number[] = [];
    if (least < 20) return [];
    // Only changed pixels: the still ground around them would always speak for no shift.
    for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) { const p = y * width + x; if (isNew[p]) (old[p]! >= STEEP ? steep : flat).push(p); }
    const some = [...thinned(steep), ...thinned(flat)], n = some.length, xs = some.map((p) => p % width), ys = some.map((p) => Math.floor(p / width)), values = some.map((p) => old[p]!);
    const sum = values.reduce((all, one) => all + one, 0), spread = values.reduce((all, one) => all + one * one, 0) - sum * sum / Math.max(1, n);
    if (n < 24 || spread < n * 36) return [];
    const fits = (dx: number, dy: number): number => {
      let b = 0, bb = 0, ab = 0;
      for (let i = 0; i < n; i += 1) { const x = xs[i]! + dx, y = ys[i]! + dy; if (x < 0 || y < 0 || x >= width || y >= height) continue; const value = fresh[y * width + x]!; b += value; bb += value * value; ab += value * values[i]!; }
      const other = spread * (bb - b * b / n);
      return other > 0 ? (ab - sum * b / n) / Math.sqrt(other) : -1;
    };
    const still = fits(0, 0);
    if (still > 1 - OVER_STILL) return [];
    const reach = held(Math.round(least * 0.12), 8, 48), tried: { readonly dx: number; readonly dy: number; readonly fit: number }[] = [];
    for (let dy = -reach; dy <= reach; dy += 1) for (let dx = -reach; dx <= reach; dx += 1) tried.push({ dx, dy, fit: fits(dx, dy) });
    const best = tried.reduce((most, one) => (one.fit > most.fit ? one : most)), others = tried.reduce((most, one) => (Math.hypot(one.dx - best.dx, one.dy - best.dy) > 4 ? Math.max(most, one.fit) : most), -1);
    if (best.fit < FITS || best.fit - still < OVER_STILL || best.fit - others < OVER_OTHERS || Math.hypot(best.dx, best.dy) <= Math.max(4, least * 0.025)) return [];
    return [{ box, dx: best.dx, dy: best.dy }];
  });
}
