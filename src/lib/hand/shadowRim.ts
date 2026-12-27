import { boxBlurPlane } from './shape';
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

type Side = 'top' | 'right' | 'bottom' | 'left';
interface GridPt { readonly x: number; readonly y: number }
interface RimArc { readonly kind: 'rim'; readonly points: GridPt[]; readonly closed: boolean; readonly startSide?: Side; readonly endSide?: Side; rowIndex: number }
interface BorderArc { readonly kind: 'border'; readonly corners: GridPt[] }
interface Boundary { readonly closed: boolean; readonly parts: (RimArc | BorderArc)[] }

const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];

/** The outlines of a mask; photo-border segments are kept apart from interior rims so a shadow running off the photo has no fake border rim. */
function outlinesOf(mask: Uint8Array, w: number, h: number): Boundary[] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1, seen = new Uint8Array((w + 1) * (h + 1) * 4), all: Boundary[] = [];
  // Steps along the cracks between cells: right, down, left, up, with the marked cell on the right hand.
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const open = (x: number, y: number, d: number) => (d === 0 ? on(x, y) && !on(x, y - 1) : d === 1 ? on(x - 1, y) && !on(x, y) : d === 2 ? on(x - 1, y - 1) && !on(x - 1, y) : on(x, y - 1) && !on(x - 1, y - 1));
  const isBorder = (x: number, y: number, d: number) => (d === 0 && y === 0) || (d === 1 && x === w) || (d === 2 && y === h) || (d === 3 && x === 0);
  const isCorner = (x: number, y: number) => (x === 0 || x === w) && (y === 0 || y === h);
  for (let sy = 0; sy < h; sy++) for (let sx = 0; sx < w; sx++) {
    if (!open(sx, sy, 0) || seen[(sy * (w + 1) + sx) * 4]) continue;
    const steps: { x: number; y: number; d: number; nx: number; ny: number; mx: number; my: number; border: boolean }[] = [];
    for (let x = sx, y = sy, d = 0; !seen[(y * (w + 1) + x) * 4 + d];) {
      seen[(y * (w + 1) + x) * 4 + d] = 1;
      const nx = x + DX[d]!, ny = y + DY[d]!;
      steps.push({ x, y, d, nx, ny, mx: x + DX[d]! / 2, my: y + DY[d]! / 2, border: isBorder(x, y, d) });
      x = nx; y = ny;
      d = [(d + 3) % 4, d, (d + 1) % 4, (d + 2) % 4].find((t) => open(x, y, t)) ?? d;
    }
    const anyBorder = steps.some((s) => s.border), anyInner = steps.some((s) => !s.border);
    if (!anyInner) continue;
    if (!anyBorder) {
      if (steps.length >= 12) all.push({ closed: true, parts: [{ kind: 'rim', points: steps.map((s) => ({ x: s.mx, y: s.my })), closed: true, rowIndex: -1 }] });
      continue;
    }
    const first = steps.findIndex((s, i) => !s.border && steps[(i - 1 + steps.length) % steps.length]!.border);
    const ordered = first > 0 ? [...steps.slice(first), ...steps.slice(0, first)] : steps;
    const parts: (RimArc | BorderArc)[] = [];
    let i = 0;
    while (i < ordered.length) {
      const border = ordered[i]!.border;
      let j = i;
      while (j < ordered.length && ordered[j]!.border === border) j++;
      if (!border) {
        const before = ordered[(i - 1 + ordered.length) % ordered.length]!, after = ordered[j % ordered.length]!;
        parts.push({ kind: 'rim', points: ordered.slice(i, j).map((s) => ({ x: s.mx, y: s.my })), closed: false, startSide: SIDES[before.d]!, endSide: SIDES[after.d]!, rowIndex: -1 });
      } else {
        const corners: GridPt[] = [];
        for (let k = i; k < j; k++) {
          const s = ordered[k]!;
          if (k > i && isCorner(s.x, s.y)) corners.push({ x: s.x, y: s.y });
        }
        parts.push({ kind: 'border', corners });
      }
      i = j;
    }
    all.push({ closed: false, parts });
  }
  return all;
}

