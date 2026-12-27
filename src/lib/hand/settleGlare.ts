import { LINEAR } from './patch';
import type { HandPhoto, HandPoint } from './snapPath';

/** Cells along the longer side of the photo; a slope between two of them that is steeper than this is an edge of a thing. */
const CELLS = 130, EDGE = 0.4;
/** What a corner may move from where it was drawn, and the fade from what was asked, before it weighs as much as a clear gain. */
const LOOSE = 0.07, LOOSE_SOFT = 0.5, NOISE = 14;
/** Things in the photo pull at single corners. One that leaves the line between its neighbors by so much more than it was drawn weighs as much as one that moves by `LOOSE`. */
const BEND = 0.07;
/** How much light most often burned in, in stops, how far it may be from that, and between what it is looked for. */
const USUAL = 1.5, LOOSE_STOPS = 0.5, LEAST = 0.5, MOST = 2.4;
/** From this share of white on nothing can be read. */
const WHITE = 0.97;
/** So much calmer the photo has to get for the outline to be moved at all, and so many corners can be moved one by one. */
const CLEAR = 15, CORNERS = 14;

interface Rated { readonly line: readonly HandPoint[]; readonly soft: number; readonly stops: number; readonly gain: number; readonly score: number }

/**
 * Where light that burned in really ends, near an outline that somebody drew. On a scale where nothing gets whiter than
 * white such light adds the same everywhere, so all along its soft rim the photo has one slope too many. As with the shade
 * on a face (`softLight.ts`), the right outline is the one whose removal leaves the photo calmest.
 */
