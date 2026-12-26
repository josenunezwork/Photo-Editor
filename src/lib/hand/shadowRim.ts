import { cheapestWay } from './snapPath';

/**
 * The rim of a shadow, or of a glare, that was only marked roughly. Across its rim the light changes by the same step on
 * every stuff it falls on, a wall, a cup, the grain of wood; so the step is read across the rim, never from far away.
 * Pure: works on a small grid of log light.
 */

/** Three planes of log2 light, `w` by `h` cells. */
export interface LightGrid { readonly w: number; readonly h: number; readonly planes: readonly Float32Array[] }
export type LightStep = readonly [number, number, number];

/** Cells beyond the four sides of a grid. */
export interface Room { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

export interface ShadowRim {
  /** How much of the light is kept away from each cell: 0 beside the shadow, 1 in its core. It covers the grid and `room` around it. */
  readonly shape: Float32Array;
  readonly room: Room;
  /** Stops that its core lacks in red, green and blue. */
  readonly step: LightStep;
  /** Blur of the rim in cells, the middle of all places. */
  readonly soft: number;
  /** Handed to a second, closer look on a finer grid. */
  readonly told: Told;
}

export interface Told { readonly step: LightStep; /** For every channel: slope across and down, three bends, the step. */ readonly fit: readonly Float64Array[]; readonly misfit: number }

interface Spot { x: number; y: number; nx: number; ny: number }

/** Widths of a soft rim that are tried, in cells: the blur a wide lamp or a cloudy sky gives. */
const SOFT = [0.6, 1, 1.6, 2.5, 4, 6.4, 10, 16, 25] as const;
const EYE = [0.3, 0.5, 0.2] as const;

const middleOf = (list: number[]): number => { const s = Float64Array.from(list).sort(); return s.length ? s[s.length >> 1]! : 0; };
/** The part of a blurred edge's light that is gone `at` widths inside it. */
const blurred = (at: number): number => { const t = 1 / (1 + 0.3275911 * Math.abs(at) / Math.SQRT2), e = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-at * at / 2); return 0.5 + (at < 0 ? -e : e) / 2; };
/** Stops missing where `part` of the light behind a step is gone: light adds up, stops do not. */
export const missing = (part: number, step: number): number => -Math.log2(Math.max(0.02, 1 - part * (1 - 2 ** -step)));

/** The outlines of a mask, each walked once around with the mask on its left. */
function outlinesOf(mask: Uint8Array, w: number, h: number): { x: number; y: number }[][] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1, seen = new Uint8Array((w + 1) * (h + 1) * 4), all: { x: number; y: number }[][] = [];
  // Steps along the cracks between cells: right, down, left, up, with the marked cell on the right hand.
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const open = (x: number, y: number, d: number) => (d === 0 ? on(x, y) && !on(x, y - 1) : d === 1 ? on(x - 1, y) && !on(x, y) : d === 2 ? on(x - 1, y - 1) && !on(x - 1, y) : on(x, y - 1) && !on(x - 1, y - 1));
  for (let sy = 0; sy < h; sy++) for (let sx = 0; sx < w; sx++) {
    if (!open(sx, sy, 0) || seen[(sy * (w + 1) + sx) * 4]) continue;
    const line: { x: number; y: number }[] = [];
    for (let x = sx, y = sy, d = 0; !seen[(y * (w + 1) + x) * 4 + d];) {
      seen[(y * (w + 1) + x) * 4 + d] = 1; line.push({ x: x + DX[d]! / 2, y: y + DY[d]! / 2 }); x += DX[d]!; y += DY[d]!;
      d = [(d + 3) % 4, d, (d + 1) % 4, (d + 2) % 4].find((t) => open(x, y, t)) ?? d;
    }
    if (line.length >= 12) all.push(line);
  }
  return all;
}

/** Stations one cell apart with a calm normal that points into the shadow. */
function stationsOf(line: readonly { x: number; y: number }[]): Spot[] {
  const n = line.length, over = Math.max(2, Math.min(6, Math.round(n / 24)));
  const calm = line.map((_, i) => { let x = 0, y = 0; for (let d = -over; d <= over; d++) { const p = line[(i + d + n) % n]!; x += p.x; y += p.y; } return { x: x / (2 * over + 1), y: y / (2 * over + 1) }; });
  return calm.map((p, i) => { const a = calm[(i - over + n) % n]!, b = calm[(i + over) % n]!, dx = b.x - a.x, dy = b.y - a.y, long = Math.hypot(dx, dy) || 1; return { x: p.x, y: p.y, nx: -dy / long, ny: dx / long }; });
}

