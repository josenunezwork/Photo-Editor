/**
 * The straight edges that run into a hole: a skirting board, the edge of a table, a door frame, a horizon.
 *
 * They are looked for on a copy of the surround small enough to do it in an instant, along an outline two cells off the
 * hole, and each is followed outwards as far as it stays one line.
 */
import { FILL_HOLE, FILL_KNOWN } from './fillRoles';
import type { TextureFillImage } from './textureFill';

export interface Point { readonly x: number; readonly y: number }
export type Color = readonly [number, number, number];
export interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** An edge where it comes to the hole. Places are cells of the small copy. */
export interface Ray {
  /** Its place in the order of the outline. */
  readonly s: number;
  readonly p: Point;
  /** The way into the hole. */
  readonly d: Point;
  /** The colours on its two sides, in the order of the outline. */
  readonly before: Color;
  readonly after: Color;
  /** How strong it is, and how far out from the hole it is seen. */
  readonly power: number;
  readonly reach: number;
  /** How far, in cells, its pieces lie off one line: those of a board hardly, those of a rock or a fold of cloth a good deal. */
  readonly rough: number;
  /** How much of the way out to the photo's edge it is seen on, or of the longest way it is followed. */
  readonly share: number;
  /** How many times stronger it is than an edge here has to be. */
  readonly clear: number;
  /** How many degrees the edge turns per cell beside the hole, seen going into the hole; 0 for a straight edge. */
  readonly curve: number;
}

/** Longest side of the hole on the small copy, and how much of the surround comes with it. */
const HOLE_CELLS = 320;
const BAND = 72;
/** A cell off the photo. */
export const NOWHERE = 3;
/** Cells an edge is followed at a time, and at most. */
const PIECE = 4;
const FARTHEST = 64;
/** How far to each side of an edge its colours are compared. */
const BESIDE = 2;
/** The least step an edge has, and how much stronger it is than a line laid anywhere near it. */
const LEAST_POWER = 5;
const OUTSTANDING = 2.2;
/** Every so many cells of the outline are asked what a line laid anywhere finds, and so many answers count for one place. */
const ASKED = 9;
const ANSWERS = 5;

export interface SmallCopy {
  /** Pixels to a cell, and the pixel its first cell starts at. */
  readonly f: number;
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
  readonly rgb: Float32Array;
  readonly role: Uint8Array;
}

/** The hole and a band around it. A cell with any of the hole in it is hole; only the colours of known cells mean anything. */
export function smallCopy(image: TextureFillImage, state: Uint8Array, box: Box): SmallCopy {
  const { width, height, data } = image;
  let half = 0;
  while (Math.max(box.x1 - box.x0, box.y1 - box.y0) / (1 << half) > HOLE_CELLS) half += 1;
  const f = 1 << half;
  const x0 = Math.max(0, box.x0 - BAND * f), y0 = Math.max(0, box.y0 - BAND * f);
  const w = Math.ceil((Math.min(width, box.x1 + BAND * f) - x0) / f), h = Math.ceil((Math.min(height, box.y1 + BAND * f) - y0) / f);
  const wide = Math.min(width - x0, w * f), high = Math.min(height - y0, h * f);
  const rgb = new Float32Array(w * h * 3);
  const role = new Uint8Array(w * h);
  // Pixel by pixel in one plain loop: every fill pays for it, also one that has no edge near it.
  for (let y = 0; y < high; y += 1) for (let x = 0, p = (y0 + y) * width + x0, row = (y >> half) * w; x < wide; x += 1, p += 1) {
    const q = row + (x >> half), own = state[p]!;
    if (own !== FILL_KNOWN && role[q] !== FILL_HOLE) role[q] = own;
    rgb[q * 3] = rgb[q * 3]! + data[p * 4]!; rgb[q * 3 + 1] = rgb[q * 3 + 1]! + data[p * 4 + 1]!; rgb[q * 3 + 2] = rgb[q * 3 + 2]! + data[p * 4 + 2]!;
  }
  if (f > 1) for (let y = 0, q = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, q += 1) {
    const n = Math.min(f, wide - x * f) * Math.min(f, high - y * f);
    rgb[q * 3] = rgb[q * 3]! / n; rgb[q * 3 + 1] = rgb[q * 3 + 1]! / n; rgb[q * 3 + 2] = rgb[q * 3 + 2]! / n;
  }
  return { f, x0, y0, w, h, rgb, role };
}

