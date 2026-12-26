import type { HandPatch } from './patch';
import { rectAround } from './shape';
import { evenPoints, type HandPhoto, type HandPoint } from './snapPath';

/**
 * Takes a thin line off a photo and carries on across it whatever the line lies on: a lamp's pole, the edge of a leaf, a
 * shoreline. The strip along the line is laid out straight. For every place on one side the DP finds the place on the
 * other side where the same thing comes out again, looking along the direction it runs in, and the pixels between them
 * are mixed from both sides along that direction. What crosses therefore keeps its edge and its slant.
 */

/** How deep each side is compared, and how far a thing may shift along the line while it passes under it. */
const DEEP = 7;
const MOST_SLANT = 2.4;
const SOFT_EDGE = 2;
/** Detail stronger than this many levels is a thing of its own, not grain. */
const GRAIN = 11;

export function bridgeLine(photo: HandPhoto, line: readonly HandPoint[], width: number): HandPatch | null {
  const rows = evenPoints(line, 1, false), n = rows.length, half = width / 2 + SOFT_EDGE;
  if (n < 12) return null;
  const at = (i: number) => rows[Math.min(n - 1, Math.max(0, i))]!;
  const normals = rows.map((_, i) => { const a = at(i - 8), b = at(i + 8), long = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: -(b.y - a.y) / long, y: (b.x - a.x) / long }; });

  // The strip: row r of it lies across the line at place r. Two runs of rows more at each end, for slants.
  const sides = Math.ceil(half * 3 + DEEP + 2), across = sides * 2 + 1, strip = new Float32Array(n * across * 3);
  for (let r = 0; r < n; r += 1) for (let s = -sides; s <= sides; s += 1) {
    const x = Math.min(photo.width - 1, Math.max(0, rows[r]!.x + normals[r]!.x * s - 0.5)), y = Math.min(photo.height - 1, Math.max(0, rows[r]!.y + normals[r]!.y * s - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(photo.width - 1, x0 + 1), y1 = Math.min(photo.height - 1, y0 + 1), tx = x - x0, ty = y - y0;
    const p0 = (y0 * photo.width + x0) * 4, p1 = (y0 * photo.width + x1) * 4, q0 = (y1 * photo.width + x0) * 4, q1 = (y1 * photo.width + x1) * 4, to = (r * across + s + sides) * 3;
    for (let c = 0; c < 3; c += 1) strip[to + c] = (photo.data[p0 + c]! * (1 - tx) + photo.data[p1 + c]! * tx) * (1 - ty) + (photo.data[q0 + c]! * (1 - tx) + photo.data[q1 + c]! * tx) * ty;
  }
  const look = (row: number, side: number, out: Float32Array, to: number) => {
    const r = Math.min(n - 1, Math.max(0, row)), s = Math.min(across - 1, Math.max(0, side + sides)), r0 = Math.floor(r), s0 = Math.floor(s), r1 = Math.min(n - 1, r0 + 1), s1 = Math.min(across - 1, s0 + 1), tr = r - r0, ts = s - s0;
    const a = (r0 * across + s0) * 3, b = (r0 * across + s1) * 3, d = (r1 * across + s0) * 3, e = (r1 * across + s1) * 3;
    for (let c = 0; c < 3; c += 1) out[to + c] = (strip[a + c]! * (1 - ts) + strip[b + c]! * ts) * (1 - tr) + (strip[d + c]! * (1 - ts) + strip[e + c]! * ts) * tr;
  };

  const most = Math.min(48, Math.ceil(MOST_SLANT * half * 2)), places = most * 2 + 1, cost = new Float32Array(n * places), left = new Float32Array(DEEP * 3), right = new Float32Array(DEEP * 3);
  for (let r = 0; r < n; r += 1) for (let k = 0; k < places; k += 1) {
    const shift = k - most, slant = shift / (half * 2);
    let unlike = 0, uneven = 0;
    for (let m = 0; m < DEEP; m += 1) { look(r - slant * (m + 0.5), -(half + m + 0.5), left, m * 3); look(r + shift + slant * (m + 0.5), half + m + 0.5, right, m * 3); }
    for (let c = 0; c < 3; c += 1) {
      let l = 0, h = 0;
      for (let m = 0; m < DEEP; m += 1) { l += left[m * 3 + c]! / DEEP; h += right[m * 3 + c]! / DEEP; }
      for (let m = 0; m < DEEP; m += 1) {
        // What lies right beside the line counts most.
        const near = 1.6 - 1.2 * m / DEEP;
        unlike += near * (left[m * 3 + c]! - right[m * 3 + c]!) ** 2; uneven += near * ((left[m * 3 + c]! - l) ** 2 + (right[m * 3 + c]! - h) ** 2);
      }
    }
    unlike /= DEEP * 3; uneven /= DEEP * 3;
    cost[r * places + k] = unlike / (unlike + 220) + 0.6 * uneven / (uneven + 260) + 0.05 * Math.abs(slant);
  }

  // One way through all rows; places on the other side never swap order.
  const from = new Int8Array(n * places);
  let now = Float64Array.from(cost.subarray(0, places)), next = new Float64Array(places);
  for (let r = 1; r < n; r += 1) {
    for (let k = 0; k < places; k += 1) {
      let best = Infinity, step = 0;
      for (let d = -3; d <= 1; d += 1) {
        const before = k + d;
        if (before < 0 || before >= places) continue;
        const value = now[before]! + (d === 0 ? 0 : 0.09 + 0.05 * Math.abs(d));
        if (value < best) { best = value; step = d; }
      }
      next[k] = best + cost[r * places + k]!; from[r * places + k] = step;
    }
    [now, next] = [next, now];
  }
  let k = 0;
  for (let p = 1; p < places; p += 1) if (now[p]! < now[k]!) k = p;
  const shifts = new Float32Array(n);
  for (let r = n - 1; r >= 0; r -= 1) { shifts[r] = k - most; k += from[r * places + k]!; }

  // Fill the strip along what was found.
  const gap = Math.ceil(half), wide = gap * 2 + 1, filled = new Float32Array(n * wide * 3), a = new Float32Array(3), b = new Float32Array(3), mean = new Float32Array(3), piece = new Float32Array(3);
  const meanAt = (row: number, slant: number, side: number, depth: number, out: Float32Array) => {
    out.fill(0);
    for (let m = -2; m <= 2; m += 1) { const d = Math.max(0.5, depth + m); look(row + (side < 0 ? -1 : 1) * slant * d, side * (half + d), piece, 0); for (let c = 0; c < 3; c += 1) out[c] += piece[c]! / 5; }
  };
  for (let g = 0; g < wide; g += 1) {
    const side = Math.max(-half, Math.min(half, g - gap)), t = (side + half) / (half * 2);
    let s = 0;
    for (let r = 0; r < n; r += 1) {
      while (s < n - 1 && s + 1 + t * shifts[s + 1]! <= r) s += 1;
      const here = s + t * shifts[s]!, after = s < n - 1 ? s + 1 + t * shifts[s + 1]! : here + 1, u = Math.min(1, Math.max(0, (r - here) / Math.max(1e-3, after - here)));
      const row = s + (after - here > 1.5 ? 0 : u), shift = shifts[s]!, slant = shift / (half * 2), l = row, o = row + shift, dl = side + half, dr = half - side;
      meanAt(l, slant, -1, 1.5, a); meanAt(o, slant, 1, 1.5, b);
      for (let c = 0; c < 3; c += 1) filled[(r * wide + g) * 3 + c] = a[c]! * (1 - t) + b[c]! * t;
      look(l - slant * dl, -(half + dl), a, 0); meanAt(l, slant, -1, dl, mean);
      for (let c = 0; c < 3; c += 1) filled[(r * wide + g) * 3 + c] += Math.sqrt(1 - t) * Math.max(-GRAIN, Math.min(GRAIN, a[c]! - mean[c]!));
      look(o + slant * dr, half + dr, b, 0); meanAt(o, slant, 1, dr, mean);
      for (let c = 0; c < 3; c += 1) filled[(r * wide + g) * 3 + c] += Math.sqrt(t) * Math.max(-GRAIN, Math.min(GRAIN, b[c]! - mean[c]!));
    }
  }

  // Back onto the photo, each pixel from the place of the line nearest to it.
  const rect = rectAround(rows, half + 2, photo);
  if (!rect) return null;
  const nearest = new Float32Array(rect.w * rect.h).fill(Infinity), row = new Float32Array(rect.w * rect.h), side = new Float32Array(rect.w * rect.h), reach = Math.ceil(half + 1);
  for (let r = 0; r < n; r += 1) {
    const cx = rows[r]!.x, cy = rows[r]!.y, normal = normals[r]!;
    for (let y = Math.max(rect.y, Math.floor(cy - reach)); y < Math.min(rect.y + rect.h, cy + reach + 1); y += 1) for (let x = Math.max(rect.x, Math.floor(cx - reach)); x < Math.min(rect.x + rect.w, cx + reach + 1); x += 1) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = dx * dx + dy * dy, i = (y - rect.y) * rect.w + x - rect.x;
      if (d < nearest[i]!) { nearest[i] = d; side[i] = dx * normal.x + dy * normal.y; row[i] = r + dx * normal.y - dy * normal.x; }
    }
  }
  const data = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let i = 0; i < nearest.length; i += 1) {
    const share = Math.min(1, half + 0.5 - Math.sqrt(nearest[i]!));
    if (!(share > 0)) continue;
    const r = Math.min(n - 1, Math.max(0, row[i]!)), g = Math.min(wide - 1, Math.max(0, side[i]! + gap)), r0 = Math.floor(r), g0 = Math.floor(g), r1 = Math.min(n - 1, r0 + 1), g1 = Math.min(wide - 1, g0 + 1), tr = r - r0, tg = g - g0;
    const p0 = (r0 * wide + g0) * 3, p1 = (r0 * wide + g1) * 3, q0 = (r1 * wide + g0) * 3, q1 = (r1 * wide + g1) * 3;
    for (let c = 0; c < 3; c += 1) data[i * 4 + c] = Math.round((filled[p0 + c]! * (1 - tg) + filled[p1 + c]! * tg) * (1 - tr) + (filled[q0 + c]! * (1 - tg) + filled[q1 + c]! * tg) * tr);
    data[i * 4 + 3] = Math.round(share * 255);
  }
  return { rect, data };
}
