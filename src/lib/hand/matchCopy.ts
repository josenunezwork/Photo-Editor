import { spreadKnown } from './matchLight';
import { LINEAR } from './patch';
import type { HandCover } from './shape';
import type { HandPhoto } from './snapPath';

/** How many cells lie across a stroke: light changes slowly, so few are enough. */
const ACROSS = 8;
/** Around the stroke the copy may differ from the place by this much from cell to cell (more on coarse stuff), and by this much in all: past that it is other stuff. */
const UNEVEN = 0.14, MOST_UNEVEN = 0.35, APART = 1.1, OFF_COLOR = 0.22;
/** So many of the cells around the stroke have to agree. */
const AGREE = 0.6;

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/**
 * A copy of the same stuff takes on the light of its new place, as a retoucher would have it: how much brighter each pixel
 * of the copy has to be, measured all around the stroke and carried smoothly over it. What crosses the rim, such as the
 * cable that is being covered, does not count. Null when the copy shows something else than what lies around the place: it
 * stays as it is.
 */
export function lightOfPlace(photo: HandPhoto, { rect, data }: HandCover, dx: number, dy: number, size: number): ((x: number, y: number) => readonly [number, number, number]) | null {
  const cell = Math.max(2, Math.round(size / ACROSS)), w = Math.ceil(rect.w / cell) + 6, h = Math.ceil(rect.h / cell) + 6, x0 = rect.x - 3 * cell, y0 = rect.y - 3 * cell;
  const covered = new Uint8Array(w * h), gain = [0, 1, 2].map(() => new Float32Array(w * h)), known = new Float32Array(w * h), rim: number[] = [];
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) if (data[y * rect.w + x]! > 0) covered[(Math.floor(y / cell) + 3) * w + Math.floor(x / cell) + 3] = 1;
  const nearStroke = (cx: number, cy: number) => {
    for (let y = Math.max(0, cy - 2); y <= Math.min(h - 1, cy + 2); y += 1) for (let x = Math.max(0, cx - 2); x <= Math.min(w - 1, cx + 2); x += 1) if (covered[y * w + x]) return true;
    return false;
  };
  for (let cy = 0; cy < h; cy += 1) for (let cx = 0; cx < w; cx += 1) {
    const at = cy * w + cx, here = [0, 0, 0], there = [0, 0, 0];
    if (covered[at] || !nearStroke(cx, cy)) continue;
    let count = 0;
    for (let y = y0 + cy * cell; y < y0 + (cy + 1) * cell; y += 1) for (let x = x0 + cx * cell; x < x0 + (cx + 1) * cell; x += 1) {
      if (Math.min(x, y, x + dx, y + dy) < 0 || Math.max(x, x + dx) >= photo.width || Math.max(y, y + dy) >= photo.height) continue;
      const p = (y * photo.width + x) * 4, q = ((y + dy) * photo.width + x + dx) * 4;
      if (photo.data[p + 3]! < 255 || photo.data[q + 3]! < 255) continue;
      for (let c = 0; c < 3; c += 1) { here[c]! += LINEAR[photo.data[p + c]!]!; there[c]! += LINEAR[photo.data[q + c]!]!; }
      count += 1;
    }
    if (count * 2 < cell * cell) continue;
    for (let c = 0; c < 3; c += 1) gain[c]![at] = Math.log((here[c]! / count + 0.004) / (there[c]! / count + 0.004));
    rim.push(at);
  }
  if (rim.length < 8) return null;
  // A cell counts when it is like the others near it: along a long stroke the light may change. The grain of wood or cloth
  // makes cells differ too, so the middle of its neighbors stands for each.
  const near = rim.map((at) => { const beside = rim.filter((other) => Math.hypot(other % w - at % w, Math.floor(other / w) - Math.floor(at / w)) <= ACROSS / 2); return gain.map((channel) => middle(beside.map((other) => channel[other]!))); });
  const off = rim.map((at, i) => Math.max(...gain.map((channel, c) => Math.abs(channel[at]! - near[i]![c]!))));
  const uneven = Math.min(MOST_UNEVEN, Math.max(UNEVEN, 3 * middle([...off]))), like = rim.map((_, i) => i).filter((i) => off[i]! <= uneven);
  const all = [0, 1, 2].map((c) => middle(like.map((i) => near[i]![c]!))), light = (all[0]! + all[1]! + all[2]!) / 3;
  if (like.length < AGREE * rim.length || Math.abs(light) > APART || all.some((value) => Math.abs(value - light) > OFF_COLOR)) return null;
  for (const i of like) { known[rim[i]!] = 1; gain.forEach((channel, c) => { channel[rim[i]!] = near[i]![c]!; }); }
  const even = spreadKnown(gain, known, w, h);
  return (x, y) => {
    const u = Math.min(w - 1, Math.max(0, (x + 0.5 - x0) / cell - 0.5)), v = Math.min(h - 1, Math.max(0, (y + 0.5 - y0) / cell - 0.5));
    const u0 = Math.floor(u), v0 = Math.floor(v), u1 = Math.min(w - 1, u0 + 1), v1 = Math.min(h - 1, v0 + 1), s = u - u0, t = v - v0;
    const of = (channel: Float32Array) => Math.exp((channel[v0 * w + u0]! * (1 - s) + channel[v0 * w + u1]! * s) * (1 - t) + (channel[v1 * w + u0]! * (1 - s) + channel[v1 * w + u1]! * s) * t);
    return [of(even[0]!), of(even[1]!), of(even[2]!)];
  };
}