const STEPS: readonly (readonly [number, number])[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

/** The outline of each part of the hole, two cells off it, clockwise. It may run off the photo. */
export function outlinesOf(small: SmallCopy): Point[][] {
  const pad = 4, w = small.w + 2 * pad, h = small.h + 2 * pad;
  // 1: within two cells of the hole; 2: seen as part of what was walked round.
  const near = new Uint8Array(w * h);
  for (let y = 0, q = 0; y < small.h; y += 1) for (let x = 0; x < small.w; x += 1, q += 1) {
    if (small.role[q] !== FILL_HOLE) continue;
    const p = (y + pad) * w + x + pad, inside = x > 0 && y > 0 && small.role[q - 1] === FILL_HOLE && small.role[q - small.w] === FILL_HOLE;
    // What the cells before it have marked already is left out.
    if (inside) { near[p + 2 * w + 2] = 1; continue; }
    for (let j = -2; j <= 2; j += 1) near.fill(1, p + j * w - 2, p + j * w + 3);
  }
  const outlines: Point[][] = [];
  const list = new Int32Array(w * h);
  for (let start = near.indexOf(1); start >= 0; start = near.indexOf(1, start + 1)) {
    // The whole part is marked, so that each is walked round once.
    let count = 1;
    list[0] = start; near[start] = 2;
    for (let n = 0; n < count; n += 1) {
      const p = list[n]!;
      for (let j = -w; j <= w; j += w) for (let i = -1; i <= 1; i += 1) if (near[p + j + i] === 1) { near[p + j + i] = 2; list[count] = p + j + i; count += 1; }
    }
    const walk: Point[] = [];
    let at = start, dir = 7, first = -1;
    for (let guard = 0; guard < near.length; guard += 1) {
      let next = -1;
      for (let k = 0; k < 8; k += 1) {
        const way = (dir + 7 - (dir & 1) + k) & 7;
        if (near[at + STEPS[way]![1] * w + STEPS[way]![0]]) { next = way; break; }
      }
      if (next < 0 || (at === start && next === first)) break;
      if (first < 0) first = next;
      walk.push({ x: (at % w) - pad, y: Math.floor(at / w) - pad });
      at += STEPS[next]![1] * w + STEPS[next]![0];
      dir = next;
    }
    outlines.push(walk);
  }
  return outlines;
}

/** Reads colours between the cells of a small copy. */
export class Reader {
  /** The colour read last. */
  r = 0;
  g = 0;
  b = 0;

  constructor(readonly small: SmallCopy) {}

  role(x: number, y: number): number {
    const { w, h, role } = this.small;
    return x < 0 || y < 0 || x >= w || y >= h ? NOWHERE : role[y * w + x]!;
  }

  /** Whether the place lies on known cells only; its colour is then read. */
  read(x: number, y: number): boolean {
    const { w, rgb } = this.small;
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    if (this.role(i, j) !== FILL_KNOWN || this.role(i + 1, j) !== FILL_KNOWN || this.role(i, j + 1) !== FILL_KNOWN || this.role(i + 1, j + 1) !== FILL_KNOWN) return false;
    const q = (j * w + i) * 3, l = q + w * 3;
    const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, d = fx * fy;
    this.r = rgb[q]! * a + rgb[q + 3]! * b + rgb[l]! * c + rgb[l + 3]! * d;
    this.g = rgb[q + 1]! * a + rgb[q + 4]! * b + rgb[l + 1]! * c + rgb[l + 4]! * d;
    this.b = rgb[q + 2]! * a + rgb[q + 5]! * b + rgb[l + 2]! * c + rgb[l + 5]! * d;
    return true;
  }
}

interface Line { readonly p: Point; readonly ox: number; readonly oy: number; readonly power: number; readonly r: number; readonly g: number; readonly b: number }

const steps = new Float64Array(3 * FARTHEST);

/** Position and unit tangent `u` cells along a line (`kappa = 0`) or circular arc of curvature `kappa` rad/cell. */
export function arcPose(p: Point, ox: number, oy: number, kappa: number, u: number): readonly [number, number, number, number] {
  if (kappa === 0) return [p.x + u * ox, p.y + u * oy, ox, oy];
  const a = kappa * u, ca = Math.cos(a), sa = Math.sin(a), ua = sa / kappa, na = (1 - ca) / kappa;
  return [p.x + ua * ox - na * oy, p.y + ua * oy + na * ox, ca * ox - sa * oy, ca * oy + sa * ox];
}

/** How strongly an edge leaves `p` in one direction (or along an arc of curvature `kappa` rad/cell): the step across it, as far as it agrees with itself on the way. Not followed when it starts out below `least`. */
function lineFrom(reader: Reader, p: Point, ox: number, oy: number, length: number, least = 0, kappa = 0): Line {
  let r = 0, g = 0, b = 0, n = 0;
  for (; n < length; n += 1) {
    const [x, y, tx, ty] = arcPose(p, ox, oy, kappa, n + 1);
    if (!reader.read(x + BESIDE * ty, y - BESIDE * tx)) break;
    const r0 = reader.r, g0 = reader.g, b0 = reader.b;
    if (!reader.read(x - BESIDE * ty, y + BESIDE * tx)) break;
    steps[n * 3] = reader.r - r0; steps[n * 3 + 1] = reader.g - g0; steps[n * 3 + 2] = reader.b - b0;
    r += reader.r - r0; g += reader.g - g0; b += reader.b - b0;
    if (n === 4 && r * r + g * g + b * b < 75 * least * least) { n = 0; break; }
  }
  if (n < 6) return { p, ox, oy, power: 0, r, g, b };
  r /= n; g /= n; b /= n;
  const size = r * r + g * g + b * b;
  let agree = 0;
  for (let k = 0; k < 3 * n; k += 3) if (steps[k]! * r + steps[k + 1]! * g + steps[k + 2]! * b > 0.45 * size) agree += 1;
  return { p, ox, oy, power: Math.sqrt(size / 3) * (agree / n) ** 2 * Math.min(1, n / 12), r, g, b };
}

/** The strongest edge that comes to the outline within `slide` cells of `s`, if it is stronger than `least`. */
function strongest(reader: Reader, walk: readonly Point[], s: number, slide: number, least: number): Line | null {
  const at = (n: number): Point => walk[(n + walk.length) % walk.length]!;
  let tx = 0, ty = 0;
  for (let k = 1; k <= 5; k += 1) { tx += at(s + k).x - at(s - k).x; ty += at(s + k).y - at(s - k).y; }
  const outward = Math.atan2(-tx, ty);
  let best: Line | null = null;
  for (let step = -19; step <= 19; step += 1) {
    const angle = outward + (step * 4 * Math.PI) / 180, ox = Math.cos(angle), oy = Math.sin(angle);
    for (let k = -slide; k <= slide; k += 1) {
      const found = lineFrom(reader, at(s + k), ox, oy, 16, 0.4 * Math.max(least, best?.power ?? 0));
      if (found.power > (best?.power ?? least)) best = found;
    }
  }
  return best;
}

interface ArcFit { readonly a: number; readonly b: number; readonly c: number; readonly mean: number; readonly m2: number }

/** Fits `n(u) = a + b u + c u^2` by weighted least squares over `[u, n, w]` pieces; null when they cannot hold an arc. */
function fitArc(pieces: readonly (readonly [number, number, number])[]): ArcFit | null {
  let sw = 0, su = 0;
  for (const [u, , w] of pieces) { sw += w; su += w * u; }
  if (sw <= 0) return null;
  const mean = su / sw;
  let m2 = 0, m3 = 0, m4 = 0, y0 = 0, y1 = 0, y2 = 0;
  for (const [u, n, w] of pieces) {
    const t = u - mean, t2 = t * t, wt = w * t, wt2 = w * t2;
    m2 += wt2; m3 += wt2 * t; m4 += wt2 * t2;
    y0 += w * n; y1 += wt * n; y2 += wt2 * n;
  }
  if (m2 <= 0) return null;
  const spread = m4 - (m2 * m2) / sw - (m3 * m3) / m2;
  if (spread <= 1e-6 * ((m2 * m2) / sw)) return null;
  const c = (y2 - (m2 / sw) * y0 - (m3 / m2) * y1) / spread;
  const b1 = (y1 - m3 * c) / m2;
  const a1 = (y0 - m2 * c) / sw;
  return { a: a1 - b1 * mean + c * mean * mean, b: b1 - 2 * c * mean, c, mean, m2: m2 / sw };
}

/** Whether at least five pieces bow consistently to the same side as `kNew`, with both ends bowing opposite to the middle. */
function bowsOneWay(pieces: readonly (readonly [number, number, number])[], residuals: readonly number[], mean: number, m2: number, kNew: number): boolean {
  const count = pieces.length;
  let agreed = 0, start = 0, mid = 0, end = 0, ns = 0, nm = 0, ne = 0;
  const cut = Math.max(1, Math.floor(count / 3));
  for (let i = 0; i < count; i += 1) {
    const t = pieces[i]![0] - mean, r = residuals[i]! * Math.sign(kNew);
    if (r * (t * t - m2) > 0) agreed += 1;
    if (i < cut) { start += r; ns += 1; } else if (i >= count - cut) { end += r; ne += 1; } else { mid += r; nm += 1; }
  }
  return agreed >= Math.max(5, Math.ceil(0.65 * count)) && start / ns > 0 && end / ne > 0 && mid / nm < 0;
}

/** Follows an edge outwards piece by piece and lays a line or arc through where it was seen, as far out as it stays one. */
function follow(reader: Reader, s: number, start: Line, least: number, nearer = 0, allowArc = true): Ray | null {
  if (start.power === 0) return null;
  let { ox, oy } = start;
  let px = start.p.x, py = start.p.y, rough = Infinity, kappa = 0;
  const norm = Math.hypot(start.r, start.g, start.b);
  const r = start.r / norm, g = start.g / norm, b = start.b / norm;
  const row = new Float64Array(9);
  let reach = 0, firstSeen = 1, skipped = false, arcTracked = false;
  const pose = (u: number): readonly [number, number, number, number] => arcPose({ x: px, y: py }, ox, oy, kappa, u);
  for (let round = 0, limit = 16; round < 4; round += 1, limit = Math.min(FARTHEST, limit * 2)) {
    let sw = 0, su = 0, sn = 0, suu = 0, sun = 0, missed = 0, usual = 0, count = 0;
    let slope = 0, shift = 0, seen = 0, firstU = 0;
    let guide: ArcFit | null = null;
    const pieces: [number, number, number][] = [];
    for (let u = 1; u + PIECE <= Math.min(FARTHEST, (firstU > 0 ? firstU - 1 : 0) + limit) + 1; u += PIECE) {
      const middle = u + (PIECE - 1) / 2;
      if (kappa !== 0 || guide !== null) arcTracked = true;
      const offset = guide ? guide.a + guide.b * middle + guide.c * middle * middle : shift + slope * middle;
      row.fill(0);
      let whole = true;
      for (let k = 0; k < PIECE && whole; k += 1) {
        const uk = u + k;
        const off = guide ? guide.a + guide.b * uk + guide.c * uk * uk : offset;
        const [cx, cy, tx, ty] = pose(uk);
        for (let n = 0; n < 9; n += 1) {
          const side = n - 4 + off;
          if (!reader.read(cx - side * ty, cy + side * tx)) { whole = false; break; }
          row[n] = row[n]! + (reader.r * r + reader.g * g + reader.b * b) / PIECE;
        }
      }
      if (!whole) {
        // An edge entering at a flat slant clips the hole on its side right at the outline; step clear only when the ray itself is outside the hole.
        const [cx, cy] = pose(middle);
        if (allowArc && count === 0 && u <= 4 * PIECE + 1 && reader.role(Math.round(px), Math.round(py)) === FILL_KNOWN && reader.read(cx, cy)) { skipped = true; continue; }
        break;
      }
      let top = 0, where = 0;
      for (let n = 2; n < 7; n += 1) { const step = row[n + 1]! - row[n - 1]!; if (step > top) { top = step; where = n; } }
      if ((kappa !== 0 || guide !== null) && count >= 4 && top > 0) {
        const nearSoFar = (at: number): boolean => {
          if (Math.abs(at - (shift + slope * middle)) <= 1.35) return true;
          const arc = guide ?? (count >= 5 ? fitArc(pieces) : null);
          return arc !== null && Math.abs(at - (arc.a + arc.b * middle + arc.c * middle * middle)) <= 1.35;
        };
        if (!nearSoFar(where - 4 + offset)) {
          // A parallel rim or speckle beside a curved edge may step harder than the edge itself; stay with the line or arc so far.
          top = 0; where = 0;
          for (let n = 2; n < 7; n += 1) {
            if (!nearSoFar(n - 4 + offset)) continue;
            const step = row[n + 1]! - row[n - 1]!;
            if (step > top) { top = step; where = n; }
          }
        }
      }
      if (count > 0 && top < 0.35 * (usual / count)) { missed += 1; if (missed > 1) break; continue; }
      if (top <= 0) break;
      missed = 0;
      const lower = row[where]! - row[where - 2]!, upper = row[where + 2]! - row[where]!;
      const bow = lower - 2 * top + upper;
      const n = where - 4 + offset + (bow < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (lower - upper)) / bow)) : 0);
      const weight = Math.min(top, 60);
      if (count === 0) firstU = u;
      usual += top; count += 1; seen = u + PIECE - 1;
      pieces.push([middle, n, weight]);
      sw += weight; su += weight * middle; sn += weight * n; suu += weight * middle * middle; sun += weight * middle * n;
      // The line so far leads the way; with one or two pieces its slope means nothing yet.
      const spread = suu * sw - su * su;
      slope = count > 2 && spread > 0 ? (sun * sw - su * sn) / spread : 0;
      shift = (sn - slope * su) / sw;
      guide = null;
      if (allowArc && count >= 5) {
        const fitted = fitArc(pieces);
        if (fitted) {
          const span = middle - pieces[0]![0];
          const sag = (Math.abs(2 * fitted.c) * span * span) / 8;
          const nextU = u + PIECE + (PIECE - 1) / 2;
          const pred = fitted.a + fitted.b * nextU + fitted.c * nextU * nextU;
          if (sag >= 0.35 && Math.abs(2 * fitted.c) <= 1 / 42 && Math.abs(pred - n) <= 2.5) {
            const lSq = pieces.reduce((sum, [pu, pn]) => sum + (pn - shift - slope * pu) ** 2, 0);
            const aSq = pieces.reduce((sum, [pu, pn]) => sum + (pn - fitted.a - fitted.b * pu - fitted.c * pu * pu) ** 2, 0);
            const lOff = Math.sqrt(lSq / Math.max(1, count - 2));
            const aOff = Math.sqrt(aSq / Math.max(1, count - 3));
            const noise = Math.max(aOff, 0.08);
            if (aOff <= 0.4 && aOff < 0.75 * lOff && lSq - aSq > 12 * noise * noise) guide = fitted;
          }
        }
      }
    }
    if (count < 2) {
      if (round === 0 || kappa === 0) return kappa === 0 && arcTracked ? follow(reader, s, start, least, nearer, false) : null;
      break;
    }
    // Compare a straight line against an arc over the collected pieces.
    let lineOff: number, lineOrtho: number;
    let residuals: number[];
    let mx = 0, my = 0, ltx = 1, lty = 0, lnx = 0, lny = 1;
    if (kappa === 0) {
      residuals = pieces.map(([u, n]) => n - shift - slope * u);
      lineOff = Math.sqrt(residuals.reduce((sum, d) => sum + d * d, 0) / Math.max(1, count - 2));
      lineOrtho = lineOff / Math.sqrt(1 + slope * slope);
    } else {
      const pts = pieces.map(([u, e]) => {
        const a = kappa * u, ca = Math.cos(a), sa = Math.sin(a);
        return [sa / kappa - e * sa, (1 - ca) / kappa + e * ca] as const;
      });
      mx = pts.reduce((sum, [x]) => sum + x, 0) / count;
      my = pts.reduce((sum, [, y]) => sum + y, 0) / count;
      let vxx = 0, vyy = 0, vxy = 0;
      for (const [x, y] of pts) { const dx = x - mx, dy = y - my; vxx += dx * dx; vyy += dy * dy; vxy += dx * dy; }
      const diff = vxx - vyy, eig = 0.5 * (vxx + vyy - Math.hypot(diff, 2 * vxy));
      lineOff = lineOrtho = Math.sqrt(Math.max(0, eig) / Math.max(1, count - 2));
      const ang = 0.5 * Math.atan2(2 * vxy, diff), midA = kappa * (pieces[0]![0] + pieces[count - 1]![0]) / 2;
      ltx = Math.cos(ang); lty = Math.sin(ang);
      if (ltx * Math.cos(midA) + lty * Math.sin(midA) < 0) { ltx = -ltx; lty = -lty; }
      lnx = -lty; lny = ltx;
      residuals = pts.map(([x, y]) => (x - mx) * lnx + (y - my) * lny);
    }
    const arc = allowArc && count >= 5 ? fitArc(pieces) : null;
    let useArc = false, arcOff = Infinity, kNew = 0;
    if (arc) {
      kNew = (kappa + 2 * arc.c) / (1 + arc.b * arc.b) ** 1.5;
      arcOff = Math.sqrt(pieces.reduce((sum, [u, n]) => sum + ((n - arc.a - arc.b * u - arc.c * u * u) ** 2) / (1 + (arc.b + 2 * arc.c * u) ** 2), 0) / Math.max(1, count - 3));
      const span = pieces[count - 1]![0] - pieces[0]![0];
      const sag = (Math.abs(kNew) * span * span) / 8;
      const noise = Math.max(arcOff, 0.08);
      const gain = lineOrtho * lineOrtho * (count - 2) - arcOff * arcOff * (count - 3);
      // Give a speckled curved rim one refinement round with nearSoFar active before capping final rough at 0.55.
      const roughOk = (round === 0 || arcOff <= Math.max(0.3, 1.5 * rough)) && arcOff <= (round < 3 ? 0.75 : 0.55);
      useArc = Math.abs(kNew) <= 1 / 42 && sag >= 0.35 && gain > 12 * noise * noise && arcOff < 0.8 * lineOrtho && roughOk
        && bowsOneWay(pieces, residuals, arc.mean, arc.m2, kNew);
    }
    if (useArc && arc) {
      arcTracked = true;
      firstSeen = firstU || 1; reach = seen - firstSeen + 1; rough = arcOff;
      px += -arc.a * oy; py += arc.a * ox;
      const nx = ox - arc.b * oy, ny = oy + arc.b * ox, size = Math.hypot(nx, ny);
      ox = nx / size; oy = ny / size;
      kappa = kNew;
    } else {
      // Farther out it bends or breaks up: the nearer part is the one that leads into the hole.
      if (round > 0 && lineOff > Math.max(0.3, 1.5 * rough)) break;
      firstSeen = firstU || 1; reach = seen - firstSeen + 1; rough = lineOff;
      if (kappa === 0) {
        px += -shift * oy; py += shift * ox;
        const nx = ox - slope * oy, ny = oy + slope * ox, size = Math.hypot(nx, ny);
        ox = nx / size; oy = ny / size;
      } else {
        // Project (px, py) orthogonally onto the PCA line in the local frame instead of using tan(ang).
        const d0 = mx * lnx + my * lny, lx = d0 * lnx, ly = d0 * lny;
        px += lx * ox - ly * oy; py += lx * oy + ly * ox;
        const nx = ltx * ox - lty * oy, ny = ltx * oy + lty * ox, size = Math.hypot(nx, ny);
        ox = nx / size; oy = ny / size;
        kappa = 0;
      }
    }
  }
  // A tentative arc that fell back to straight used arc-only clamping (`nearSoFar`/`guide`); re-measure cleanly as a straight line.
  if (kappa === 0 && arcTracked) return follow(reader, s, start, least, nearer, false);
  // Keep straight edges bit-for-bit identical to baseline when slanted-entry skip was needed only to search for an arc.
  if (skipped && kappa === 0) return null;
  if (kappa !== 0 && reader.role(Math.round(px), Math.round(py)) !== FILL_KNOWN) return null;
  const known = (u: number): boolean => {
    const [x, y] = pose(u);
    return reader.role(Math.round(x), Math.round(y)) === FILL_KNOWN;
  };
  // One that comes in at a flat angle still runs beside the hole for a while: it counts from where it goes in.
  let more = 0;
  while (more < 8 && known(-more - 2) && known(-more - 3)) more += 1;
  if (more > 2 && nearer < 9) {
    const [mx, my, tx, ty] = pose(-more);
    const next = follow(reader, s, lineFrom(reader, { x: mx, y: my }, tx, ty, 16, 0, kappa), least, nearer + 1, allowArc);
    if (next && Math.abs(turn(next.d, { x: -tx, y: -ty })) < 6) return next;
  }
  let room = 0;
  while (room < FARTHEST && known(room + 1)) room += 1;
  const sum = [0, 0, 0, 0, 0, 0];
  let n = 0;
  for (let u = firstSeen; u <= Math.min(firstSeen + reach - 1, firstSeen + 11); u += 1) {
    const [x, y, tx, ty] = pose(u);
    for (let side = 1.5; side <= 3; side += 0.75) {
      if (!reader.read(x + side * ty, y - side * tx)) continue;
      const { r: r0, g: g0, b: b0 } = reader;
      if (!reader.read(x - side * ty, y + side * tx)) continue;
      sum[0]! += r0; sum[1]! += g0; sum[2]! += b0; sum[3]! += reader.r; sum[4]! += reader.g; sum[5]! += reader.b;
      n += 1;
    }
  }
  if (n === 0) return null;
  const span = Math.max(8, Math.min(24, reach));
  let { power } = lineFrom(reader, { x: px, y: py }, ox, oy, span, 0, kappa);
  if (power < least && firstSeen > 1) {
    const [sx, sy, tx, ty] = pose(firstSeen - 1);
    power = lineFrom(reader, { x: sx, y: sy }, tx, ty, span, 0, kappa).power;
  }
  if (power < least) return null;
  return {
    s, p: { x: px, y: py }, d: { x: -ox, y: -oy }, before: [sum[0]! / n, sum[1]! / n, sum[2]! / n], after: [sum[3]! / n, sum[4]! / n, sum[5]! / n], power, reach, rough,
    share: Math.min(1, reach / Math.max(2 * PIECE, room - PIECE)), clear: power / least, curve: kappa === 0 ? 0 : (-kappa * 180) / Math.PI,
  };
}

