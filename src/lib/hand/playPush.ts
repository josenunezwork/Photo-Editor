import type { HandStroke } from './contract';
import { feelFor, LEAST_SURE } from './feel';
import { LINEAR, toByteFast, type HandPatch } from './patch';
import { rounded, type HandAnswer, type HandTask } from './play';
import { grown, nearestOn, rectAround, type HandRect } from './shape';
import { evenPoints, type HandPhoto, type HandPoint } from './snapPath';
import { straightLines, type StraightLine } from './straightLines';
import { OUTSIDE } from './strokeCover';

/**
 * Moves an edge to where it belongs, and the photo around it along: fully at the edge, less and less away from it,
 * nothing at `size`. Straight lines beside it stay straight, and nothing is folded or torn.
 */

/** A place where the edge belongs, by how much it went there, and the direction across the edge. */
interface Step extends HandPoint { readonly dx: number; readonly dy: number; readonly nx: number; readonly ny: number }

/** So many places say how the edge moves. */
const STEPS = 140;
/** Nothing may be stretched or squeezed by more than this. */
const MOST_STRETCH = 2.6;

/** How far along a line each of its points lies, 0 to 1. */
function sharesOf(line: readonly HandPoint[], closed: boolean): number[] {
  const at = [0];
  for (let i = 1; i <= line.length; i += 1) { const p = line[i % line.length]!, q = line[i - 1]!; at.push(at[i - 1]! + (i < line.length || closed ? Math.hypot(p.x - q.x, p.y - q.y) : 0)); }
  const all = at.at(-1)! || 1;
  return at.map((v) => v / all);
}

/** The way from each place of a felt edge to the straight line that it should be. */
function straightened(line: readonly HandPoint[], { path, to }: HandStroke, scale: number): HandPoint[] {
  const n = line.length, first = line[0]!, last = line[n - 1]!, gap = (p: HandPoint, q: HandPoint) => Math.hypot(p.x - q.x, p.y - q.y), shares = sharesOf(line, false);
  // A program that places the edge beside where it is places the goal beside it by as much.
  const own = sharesOf(path, false), aside = path.map((p, i) => { const q = line[Math.max(0, shares.findIndex((v) => v >= own[i]!))]!; return { x: (q.x - p.x) / path.length, y: (q.y - p.y) / path.length }; }).reduce((p, q) => ({ x: p.x + q.x, y: p.y + q.y }));
  const goal = to.map((p) => ({ x: p.x + aside.x, y: p.y + aside.y })), turned = gap(goal[0]!, first) + gap(goal[1]!, last) > gap(goal[1]!, first) + gap(goal[0]!, last), a = goal[turned ? 1 : 0]!, b = goal[turned ? 0 : 1]!, long = gap(a, b) || 1, nx = -(b.y - a.y) / long, ny = (b.x - a.x) / long;
  // Edges often run side by side, and the felt line may change over from one to the next. All of them are bent alike, so only its gentle turns count.
  const off = line.map((p) => (p.x - a.x) * nx + (p.y - a.y) * ny), jump = Math.max(2, 0.2 * gap(line[1]!, first));
  let sum = 0, gentle = off.map((v, i) => { const turn = i ? v - off[i - 1]! : 0; sum += Math.abs(turn) < jump ? turn : 0; return sum; });
  const base = off.map((v, i) => v - gentle[i]!).sort((p, q) => p - q)[n >> 1]!;
  for (let round = 0; round < 4; round += 1) gentle = gentle.map((v, i) => ((gentle[i - 1] ?? v) + 2 * v + (gentle[i + 1] ?? v)) / 4);
  // An end that comes near an end of the edge is meant to be that end: from there the edge goes on as it is.
  const from = gap(a, first) < 12 * scale ? base + gentle[0]! : 0, till = gap(b, last) < 12 * scale ? base + gentle[n - 1]! : 0;
  return gentle.map((v, i) => { const way = from + (till - from) * shares[i]! - base - v; return { x: way * nx, y: way * ny }; });
}