const EDGE_OFF = 2;
/** Cells that are read beyond the farthest place where the rim may lie. */
const BESIDE = 12;
/** What is left over never counts as less than this: every photo has some grain. In squared stops, for one station and for all of them together. */
const GRAIN = 0.0002, GRAIN_ALL = 0.0016;
/** What a slope and a bend of the light cost, and a turn of the softness and of the place from one station to the next. */
const SLOPE = 0.01, BEND = 0.3, SOFTER = 3, ASIDE = 4;
/** Turns between the place of the rim and its step. */
const TURNS = 5;
/** A step below `WEAK` stops has to explain the light better than no step does: by `CLEAR` in the log of what is left over. */
const WEAK = 0.35, CLEAR = 0.35;

/**
 * Finds rim, softness and step near the rough `mask`. `reach`: how many cells the true rim may lie off the rough one;
 * `room`: how far beyond the grid a very soft rim may run out, so that it does not end in a straight line.
 * Null where nothing along the outline gets darker inwards by about the same step.
 */
export function shadowRim(light: LightGrid, mask: Uint8Array, reach: number, room: Room, known?: Told): ShadowRim | null {
  const { w, h, planes } = light, lines = outlinesOf(mask, w, h).map(stationsOf);
  if (lines.length === 0) return null;
  const half = reach + BESIDE, k = 2 * half + 1;
  const at = (plane: Float32Array, x: number, y: number) => {
    const fx = Math.min(w - 1.001, Math.max(0, x - 0.5)), fy = Math.min(h - 1.001, Math.max(0, y - 0.5)), x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, i = y0 * w + x0;
    return (plane[i]! * (1 - tx) + plane[i + 1]! * tx) * (1 - ty) + (plane[i + w]! * (1 - tx) + plane[i + w + 1]! * tx) * ty;
  };
  // Every station's light from `half` cells outside to `half` inside. A sample counts while it is on its own side of the shadow.
  const rows = lines.map((stations) => {
    const n = stations.length, data = new Float32Array(n * k * 3), use = new Uint8Array(n * k);
    stations.forEach((s, i) => {
      for (const way of [-1, 1]) for (let d = way < 0 ? 0 : 1; d <= half; d++) {
        const o = half + way * d, x = s.x + s.nx * way * d, y = s.y + s.ny * way * d;
        if (x < 0 || y < 0 || x >= w || y >= h) break;
        // On the other side of a narrow shadow, or of a gap, begins the other rim: only the near half of the way there counts.
        if (d > EDGE_OFF && (mask[(y | 0) * w + (x | 0)] === 1) !== (way > 0)) { for (let back = d - 1; back > d / 2; back--) use[i * k + half + way * back] = 0; break; }
        use[i * k + o] = 1;
        for (let c = 0; c < 3; c++) data[(i * k + o) * 3 + c] = at(planes[c]!, x, y);
      }
    });
    return { stations, n, data, use, rim: new Float32Array(n), soft: new Float32Array(n) };
  });

  const tall = (s: LightStep) => s[0] * EYE[0] + s[1] * EYE[1] + s[2] * EYE[2];
  /**
   * What all stations together say, each with its rim at `place`: one step for every channel, and one sheet of light over
   * the whole place, with a slope and a bend, which a wall by a window has with or without a shadow. A station whose light
   * does not go along, since a thing's own edge or a pattern lies there, counts less and less. `misfit` is what is left over.
   */
  const told = (starts: readonly number[], place: (row: (typeof rows)[number], i: number) => { rim: number; soft: number }, from?: Told, bare = false): Told | null => {
    const T = 6, guess = from ? Math.max(0.05, tall(from.step)) : 0.7, seen: { n: number; xx: Float64Array; xy: Float64Array; yy: number[] }[] = [], t = new Float64Array(T);
    for (const row of rows) row.stations.forEach((s, i) => {
      const { rim, soft } = place(row, i), first = new Float64Array(T), xx = new Float64Array(T * T), xy = new Float64Array(T * 3), y1 = [0, 0, 0], yy = [0, 0, 0]; let n = 0, out = 0, inn = 0;
      for (let o = Math.max(0, Math.ceil(rim - half)); o <= Math.min(k - 1, rim + half); o++) {
        if (!row.use[i * k + o]) continue;
        const u = o - rim, x = (s.x + s.nx * (o - half)) / w * 2 - 1, y = (s.y + s.ny * (o - half)) / h * 2 - 1;
        t[0] = x; t[1] = y; t[2] = x * x; t[3] = x * y; t[4] = y * y; t[5] = bare ? 0 : -missing(blurred(u / soft), guess) / guess;
        n++; if (u < -soft) out++; else if (u > soft) inn++;
        for (let q = 0; q < T; q++) { first[q]! += t[q]!; for (let r = 0; r <= q; r++) xx[q * T + r]! += t[q]! * t[r]!; }
        for (let c = 0; c < 3; c++) { const v = row.data[(i * k + o) * 3 + c]!; y1[c]! += v; yy[c]! += v * v; for (let q = 0; q < T; q++) xy[q * 3 + c]! += v * t[q]!; }
      }
      if (out < 3 || inn < 3) return;
      for (let q = 0; q < T; q++) { for (let r = 0; r <= q; r++) { xx[q * T + r]! -= first[q]! * first[r]! / n; xx[r * T + q] = xx[q * T + r]!; } for (let c = 0; c < 3; c++) xy[q * 3 + c]! -= first[q]! * y1[c]! / n; }
      seen.push({ n, xx, xy, yy: yy.map((v, c) => v - y1[c]! ** 2 / n) });
    });
    if (seen.length < 12) return null;
    let best: Told | null = null;
    for (const start of starts) {
      const fit = from ? from.fit.map((f) => f.slice()) : [0, 1, 2].map(() => new Float64Array([0, 0, 0, 0, 0, start])); let misfit = Infinity;
      for (let round = 0; round < 25; round++) {
        let total = 0;
        const trust = seen.map((s) => {
          let left = 0;
          for (let c = 0; c < 3; c++) { let v = s.yy[c]!; const f = fit[c]!; for (let q = 0; q < T; q++) { v -= 2 * f[q]! * s.xy[q * 3 + c]!; for (let r = 0; r < T; r++) v += f[q]! * f[r]! * s.xx[q * T + r]!; } left += Math.max(0, v) / s.n * EYE[c]!; }
          total += Math.log(left + GRAIN_ALL); return 1 / (left + GRAIN_ALL);
        });
        misfit = total / seen.length;
        const m = new Float64Array(T * T), y = new Float64Array(T * 3);
        seen.forEach((s, i) => { const v = trust[i]! / 1000; for (let q = 0; q < T * T; q++) m[q]! += v * s.xx[q]!; for (let q = 0; q < T * 3; q++) y[q]! += v * s.xy[q]!; });
        for (let q = 0; q < T - 1; q++) m[q * T + q]! += (q < 2 ? SLOPE : BEND) * seen.length;
        if (bare) m[T * T - 1] = 1;
        const next = solved(m, y, T);
        if (!next) break;
        for (let c = 0; c < 3; c++) for (let q = 0; q < T; q++) fit[c]![q] = next[q * 3 + c]!;
      }
      const step: LightStep = [fit[0]![5]!, fit[1]![5]!, fit[2]![5]!];
      if ((bare || tall(step) > 0.05) && (!best || misfit < best.misfit)) best = { step, fit, misfit };
    }
    return best;
  };

  let found = known ?? told([0.2, 0.5, 0.9, 1.4], () => ({ rim: half, soft: Math.max(1, reach / 2) }));
  if (!found) return null;

  const offs = 2 * reach + 1, states = offs * SOFT.length;
  for (let turn = 0; turn < (known ? 1 : TURNS); turn++) {
    const { step, fit }: Told = found, bells = SOFT.map((soft) => [0, 1, 2].map((c) => Float64Array.from({ length: 4 * half + 1 }, (_, d) => missing(blurred((d - 2 * half) / soft), Math.max(0.02, step[c]!)))));
    for (const row of rows) {
      const { n, data, use, stations } = row, cost = new Float32Array(n * states), bare = new Float64Array(k * 3);
      for (let i = 0; i < n; i++) {
        let from = half, to = half; while (from > 0 && use[i * k + from - 1]) from--; while (to < k - 1 && use[i * k + to + 1]) to++;
        const count = to - from + 1, s = stations[i]!;
        if (count < 8) { cost.fill(0, i * states, (i + 1) * states); continue; }
        for (let o = from; o <= to; o++) { const x = (s.x + s.nx * (o - half)) / w * 2 - 1, y = (s.y + s.ny * (o - half)) / h * 2 - 1; for (let c = 0; c < 3; c++) { const f = fit[c]!; bare[o * 3 + c] = data[(i * k + o) * 3 + c]! - (f[0]! * x + f[1]! * y + f[2]! * x * x + f[3]! * x * y + f[4]! * y * y); } }
        for (let off = 0; off < offs; off++) for (let q = 0; q < SOFT.length; q++) {
          const rim = half - reach + off; let left = 0;
          for (let c = 0; c < 3; c++) {
            const bell = bells[q]![c]!; let sum = 0, squares = 0;
            for (let o = from; o <= to; o++) { const v = bare[o * 3 + c]! + bell[o - rim + 2 * half]!; sum += v; squares += v * v; }
            left += Math.max(0, squares - sum * sum / count) / count * EYE[c]!;
          }
          cost[(i * offs + off) * SOFT.length + q] = Math.log(left + GRAIN);
        }
      }
      walk(cost, row, offs, half - reach);
    }
    if (known) break;
    const next = told([0], (row, i) => ({ rim: row.rim[i]!, soft: row.soft[i]! }), found);
    if (!next) return null;
    found = next;
  }
  // A weak step that explains the light hardly better than none is a pattern, not a shadow.
  if (!known && tall(found.step) < WEAK) { const none = told([0], (row, i) => ({ rim: row.rim[i]!, soft: row.soft[i]! }), undefined, true); if (none && none.misfit - found.misfit < CLEAR) return null; }
  return { ...rendered(rows, half, w, h, room), step: found.step, soft: middleOf(rows.flatMap((r) => [...r.soft])), told: found };
}

