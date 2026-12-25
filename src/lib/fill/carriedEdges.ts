/**
 * How the edges that run into a hole go on through it.
 *
 * Two edges that come in from opposite sides on one line are one edge, however differently the two ends are lit: that
 * two of them line up to a degree by chance is far less likely. So every pair is weighed by how much likelier what is
 * seen would be for one edge than for two that have nothing to do with each other, and the best set in which no two
 * lines cross is kept. Two edges can also be one that turns a corner in the hole, as a skirting board does; a third line
 * that runs into the same point gives that away. What is left over runs on to the first line it meets.
 */
import { FILL_HOLE } from './textureFill';
import { turn, type Color, type Point, type Ray, type SmallCopy } from './edgeRays';

const apart = (a: Color, b: Color): number => Math.sqrt(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) / 3);
/** Height at `value` of the half bell curve of this width. */
const half = (value: number, width: number): number => (0.7979 / width) * Math.exp(-0.5 * (value / width) ** 2);
/** For the ground beside two edges: how much likelier this distance is within one wall or floor than between any two. */
const sameGround = (distance: number): number => Math.max(-1.5, 0.83 - 0.0007 * distance ** 2);

const step = (a: Color, b: Color): Color => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
const none: Color = [0, 0, 0];

/** Lines that pass a point this closely, in cells, run into it. */
const SAME_POINT = 2.5;
/** What a third line through the point where two others meet adds to the evidence for a corner there. */
const THIRD_LINE = 4;

/** How wide the cable, pole or leg is that this edge is one side of; 0 where it is the edge of something larger. */
function barWidth(rays: readonly Ray[], k: Ray): number {
  for (const after of [true, false]) {
    let width = 17;
    for (const j of rays) {
      const [first, second] = after ? [k, j] : [j, k];
      const between = Math.abs((j.p.x - k.p.x) * k.d.y - (j.p.y - k.p.y) * k.d.x);
      if (j === k || first.s > second.s || second.s - first.s > 24 || between >= width || Math.abs(turn(k.d, j.d)) > 15 || apart(first.after, second.before) > 24) continue;
      if (Math.min(apart(first.before, first.after), apart(second.before, second.after)) > 1.5 * apart(first.before, second.after)) width = between;
    }
    if (width < 17) return width;
  }
  return 0;
}

/** Whether the straight way between two places lies in the hole or runs along its outline. */
function inHole(small: SmallCopy, a: Point, b: Point): boolean {
  let off = 0;
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
  const hole = (x: number, y: number): boolean => x >= 0 && x < small.w && small.role[y * small.w + x] === FILL_HOLE;
  for (let n = 4; n < steps - 3; n += 1) {
    const x = Math.round(a.x + ((b.x - a.x) * n) / steps), y = Math.round(a.y + ((b.y - a.y) * n) / steps);
    if (!hole(x, y) && !hole(x, y - 3) && !hole(x, y + 3) && !hole(x - 3, y) && !hole(x + 3, y)) off += 1;
  }
  return off <= 2 + steps * 0.05;
}

/** What the colours beside two edges say for their being one: a step alike, and the same ground on both sides. */
function colorsAgree(k: Ray, j: Ray): number {
  const stepK = step(k.before, k.after), stepJ = step(j.after, j.before);
  const unlike = apart(stepK, stepJ) / (Math.max(apart(stepK, none), apart(stepJ, none)) + 2);
  if (unlike > 1.1) return -Infinity;
  return Math.log(1.6 * (0.75 * half(unlike, 0.3) + 0.2)) + sameGround(apart(k.before, j.after)) + sameGround(apart(k.after, j.before));
}

