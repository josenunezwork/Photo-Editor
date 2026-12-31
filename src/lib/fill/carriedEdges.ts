/**
 * How the edges that run into a hole go on through it.
 *
 * Two edges that come in from opposite sides on one line are one edge, however differently the two ends are lit: that
 * two of them line up to a degree by chance is far less likely. So every pair is weighed by how much likelier what is
 * seen would be for one edge than for two that have nothing to do with each other, and the best set in which no two
 * lines cross is kept. Two edges can also be one that turns a corner in the hole, as a skirting board does; a third line
 * that runs into the same point gives that away. What is left over runs on to the first line it meets.
 * Where the photo ends at the hole there is no second end to see. An edge goes on out of the photo there when the grounds
 * on its two sides are the ones seen next along the photo's end.
 */
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from './fillRoles';
import { NOWHERE, arcPose, turn, type Color, type Point, type Ray, type Reader, type SmallCopy } from './edgeRays';

const apart = (a: Color, b: Color): number => Math.sqrt(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) / 3);
/** Height at `value` of the half bell curve of this width. */
const half = (value: number, width: number): number => (0.7979 / width) * Math.exp(-0.5 * (value / width) ** 2);
/** For the ground beside two edges: how much likelier this distance is within one wall or floor than between any two. */
const sameGround = (distance: number): number => Math.max(-1.5, 0.83 - 0.0007 * distance ** 2);

/** Edges seen over so many cells are long; and what it says against two of them that their colors change in another way. */
const LONG = 24, OTHER_LIGHT = -2.5;
/** So much of an edge's step has to be there where one looks for it. */
const SHOWN = 0.3;
/** What it adds to the evidence when it is there all along so many cells or more. */
const SEEN = 1.5, SEEN_LONG = 6;

const step = (a: Color, b: Color): Color => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
const none: Color = [0, 0, 0];

/** Lines that pass a point this closely, in cells, run into it. */
const SAME_POINT = 2.5;
/** What a third line through the point where two others meet adds to the evidence for a corner there. */
const THIRD_LINE = 4;
/** The evidence that an edge goes on out of the photo: two of them say less than the two sides of one thing. And when it is seen again before the photo ends. */
const GOES_ON = 0.35;
const SEEN_AGAIN = 1.5;
/** A strip of so few cells between the hole and the photo's end has no room to follow an edge in. */
const NO_ROOM = 14;
/** Cells of the outline that say which ground is seen next along the photo's end. */
const SEEN_NEXT = 5;
/** How much of an edge's step has to be met there, and how far a ground may have changed on the way. */
const STEP_MET = 0.55;
const CHANGED = 60;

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