/** The angle from one direction to another, in degrees. */
export const turn = (a: Point, b: Point): number => (Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y) * 180) / Math.PI;

/** The edges that come to one outline and stand out from what the ground beside them shows everywhere, in its order. */
export function raysAt(reader: Reader, walk: readonly Point[]): Ray[] {
  const length = walk.length;
  const colors = new Float32Array(length * 3).fill(NaN);
  walk.forEach(({ x, y }, s) => { if (reader.read(x, y)) colors.set([reader.r, reader.g, reader.b], s * 3); });
  const steps = new Float32Array(length);
  for (let s = 0; s < length; s += 1) {
    let sum = 0;
    for (let c = 0; c < 3; c += 1) {
      let step = 0;
      for (let k = 1; k <= 3; k += 1) step += colors[((s + k) % length) * 3 + c]! - colors[((s - k + length) % length) * 3 + c]!;
      sum += (step * step) / 9;
    }
    steps[s] = Math.sqrt(sum / 3) || 0;
  }
  // A wall answers nothing, grass answers everywhere: only more than that is an edge.
  const answers: number[] = [], all = Math.ceil(length / ASKED);
  const usual = (s: number): number => {
    const near: number[] = [];
    for (let k = -ANSWERS; k <= ANSWERS; k += 1) {
      const n = (Math.round(s / ASKED) + k + ANSWERS * all) % all;
      near.push(answers[n] ??= strongest(reader, walk, n * ASKED, 0, 0)?.power ?? 0);
    }
    return near.sort((a, b) => a - b)[ANSWERS]!;
  };
  const rays: Ray[] = [];
  for (let s = 0; s < length; s += 1) {
    const step = steps[s]!;
    if (step < 3) continue;
    let top = true;
    for (let k = 1; k <= 2 && top; k += 1) top = step >= steps[(s + k) % length]! && step > steps[(s - k + length) % length]!;
    if (!top) continue;
    const least = Math.max(LEAST_POWER, OUTSTANDING * usual(s));
    const start = strongest(reader, walk, s, 2, 0.7 * least);
    if (!start) continue;
    const ray = follow(reader, s, start, least);
    // One that is seen only a short way has to be strong: grain has such pieces everywhere.
    if (!ray || (ray.share < 0.4 && ray.clear < 2)) continue;
    // Two places of the outline may lead to one edge.
    const twin = rays.findIndex((other) => {
      const dx = ray.p.x - other.p.x, dy = ray.p.y - other.p.y;
      const close = other.curve === 0 && ray.curve === 0
        ? Math.hypot(dx, dy) < 2.5
        : Math.abs(dx * other.d.y - dy * other.d.x) < 2.5 && Math.abs(dx * other.d.x + dy * other.d.y) < 12;
      return close && Math.abs(turn(other.d, ray.d)) < 12
        && (other.after[0] - other.before[0]) * (ray.after[0] - ray.before[0]) + (other.after[1] - other.before[1]) * (ray.after[1] - ray.before[1])
          + (other.after[2] - other.before[2]) * (ray.after[2] - ray.before[2]) > 0;
    });
    if (twin < 0) rays.push(ray); else if (rays[twin]!.power < ray.power) rays[twin] = ray;
  }
  return rays;
}