/** The way from each place of a felt edge to where the program's points take it. Between them the edge keeps its own fine shape. */
function carried(line: readonly HandPoint[], { path, to, area, corners }: HandStroke): HandPoint[] {
  const own = sharesOf(path, area), shares = sharesOf(line, area), n = path.length, way = (i: number) => { const k = area ? (i + n) % n : Math.min(n - 1, Math.max(0, i)); return { x: to[k]!.x - path[k]!.x, y: to[k]!.y - path[k]!.y }; };
  return line.map((_, i) => {
    let k = 0;
    while (k < (area ? n : n - 1) - 1 && own[k + 1]! <= shares[i]!) k += 1;
    const t = Math.min(1, Math.max(0, (shares[i]! - own[k]!) / (own[k + 1]! - own[k]! || 1))), [a, b, c, d] = [way(k - 1), way(k), way(k + 1), way(k + 2)];
    const between = (u: 'x' | 'y') => (corners ? b[u] + (c[u] - b[u]) * t : b[u] + 0.5 * t * (c[u] - a[u] + t * (2 * a[u] - 5 * b[u] + 4 * c[u] - d[u] + t * (3 * (b[u] - c[u]) + d[u] - a[u]))));
    return { x: between('x'), y: between('y') };
  });
}

function stepsOf(edge: readonly HandPoint[], stroke: HandStroke, share: number, scale: number): Step[] {
  const { to, grow, area } = stroke, long = edge.reduce((sum, p, i) => sum + (i ? Math.hypot(p.x - edge[i - 1]!.x, p.y - edge[i - 1]!.y) : 0), 0), line = evenPoints(edge, Math.max(2, long / STEPS), area), n = line.length;
  const ways = grow ? grown(line, grow).map((p, i) => ({ x: p.x - line[i]!.x, y: p.y - line[i]!.y })) : to.length === 2 ? straightened(line, stroke, scale) : carried(line, stroke);
  const goal = line.map((p, i) => ({ x: p.x + ways[i]!.x * share, y: p.y + ways[i]!.y * share }));
  return goal.map((p, i) => {
    const a = goal[Math.max(0, i - 2)]!, b = goal[Math.min(n - 1, i + 2)]!, l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { ...p, dx: p.x - line[i]!.x, dy: p.y - line[i]!.y, nx: -(b.y - a.y) / l, ny: (b.x - a.x) / l };
  });
}

const eased = (t: number): number => { const v = Math.min(1, Math.max(0, t)); return v * v * v * (v * (6 * v - 15) + 10); };
/** How strongly something `far` away holds on, if it lets go at `reach`. */
const grip = (far: number, reach: number): number => { const free = eased(far / reach); return (1 - free) / (free + 1e-4); };

function insideOf(outline: readonly HandPoint[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) { const a = outline[i]!, b = outline[j]!; if ((a.y > y) !== (b.y > y) && x < a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)) inside = !inside; }
  return inside;
}

/** How a place moves along with the edge; `far` is its distance from the edge, 0 inside a thing that moves as a whole. */
interface Pull { readonly far: number; readonly dx: number; readonly dy: number; readonly nx: number; readonly ny: number }