/** Stations one cell apart with a calm normal that points into the shadow. */
function stationsOf(line: readonly GridPt[], closed: boolean): Spot[] {
  const n = line.length, over = Math.max(2, Math.min(6, Math.round(n / 24)));
  const pick = (pts: readonly GridPt[], i: number): GridPt => {
    if (closed) return pts[((i % n) + n) % n]!;
    if (i < 0) { const a = pts[0]!, b = pts[Math.min(n - 1, -i)]!; return { x: 2 * a.x - b.x, y: 2 * a.y - b.y }; }
    if (i >= n) { const a = pts[n - 1]!, b = pts[Math.max(0, 2 * n - 2 - i)]!; return { x: 2 * a.x - b.x, y: 2 * a.y - b.y }; }
    return pts[i]!;
  };
  const calm = line.map((_, i) => { let x = 0, y = 0; for (let d = -over; d <= over; d++) { const p = pick(line, i + d); x += p.x; y += p.y; } return { x: x / (2 * over + 1), y: y / (2 * over + 1) }; });
  return calm.map((p, i) => { const a = pick(calm, i - over), b = pick(calm, i + over), dx = b.x - a.x, dy = b.y - a.y, long = Math.hypot(dx, dy) || 1; return { x: p.x, y: p.y, nx: -dy / long, ny: dx / long }; });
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
  const { w, h, planes } = light, boundaries = outlinesOf(mask, w, h);
  const arcs: RimArc[] = [];
  for (const b of boundaries) for (const part of b.parts) if (part.kind === 'rim' && part.points.length >= 12) { part.rowIndex = arcs.length; arcs.push(part); }
  if (arcs.length === 0) return null;
  const hasOpen = boundaries.some((b) => !b.closed);
  const half = Math.max(reach + BESIDE, hasOpen ? 38 : 0), k = 2 * half + 1;
  const at = (plane: Float32Array, x: number, y: number) => {
    const fx = Math.min(w - 1, Math.max(0, x - 0.5)), fy = Math.min(h - 1, Math.max(0, y - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
    return (plane[y0 * w + x0]! * (1 - tx) + plane[y0 * w + x1]! * tx) * (1 - ty) + (plane[y1 * w + x0]! * (1 - tx) + plane[y1 * w + x1]! * tx) * ty;
  };
  // Every station's light from `half` cells outside to `half` inside. A sample counts while it is on its own side of the shadow.
  const rows = arcs.map((arc) => {
    const stations = stationsOf(arc.points, arc.closed), n = stations.length, data = new Float32Array(n * k * 3), use = new Uint8Array(n * k);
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
    return { stations, closed: arc.closed, n, data, use, rim: new Float32Array(n), soft: new Float32Array(n) };
  });

  const tall = (s: LightStep) => s[0] * EYE[0] + s[1] * EYE[1] + s[2] * EYE[2];
  /**
   * What all stations together say, each with its rim at `place`: one step for every channel, and one sheet of light over
   * the whole place, with a slope and a bend, which a wall by a window has with or without a shadow. A station whose light
   * does not go along, since a thing's own edge or a pattern lies there, counts less and less. `misfit` is what is left over.
   */
  const told = (starts: readonly number[], place: (row: (typeof rows)[number], i: number) => { rim: number; soft: number }, from?: Told, bare = false): Told | null => {
    const T = 6, guess = from ? Math.max(0.05, tall(from.step)) : 0.7, seen: { n: number; xx: Float64Array; xy: Float64Array; yy: number[] }[] = [], t = new Float64Array(T);
    let sumNx = 0, sumNy = 0;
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
      sumNx += s.nx; sumNy += s.ny;
    });
    if (seen.length < 12) return null;
    const mx = sumNx / seen.length, my = sumNy / seen.length, oneSided = Math.hypot(mx, my);
    let best: Told | null = null;
    for (const start of starts) {
      const fit = from ? from.fit.map((f) => f.slice()) : [0, 1, 2].map(() => new Float64Array([0, 0, 0, 0, 0, start])); let misfit = Infinity;
      for (let round = 0; round < 25; round++) {
        let total = 0, weightSum = 0;
        const trust = seen.map((s) => {
          let left = 0;
          for (let c = 0; c < 3; c++) { let v = s.yy[c]!; const f = fit[c]!; for (let q = 0; q < T; q++) { v -= 2 * f[q]! * s.xy[q * 3 + c]!; for (let r = 0; r < T; r++) v += f[q]! * f[r]! * s.xx[q * T + r]!; } left += Math.max(0, v) / s.n * EYE[c]!; }
          total += Math.log(left + GRAIN_ALL); return 1 / (left + GRAIN_ALL);
        });
        misfit = total / seen.length;
        const m = new Float64Array(T * T), y = new Float64Array(T * 3);
        seen.forEach((s, i) => { const v = trust[i]! / 1000; weightSum += v * s.n; for (let q = 0; q < T * T; q++) m[q]! += v * s.xx[q]!; for (let q = 0; q < T * 3; q++) y[q]! += v * s.xy[q]!; });
        for (let q = 0; q < T - 1; q++) m[q * T + q]! += (q < 2 ? SLOPE : BEND) * seen.length;
        if (hasOpen && oneSided > 0.15) {
          // A one-sided border rim is collinear with a slope or bend across it; curb that direction so the step is not absorbed.
          const ux = mx / oneSided, uy = my / oneSided, pen = 2 * oneSided * oneSided * weightSum;
          m[0 * T + 0]! += pen * ux * ux; m[0 * T + 1]! += pen * ux * uy;
          m[1 * T + 0]! += pen * uy * ux; m[1 * T + 1]! += pen * uy * uy;
          for (let q = 2; q < T - 1; q++) m[q * T + q]! += pen;
        }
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

  const offs = 2 * reach + 1, nSoft = SOFT.length, states = offs * nSoft, bellLen = 4 * half + 1;
  const bare = [new Float64Array(k), new Float64Array(k), new Float64Array(k)];
  const pBare = [new Float64Array(k + 1), new Float64Array(k + 1), new Float64Array(k + 1)];
  const sumB2 = new Float64Array(3), cuts = Int32Array.from(SOFT, (s) => Math.ceil(s * 5.2));
  for (let turn = 0; turn < (known ? 1 : TURNS); turn += 1) {
    const { step, fit }: Told = found, top = [0, 1, 2].map((c) => missing(1, Math.max(0.02, step[c]!)));
    const bells = SOFT.map((soft) => [0, 1, 2].map((c) => {
      const s = Math.max(0.02, step[c]!), g = new Float64Array(bellLen), p = new Float64Array(bellLen + 1), q = new Float64Array(bellLen + 1);
      for (let d = 0; d < bellLen; d += 1) { const v = missing(blurred((d - 2 * half) / soft), s); g[d] = v; p[d + 1] = p[d]! + v; q[d + 1] = q[d]! + v * v; }
      return { g, p, q };
    }));
    for (const row of rows) {
      const { n, data, use, stations } = row, cost = new Float32Array(n * states);
      for (let i = 0; i < n; i += 1) {
        const baseUse = i * k;
        let from = half, to = half;
        while (from > 0 && use[baseUse + from - 1]) from -= 1;
        while (to < k - 1 && use[baseUse + to + 1]) to += 1;
        const count = to - from + 1, s = stations[i]!;
        if (count < 8) { cost.fill(0, i * states, (i + 1) * states); continue; }
        const invCount = 1 / count;
        for (let c = 0; c < 3; c += 1) {
          const f = fit[c]!, b = bare[c]!, pb = pBare[c]!;
          let mean = 0;
          for (let o = from; o <= to; o += 1) {
            const x = (s.x + s.nx * (o - half)) / w * 2 - 1, y = (s.y + s.ny * (o - half)) / h * 2 - 1;
            const v = data[(baseUse + o) * 3 + c]! - (f[0]! * x + f[1]! * y + f[2]! * x * x + f[3]! * x * y + f[4]! * y * y);
            b[o] = v; mean += v;
          }
          mean *= invCount;
          let b2 = 0; pb[from] = 0;
          for (let o = from; o <= to; o += 1) { const v = b[o]! - mean; b[o] = v; b2 += v * v; pb[o + 1] = pb[o]! + v; }
          sumB2[c] = b2;
        }
        const [b0, b1, b2] = bare as [Float64Array, Float64Array, Float64Array];
        for (let off = 0; off < offs; off += 1) {
          const rim = half - reach + off, shift = 2 * half - rim, gFrom = from + shift, gTo1 = to + shift + 1, outOff = (i * offs + off) * nSoft;
          for (let q = 0; q < nSoft; q += 1) {
            const ch = bells[q]!, g0 = ch[0]!.g, g1 = ch[1]!.g, g2 = ch[2]!.g, cut = cuts[q]!;
            const lo = Math.max(from, rim - cut), hi = Math.min(to, rim + cut);
            let c0 = 0, c1 = 0, c2 = 0;
            for (let o = lo; o <= hi; o += 1) { const d = o + shift; c0 += b0[o]! * g0[d]!; c1 += b1[o]! * g1[d]!; c2 += b2[o]! * g2[d]!; }
            if (hi < to) {
              const tFrom = Math.max(from, hi + 1);
              c0 += (pBare[0]![to + 1]! - pBare[0]![tFrom]!) * top[0]!;
              c1 += (pBare[1]![to + 1]! - pBare[1]![tFrom]!) * top[1]!;
              c2 += (pBare[2]![to + 1]! - pBare[2]![tFrom]!) * top[2]!;
            }
            const cross = [c0, c1, c2];
            let left = 0;
            for (let c = 0; c < 3; c += 1) {
              const { p, q: sq } = ch[c]!, sg = p[gTo1]! - p[gFrom]!;
              const v = sumB2[c]! + (sq[gTo1]! - sq[gFrom]!) + 2 * cross[c]! - sg * sg * invCount;
              left += (v > 0 ? v : 0) * invCount * EYE[c]!;
            }
            cost[outOff + q] = Math.log(left + GRAIN);
          }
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
  return { ...rendered(boundaries, rows, half, w, h, room), step: found.step, soft: middleOf(rows.flatMap((r) => [...r.soft])), told: found };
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
function walk(cost: Float32Array, row: { n: number; closed: boolean; rim: Float32Array; soft: Float32Array }, offs: number, first: number): void {
  const { n, closed } = row, m = SOFT.length;
  // Softness first by blocks: it is the light's, and changes slowly; then the place, one cell a station.
  const block = Math.max(6, Math.round(n / 24)), softCost = new Float32Array(n * m);
  const best = new Float32Array(n * m);
  for (let i = 0; i < n; i++) for (let s = 0; s < m; s++) { let least = Infinity; for (let o = 0; o < offs; o++) least = Math.min(least, cost[(i * offs + o) * m + s]!); best[i * m + s] = least; }
  for (let i = 0; i < n; i++) for (let s = 0; s < m; s++) {
    let sum = 0;
    for (let d = -block; d <= block; d++) sum += best[(closed ? (i + d + n) % n : Math.min(n - 1, Math.max(0, i + d))) * m + s]!;
    softCost[i * m + s] = sum / (2 * block + 1);
  }
  const softWay = cheapestWay(softCost, n, m, 1, SOFTER, closed), place = new Float32Array(n * offs);
  for (let i = 0; i < n; i++) for (let o = 0; o < offs; o++) place[i * offs + o] = cost[(i * offs + o) * m + softWay[i]!]!;
  const way = cheapestWay(place, n, offs, 1, ASIDE, closed);
  for (let i = 0; i < n; i++) { row.rim[i] = first + way[i]!; row.soft[i] = SOFT[softWay[i]!]!; }
}

/** The shadow drawn again: its hard outline, blurred at every place as softly as it was found there. */
function rendered(boundaries: readonly Boundary[], rows: readonly { stations: readonly Spot[]; closed: boolean; n: number; rim: Float32Array; soft: Float32Array }[], half: number, gridW: number, gridH: number, most: Room): { readonly shape: Float32Array; readonly room: Room } {
  const moved = rows.map(({ stations, closed, n, rim, soft: wide }) => stations.map((s, i) => {
    let o = 0, v = 0;
    for (let d = -2; d <= 2; d++) {
      const idx = closed ? (i + d + n) % n : Math.min(n - 1, Math.max(0, i + d));
      o += rim[idx]! - half; v += Math.log2(wide[idx]!);
    }
    return { x: s.x + s.nx * o / 5, y: s.y + s.ny * o / 5, soft: 2 ** (v / 5) };
  }));
  const over = (side: keyof Room, past: (p: GridPt) => number) => Math.min(most[side], moved.reduce((far, loop) => loop.reduce((f, p) => Math.max(f, Math.ceil(past(p) + p.soft * 3.2)), far), 0));
  const room = { left: over('left', (p) => -p.x), top: over('top', (p) => -p.y), right: over('right', (p) => p.x - gridW), bottom: over('bottom', (p) => p.y - gridH) };
  const hasOpen = boundaries.some((b) => !b.closed);
  const maxSoft = moved.reduce((m, loop) => loop.reduce((f, p) => Math.max(f, p.soft), m), 0);
  const ext = hasOpen ? Math.min(80, Math.ceil(maxSoft * 3 + 2)) : 0, PAD = 400;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const extend = (p: GridPt, ref: GridPt, side: Side, entering: boolean): GridPt[] => {
    const dx = p.x - ref.x, dy = p.y - ref.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
    let mid: GridPt, far: GridPt;
    if (side === 'top') {
      const x = uy < -0.25 ? clamp(p.x + ((-ext - room.top - p.y) / uy) * ux, -ext - room.left, gridW + room.right + ext) : clamp(p.x, -ext - room.left, gridW + room.right + ext);
      mid = { x, y: -ext - room.top }; far = { x, y: -PAD };
    } else if (side === 'bottom') {
      const x = uy > 0.25 ? clamp(p.x + ((gridH + room.bottom + ext - p.y) / uy) * ux, -ext - room.left, gridW + room.right + ext) : clamp(p.x, -ext - room.left, gridW + room.right + ext);
      mid = { x, y: gridH + room.bottom + ext }; far = { x, y: gridH + PAD };
    } else if (side === 'left') {
      const y = ux < -0.25 ? clamp(p.y + ((-ext - room.left - p.x) / ux) * uy, -ext - room.top, gridH + room.bottom + ext) : clamp(p.y, -ext - room.top, gridH + room.bottom + ext);
      mid = { x: -ext - room.left, y }; far = { x: -PAD, y };
    } else {
      const y = ux > 0.25 ? clamp(p.y + ((gridW + room.right + ext - p.x) / ux) * uy, -ext - room.top, gridH + room.bottom + ext) : clamp(p.y, -ext - room.top, gridH + room.bottom + ext);
      mid = { x: gridW + room.right + ext, y }; far = { x: gridW + PAD, y };
    }
    return entering ? [far, mid] : [mid, far];
  };
  const loops: GridPt[][] = boundaries.map((b) => {
    if (b.closed) {
      const rim = b.parts[0] as RimArc;
      return rim.rowIndex >= 0 ? moved[rim.rowIndex]! : rim.points;
    }
    const poly: GridPt[] = [];
    for (const part of b.parts) {
      if (part.kind === 'rim') {
        const pts = part.rowIndex >= 0 ? moved[part.rowIndex]! : part.points;
        const n = pts.length, step = Math.min(n - 1, 4);
        poly.push(...extend(pts[0]!, pts[step]!, part.startSide!, true), ...pts, ...extend(pts[n - 1]!, pts[n - 1 - step]!, part.endSide!, false));
      } else {
        for (const c of part.corners) poly.push({ x: c.x === 0 ? -PAD : gridW + PAD, y: c.y === 0 ? -PAD : gridH + PAD });
      }
    }
    return poly;
  });
  const ox = room.left + ext, oy = room.top + ext;
  const FINE = 3, w = gridW + room.left + room.right, h = gridH + room.top + room.bottom, pw = w + 2 * ext, ph = h + 2 * ext;
  const hard = new Float32Array(pw * ph), soft = new Float32Array(w * h);
  // Even-odd over all outlines, three lines a cell.
  for (let line = 0; line < ph * FINE; line += 1) {
    const y = (line + 0.5) / FINE, cuts: number[] = [];
    for (const loop of loops) for (let i = 0; i < loop.length; i += 1) {
      const a = loop[i]!, b = loop[(i + 1) % loop.length]!, ay = a.y + oy, by = b.y + oy;
      if ((ay <= y) !== (by <= y)) cuts.push(a.x + ox + (b.x - a.x) * (y - ay) / (by - ay));
    }
    cuts.sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c += 2) for (let x = Math.max(0, Math.floor(cuts[c]!)); x < Math.min(pw, cuts[c + 1]!); x += 1) hard[(line / FINE | 0) * pw + x] += Math.max(0, Math.min(x + 1, cuts[c + 1]!) - Math.max(x, cuts[c]!)) / FINE;
  }
  // 2-pass Danielsson nearest-station propagation (O(w*h) with exact subpixel station distances).
  const stX: number[] = [], stY: number[] = [], stSoft: number[] = [];
  const owner = new Int32Array(w * h).fill(-1), near = new Float32Array(w * h).fill(Infinity);
  const setOwn = (i: number, x: number, y: number, s: number) => {
    if (s < 0) return;
    const d = (x + 0.5 - stX[s]!) ** 2 + (y + 0.5 - stY[s]!) ** 2;
    if (d < near[i]!) { near[i] = d; owner[i] = s; }
  };
  for (const loop of moved) for (const p of loop) {
    const px = p.x + room.left, py = p.y + room.top, id = stSoft.length;
    stX.push(px); stY.push(py); stSoft.push(p.soft);
    const cx = Math.min(w - 1, Math.max(0, px | 0)), cy = Math.min(h - 1, Math.max(0, py | 0));
    setOwn(cy * w + cx, cx, cy, id);
  }
  for (const d of [1, -1]) for (let y = d > 0 ? 0 : h - 1; y >= 0 && y < h; y += d) for (let x = d > 0 ? 0 : w - 1; x >= 0 && x < w; x += d) {
    const i = y * w + x;
    if (x - d >= 0 && x - d < w) setOwn(i, x, y, owner[i - d]!);
    if (y - d >= 0 && y - d < h) for (let dx = -1; dx <= 1; dx += 1) if (x + dx >= 0 && x + dx < w) setOwn(i, x, y, owner[i - d * w + dx]!);
  }
  // Smoothed: a softness that jumps between two stations showed as a box.
  const smoothSoft = gauss(Float32Array.from(owner, (s) => (s >= 0 ? Math.log2(stSoft[s]!) : 0)), w, h, 2);
  for (let i = 0; i < w * h; i += 1) if (owner[i]! >= 0) soft[i] = 2 ** smoothSoft[i]!;
  const stack: Float32Array[] = [], blur = (a: number) => stack[a] ??= gauss(hard, pw, ph, SOFT[a]!);
  const shape = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, pi = (y + ext) * pw + (x + ext), s = soft[i]!;
    if (!s) { shape[i] = hard[pi]!; continue; }
    let a = 0; while (a < SOFT.length - 2 && SOFT[a + 1]! < s) a += 1;
    const t = Math.min(1, Math.max(0, Math.log2(s / SOFT[a]!) / Math.log2(SOFT[a + 1]! / SOFT[a]!)));
    shape[i] = blur(a)[pi]! * (1 - t) + (t > 0 ? blur(a + 1)[pi]! * t : 0);
  }
  return { shape, room };
}

/** A true Gauss blur; beyond the photo's edge the light goes on as it is there. Large sigmas use 3-pass box blur in O(w*h). */
export function gauss(source: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma >= 4) return boxBlurPlane(source, w, h, Math.max(1, Math.round(Math.sqrt(sigma * sigma + 0.25) - 0.5)), 3);
  const r = Math.max(1, Math.ceil(sigma * 3)), bell = Float32Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma))), sum = bell.reduce((a, b) => a + b, 0);
  const turn = (from: Float32Array, length: number, lines: number, step: number, line: number) => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l += 1) for (let i = 0; i < length; i += 1) { let v = 0; for (let d = -r; d <= r; d += 1) v += from[l * line + Math.min(length - 1, Math.max(0, i + d)) * step]! * bell[d + r]!; to[l * line + i * step] = v / sum; }
    return to;
  };
  return turn(turn(source, w, h, 1, w), h, w, w, 1);
}
