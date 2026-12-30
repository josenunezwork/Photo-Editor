/** What of a mask the photo's own colors decide: a color near a spot, an even place up to its edge, the edge next to a rough line, and a rim without its old ground. */
import { apartFrom, HALF, holesFilled, nearestSet, type Nearest, type Size } from './maskPixels';
import type { Box, Picture } from './pictures';

type Cover = Uint8Array;
/** Light counts half: a thing has its shadows. As `toneOf` (tones.ts) has it, in whole numbers. */
const SCALE = 16;
const light = (d: Uint8ClampedArray, at: number): number => (d[at]! * 0.3 + d[at + 1]! * 0.59 + d[at + 2]! * 0.11) * 0.5 * SCALE;
const red = (d: Uint8ClampedArray, at: number): number => (d[at]! - d[at + 1]!) * 0.8 * SCALE;
const blue = (d: Uint8ClampedArray, at: number): number => (d[at + 2]! - d[at + 1]!) * 0.8 * SCALE;

/** The middle one of 25 pixels round a spot, in each channel, as a tone. */
function toneAt({ data, height, width }: Picture, [x, y]: readonly [number, number]): readonly [number, number, number] {
  const all: number[][] = [[], [], []];
  for (let v = y - 2; v <= y + 2; v += 1) for (let u = x - 2; u <= x + 2; u += 1) if (u >= 0 && v >= 0 && u < width && v < height) { const at = (v * width + u) * 4; all[0]!.push(light(data, at)); all[1]!.push(red(data, at)); all[2]!.push(blue(data, at)); }
  const [a, b, c] = all.map((one) => one.sort((p, q) => p - q)[one.length >> 1]!);
  return [a!, b!, c!];
}
/** From `apart` to this many times as far a color is there in part. */
const FADES = 1.5;
export function ofColor(photo: Picture, spot: readonly [number, number], apart: number, where: Box): Cover {
  const { data, height, width } = photo, [a, b, c] = toneAt(photo, spot), out = new Uint8Array(width * height), near = apart * SCALE;
  for (let y = where.top; y < where.bottom; y += 1) for (let x = where.left, at = (y * width + x) * 4; x < where.right; x += 1, at += 4) {
    const u = light(data, at) - a, v = red(data, at) - b, w = blue(data, at) - c, off = Math.sqrt(u * u + v * v + w * w) / near;
    if (off < FADES) out[at >> 2] = off <= 1 ? 255 : (FADES - off) / (FADES - 1) * 255;
  }
  return out;
}
/** Of the tone that is carried along, so much is each new pixel's; and so many times `apart` it may drift from where it began. */
const TAKES = 1 / 8, DRIFTS = 4;
/** Grain leaves holes no larger than this. */
const GRAIN = 64;
export function flooded(photo: Picture, spot: readonly [number, number], apart: number, where: Box): Cover {
  const { data, height, width } = photo, first = toneAt(photo, spot), out = new Uint8Array(width * height), start = spot[1] * width + spot[0], near = (apart * SCALE) ** 2, most = near * DRIFTS * DRIFTS;
  const a = new Int16Array(out.length), b = new Int16Array(out.length), c = new Int16Array(out.length), queue = new Int32Array(out.length);
  let many = 1;
  queue[0] = start;
  a[start] = first[0]; b[start] = first[1]; c[start] = first[2]; out[start] = 255;
  const to = (p: number, q: number): void => {
    if (out[q]) return;
    const at = q * 4, u = light(data, at), v = red(data, at), w = blue(data, at), i = u - a[p]!, j = v - b[p]!, k = w - c[p]!;
    if (i * i + j * j + k * k > near || (u - first[0]) ** 2 + (v - first[1]) ** 2 + (w - first[2]) ** 2 > most) return;
    out[q] = 255; a[q] = a[p]! + Math.round(i * TAKES); b[q] = b[p]! + Math.round(j * TAKES); c[q] = c[p]! + Math.round(k * TAKES); queue[many] = q; many += 1;
  };
  for (let n = 0; n < many; n += 1) { const p = queue[n]!, x = p % width, y = (p - x) / width; if (x > where.left) to(p, p - 1); if (x < where.right - 1) to(p, p + 1); if (y > where.top) to(p, p - width); if (y < where.bottom - 1) to(p, p + width); }
  const all = holesFilled(out, photo, GRAIN);
  // The pixel at an edge is a mixture: about half of it is still of this side.
  for (let n = 0; n < many; n += 1) { const p = queue[n]!, x = p % width; for (const q of [x > where.left ? p - 1 : p, x < where.right - 1 ? p + 1 : p, p >= width ? p - width : p, p < all.length - width ? p + width : p]) if (!all[q]) all[q] = HALF; }
  return all;
}

/** From this difference to what lies across its rim on, a thin strip is a thing: a cord, and no ground that came along. */
const STRIP = 10;
/** The levels at which water rises: a step of color in the photo, of 255. */
const LEVELS = 256;
/**
 * Water rises from what is surely inside and surely outside, and the two meet on the strongest step of color between them. A strip
 * thinner than the way it may go keeps its middle line, or it would be drowned.
 */