function pullOf(steps: readonly Step[], area: boolean, reach: number): (x: number, y: number) => Pull | null {
  const n = steps.length, mean = (of: (s: Step) => number) => steps.reduce((sum, s) => sum + of(s), 0) / n, mx = mean((s) => s.x), my = mean((s) => s.y), ux = mean((s) => s.dx), uy = mean((s) => s.dy);
  // A thing moves, turns and grows as one; what its outline does beyond that is spread from there.
  let t0 = 0, t1 = 0, t2 = 0, t3 = 0;
  if (area) {
    const over = (f: (s: Step) => number, g: (s: Step) => number) => mean((s) => f(s) * g(s)), x = (s: Step) => s.x - mx, y = (s: Step) => s.y - my, xx = over(x, x), xy = over(x, y), yy = over(y, y), det = xx * yy - xy * xy || 1;
    const dx0 = over((s) => s.dx - ux, x), dy0 = over((s) => s.dx - ux, y), dx1 = over((s) => s.dy - uy, x), dy1 = over((s) => s.dy - uy, y);
    t0 = (dx0 * yy - dy0 * xy) / det; t1 = (dy0 * xx - dx0 * xy) / det; t2 = (dx1 * yy - dy1 * xy) / det; t3 = (dy1 * xx - dx1 * xy) / det;
  }
  const rx = new Float64Array(n), ry = new Float64Array(n), rdx = new Float64Array(n), rdy = new Float64Array(n), rnx = new Float64Array(n), rny = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const s = steps[i]!;
    rx[i] = s.x; ry[i] = s.y;
    rdx[i] = s.dx - (ux + t0 * (s.x - mx) + t1 * (s.y - my));
    rdy[i] = s.dy - (uy + t2 * (s.x - mx) + t3 * (s.y - my));
    rnx[i] = s.nx; rny[i] = s.ny;
  }
  const spacing = Math.hypot(steps[1]!.x - steps[0]!.x, steps[1]!.y - steps[0]!.y) || 1, invSp = 1.178 / spacing, invReach = 1 / reach;
  return (x, y) => {
    let all = 0, dx = 0, dy = 0, nx = 0, ny = 0;
    for (let i = 0; i < n; i += 1) {
      const ex = rx[i]! - x, ey = ry[i]! - y, far = ex * ex + ey * ey + 0.01, near = 1 / (far * far * far);
      all += near; dx += rdx[i]! * near; dy += rdy[i]! * near; nx += rnx[i]! * near; ny += rny[i]! * near;
    }
    // A long straight edge with the same sum of nearness is so far away. Unlike the nearest distance it has no ridge between two sides.
    const far = area && insideOf(steps, x, y) ? 0 : (invSp / all) ** 0.2, share = 1 - eased(far * invReach);
    if (!(share > 0)) return null;
    const ox = ux + t0 * (x - mx) + t1 * (y - my), oy = uy + t2 * (x - mx) + t3 * (y - my), invAll = 1 / all, l = Math.hypot(nx, ny) || 1;
    return { far, dx: (ox + dx * invAll) * share, dy: (oy + dy * invAll) * share, nx: nx / l, ny: ny / l };
  };
}

/** A straight line that stays one: its places may slide along it, and it goes where its two ends go. */
interface Held { readonly a: HandPoint; readonly b: HandPoint; readonly nx: number; readonly ny: number; readonly from: number; readonly to: number; readonly near: number; readonly reach: number }

function heldLine(a: HandPoint, b: HandPoint, pull: ReturnType<typeof pullOf>, near: number, reach: number): Held {
  const long = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = -(b.y - a.y) / long, ny = (b.x - a.x) / long, [from, to] = [a, b].map((p) => { const way = pull(p.x, p.y); return way ? way.dx * nx + way.dy * ny : 0; }) as [number, number];
  return { a: { x: a.x + nx * from, y: a.y + ny * from }, b: { x: b.x + nx * to, y: b.y + ny * to }, nx, ny, from, to, near, reach };
}

