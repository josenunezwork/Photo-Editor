import { coverAlong, type HandCover } from './shape';
import { bandOf, type HandPhoto, type HandPoint } from './snapPath';

/** So many rows to both sides of one say what runs along beside the line there, and it is asked every so many rows. */
const STRETCH = 60, EVERY = 8;
/** What is off the ground further out by more than the first, for the eye, belongs to the line; by more than the second, it is a thing of its own. */
const TRACE = 0.015, THING = 0.3;
/** What belongs to the line is about as strong all along: in its weakest quarter of rows at least so much as in its strongest. A wave or a leaf is not. */
const EVEN = 0.4;
/** Light that differs by less than this on the two sides changes across the line as a whole, as around a lamp, and is no trace of it. By more, another thing lies there. */
const SLOPE = 0.06;

/**
 * What a cable or wire hides: as wide as it was felt, with its soft rim, and on either side what runs along with it
 * there, the thin shade it throws or a bit of its own edge. A pole it touches or a leaf it crosses is not part of it: a
 * fill that may not see them cannot carry them on.
 */
export function coverOfCable(photo: HandPhoto, line: readonly HandPoint[], wide: number, scale: number): HandCover | null {
  const fine = Math.min(3, Math.max(1, scale)), rim = wide / 2 + 1.25 * fine, start = Math.ceil(rim), room = Math.ceil(Math.max(5 * fine, 1.2 * wide)), gap = Math.ceil(3 * fine), most = start + room;
  const { stations, normals, colors, n, k, middle } = bandOf(photo, line, false, most + gap, Math.max(2, wide / 6)), light = (i: number, o: number) => colors[(i * k + middle + o) * 3]!;
  const grounds = [-1, 1].map((side) => Float32Array.from({ length: n }, (_, i) => { let sum = 0; for (let o = most + 1; o <= most + gap; o += 1) sum += light(i, side * o) / gap; return sum; }));
  const [left, right] = [-1, 1].map((side, index) => {
    const own = grounds[index]!, slope = own.map((v, i) => { const more = grounds[1 - index]![i]! - v; return Math.abs(more) < SLOPE ? more / 2 / most : 0; });
    const found = Array.from({ length: Math.ceil(n / EVERY) }, (_, j) => {
      const from = Math.max(0, j * EVERY - STRETCH), rows = Array.from({ length: Math.min(n, j * EVERY + STRETCH) - from }, (_, i) => from + i);
      for (const sign of [1, -1]) {
        const off = (o: number, part: number) => rows.map((i) => sign * (own[i]! - light(i, side * o)) + Math.min(0, sign * slope[i]! * (most - o))).sort((a, b) => a - b)[Math.floor(rows.length * part)]!;
        const weak = off(start, 0.25);
        if (weak < Math.max(TRACE, EVEN * off(start, 0.75)) || off(start, 0.5) > THING) continue;
        let o = start + 1;
        while (o < most && off(o, 0.25) > TRACE) o += 1;
        // What never ends is the light of the ground itself.
        if (o < start + room * 0.7) return o + 0.5;
      }
      return rim;
    });
    // It goes along with the line: one place where it does not show, or only one where it seems to, does not count.
    const reach = found.map((_, j) => { const near = found.slice(Math.max(0, j - 4), j + 5).sort((a, b) => a - b); return near[near.length >> 1]!; });
    return Float32Array.from({ length: n }, (_, i) => { const at = Math.min(reach.length - 1, i / EVERY), a = Math.floor(at); return reach[a]! + ((reach[a + 1] ?? reach[a]!) - reach[a]!) * (at - a); });
  }) as [Float32Array, Float32Array];
  const size = left.reduce((widest, l, i) => Math.max(widest, l + right[i]!), 0);
  return coverAlong(stations.map((p, i) => { const off = (right[i]! - left[i]!) / 2; return { x: p.x + normals[i]!.x * off, y: p.y + normals[i]!.y * off, press: (left[i]! + right[i]!) / size }; }), size, 1.5 * fine, photo);
}