export function settleGlare(photo: HandPhoto, drawn: readonly HandPoint[], fade: number): { readonly path: readonly HandPoint[]; readonly soft: number; readonly stops: number } | null {
  const long = Math.max(photo.width, photo.height), cell = Math.max(1, long / CELLS), w = Math.floor(photo.width / cell), h = Math.floor(photo.height / cell), step = Math.max(1, Math.floor(cell / 4));
  if (w < 20 || h < 20 || drawn.length < 3) return null;
  const planes = [0, 1, 2].map(() => new Float32Array(w * h).fill(NaN));
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = Math.floor(j * cell); y < (j + 1) * cell; y += step) for (let x = Math.floor(i * cell); x < (i + 1) * cell; x += step) { const p = (y * photo.width + x) * 4; for (let c = 0; c < 3; c += 1) sum[c]! += LINEAR[photo.data[p + c]!]!; n += 1; }
    for (let c = 0; c < 3; c += 1) { const v = Math.max(0.003, sum[c]! / n); if (v < WHITE) planes[c]![j * w + i] = Math.log(v / (1 - v)); }
  }
  const share = new Float32Array(w * h), every = Math.max(1, drawn.length / CORNERS), start = Array.from({ length: Math.min(CORNERS, drawn.length) }, (_, i) => drawn[Math.floor(i * every)]!).map((p) => ({ x: p.x / cell - 0.5, y: p.y / cell - 0.5 })), wide = long / cell;
  const near = new Float32Array(w * h), flips = new Uint8Array(w + 1);
  const rate = (line: readonly HandPoint[], soft: number, stops: number): number => {
    const added = stops * Math.LN2;
    // Farther from the rim than half the fade it is all or nothing: distances are needed only along it.
    const half = soft / 2, low = (v: number) => Math.max(0, Math.ceil(v - half)), high = (v: number, most: number) => Math.min(most - 1, Math.floor(v + half));
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const p of line) { left = Math.min(left, p.x); right = Math.max(right, p.x); top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); }
    const x0 = Math.max(0, low(left) - 1), x1 = Math.min(w - 1, high(right, w) + 1), y0 = Math.max(0, low(top) - 1), y1 = Math.min(h - 1, high(bottom, h) + 1);
    if (x0 > x1 || y0 > y1) return 0;
    for (let y = y0; y <= y1; y += 1) near.fill(half * half, y * w + x0, y * w + x1 + 1);
    for (let n = 0, l = line.length - 1; n < line.length; l = n, n += 1) {
      const a = line[l]!, b = line[n]!, ex = b.x - a.x, ey = b.y - a.y, long2 = ex * ex + ey * ey || 1;
      for (let y = low(Math.min(a.y, b.y)); y <= high(Math.max(a.y, b.y), h); y += 1) for (let x = low(Math.min(a.x, b.x)); x <= high(Math.max(a.x, b.x), w); x += 1) {
        const t = Math.min(1, Math.max(0, ((x - a.x) * ex + (y - a.y) * ey) / long2)), d = (x - a.x - ex * t) ** 2 + (y - a.y - ey * t) ** 2;
        if (d < near[y * w + x]!) near[y * w + x] = d;
      }
    }
    for (let y = y0; y <= y1; y += 1) {
      flips.fill(0);
      let inside = 0;
      for (let n = 0, l = line.length - 1; n < line.length; l = n, n += 1) {
        const a = line[l]!, b = line[n]!;
        if (a.y > y === b.y > y) continue;
        const cut = Math.ceil(a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y));
        if (cut > x0) { inside ^= 1; flips[Math.min(w, cut)]! ^= 1; }
      }
      for (let x = x0; x <= x1; x += 1) {
        if (x > x0) inside ^= flips[x]!;
        const t = Math.min(1, Math.max(0, (inside ? 1 : -1) * Math.sqrt(near[y * w + x]!) / soft + 0.5));
        share[y * w + x] = t * t * (3 - 2 * t);
      }
    }
    let gain = 0;
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      const a = y * w + x, v = share[a]!;
      for (const b of [x < x1 ? a + 1 : -1, y < y1 ? a + w : -1]) {
        if (b < 0 || share[b] === v) continue;
        const change = added * (share[b]! - v);
        for (const plane of planes) { const slope = plane[b]! - plane[a]!; if (slope === slope) gain += Math.min(EDGE, Math.abs(slope)) - Math.min(EDGE, Math.abs(slope - change)); }
      }
    }
    return gain;
  };
  const bent = (line: readonly HandPoint[], i: number) => { const l = line[(i || line.length) - 1]!, r = line[(i + 1) % line.length]!, p = line[i]!; return { x: p.x - (l.x + r.x) / 2, y: p.y - (l.y + r.y) / 2 }; };
  const cost = (line: readonly HandPoint[], soft: number, stops: number) => line.reduce((sum, _, i) => { const a = bent(line, i), b = bent(start, i); return sum + ((a.x - b.x) ** 2 + (a.y - b.y) ** 2) / (BEND * wide) ** 2; }, 0) / 2 + line.reduce((sum, p, i) => sum + Math.min(4, ((p.x - start[i]!.x) ** 2 + (p.y - start[i]!.y) ** 2) / (LOOSE * wide) ** 2), 0) / 2 + (Math.log(soft * cell / fade) / LOOSE_SOFT) ** 2 / 2 + ((stops - USUAL) / LOOSE_STOPS) ** 2 / 2;
  const rated = (line: readonly HandPoint[], soft: number, stops: number): Rated => { const gain = rate(line, soft, stops); return { line, soft, stops, gain, score: gain / NOISE - cost(line, soft, stops) }; };
  /** Moves single corners, whole sides and all of it in ever smaller steps, as long as that rates better. */
  const climbed = (first: Rated): Rated => {
    let own = first;
    for (let move = 0.08 * wide; move > 0.006 * wide; move /= 2) for (let round = 0, found = true; found && round < 4; round += 1) {
      found = false;
      const take = (next: Rated) => { if (next.score > own.score) { own = next; found = true; } };
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const moved = (which: (i: number) => boolean) => take(rated(own.line.map((p, i) => (which(i) ? { x: p.x + dx * move, y: p.y + dy * move } : p)), own.soft, own.stops));
        moved(() => true);
        for (let k = 0; k < start.length; k += 1) { moved((i) => i === k); moved((i) => i === k || i === (k + 1) % start.length); }
      }
      for (const by of [1.2, 1 / 1.2]) if (own.soft * by > 2) take(rated(own.line, own.soft * by, own.stops));
      for (const by of [0.15, -0.15]) if (own.stops + by >= LEAST && own.stops + by <= MOST) take(rated(own.line, own.soft, own.stops + by));
    }
    return own;
  };
  // Outlines are drawn too tight or too wide as a whole: from there a step at a time does not always find the way.
  const mx = start.reduce((sum, p) => sum + p.x, 0) / start.length, my = start.reduce((sum, p) => sum + p.y, 0) / start.length;
  const best = [1, 1.2, 0.84].map((by) => climbed(rated(start.map((p) => ({ x: mx + (p.x - mx) * by, y: my + (p.y - my) * by })), fade / cell, USUAL))).reduce((a, b) => (b.score > a.score ? b : a));
  return best.gain < CLEAR ? null : { path: best.line.map((p) => ({ x: (p.x + 0.5) * cell, y: (p.y + 0.5) * cell })), soft: best.soft * cell, stops: best.stops };
}