/** The evidence that two edges are the two ends of one, as a logarithm; far below zero when they cannot be. */
function asOneEdge(small: SmallCopy, k: Ray, j: Ray, widthK: number, widthJ: number): number {
  if (widthK && widthJ && Math.max(widthK, widthJ) > 1.6 * Math.min(widthK, widthJ) + 1) return -Infinity;
  const v = { x: j.p.x - k.p.x, y: j.p.y - k.p.y };
  const length = Math.hypot(v.x, v.y);
  const away = turn(k.d, v), home = turn(v, { x: -j.d.x, y: -j.d.y });
  const bend = Math.abs(away + home) / 2, skew = Math.abs(away - home) / 2;
  if (length < 4 || bend > 30 || skew > 15 || !inHole(small, k.p, j.p)) return -Infinity;
  // Degrees within which a direction read this far out is right.
  const sure = Math.hypot(1.2, 30 / Math.min(k.reach, j.reach));
  // An edge may bend in the hole a little, but hardly to one side and back. One that bends does so beside the hole as well.
  const bow = (ray: Ray): boolean => (0.3 * ((bend * Math.PI) / 90 / length) * ray.reach ** 2) / 8 > ray.rough + 0.1;
  if (bend > 2 * sure && (bow(k) || bow(j))) return -Infinity;
  return Math.log(75 * (0.8 * half(bend, sure) + 0.2 * half(bend, 12))) + Math.log(75 * (0.98 * half(skew, sure) + 0.02 * half(skew, 4)))
    - 4 * Math.max(0, Math.max(k.rough, j.rough) - 0.3) - 5 * (1 - (k.share + j.share) / 2) + colorsAgree(k, j);
}

/** The evidence that two edges are the sides of one thing that ends at the hole: the same ground beyond both. */
function asOneThing(length: number, k: Ray, j: Ray): number {
  const inside = j.s - k.s, across = Math.min(inside, length - inside);
  if (across > length * 0.3) return -Infinity;
  return inside === across ? sameGround(apart(k.before, j.after)) : sameGround(apart(k.after, j.before));
}

/** How far a place lies off the line through `p` in the direction `d`, and how far along it. */
const besides = ({ x, y }: Point, p: Point, d: Point): number => Math.abs((x - p.x) * d.y - (y - p.y) * d.x);
const along = ({ x, y }: Point, p: Point, d: Point): number => (x - p.x) * d.x + (y - p.y) * d.y;

/** Where two edges meet in the hole when both go straight on; null when they do not. */
function meeting(small: SmallCopy, k: Ray, j: Ray): Point | null {
  const cross = k.d.x * j.d.y - k.d.y * j.d.x;
  if (Math.abs(cross) < 0.25) return null;
  const a = ((j.p.x - k.p.x) * j.d.y - (j.p.y - k.p.y) * j.d.x) / cross;
  const point = { x: k.p.x + a * k.d.x, y: k.p.y + a * k.d.y };
  if (a < 4 || along(point, j.p, j.d) < 4) return null;
  // The farther a line runs on from where it was seen, the less it says where it gets to.
  if (a > 4 * k.reach || along(point, j.p, j.d) > 4 * j.reach) return null;
  const x = Math.round(point.x), y = Math.round(point.y);
  if (x < 0 || y < 0 || x >= small.w || y >= small.h || small.role[y * small.w + x] !== FILL_HOLE) return null;
  return inHole(small, k.p, point) && inHole(small, j.p, point) ? point : null;
}

/** A line through the hole: from one edge to another, straight on or round the corner `by`; or up to `by`, where it meets another. */
export interface Carried { readonly from: Ray; readonly to: Ray | null; readonly by: Point | null }