export function toEdge(photo: Picture, cover: Cover, size: Size, by: number, from: Box): Cover {
  const { height, width } = size, body = new Uint8Array(cover.length), clear = new Uint8Array(cover.length);
  for (let p = 0; p < cover.length; p += 1) { body[p] = cover[p]! >= HALF ? 1 : 0; clear[p] = 1 - body[p]!; }
  const out = nearestSet(body, size, by, apartFrom(body, size, by)), into = nearestSet(clear, size, by, apartFrom(clear, size, by)), side = new Uint8Array(cover.length), at = (p: number): number => ((Math.floor(p / width) + from.top) * photo.width + p % width + from.left) * 4, { data } = photo;
  /** What lies across the nearest rim, two pixels on, has another color. */
  const isOther = ({ dx, dy, far }: Nearest, p: number): boolean => { const on = 1 + 2 / Math.sqrt(far(p)), x = Math.min(width - 1, Math.max(0, Math.round(p % width + dx[p]! * on))), y = Math.min(height - 1, Math.max(0, Math.round(Math.floor(p / width) + dy[p]! * on))), a = at(p), b = at(y * width + x); return Math.hypot(light(data, a) - light(data, b), red(data, a) - red(data, b), blue(data, a) - blue(data, b)) > STRIP * SCALE; };
  const isRidge = (of: Nearest, p: number): boolean => { const x = p % width, d = of.far(p); return d > 1 && x > 0 && x < width - 1 && p >= width && p < cover.length - width && [p - 1, p + 1, p - width, p + width, p - width - 1, p - width + 1, p + width - 1, p + width + 1].every((q) => of.far(q) <= d) && isOther(of, p); };
  const waits: number[][] = Array.from({ length: LEVELS }, () => []);
  for (let p = 0; p < side.length; p += 1) { const of = body[p] ? into : out; if (of.far(p) > by * by || isRidge(of, p)) side[p] = 2 - body[p]!; }
  const step = (p: number): number => {
    const x = p % width, y = (p - x) / width, l = at(x > 0 ? p - 1 : p), r = at(x < width - 1 ? p + 1 : p), t = at(y > 0 ? p - width : p), b = at(y < height - 1 ? p + width : p);
    return Math.min(LEVELS - 1, Math.round(Math.max(Math.hypot(light(data, l) - light(data, r), red(data, l) - red(data, r), blue(data, l) - blue(data, r)), Math.hypot(light(data, t) - light(data, b), red(data, t) - red(data, b), blue(data, t) - blue(data, b))) / SCALE));
  };
  let level = 0;
  const flow = (p: number, q: number): void => { if (side[q]) return; side[q] = side[p]!; waits[Math.max(level, step(q))]!.push(q); };
  const round = (p: number): void => { const x = p % width; if (x > 0) flow(p, p - 1); if (x < width - 1) flow(p, p + 1); if (p >= width) flow(p, p - width); if (p < side.length - width) flow(p, p + width); };
  // Each open pixel beside a sure one; which are open is settled before the first of them is filled.
  const seeds: number[] = [];
  for (let p = 0; p < side.length; p += 1) if (!side[p]) { const x = p % width; if (x > 0 && side[p - 1]) seeds.push(p - 1); if (x < width - 1 && side[p + 1]) seeds.push(p + 1); if (p >= width && side[p - width]) seeds.push(p - width); if (p < side.length - width && side[p + width]) seeds.push(p + width); }
  seeds.forEach(round);
  for (; level < LEVELS; level += 1) { const here = waits[level]!; for (let n = 0; n < here.length; n += 1) round(here[n]!); }
  return rimByColor(data, side, size, at, cover);
}
/** So far from the line a pixel is sure, and so far those are looked for. */
const SURE = 2, LOOKS = 5;
/** Below this difference of the two sides their colors say nothing. */
const LEAST_APART = 20;
function rimByColor(data: Uint8ClampedArray, side: Uint8Array, { height, width }: Size, at: (p: number) => number, was: Cover): Cover {
  const out = new Uint8Array(side.length), isLine = (p: number, by: number): boolean => { const x = p % width, y = (p - x) / width; for (let v = Math.max(0, y - by); v <= Math.min(height - 1, y + by); v += 1) for (let u = Math.max(0, x - by); u <= Math.min(width - 1, x + by); u += 1) if (side[v * width + u] !== side[p]) return true; return false; };
  const rim = new Uint8Array(side.length), soft: number[] = [];
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    if (side[p] === 1) out[p] = 255;
    if (was[p] !== 0 && was[p] !== 255 && (was[p]! >= HALF) === (side[p] === 1)) soft.push(p);
    if (x < width - 1 && side[p + 1] !== side[p]) { rim[p] = 1; rim[p + 1] = 1; }
    if (y < height - 1 && side[p + width] !== side[p]) { rim[p] = 1; rim[p + width] = 1; }
  }
  /** The line is where it was, a few pixels round this one. */
  const stood = (p: number): boolean => { const x = p % width, y = (p - x) / width; for (let v = Math.max(0, y - SURE); v <= Math.min(height - 1, y + SURE); v += 1) for (let u = Math.max(0, x - SURE); u <= Math.min(width - 1, x + SURE); u += 1) { const q = v * width + u; if ((was[q]! >= HALF) !== (side[q] === 1)) return false; } return true; };
  for (const p of soft) if (!rim[p] && stood(p)) out[p] = was[p]!;
  for (let p = 0; p < side.length; p += 1) {
    if (!rim[p]) continue;
    const x = p % width, y = (p - x) / width, sum = [[0, 0, 0, 0], [0, 0, 0, 0]];
    let own = 0, all = 0, isMoved = false;
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) { const q = v * width + u; if ((was[q]! >= HALF) !== (side[q] === 1)) isMoved = true; }
    // Where the line did not move, its rim was right, and as soft as it was.
    if (!isMoved) { out[p] = was[p]!; continue; }
    for (let v = Math.max(0, y - LOOKS); v <= Math.min(height - 1, y + LOOKS); v += 1) for (let u = Math.max(0, x - LOOKS); u <= Math.min(width - 1, x + LOOKS); u += 1) {
      const q = v * width + u;
      if (Math.abs(u - x) <= 1 && Math.abs(v - y) <= 1) { all += 1; own += side[q] === 1 ? 1 : 0; }
      if (rim[q] || isLine(q, SURE - 1)) continue;
      const into = sum[side[q] === 1 ? 0 : 1]!, from = at(q);
      into[0]! += data[from]!; into[1]! += data[from + 1]!; into[2]! += data[from + 2]!; into[3]! += 1;
    }
    const share = shareOf(data, at(p), sum);
    out[p] = Math.round(255 * (share ?? own / all));
  }
  return out;
}
/** How much of the first color is in a pixel that lies between two; null when they are too alike. */
function shareOf(data: Uint8ClampedArray, at: number, [one, two]: readonly (readonly number[])[]): number | null {
  if (!one![3] || !two![3]) return null;
  let dot = 0, long = 0;
  for (let c = 0; c < 3; c += 1) { const b = two![c]! / two![3], d = one![c]! / one![3] - b; dot += (data[at + c]! - b) * d; long += d * d; }
  return long < LEAST_APART * LEAST_APART ? null : Math.min(1, Math.max(0, dot / long));
}