/** Solves `n` equations for three right sides at once; null where they do not say enough. */
export function solved(m: Float64Array, y: Float64Array, n: number): Float64Array | null {
  for (let r = 0; r < n; r++) {
    let p = r; for (let q = r + 1; q < n; q++) if (Math.abs(m[q * n + r]!) > Math.abs(m[p * n + r]!)) p = q;
    if (!(Math.abs(m[p * n + r]!) > 1e-9)) return null;
    if (p !== r) { for (let c = 0; c < n; c++) [m[r * n + c], m[p * n + c]] = [m[p * n + c]!, m[r * n + c]!]; for (let c = 0; c < 3; c++) [y[r * 3 + c], y[p * 3 + c]] = [y[p * 3 + c]!, y[r * 3 + c]!]; }
    for (let q = 0; q < n; q++) if (q !== r) { const v = m[q * n + r]! / m[r * n + r]!; if (v === 0) continue; for (let c = r; c < n; c++) m[q * n + c]! -= v * m[r * n + c]!; for (let c = 0; c < 3; c++) y[q * 3 + c]! -= v * y[r * 3 + c]!; }
  }
  return y.map((v, i) => v / m[((i / 3) | 0) * (n + 1)]!);
}

/** The cheapest walk along one outline over place and softness together; both change slowly from station to station. */
function walk(cost: Float32Array, row: { n: number; rim: Float32Array; soft: Float32Array }, offs: number, first: number): void {
  const { n } = row, m = SOFT.length;
  // Softness first by blocks: it is the light's, and changes slowly; then the place, one cell a station.
  const block = Math.max(6, Math.round(n / 24)), softCost = new Float32Array(n * m);
  const best = new Float32Array(n * m);
  for (let i = 0; i < n; i++) for (let s = 0; s < m; s++) { let least = Infinity; for (let o = 0; o < offs; o++) least = Math.min(least, cost[(i * offs + o) * m + s]!); best[i * m + s] = least; }
  for (let i = 0; i < n; i++) for (let s = 0; s < m; s++) { let sum = 0; for (let d = -block; d <= block; d++) sum += best[((i + d + n) % n) * m + s]!; softCost[i * m + s] = sum / (2 * block + 1); }
  const softWay = cheapestWay(softCost, n, m, 1, SOFTER, true), place = new Float32Array(n * offs);
  for (let i = 0; i < n; i++) for (let o = 0; o < offs; o++) place[i * offs + o] = cost[(i * offs + o) * m + softWay[i]!]!;
  const way = cheapestWay(place, n, offs, 1, ASIDE, true);
  for (let i = 0; i < n; i++) { row.rim[i] = first + way[i]!; row.soft[i] = SOFT[softWay[i]!]!; }
}

