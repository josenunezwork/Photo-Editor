import type { OfferedPlace } from './placesStain';
import type { HandPhoto, HandPoint } from './snapPath';

/** Directions looked along, half the length one look takes in, and how far off its two sides lie, in pixels of a picture 1000 long. */
const WAYS = 24, HALF = 14, SIDE = 3;
/** Contrast from which a look along a line starts one, the share of it that carries on, and what one place counts at most, so that a knot is no line. */
const START = 0.028, ON = 0.4, MOST = 0.16;
/** A step, how far a line may be hidden, and the shortest one that counts, in the same pixels. */
const STEP = 5, HIDDEN = 45, SHORT = 110;
/** A line fainter than this counts for less. */
const FAINT = 0.05;

/**
 * Long, smooth, thin lines however faint: a scratch across a shoe is hardly there at any single place, but it is there on
 * and on in the same direction, while a seam, a lace or a leaf turns or ends. Followed from the clearest place both ways.
 */
export function findScratches(photo: HandPhoto): OfferedPlace[] {
  const { width: w, height: h, data } = photo, n = w * h, light = new Float32Array(n), found: OfferedPlace[] = [];
  for (let i = 0; i < n; i += 1) light[i] = (0.3 * data[i * 4]! + 0.55 * data[i * 4 + 1]! + 0.15 * data[i * 4 + 2]!) / 255;
  const dirs = Array.from({ length: WAYS }, (_, k) => ({ x: Math.cos(k / WAYS * Math.PI), y: Math.sin(k / WAYS * Math.PI) }));
  const at = (x: number, y: number) => { const u = Math.min(w - 1.001, Math.max(0, x)), v = Math.min(h - 1.001, Math.max(0, y)), i = u | 0, j = v | 0, s = u - i, t = v - j, p = j * w + i; return (light[p]! * (1 - s) + light[p + 1]! * s) * (1 - t) + (light[p + w]! * (1 - s) + light[p + w + 1]! * s) * t; };
  /** How plainly a line of this `sign` (lighter 1, darker -1) runs through a place in a direction: the weaker of its two sides counts, and most of its length has to be there. */
  const look = (x: number, y: number, dx: number, dy: number, sign: number): number => {
    let sum = 0, there = 0, all = 0;
    for (let s = -HALF; s <= HALF; s += 2) {
      const px = x + dx * s, py = y + dy * s;
      if (px < 1 || py < 1 || px > w - 2 || py > h - 2) continue;
      const m = at(px, py), v = Math.min(sign * (m - at(px - dy * SIDE, py + dx * SIDE)), sign * (m - at(px + dy * SIDE, py - dx * SIDE)));
      all += 1; sum += Math.min(MOST, Math.max(-MOST, v)); if (v > 0.012) there += 1;
    }
    return all > HALF / 2 && there > 0.6 * all ? sum / all : 0;
  };
  const seeds: { x: number; y: number; way: number; sign: number; v: number }[] = [], taken = new Uint8Array(n);
  for (let y = 4; y < h - 4; y += 2) for (let x = 4; x < w - 4; x += 1) {
    const p = y * w + x, m = light[p]!;
    for (const sign of [1, -1]) {
      // Of the four pairs of sides at least one has to differ, or no direction will.
      const pair = (o: number) => Math.min(sign * (m - light[p - o]!), sign * (m - light[p + o]!));
      if (Math.max(pair(3), pair(3 * w), pair(2 * w + 2), pair(2 * w - 2)) < START) continue;
      let best = 0, way = 0;
      for (let k = 0; k < WAYS; k += 2) { const v = look(x, y, dirs[k]!.x, dirs[k]!.y, sign); if (v > best) { best = v; way = k; } }
      if (best > START) seeds.push({ x, y, way, sign, v: best });
    }
  }
  seeds.sort((a, b) => b.v - a.v);
  for (const seed of seeds) {
    if (taken[seed.y * w + seed.x]) continue;
    const least = Math.max(0.012, ON * seed.v), sides = [1, -1].map((ahead) => {
      const line: HandPoint[] = [];
      let x = seed.x, y = seed.y, dx = dirs[seed.way]!.x * ahead, dy = dirs[seed.way]!.y * ahead, hidden = 0, sum = 0;
      for (;;) {
        let best = 0, next = { x, y, dx, dy };
        const reach = STEP + hidden, spread = hidden ? 2 : 1;
        for (let turn = -3; turn <= 3; turn += 1) for (let off = -spread; off <= spread; off += 1) {
          const a = turn * 0.05, ux = dx * Math.cos(a) - dy * Math.sin(a), uy = dx * Math.sin(a) + dy * Math.cos(a), nx = x + ux * reach - uy * off * 0.7, ny = y + uy * reach + ux * off * 0.7;
          if (nx < 1 || ny < 1 || nx > w - 2 || ny > h - 2) continue;
          const v = look(nx, ny, ux, uy, seed.sign) * (1 - 0.03 * Math.abs(turn));
          if (v > best) { best = v; next = { x: nx, y: ny, dx: ux, dy: uy }; }
        }
        if (best < least) { hidden += STEP; if (hidden > HIDDEN) break; continue; }
        // The direction follows slowly, so that one busy place does not lead it away.
        const mx = 0.6 * dx + 0.4 * next.dx, my = 0.6 * dy + 0.4 * next.dy, long = Math.hypot(mx, my);
        ({ x, y } = next); dx = mx / long; dy = my / long; hidden = 0; sum += best; line.push({ x: x + 0.5, y: y + 0.5 });
      }
      return { line, sum };
    }), line = [...sides[1]!.line.reverse(), { x: seed.x + 0.5, y: seed.y + 0.5 }, ...sides[0]!.line];
    let long = 0;
    line.forEach((p, i) => {
      const q = line[Math.max(0, i - 1)]!, l = Math.hypot(p.x - q.x, p.y - q.y); long += l;
      for (let s = 0; s <= l; s += 2) { const cx = Math.round(q.x + (p.x - q.x) * s / (l || 1)), cy = Math.round(q.y + (p.y - q.y) * s / (l || 1)); for (let j = -4; j <= 4; j += 1) for (let i2 = -4; i2 <= 4; i2 += 1) if (cx + i2 >= 0 && cy + j >= 0 && cx + i2 < w && cy + j < h) taken[(cy + j) * w + cx + i2] = 1; }
    });
    if (long < SHORT || line.length < 0.5 * long / STEP) continue;
    const strong = (sides[0]!.sum + sides[1]!.sum) / line.length;
    found.push({ outline: line, soft: 0, score: long / Math.max(w, h) * Math.min(1, strong / FAINT) * (1 + strong / MOST) });
  }
  return found;
}