/** Point at `s` in [0, 1] along the cubic Hermite curve matching `stripBetween` in `edgeStrips.ts`. */
function hermiteAt(from: Ray, to: Ray, length: number, s: number): Point {
  const h1 = (2 * s - 3) * s * s + 1, h2 = ((s - 2) * s + 1) * s * length;
  const h3 = (3 - 2 * s) * s * s, h4 = (s - 1) * s * s * length;
  return { x: h1 * from.p.x + h2 * from.d.x + h3 * to.p.x - h4 * to.d.x, y: h1 * from.p.y + h2 * from.d.y + h3 * to.p.y - h4 * to.d.y };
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

/** Whether the curved Hermite path between two ends lies in the hole or runs along its outline. */
function curveInHole(small: SmallCopy, k: Ray, j: Ray, length: number): boolean {
  let off = 0;
  const steps = Math.max(8, Math.ceil(length * 1.15));
  const hole = (x: number, y: number): boolean => x >= 0 && x < small.w && small.role[y * small.w + x] === FILL_HOLE;
  for (let n = 4; n < steps - 3; n += 1) {
    const p = hermiteAt(k, j, length, n / steps);
    const x = Math.round(p.x), y = Math.round(p.y);
    if (!hole(x, y) && !hole(x, y - 3) && !hole(x, y + 3) && !hole(x - 3, y) && !hole(x + 3, y)) off += 1;
  }
  return off <= 2 + steps * 0.05;
}

/** Where the way between two places leaves the hole the photo shows the edge itself, or there is none: how many cells of that, where it is seen on most of them; else 0. */
function seenBeside(reader: Reader, k: Ray, j: Ray): number {
  const { small } = reader, x = j.p.x - k.p.x, y = j.p.y - k.p.y, steps = Math.ceil(Math.hypot(x, y)), nx = -y / steps, ny = x / steps, one = step(k.after, k.before), other = step(j.before, j.after);
  let open = 0, seen = 0;
  for (let n = 4; n < steps - 3; n += 1) {
    const u = k.p.x + (x * n) / steps, v = k.p.y + (y * n) / steps;
    if (small.role[Math.round(v) * small.w + Math.round(u)] !== FILL_KNOWN) continue;
    open += 1;
    let best = 0;
    for (let off = -2; off <= 2 && best < SHOWN; off += 1) {
      if (!reader.read(u + (off + 2) * nx, v + (off + 2) * ny)) continue;
      const { r, g, b } = reader;
      if (!reader.read(u + (off - 2) * nx, v + (off - 2) * ny)) continue;
      // The edge as either of its ends shows it, the same side up.
      for (const like of [one, other]) best = Math.max(best, (like[0] * (r - reader.r) + like[1] * (g - reader.g) + like[2] * (b - reader.b)) / (like[0] ** 2 + like[1] ** 2 + like[2] ** 2));
    }
    if (best >= SHOWN) seen += 1;
  }
  return open > 0 && seen >= 0.7 * open ? open : 0;
}

/** What the colours beside two edges say for their being one: a step alike, and the same ground on both sides. */
function colorsAgree(k: Ray, j: Ray): number {
  const stepK = step(k.before, k.after), stepJ = step(j.after, j.before);
  const unlike = apart(stepK, stepJ) / (Math.max(apart(stepK, none), apart(stepJ, none)) + 2);
  // Two long clear ends may lie in another light each, one of them in the shadow of what stood here: where they line up, that says more.
  if (unlike > 1.1) return k.curve === 0 && j.curve === 0 && Math.min(k.reach, j.reach) >= LONG && Math.min(k.share, j.share) >= 0.5 ? OTHER_LIGHT + Math.max(sameGround(apart(k.before, j.after)), sameGround(apart(k.after, j.before))) : -Infinity;
  return Math.log(1.6 * (0.75 * half(unlike, 0.3) + 0.2)) + sameGround(apart(k.before, j.after)) + sameGround(apart(k.after, j.before));
}

/** The evidence that two edges are the two ends of one, as a logarithm; far below zero when they cannot be. */
function asOneEdge(reader: Reader, k: Ray, j: Ray, widthK: number, widthJ: number): number {
  const { small } = reader;
  if (widthK && widthJ && Math.max(widthK, widthJ) > 1.6 * Math.min(widthK, widthJ) + 1) return -Infinity;
  const v = { x: j.p.x - k.p.x, y: j.p.y - k.p.y };
  const length = Math.hypot(v.x, v.y);
  const away = turn(k.d, v), home = turn(v, { x: -j.d.x, y: -j.d.y });
  const signed = (away + home) / 2, bend = Math.abs(signed), skew = Math.abs(away - home) / 2;
  // Seen from k to j, both ends turn the same way when k.curve and -j.curve agree in sign.
  const cK = k.curve, cJ = -j.curve;
  if (cK * cJ < 0) return -Infinity;
  const curved = cK !== 0 || cJ !== 0, both = cK !== 0 && cJ !== 0;
  if (length < 4 || bend > (both ? 50 : 30) || skew > 15) return -Infinity;
  // Degrees within which a direction read this far out is right.
  const sure = Math.hypot(1.2, 30 / Math.min(k.reach, j.reach));
  // An edge may bend in the hole a little, but hardly to one side and back. One that bends does so beside the hole as well.
  const bow = (ray: Ray): boolean => (0.3 * ((bend * Math.PI) / 90 / length) * ray.reach ** 2) / 8 > ray.rough + 0.1;
  if (!curved) {
    const seen = inHole(small, k.p, j.p) ? -1 : seenBeside(reader, k, j);
    if (!seen) return -Infinity;
    if (bend > 2 * sure && (bow(k) || bow(j))) return -Infinity;
    return Math.log(75 * (0.8 * half(bend, sure) + 0.2 * half(bend, 12))) + Math.log(75 * (0.98 * half(skew, sure) + 0.02 * half(skew, 4)))
      - 4 * Math.max(0, Math.max(k.rough, j.rough) - 0.3) - 5 * (1 - (k.share + j.share) / 2) + colorsAgree(k, j) + (seen >= SEEN_LONG ? SEEN : 0);
  }
  if (!both) {
    const straight = cK === 0 ? k : j;
    // Reject noisy straight fallbacks or long, genuinely straight edges that contradict the curved end.
    if (straight.rough > 0.5 || (bend > 2 * sure && straight.reach >= 32 && bow(straight))) return -Infinity;
  }
  // Geometric mean matches a circle identically and follows an ellipse's sharp-to-flat curvature without over-predicting from the apex.
  const cMean = both ? Math.sign(cK) * Math.sqrt(Math.abs(cK * cJ)) : (cK || cJ);
  const expected = 0.5 * cMean * length;
  const sign = Math.sign(expected);
  // On any convex oval arc, neither end may turn opposite to the expected curving sense.
  if (bend > sure && (signed * sign <= 0 || away * sign < -sure || home * sign < -sure)) return -Infinity;
  if (!curveInHole(small, k, j, length)) return -Infinity;
  const exp = Math.abs(expected);
  const bendWidth = (both ? 1 : 2) * Math.max(sure, 0.25 * Math.min(50, exp));
  const skewWidth = Math.hypot(sure, 0.25 * bend);
  let bendLike: number;
  if (both) {
    // Foreshortened rims (mugs, bowls, glasses, plates) are flatter across their top/bottom than at the sharper sides outside the hole.
    const lo = 0.2 * exp, hi = Math.min(50, exp);
    const offEll = bend < lo ? lo - bend : bend > hi ? bend - hi : 0;
    const circle = half(Math.abs(signed - expected), bendWidth);
    const ellipse = Math.exp(-0.5 * (offEll / bendWidth) ** 2) / (Math.max(0, hi - lo) + 1.2533 * bendWidth);
    bendLike = 150 * (0.55 * circle + 0.45 * ellipse);
  } else {
    const off = Math.abs(signed - expected);
    bendLike = 75 * (0.95 * half(off, bendWidth) + 0.05 * half(off, Math.max(2 * bendWidth, 6)));
  }
  return Math.log(bendLike) + Math.log(75 * (0.98 * half(skew, skewWidth) + 0.02 * half(skew, 4)))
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

/**
 * A line through the hole: from one edge to another, straight on or round the corner `by`; or up to `by`, where it meets
 * another or leaves the photo. One that leaves was seen on this side only.
 */
export interface Carried { readonly from: Ray; readonly to: Ray | null; readonly by: Point | null; readonly leaves?: true }

/** How much of an edge's step is met between two other colours. */
function stepMet({ before, after }: Ray, one: Color, other: Color): number {
  const own = step(after, before), here = step(other, one);
  return (here[0] * own[0] + here[1] * own[1] + here[2] * own[2]) / (own[0] ** 2 + own[1] ** 2 + own[2] ** 2);
}

/** The mean colour of those of these places that are known; null when none is. */
function meanAt(reader: Reader, places: readonly Point[]): Color | null {
  let r = 0, g = 0, b = 0, count = 0;
  for (const { x, y } of places) if (reader.read(x, y)) { r += reader.r; g += reader.g; b += reader.b; count += 1; }
  return count === 0 ? null : [r / count, g / count, b / count];
}

/** An edge that goes on through the hole until the photo ends; null when the hole ends first. */
function wayOut(reader: Reader, from: Ray): Carried | null {
  const { p, d, reach, curve } = from;
  // A short stretch is enough: often the thing that is taken away has a neighbour close by. The grounds beside it decide.
  if (from.rough > 0.3 || reach < (curve === 0 ? 16 : 24) || from.clear < 1.5) return null;
  const kappa = (curve * Math.PI) / 180;
  const pose = (u: number): readonly [number, number, number, number] => arcPose(p, d.x, d.y, kappa, u);
  const at = (u: number, n = 0): Point => {
    const [cx, cy, tx, ty] = pose(u);
    return { x: cx - n * ty, y: cy + n * tx };
  };
  const role = (u: number): number => { const { x, y } = at(u); return reader.role(Math.round(x), Math.round(y)); };
  const limit = kappa === 0 ? 5 * reach : Math.min(5 * reach, 45 / Math.abs(curve));
  let u = 2;
  while (u < 8 && role(u) === FILL_KNOWN) u += 1;
  while (u <= limit && role(u) === FILL_HOLE) u += 1;
  const first = u;
  while (u - first <= NO_ROOM && role(u) === FILL_KNOWN) u += 1;
  if (first < 6 || (role(u) !== NOWHERE && role(u) !== FILL_IGNORED)) return null;
  if (u - first < 3) {
    // `stripTo` draws straight chords only; skip a curved border exit whose chord sagitta would drift off the rim.
    if (kappa !== 0 && (Math.abs(kappa) * u * u) / 8 > 2) return null;
    return { from, to: null, by: at(u), leaves: true };
  }
  // A narrow strip is left beyond the hole: the edge has to be seen again there, near the place it points to.
  const beside = (n: number): Color | null => meanAt(reader, Array.from({ length: u - first - 2 }, (_, k) => at(first + 1 + k, n)));
  const most = 2.5 + 0.03 * first;
  let best = STEP_MET, to: Ray | null = null;
  for (let n = -most; n <= most; n += 0.5) {
    const before = beside(n + 2), after = beside(n - 2);
    const met = before && after ? Math.min(1.2, stepMet(from, before, after)) * (1 - (0.3 * Math.abs(n)) / most) : 0;
    if (met <= best) continue;
    const end = at(first + 1, n);
    let back: Point;
    if (kappa === 0) {
      const long = Math.hypot(p.x - end.x, p.y - end.y);
      back = { x: (p.x - end.x) / long, y: (p.y - end.y) / long };
    } else {
      const [, , tx, ty] = pose(first + 1);
      back = { x: -tx, y: -ty };
    }
    best = met;
    // Looked at from there, its two sides change places.
    to = { ...from, p: end, d: back, before: after!, after: before!, reach: u - first, rough: 0, curve: -curve };
  }
  return to && { from, to, by: null };
}

/** A place on the outline: an edge comes to the hole there, or would leave the photo there. */
interface Place { readonly s: number; readonly ray: Ray; readonly out: Carried | null }

/**
 * Whether the grounds beside a line that leaves the photo are the ones seen next along the photo's end, as those of a wall
 * and its floor are. The edge of a picture on the wall has bare wall there on both sides: the picture ends in the hole.
 */
function betweenItsGrounds(reader: Reader, walk: readonly Point[], { s, ray }: Place, leaving: readonly Place[]): boolean {
  const seen = (way: number): Color | null => {
    const next: Point[] = [];
    for (let k = 1; k < walk.length && next.length < SEEN_NEXT; k += 1) {
      const n = (s + way * k + walk.length) % walk.length, point = walk[n]!;
      // Another line leaves the photo beside it: what lies between the two is not seen.
      if (leaving.some((other) => other.ray !== ray && other.s === n)) return null;
      if (k > 2 && reader.read(point.x, point.y)) next.push(point);
    }
    return meanAt(reader, next);
  };
  const before = seen(1), after = seen(-1);
  if (before && after) return stepMet(ray, before, after) > STEP_MET && apart(before, ray.before) < CHANGED && apart(after, ray.after) < CHANGED;
  // Seen on one side only: in another light a ground may look a little more like the other one.
  const [color, own, other] = before ? [before, ray.before, ray.after] : [after, ray.after, ray.before];
  return !color || apart(color, own) < Math.min(CHANGED, apart(color, other) + 20);
}

/** The lines on which the edges go on through the hole, so that no two cross. */
export function carriedThrough(reader: Reader, walk: readonly Point[], rays: readonly Ray[]): Carried[] {
  const nearest = ({ x, y }: Point): number => {
    const away = walk.map((point) => (point.x - x) ** 2 + (point.y - y) ** 2);
    return away.indexOf(Math.min(...away));
  };
  let places: Place[] = rays.map((ray) => ({ s: ray.s, ray, out: null }));
  for (const ray of rays) {
    // A cable or a rail that comes in on one side only ends at the hole.
    const out = barWidth(rays, ray) ? null : wayOut(reader, ray);
    if (out) places.push({ s: nearest(out.to?.p ?? out.by!), ray, out });
  }
  places.sort((a, b) => a.s - b.s || b.ray.s - a.ray.s);
  for (;;) {
    const lines = belongingTogether(reader, walk.length, rays, places);
    const leaving = places.filter(({ out }) => out && lines.includes(out));
    const wrong = leaving.find((place) => place.out!.leaves && !betweenItsGrounds(reader, walk, place, leaving));
    if (!wrong) return lines;
    places = places.filter((place) => place !== wrong);
  }
}

/** Which of these places belong together, so that no two lines cross. */
function belongingTogether(reader: Reader, length: number, rays: readonly Ray[], places: readonly Place[]): Carried[] {
  const n = places.length, { small } = reader;
  const at = (i: number, j: number): number => i * (n + 1) + j;
  const kinds = new Map<number, { readonly line: Carried | null; readonly evidence: number }>();
  // With more edges about, two line up by chance more easily.
  const least = 2.4 + 0.7 * Math.log(Math.max(1, (rays.length * (rays.length - 1)) / 6));
  const widths = places.map(({ ray }) => barWidth(rays, ray));
  const each = (visit: (i: number, j: number, from: Ray, to: Ray) => void): void => {
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
      const a = places[i]!, b = places[j]!, out = a.out ?? b.out;
      if (!out) visit(i, j, a.ray, b.ray);
      else if (a.ray === b.ray) kinds.set(at(i, j), { line: out, evidence: out.leaves ? GOES_ON : SEEN_AGAIN });
    }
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
    const edge = asOneEdge(reader, from, to, widths[i]!, widths[j]!), thing = asOneThing(length, from, to);
    const point = from.curve === 0 && to.curve === 0 ? corners.get(at(i, j)) : undefined;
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
    loose.delete(places[i]!.ray); loose.delete(places[k]!.ray);
    open.push([i + 1, k], [k + 1, j]);
  }
  // An edge left over goes on to the first line it meets, or ends in the corner it gave away.
  const segmentsOf = ({ from, to, by }: Carried): readonly (readonly [Point, Point])[] => {
    if (by || !to || (from.curve === 0 && to.curve === 0)) return [[from.p, by ?? to!.p], ...(by && to ? [[by, to.p] as const] : [])];
    const chord = Math.hypot(to.p.x - from.p.x, to.p.y - from.p.y);
    return Array.from({ length: 8 }, (_, k) => [hermiteAt(from, to, chord, k / 8), hermiteAt(from, to, chord, (k + 1) / 8)] as const);
  };
  const ends: Carried[] = [];
  for (const ray of loose) {
    // Do not project curved unpaired rays straight into carried arcs (e.g. an unpaired inner rim slashing into the outer rim).
    if (ray.curve !== 0 || ray.share < 0.6 || ray.rough > 0.5) continue;
    let near = Infinity, grazing = false;
    for (const line of lines) {
      const { by } = line;
      const isCurved = !by && line.to !== null && (line.from.curve !== 0 || line.to.curve !== 0);
      for (const [a, b] of segmentsOf(line)) {
        const vx = b.x - a.x, vy = b.y - a.y, cross = ray.d.x * vy - ray.d.y * vx;
        const u = ((a.x - ray.p.x) * vy - (a.y - ray.p.y) * vx) / cross, t = ((a.x - ray.p.x) * ray.d.y - (a.y - ray.p.y) * ray.d.x) / cross;
        const corner = by !== null && besides(by, ray.p, ray.d) <= SAME_POINT ? along(by, ray.p, ray.d) : Infinity;
        if (corner > 4 && corner < near) { near = corner; grazing = false; }
        if (u > 4 && t >= 0 && t <= 1 && u < near) {
          near = u;
          // Reject shallow grazing hits (< 30 deg on curved rims, < 15 deg on straight lines, matching `meeting`).
          grazing = Math.abs(cross) < (isCurved ? 0.5 : 0.25) * Math.hypot(vx, vy);
        }
      }
    }
    const by = { x: ray.p.x + near * ray.d.x, y: ray.p.y + near * ray.d.y };
    if (near <= 4 * ray.reach && !grazing && inHole(small, ray.p, by)) ends.push({ from: ray, to: null, by });
  }
  return [...lines, ...ends];
}
