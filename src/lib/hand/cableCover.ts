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

/** Endpoints where center-to-side contrast collapses below this share of the line's middle have entered wider hardware. */
const END_DROP = 0.35, END_MIN_CONTRAST = 0.05;

/**
 * What a cable or wire hides: as wide as it was felt, with its soft rim, and on either side what runs along with it
 * there, the thin shade it throws or a bit of its own edge. A pole it touches or a leaf it crosses is not part of it: a
 * fill that may not see them cannot carry them on.
 */
export const coverOfCable = (photo: HandPhoto, line: readonly HandPoint[], wide: number, scale: number): HandCover | null => coversOfCable(photo, line, wide, scale)?.(() => 0) ?? null;

/** The same cover, and wider ones: at each point of the line by `more` pixels on both sides. */
export function coversOfCable(photo: HandPhoto, line: readonly HandPoint[], wide: number, scale: number): ((more: (at: HandPoint) => number) => HandCover | null) | null {
  const fine = Math.min(3, Math.max(1, scale)), rim = wide / 2 + 1.25 * fine, start = Math.ceil(rim), room = Math.ceil(Math.max(5 * fine, 1.2 * wide)), gap = Math.ceil(3 * fine), most = start + room;
  const every = Math.max(2, wide / 6), { stations, normals, colors, n, k, middle } = bandOf(photo, line, false, most + gap, every);
  const light = (i: number, o: number) => colors[(i * k + middle + o) * 3]!;
  const grounds = [-1, 1].map((side) => Float32Array.from({ length: n }, (_, i) => { let sum = 0; for (let o = most + 1; o <= most + gap; o += 1) sum += light(i, side * o) / gap; return sum; }));
  const scratch = new Float32Array(2 * STRETCH), nearBuf = new Float32Array(9), blocks = Math.ceil(n / EVERY);
  const [left, right] = [-1, 1].map((side, index) => {
    const own = grounds[index]!, slope = own.map((v, i) => { const more = grounds[1 - index]![i]! - v; return Math.abs(more) < SLOPE ? more / 2 / most : 0; });
    const found = Float32Array.from({ length: blocks }, (_, j) => {
      const from = Math.max(0, j * EVERY - STRETCH), to = Math.min(n, j * EVERY + STRETCH), len = to - from, view = scratch.subarray(0, len);
      const sortAt = (sign: number, o: number) => {
        for (let i = from; i < to; i += 1) view[i - from] = sign * (own[i]! - light(i, side * o)) + Math.min(0, sign * slope[i]! * (most - o));
        view.sort();
      };
      for (const sign of [1, -1]) {
        sortAt(sign, start);
        if (view[(len * 0.25) | 0]! < Math.max(TRACE, EVEN * view[(len * 0.75) | 0]!) || view[(len * 0.5) | 0]! > THING) continue;
        let o = start + 1;
        while (o < most) { sortAt(sign, o); if (!(view[(len * 0.25) | 0]! > TRACE)) break; o += 1; }
        // What never ends is the light of the ground itself.
        if (o < start + room * 0.7) return o + 0.5;
      }
      return rim;
    });
    // It goes along with the line: one place where it does not show, or only one where it seems to, does not count.
    const reach = Float32Array.from({ length: blocks }, (_, j) => {
      const lo = Math.max(0, j - 4), len = Math.min(blocks, j + 5) - lo, view = nearBuf.subarray(0, len);
      view.set(found.subarray(lo, lo + len));
      return view.sort()[len >> 1]!;
    });
    return Float32Array.from({ length: n }, (_, i) => { const at = Math.min(blocks - 1, i / EVERY), a = at | 0; return reach[a]! + ((reach[a + 1] ?? reach[a]!) - reach[a]!) * (at - a); });
  }) as [Float32Array, Float32Array];
  // Trim path endpoints that overshot into wider hardware (lamp base, socket cap) where line-vs-sides contrast disappears.
  let s0 = 0, s1 = n;
  if (n >= 12) {
    const gOff = Math.min(most, Math.ceil(wide * 0.65 + 2.5 * fine));
    const sideContrast = (i: number) => {
      const m = (i * k + middle) * 3, l = (i * k + middle - gOff) * 3, r = (i * k + middle + gOff) * 3;
      const dl = Math.hypot(colors[m]! - colors[l]!, colors[m + 1]! - colors[l + 1]!, colors[m + 2]! - colors[l + 2]!);
      const dr = Math.hypot(colors[m]! - colors[r]!, colors[m + 1]! - colors[r + 1]!, colors[m + 2]! - colors[r + 2]!);
      return Math.min(dl, dr);
    };
    const mid = Array.from({ length: Math.max(1, Math.ceil(n * 0.6)) }, (_, j) => sideContrast(Math.floor(n * 0.2) + j)).sort((a, b) => a - b);
    const medContrast = mid[mid.length >> 1] ?? 0;
    if (medContrast >= END_MIN_CONTRAST) {
      const floor = Math.max(0.025, medContrast * END_DROP), maxTrim = Math.min(Math.floor(n * 0.18), Math.ceil(16 * fine / every));
      const back = Math.ceil((rim * 0.55) / every);
      while (s0 < maxTrim && sideContrast(s0) < floor) s0 += 1;
      if (s0 > 0) s0 = Math.min(Math.floor(n * 0.25), s0 + back);
      while (n - s1 < maxTrim && sideContrast(s1 - 1) < floor) s1 -= 1;
      if (s1 < n) s1 = Math.max(Math.ceil(n * 0.75), s1 - back);
    }
  }
  const kept = stations.slice(s0, s1), keptN = normals.slice(s0, s1), keptL = left.subarray(s0, s1), keptR = right.subarray(s0, s1);
  if (kept.length < 2) return null;
  return (more) => {
    const own = kept.map((p, i) => keptL[i]! + keptR[i]! + 2 * more(p)), size = own.reduce((widest, v) => Math.max(widest, v), 0);
    return coverAlong(kept.map((p, i) => { const off = (keptR[i]! - keptL[i]!) / 2; return { x: p.x + keptN[i]!.x * off, y: p.y + keptN[i]!.y * off, press: own[i]! / size }; }), size, 1.5 * fine, photo);
  };
}