/** So deep inside the rim nothing of the old ground is left in a color; and past this the nearest such pixel says nothing of this one. */
const DEEP = 2, FAR = 24;
/** The thing by itself, as large as the mask's window: where its rim still holds some of the ground behind it, that is taken out. */
export function withoutGround(photo: Picture, cover: Cover, size: Size, from: Box): Uint8ClampedArray<ArrayBuffer> {
  const { height, width } = size, { data } = photo, out = new Uint8ClampedArray(cover.length * 4), at = (p: number): number => ((Math.floor(p / width) + from.top) * photo.width + p % width + from.left) * 4;
  const soft = new Uint8Array(cover.length), some = new Uint8Array(cover.length);
  for (let p = 0; p < cover.length; p += 1) { soft[p] = cover[p]! < 250 ? 1 : 0; some[p] = cover[p]! > 5 ? 1 : 0; }
  const inside = apartFrom(soft, size, DEEP), outside = apartFrom(some, size, DEEP), toInside = nearestSet(inside, size, FAR, outside), toOutside = nearestSet(outside, size, FAR, inside);
  const mean = (of: Uint8Array, q: number): number[] => { const x = q % width, y = (q - x) / width, sum = [0, 0, 0, 0]; for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) { const r = v * width + u; if (!of[r]) continue; const a = at(r); sum[0]! += data[a]!; sum[1]! += data[a + 1]!; sum[2]! += data[a + 2]!; sum[3]! += 1; } return sum; };
  const step = ({ dx, dy }: Nearest, p: number): number => p + dy[p]! * width + dx[p]!;
  for (let p = 0; p < cover.length; p += 1) {
    if (!cover[p]) continue;
    const x = p % width, a = (((p - x) / width + from.top) * photo.width + x + from.left) * 4, to = p * 4;
    out[to] = data[a]!; out[to + 1] = data[a + 1]!; out[to + 2] = data[a + 2]!; out[to + 3] = cover[p]!;
    if (inside[p] || toOutside.far(p) > FAR * FAR) continue;
    const ground = mean(outside, step(toOutside, p)), isNear = toInside.far(p) <= FAR * FAR, thing = isNear ? mean(inside, step(toInside, p)) : null, share = thing ? shareOf(data, a, [thing, ground]) : cover[p]! / 255;
    if (share === null || share >= 1) continue;
    // With a color to go to, the share of the ground is replaced by it; in a hair or a thread there is none, and the ground is reckoned out.
    for (let c = 0; c < 3; c += 1) { const b = ground[c]! / ground[3]!; out[to + c] = thing ? data[a + c]! + (1 - share) * (thing[c]! / thing[3]! - b) : (data[a + c]! - (1 - share) * b) / Math.max(0.2, share); }
  }
  return out;
}