/** The straight lines beside an edge that are not the edge itself, nor part of the thing that moves. */
function linesBeside(lines: readonly StraightLine[], steps: readonly Step[], area: boolean, reach: number, pull: ReturnType<typeof pullOf>): Held[] {
  const before = steps.map((s) => ({ x: s.x - s.dx, y: s.y - s.dy })), most = Math.max(...steps.map((s) => Math.hypot(s.dx, s.dy)));
  return lines.flatMap(({ a, b }): Held[] => {
    if (area && Array.from({ length: 21 }, (_, i) => insideOf(before, a.x + (b.x - a.x) * i / 20, a.y + (b.y - a.y) * i / 20)).filter(Boolean).length > 12) return [];
    // How near does a part of the edge come that runs beside the line and moves towards it or away from it?
    const long = Math.hypot(b.x - a.x, b.y - a.y), nx = -(b.y - a.y) / long, ny = (b.x - a.x) / long, beside = steps.flatMap((s, i) => (Math.abs(s.nx * nx + s.ny * ny) > 0.8 && Math.abs(s.dx * nx + s.dy * ny) > 0.1 * most ? [s, before[i]!] : []));
    const near = beside.reduce((least, p) => { const q = nearestOn(p, a, b); return Math.min(least, Math.hypot(q.x - p.x, q.y - p.y)); }, Infinity);
    return near < (area ? 0.3 : 2) * most ? [] : [heldLine(a, b, pull, near, Math.min(reach * 0.55, near * 0.8))];
  });
}

/** From where each cell of a grid over `rect` is copied, as a distance in pixels, two numbers a cell; and the most that anything is stretched. */
interface Field { readonly rect: HandRect; readonly w: number; readonly h: number; readonly data: Float32Array; readonly whole: Uint8Array; readonly stretch: number }

function fieldOf(pull: ReturnType<typeof pullOf>, reach: number, held: readonly Held[], rect: HandRect, { width, height }: HandPhoto): Field {
  const cell = Math.max(1, reach / 28, Math.max(rect.w, rect.h) / 220), w = Math.max(2, Math.ceil(rect.w / cell)), h = Math.max(2, Math.ceil(rect.h / cell)), data = new Float32Array(w * h * 2), whole = new Uint8Array(w * h);
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
    const x = rect.x + (i + 0.5) * rect.w / w, y = rect.y + (j + 0.5) * rect.h / h, way = pull(x, y);
    if (!way) continue;
    whole[j * w + i] = way.far > 0 ? 0 : 1;
    // Least squares of three wishes: move like that, keep the lines straight, and yet lie where the edge belongs.
    let { dx, dy } = way, a = 1, b = 0, c = 1, p = dx, q = dy;
    if (way.far > 0) for (const line of held) {
      const at = nearestOn({ x, y }, line.a, line.b), holds = grip(Math.hypot(at.x - x, at.y - y), line.reach), want = holds * (line.from + (line.to - line.from) * at.share);
      a += holds * line.nx * line.nx; b += holds * line.nx * line.ny; c += holds * line.ny * line.ny; p += want * line.nx; q += want * line.ny;
    }
    if (a + c > 2.0001) {
      const holds = grip(way.far, reach / 3), { nx, ny } = way, across = holds * (dx * nx + dy * ny);
      a += holds * nx * nx; b += holds * nx * ny; c += holds * ny * ny; p += across * nx; q += across * ny;
      const det = a * c - b * b;
      [dx, dy] = [(p * c - q * b) / det, (q * a - p * b) / det];
    }
    // There is nothing beyond the border of the photo, so what lies there does not come inwards.
    const inwards = (v: number, gap: number) => (v > 0 ? v * eased(gap / (reach * 0.4)) : v);
    data[(j * w + i) * 2] = inwards(-inwards(dx, x), width - x); data[(j * w + i) * 2 + 1] = inwards(-inwards(dy, y), height - y);
  }
  let stretch = 1;
  for (let j = 0; j < h - 1; j += 1) for (let i = 0; i < w - 1; i += 1) {
    // What stands behind a thing may slide along its outline.
    if (whole[j * w + i] !== whole[j * w + i + 1] || whole[j * w + i] !== whole[(j + 1) * w + i]) continue;
    const o = (j * w + i) * 2, kx = w / rect.w, ky = h / rect.h, a = 1 + (data[o + 2]! - data[o]!) * kx, b = (data[o + w * 2]! - data[o]!) * ky, c = (data[o + 3]! - data[o + 1]!) * kx, d = 1 + (data[o + w * 2 + 1]! - data[o + 1]!) * ky, det = a * d - b * c, f = a * a + b * b + c * c + d * d;
    const long = Math.sqrt(f + 2 * det), short = Math.sqrt(Math.max(0, f - 2 * det));
    stretch = Math.max(stretch, det > 0 ? Math.max((long + short) / 2, 2 / Math.max(1e-6, long - short)) : Infinity);
  }
  return { rect, w, h, data, whole, stretch };
}