/** Which edges belong together, so that no two lines cross. */
export function carriedThrough(small: SmallCopy, length: number, rays: readonly Ray[]): Carried[] {
  const n = rays.length;
  const at = (i: number, j: number): number => i * (n + 1) + j;
  const kinds = new Map<number, { readonly line: Carried | null; readonly evidence: number }>();
  // With more edges about, two line up by chance more easily.
  const least = 2.4 + 0.7 * Math.log(Math.max(1, (n * (n - 1)) / 6));
  const widths = rays.map((ray) => barWidth(rays, ray));
  const each = (visit: (i: number, j: number, from: Ray, to: Ray) => void): void => {
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) visit(i, j, rays[i]!, rays[j]!);
  };
  // Corners that a third line runs into; other lines turn on the same axis, as the lower edge of a skirting board does below its upper one.
  const axes: Ray[] = [];
  const corners = new Map<number, Point>();
  each((i, j, from, to) => {
    const point = meeting(small, from, to);
    if (!point) return;
    corners.set(at(i, j), point);
    for (const ray of rays) {
      if (ray === from || ray === to || ray.share < 0.5 || besides(point, ray.p, ray.d) > SAME_POINT || along(point, ray.p, ray.d) < 4) continue;
      if ([from, to].every(({ d }) => Math.abs(d.x * ray.d.y - d.y * ray.d.x) > 0.1) && !axes.includes(ray)) axes.push(ray);
    }
  });
  each((i, j, from, to) => {
    const edge = asOneEdge(small, from, to, widths[i]!, widths[j]!), thing = asOneThing(length, from, to), point = corners.get(at(i, j));
    let corner = -Infinity;
    if (point) {
      const third = axes.some((ray) => ray !== from && ray !== to && besides(point, ray.p, ray.d) <= SAME_POINT && along(point, ray.p, ray.d) > 4);
      corner = colorsAgree(from, to) + (third ? THIRD_LINE : 0) - 5 * (1 - (from.share + to.share) / 2);
    }
    if (Math.max(edge, corner) > least) kinds.set(at(i, j), edge >= corner ? { line: { from, to, by: null }, evidence: edge } : { line: { from, to, by: point! }, evidence: corner });
    else if (thing > 0) kinds.set(at(i, j), { line: null, evidence: thing });
  });
  // best(i, j): the most that rays i up to and without j can make.
  const best = new Float64Array((n + 1) * (n + 1));
  const choice = new Int32Array((n + 1) * (n + 1)).fill(-1);
  for (let size = 2; size <= n; size += 1) for (let i = 0; i + size <= n; i += 1) {
    const j = i + size;
    best[at(i, j)] = best[at(i + 1, j)]!;
    for (let k = i + 1; k < j; k += 1) {
      const pair = kinds.get(at(i, k));
      if (!pair) continue;
      const value = pair.evidence + best[at(i + 1, k)]! + best[at(k + 1, j)]!;
      if (value > best[at(i, j)]!) { best[at(i, j)] = value; choice[at(i, j)] = k; }
    }
  }
  const lines: Carried[] = [];
  const loose = new Set(rays);
  const open: [number, number][] = [[0, n]];
  for (let next = open.pop(); next; next = open.pop()) {
    const [i, j] = next;
    if (j - i < 2) continue;
    const k = choice[at(i, j)]!;
    if (k < 0) { open.push([i + 1, j]); continue; }
    const { line } = kinds.get(at(i, k))!;
    if (line) lines.push(line);
    loose.delete(rays[i]!); loose.delete(rays[k]!);
    open.push([i + 1, k], [k + 1, j]);
  }
  // An edge left over goes on to the first line it meets, or ends in the corner it gave away.
  const ends: Carried[] = [];
  for (const ray of loose) {
    if (ray.share < 0.6 || ray.rough > 0.5) continue;
    let near = Infinity;
    for (const { from, to, by } of lines) for (const [a, b] of by ? [[from.p, by], [by, to!.p]] as const : [[from.p, to!.p]] as const) {
      const vx = b.x - a.x, vy = b.y - a.y, cross = ray.d.x * vy - ray.d.y * vx;
      const u = ((a.x - ray.p.x) * vy - (a.y - ray.p.y) * vx) / cross, t = ((a.x - ray.p.x) * ray.d.y - (a.y - ray.p.y) * ray.d.x) / cross;
      const corner = by !== null && besides(by, ray.p, ray.d) <= SAME_POINT ? along(by, ray.p, ray.d) : Infinity;
      if (corner > 4) near = Math.min(near, corner);
      if (u > 4 && t >= 0 && t <= 1) near = Math.min(near, u);
    }
    const by = { x: ray.p.x + near * ray.d.x, y: ray.p.y + near * ray.d.y };
    if (near < Infinity && inHole(small, ray.p, by)) ends.push({ from: ray, to: null, by });
  }
  return [...lines, ...ends];
}