/** The shadow drawn again: its hard outline, blurred at every place as softly as it was found there. */
function rendered(rows: readonly { stations: readonly Spot[]; n: number; rim: Float32Array; soft: Float32Array }[], half: number, gridW: number, gridH: number, most: Room): { readonly shape: Float32Array; readonly room: Room } {
  const loops = rows.map(({ stations, n, rim, soft: wide }) => stations.map((s, i) => {
    let o = 0, v = 0; for (let d = -2; d <= 2; d++) { o += rim[(i + d + n) % n]! - half; v += Math.log2(wide[(i + d + n) % n]!); }
    return { x: s.x + s.nx * o / 5, y: s.y + s.ny * o / 5, soft: 2 ** (v / 5) };
  }));
  const over = (side: keyof Room, past: (p: { x: number; y: number }) => number) => Math.min(most[side], loops.reduce((far, loop) => loop.reduce((f, p) => Math.max(f, Math.ceil(past(p) + p.soft * 3.2)), far), 0));
  const room = { left: over('left', (p) => -p.x), top: over('top', (p) => -p.y), right: over('right', (p) => p.x - gridW), bottom: over('bottom', (p) => p.y - gridH) };
  for (const loop of loops) for (const p of loop) { p.x += room.left; p.y += room.top; }
  const FINE = 3, w = gridW + room.left + room.right, h = gridH + room.top + room.bottom, hard = new Float32Array(w * h), soft = new Float32Array(w * h), near = new Float32Array(w * h).fill(Infinity);
  // Even-odd over all outlines, three lines a cell.
  for (let line = 0; line < h * FINE; line++) {
    const y = (line + 0.5) / FINE, cuts: number[] = [];
    for (const loop of loops) loop.forEach((a, i) => { const b = loop[(i + 1) % loop.length]!; if ((a.y <= y) !== (b.y <= y)) cuts.push(a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)); });
    cuts.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c += 2) for (let x = Math.max(0, Math.floor(cuts[c]!)); x < Math.min(w, cuts[c + 1]!); x++) hard[(line / FINE | 0) * w + x] += Math.max(0, Math.min(x + 1, cuts[c + 1]!) - Math.max(x, cuts[c]!)) / FINE;
  }
  // The softness of the nearest station, for every cell a blur can reach.
  for (const loop of loops) for (const p of loop) {
    const far = Math.ceil(p.soft * 3.2 + 2);
    for (let y = Math.max(0, Math.floor(p.y - far)); y < Math.min(h, p.y + far); y++) for (let x = Math.max(0, Math.floor(p.x - far)); x < Math.min(w, p.x + far); x++) { const d = (x + 0.5 - p.x) ** 2 + (y + 0.5 - p.y) ** 2; if (d < near[y * w + x]!) { near[y * w + x] = d; soft[y * w + x] = p.soft; } }
  }
  const stack: Float32Array[] = [], blur = (a: number) => stack[a] ??= gauss(hard, w, h, SOFT[a]!);
  const shape = hard.map((v, i) => { const s = soft[i]!; if (!s) return v; let a = 0; while (a < SOFT.length - 2 && SOFT[a + 1]! < s) a++; const t = Math.min(1, Math.max(0, Math.log2(s / SOFT[a]!) / Math.log2(SOFT[a + 1]! / SOFT[a]!))); return blur(a)[i]! * (1 - t) + (t > 0 ? blur(a + 1)[i]! * t : 0); });
  return { shape, room };
}

/** A true Gauss blur; beyond the photo's edge the light goes on as it is there. */
export function gauss(source: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3)), bell = Float32Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma))), sum = bell.reduce((a, b) => a + b, 0);
  const turn = (from: Float32Array, length: number, lines: number, step: number, line: number) => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < length; i++) { let v = 0; for (let d = -r; d <= r; d++) v += from[l * line + Math.min(length - 1, Math.max(0, i + d)) * step]! * bell[d + r]!; to[l * line + i * step] = v / sum; }
    return to;
  };
  return turn(turn(source, w, h, 1, w), h, w, w, 1);
}