const PHASES = 256, TAPS = 6;
/** Weights of the six pixels around a place, for each of 256 places between two pixels. */
const WEIGHTS = (() => {
  const wave = (v: number) => (v === 0 ? 1 : Math.abs(v) >= 3 ? 0 : 3 * Math.sin(Math.PI * v) * Math.sin(Math.PI * v / 3) / (Math.PI * v) ** 2), out = new Float32Array((PHASES + 1) * TAPS);
  for (let p = 0; p <= PHASES; p += 1) { const row = Array.from({ length: TAPS }, (_, k) => wave(k - 2 - p / PHASES)), sum = row.reduce((s, v) => s + v, 0); out.set(row.map((v) => v / sum), p * TAPS); }
  return out;
})();

/** The photo, copied once from where the field says, with a sharp filter that is not allowed to leave halos. Null where the photo is see-through. */
function warped({ width, height, data: pixels }: HandPhoto, { rect, w, h, data }: Field): HandPatch | null {
  const rw = rect.w, rh = rect.h, rx = rect.x, ry = rect.y, out = new Uint8ClampedArray(rw * rh * 4), linear = LINEAR, way = new Float32Array(w * 2), cols = new Int32Array(TAPS);
  const wMax = width - 1, hMax = height - 1, rowStride = width * 4;
  const fi = Int32Array.from({ length: rw }, (_, x) => Math.min(w - 2, Math.min(w - 1, Math.max(0, (x + 0.5) * w / rw - 0.5)) | 0) * 2);
  const ftx = Float32Array.from({ length: rw }, (_, x) => { const f = Math.min(w - 1, Math.max(0, (x + 0.5) * w / rw - 0.5)); return f - Math.min(w - 2, f | 0); });
  for (let y = 0; y < rh; y += 1) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * h / rh - 0.5)), j = Math.min(h - 2, fy | 0), ty = fy - j;
    for (let i = 0; i < w * 2; i += 1) way[i] = data[j * w * 2 + i]! * (1 - ty) + data[(j + 1) * w * 2 + i]! * ty;
    for (let x = 0; x < rw; x += 1) {
      const i2 = fi[x]!, tx = ftx[x]!, dx = way[i2]! * (1 - tx) + way[i2 + 2]! * tx, dy = way[i2 + 1]! * (1 - tx) + way[i2 + 3]! * tx;
      if (Math.abs(dx) + Math.abs(dy) < 0.02) continue;
      const sx = Math.min(wMax, Math.max(0, rx + x + dx)), sy = Math.min(hMax, Math.max(0, ry + y + dy)), x0 = sx | 0, y0 = sy | 0;
      if (pixels[(y0 * width + x0) * 4 + 3]! < 255) return null;
      const wx = Math.round((sx - x0) * PHASES) * TAPS, wy = Math.round((sy - y0) * PHASES) * TAPS;
      for (let k = 0; k < TAPS; k += 1) cols[k] = Math.min(wMax, Math.max(0, x0 + k - 2)) * 4;
      let r = 0, g = 0, b = 0, lowR = 1, lowG = 1, lowB = 1, topR = 0, topG = 0, topB = 0;
      for (let l = 0; l < TAPS; l += 1) {
        const row = Math.min(hMax, Math.max(0, y0 + l - 2)) * rowStride, down = WEIGHTS[wy + l]!, mid = l === 2 || l === 3;
        let rr = 0, gg = 0, bb = 0;
        for (let k = 0; k < TAPS; k += 1) {
          const p = row + cols[k]!, across = WEIGHTS[wx + k]!, pr = linear[pixels[p]!]!, pg = linear[pixels[p + 1]!]!, pb = linear[pixels[p + 2]!]!;
          rr += pr * across; gg += pg * across; bb += pb * across;
          if (mid && (k === 2 || k === 3)) {
            if (pr < lowR) lowR = pr; if (pr > topR) topR = pr;
            if (pg < lowG) lowG = pg; if (pg > topG) topG = pg;
            if (pb < lowB) lowB = pb; if (pb > topB) topB = pb;
          }
        }
        r += rr * down; g += gg * down; b += bb * down;
      }
      const to = (y * rw + x) * 4;
      out[to] = toByteFast(Math.min(topR, Math.max(lowR, r))); out[to + 1] = toByteFast(Math.min(topG, Math.max(lowG, g))); out[to + 2] = toByteFast(Math.min(topB, Math.max(lowB, b))); out[to + 3] = 255;
    }
  }
  return { rect, data: out };
}

export function playPush({ photo, stroke, scale }: HandTask): HandAnswer {
  const { path, area, size, amount, hold } = stroke;
  if (!rectAround(path, 2, photo)) return { say: OUTSIDE, patch: null, path };
  const felt = feelFor(photo, stroke, scale), goal = stepsOf(felt.line, stroke, amount, scale), most = Math.max(...goal.map((s) => Math.hypot(s.dx, s.dy)));
  if (most < 0.3) return { say: 'It lies there already.', patch: null, path: felt.line };
  const rect = rectAround([...goal, ...felt.line], size, photo)!;
  const straight = straightLines(photo, rect), field = (share: number, near: number) => {
    const steps = share < 1 ? stepsOf(felt.line, stroke, amount * share, scale) : goal, pull = pullOf(steps, area, size);
    const lines = linesBeside(straight, steps, area, size, pull), held = lines.filter((line) => line.near > near);
    return { ...fieldOf(pull, size, held, rect, photo), lines };
  };
  // Where it gets too narrow, first the nearest lines let go, then the edge goes less far.
  let share = 1, near = 0, now = field(1, 0);
  while (now.stretch > MOST_STRETCH && share > 0.1) {
    const left = now.lines.filter((line) => line.near > near).map((line) => line.near).sort((a, b) => a - b);
    if (left.length) near = left[left.length >> 1]!; else share *= 0.8;
    now = field(share, near);
  }
  const bent = now.lines.some(({ a, b, nx, ny }) => {
    const off = Array.from({ length: 21 }, (_, k) => { const x = a.x + (b.x - a.x) * k / 20, y = a.y + (b.y - a.y) * k / 20, i = Math.floor((x - rect.x) * now.w / rect.w), j = Math.floor((y - rect.y) * now.h / rect.h), o = (j * now.w + i) * 2; return i < 0 || j < 0 || i >= now.w || j >= now.h || now.whole[o / 2] ? null : now.data[o]! * nx + now.data[o + 1]! * ny; }).filter((v) => v !== null);
    return Math.max(...off) - Math.min(...off) > 4 * scale;
  });
  const patch = warped(photo, now);
  if (!patch) return { say: 'The photo is see-through around there. What is moved would lie over what was there before, so all stays as it is.', patch, path: felt.line };
  const done = stroke.to.length === 2 ? 'Made it straight' : 'Moved it over', part = share < 1 ? `, but only ${Math.round(share * 100)}% of the way: more would tear the photo. A larger "size" helps` : '';
  return {
    say: `${done}${part}.${bent ? ' Straight lines beside it did not stay quite straight.' : ''}${hold !== 'none' && felt.sure < LEAST_SURE ? ` No clear ${hold} lies there, so the path was used as given.` : ''}`,
    patch, path: goal.map(({ x, y, dx, dy }) => ({ x: x - dx * (1 - share), y: y - dy * (1 - share) })), numbers: { moved: rounded(most * share / scale, 1), stretched: rounded(now.stretch), sure: rounded(felt.sure) },
  };
}
