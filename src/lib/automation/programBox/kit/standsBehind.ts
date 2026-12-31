/**
 * Whether a step of a line did what it says, told from the pixels before and after it: no model, nothing drawn, only in and round the changed
 * place. A real fold, a gleam, a shadow, leather or print of another color are no fault; in doubt there is none, or one with `sure` under 0.5.
 */
import { oklabOf } from '@/lib/color/oklab';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { Mask } from './maskOf';
import { HALF, nearestSet } from './maskPixels';
import { cut, readColor, type Box, type Picture } from './pictures';
import { thingTone } from './thingTone';

export interface LineFault { readonly kind: 'old color' | 'patchy' | 'wrong color' | 'spilled' | 'left over' | 'not there' | 'off its place'; /** In the photo's own pixels. */ readonly box: Box; /** 0 to 1 */ readonly strong: number; readonly sure: number; /** For the writer of the program: what is where, and what to do. */ readonly say: string }

type Lab = readonly [number, number, number];
const LINEAR = Float64Array.from({ length: 256 }, (_, channel) => { const s = channel / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
const labOf = (r: number, g: number, b: number): Lab => oklabOf(LINEAR[Math.round(r)]!, LINEAR[Math.round(g)]!, LINEAR[Math.round(b)]!);

/** The longer side of what is looked at has at most so many cells, each the mean of at most so many spots each way; so much around the place is looked at, in shares of its longer side. */
const CELLS = 400, SPOTS = 3, ROOM = 0.18;
interface Look { readonly by: number; readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly was: Float32Array; readonly now: Float32Array; readonly cover: Float32Array; readonly kept: Float32Array }

function lookAt(before: Picture, after: Picture, cover: Uint8Array, kept: Uint8Array | null, box: Box): Look {
  const room = Math.ceil(Math.max(box.right - box.left, box.bottom - box.top) * ROOM) + 4, l = Math.max(0, box.left - room), t = Math.max(0, box.top - room), r = Math.min(before.width, box.right + room), b = Math.min(before.height, box.bottom + room);
  const by = Math.max(1, Math.ceil(Math.max(r - l, b - t) / CELLS)), width = Math.max(1, Math.floor((r - l) / by)), height = Math.max(1, Math.floor((b - t) / by)), size = width * height, hop = Math.max(1, Math.floor(by / SPOTS));
  const look = { by, left: l, top: t, width, height, was: new Float32Array(size * 3), now: new Float32Array(size * 3), cover: new Float32Array(size), kept: new Float32Array(size) };
  const { data: one } = before, { data: two } = after, sum = new Float64Array(6), isSame = before === after;
  for (let y = 0, q = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, q += 1) {
    sum.fill(0);
    let many = 0, much = 0, stays = 0;
    for (let v = t + y * by; v < t + (y + 1) * by; v += hop) for (let u = l + x * by; u < l + (x + 1) * by; u += hop) {
      const p = v * before.width + u, at = p * 4;
      many += 1; much += cover[p]!; if (kept) stays += kept[p]!;
      sum[0]! += LINEAR[one[at]!]!; sum[1]! += LINEAR[one[at + 1]!]!; sum[2]! += LINEAR[one[at + 2]!]!;
      if (!isSame) { sum[3]! += LINEAR[two[at]!]!; sum[4]! += LINEAR[two[at + 1]!]!; sum[5]! += LINEAR[two[at + 2]!]!; }
    }
    look.cover[q] = much / many / 255; look.kept[q] = stays / many / 255;
    look.was.set(oklabOf(sum[0]! / many, sum[1]! / many, sum[2]! / many), q * 3);
    if (!isSame) look.now.set(oklabOf(sum[3]! / many, sum[4]! / many, sum[5]! / many), q * 3);
  }
  return look;
}
/** A hue counts for more than light, for a thing has its shade. */
const HUE = 1.6;
const apart = (one: ArrayLike<number>, p: number, other: ArrayLike<number>, q: number): number => Math.hypot(one[p * 3]! - other[q * 3]!, (one[p * 3 + 1]! - other[q * 3 + 1]!) * HUE, (one[p * 3 + 2]! - other[q * 3 + 2]!) * HUE);
/** A color is told by its strength for its light, so it is the same one in shade: the first two are how much less and more of it there may be, then how far aside, with so much more for what is nearly gray. Its light may be so much less and more. */
const LEAST_TINT = 0.5, MOST_TINT = 1.9, ASIDE = 0.3, GRAY = 0.035, DARKER = 0.45, LIGHTER = 1.5;
/** What has so little color for its light is told by its light, too, within these shares of it. */
const TINTED = 0.07, GRAY_LIGHT = [0.62, 1.3] as const;
function sameAs([light, a, b]: Lab): (of: ArrayLike<number>, q: number) => boolean {
  const u0 = a / light, v0 = b / light, tint = Math.hypot(u0, v0);
  return (of, q) => {
    const l = of[q * 3]!, u = of[q * 3 + 1]! / Math.max(l, 0.05), v = of[q * 3 + 2]! / Math.max(l, 0.05);
    if (tint < TINTED) return Math.hypot(u - u0, v - v0) < GRAY && l > light * GRAY_LIGHT[0] && l < light * GRAY_LIGHT[1];
    const along = (u * u0 + v * v0) / tint / tint;
    return l > light * DARKER && l < light * LIGHTER && along > LEAST_TINT && along < MOST_TINT && Math.abs(u * v0 - v * u0) / tint < ASIDE * tint * Math.max(1, along);
  };
}
/** What of these cells is of the main color, as `recolor` tells it. */
function mainOf(of: Float32Array, cells: readonly number[]): Lab {
  const at = (n: number): Lab => { const q = cells[n]! * 3; return [of[q]!, of[q + 1]!, of[q + 2]!]; }, numbered = new Uint8ClampedArray(cells.length * 4);
  // thingTone takes pixels: each has the number of its cell for a color, and is told that cell's own.
  cells.forEach((_, n) => { numbered[n * 4] = n >> 16; numbered[n * 4 + 1] = (n >> 8) & 255; numbered[n * 4 + 2] = n & 255; numbered[n * 4 + 3] = 255; });
  return thingTone(numbered, (r, g, b) => at((r << 16) | (g << 8) | b)).mean;
}

/** Of the way from the old color to the new one: with less than the first a cell stayed as it was, with more than the second it changed. A shorter way than NEAR shows nothing. */
const STAYED = 0.3, CHANGED = 0.5, NEAR = 0.05;
/** The photo runs on evenly over a border when its step there is below the first; the result has a new edge there from the second on, and from so many times the photo's own. */
const EVEN = 0.06, EDGE = 0.1, TIMES = 2;
/** Pieces smaller than this share of the thing are left alone, and smaller than so many cells; one larger than the thing itself is another thing, or a ground, of the same color. */
const PIECE = 0.004, LEAST = 12, ANOTHER = 0.6;
/** So much of the border of a piece has a new edge in the middle of an even surface: outside of the cover, and inside, where the thing was to change anyway. */
const CUT_OUTSIDE = 0.5, CUT_INSIDE = 0.15, /** So much of its border lies beside the new color, inside. */ BESIDE = 0.2;
const MOST = 4;

/** The largest step of the photo on the way: between two doors of one color a thin line counts. */
function stepOn(was: Float32Array, near: number, far: number, step: number): number { let most = 0; for (let q = near + step; q !== far + step; q += step) most = Math.max(most, apart(was, near, was, q)); return most; }

interface Piece { readonly id: number; readonly cells: number; readonly box: Box; readonly share: number; /** So much of it has the main color of the thing. */ readonly like: number; /** Of its border beside the change, how much is a new edge on an even surface; and how long both are. */ readonly cut: number; readonly long: number; readonly beside: number; readonly step: number; readonly inCover: number; readonly inKept: number }
/** The pieces of `is`, and how each lies against what `isOther` is. */
function piecesOf({ isLike, look, own: all }: Read, is: Uint8Array, isOther: (q: number) => boolean): { readonly pieces: readonly Piece[]; readonly labels: Int32Array } {
  const { height, now, was, width } = look, { components, labels } = labelComponents(is, width, height, 4), sums = new Float64Array((components.length + 1) * 7);
  for (let q = 0; q < is.length; q += 1) {
    const id = labels[q]!;
    if (!id) continue;
    const at = id * 7, x = q % width, y = (q - x) / width;
    sums[at + 4]! += look.cover[q]!; sums[at + 5]! += look.kept[q]!; sums[at + 6]! += Number(isLike(was, q));
    for (let side = 0; side < 4; side += 1) {
      const step = side === 0 ? -1 : side === 1 ? 1 : side === 2 ? -width : width, room = side < 2 ? Math.min(x, width - 1 - x) : Math.min(y, height - 1 - y);
      if (room < 3 || labels[q + step] === id) continue;
      sums[at]! += 1;
      // The border itself is a mixture: one cell inward is read against two or three outward.
      const far = isOther(q + step * 2) ? q + step * 2 : isOther(q + step * 3) ? q + step * 3 : -1;
      if (far < 0) continue;
      const near = labels[q - step] === id ? q - step : q, stood = stepOn(was, near, far, step), stands = apart(now, near, now, far);
      sums[at + 1]! += 1; sums[at + 3]! += stands;
      if (stood < EVEN && stands > Math.max(EDGE, stood * TIMES)) sums[at + 2]! += 1;
    }
  }
  const pieces = components.filter(({ pixels }) => pixels >= Math.max(LEAST, all * PIECE)).map(({ box, id, pixels }): Piece => {
    const at = id * 7, [border, beside, cut, steps, inCover, inKept, like] = sums.subarray(at, at + 7) as unknown as [number, number, number, number, number, number, number];
    return { id, cells: pixels, share: pixels / Math.max(1, all), long: beside, cut: cut / Math.max(1, beside), beside: beside / Math.max(1, border), step: steps / Math.max(1, beside), inCover: inCover / pixels, inKept: inKept / pixels, like: like / pixels, box: boxOf(look, box) };
  });
  return { labels, pieces: pieces.sort((one, other) => other.cells - one.cells) };
}
const boxOf = ({ by, left, top }: Look, { height, width, x, y }: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }): Box => ({ left: left + x * by, top: top + y * by, right: left + (x + width) * by, bottom: top + (y + height) * by });
/** In words, seen from the middle of the whole. */
function sideOf(box: Box, whole: Box): string {
  const u = ((box.left + box.right) / 2 - whole.left) / Math.max(1, whole.right - whole.left), v = ((box.top + box.bottom) / 2 - whole.top) / Math.max(1, whole.bottom - whole.top);
  return `at the ${[v < 0.33 ? 'top' : v > 0.67 ? 'bottom' : '', u < 0.33 ? 'left' : u > 0.67 ? 'right' : ''].filter(Boolean).join(' ') || 'middle'}`;
}
const missed = (where: string, share: number): string => `The new color ends in the middle of a surface ${where}: a piece there, ${percent(share)} of the thing, was missed and still has the old color. Take the whole thing, find('…', box) with a little room around it, or its outline.`;
const TAKEN_IN = 'took in a piece of the ground';
const takenIn = (where: string): string => `The cut ${TAKEN_IN} ${where}, and that has the new color now: a closer box, or an outline of the thing.`;
const middle = (all: number[]): number => all.sort((one, other) => one - other)[all.length >> 1] ?? 0;
const upTo = (value: number): number => Math.min(1, Math.max(0, value));
const percent = (share: number): string => `${Math.max(1, Math.round(share * 100)).toString()} %`;

interface Read { readonly look: Look; readonly box: Box; readonly main: Lab; readonly isLike: (of: ArrayLike<number>, q: number) => boolean; readonly own: number }
/** The thing in its cover, and its main color; null where there is too little of it. */
function read(before: Picture, after: Picture, cover: Uint8Array, kept: Uint8Array | null): Read | null {
  const { box } = new Mask(before, cover);
  if (!box.right) return null;
  const look = lookAt(before, after, cover, kept, box), body: number[] = [];
  for (const least of [0.9, 0.5]) if (body.length < LEAST) for (let q = 0; q < look.cover.length; q += 1) if (look.cover[q]! > least && look.kept[q]! < 0.1) body.push(q);
  if (body.length < LEAST) return null;
  const main = mainOf(look.was, body), isLike = sameAs(main);
  return { look, box, main, isLike, own: body.reduce((sum, q) => sum + Number(isLike(look.was, q)), 0) };
}

/** After `color`. `cover`: what was to change, 0 to 255 for each pixel; `kept`: what was named to stay. */
export function afterColor(before: Picture, after: Picture, { color, cover, kept }: { readonly cover: Uint8Array; readonly kept: Uint8Array | null; readonly color: string }): LineFault[] {
  const seen = read(before, after, cover, kept);
  if (!seen) return [];
  const { box, isLike, look, main } = seen, { now, was } = look, size = look.cover.length, asked = labOf(...readColor(color)), way = apart(main, 0, asked, 0), faults: LineFault[] = [];
  if (way < NEAR) return [];
  const moved = Float32Array.from({ length: size }, (_, q) => apart(was, q, now, q)), hasChanged = (q: number): boolean => moved[q]! > way * CHANGED, hasStayed = (q: number): boolean => moved[q]! < way * STAYED;
  const old = Uint8Array.from({ length: size }, (_, q) => Number(hasStayed(q) && isLike(was, q)));
  for (const one of piecesOf(seen, old, hasChanged).pieces) {
    const isKept = one.inKept > 0.5, isInside = one.inCover > 0.5 && !isKept, where = sideOf(one.box, box);
    if (one.share > ANOTHER && !isInside) continue;
    if (isInside ? one.cut < CUT_INSIDE || one.beside < BESIDE : one.cut < CUT_OUTSIDE || one.long * one.cut < LEAST / 2) continue;
    faults.push({
      kind: 'old color', box: one.box, strong: upTo(one.step / 0.25) * upTo(Math.sqrt(one.share / 0.05)), sure: Math.min(0.95, 0.4 + 0.35 * upTo(one.cut / (isInside ? 0.4 : 0.9)) + 0.2 * upTo(one.share / 0.02)),
      say: isKept ? `What was to stay ${where} holds some of the thing itself, ${percent(one.share)} of it, and that kept its old color: name what stays, {keep: find('the label', box)}, or draw its outline close round it.`
        : isInside ? `A piece ${where}, ${percent(one.share)} of the thing, still has its old color, though it was to change: give the whole thing with find('…', box), or this piece a step of its own.`
          : missed(where, one.share),
    });
  }
  const came = [0, 1, 2].map((c) => middle(Array.from({ length: size }, (_, q) => q).filter((q) => look.cover[q]! > 0.5 && hasChanged(q) && isLike(was, q)).map((q) => now[q * 3 + c]!))) as unknown as Lab;
  faults.push(...cutThrough(seen, hasChanged, hasStayed));
  faults.push(...spilledOver(seen, moved, way, came), ...inIslands(seen, hasChanged, hasStayed), ...offColor(seen, came, asked, color));
  return told(faults);
}
/** The surest first, and one place once. */
function told(faults: readonly LineFault[]): LineFault[] {
  const out: LineFault[] = [];
  for (const one of [...faults].sort((a, b) => b.sure - a.sure || b.strong - a.strong)) if (out.length < MOST && !out.some(({ box, kind }) => kind === one.kind && inside(one.box, box) > 0.6)) out.push(one);
  return out;
}
/** So much of the first box lies in the other. */
const inside = (one: Box, other: Box): number => Math.max(0, Math.min(one.right, other.right) - Math.max(one.left, other.left)) * Math.max(0, Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top)) / Math.max(1, (one.right - one.left) * (one.bottom - one.top));

/** The new color far from the cover, stronger than any light that a thing throws on its ground; or on a piece of the ground that the cover took in. */
const THROWN = 0.09, TOWARD = 0.5, IN_OTHER = 0.35;
function spilledOver(seen: Read, moved: Float32Array, way: number, came: Lab): LineFault[] {
  const { box, isLike, look } = seen, { cover, now, was } = look, size = cover.length, isOut = new Uint8Array(size), isIn = new Uint8Array(size), faults: LineFault[] = [];
  for (let q = 0; q < size; q += 1) {
    if (cover[q]! < 0.02) isOut[q] = Number(moved[q]! > Math.max(THROWN, way * IN_OTHER) && apart(now, q, came, 0) < apart(was, q, came, 0) * TOWARD);
    else if (cover[q]! > 0.5 && moved[q]! > Math.max(THROWN, way * IN_OTHER) && !isLike(was, q)) isIn[q] = 1;
  }
  const fault = (one: Piece, say: string): LineFault => ({ kind: 'spilled', box: one.box, strong: upTo(one.step / 0.25) * upTo(Math.sqrt(one.share / 0.05)), sure: Math.min(0.9, 0.4 + 0.3 * upTo(one.cut) + 0.2 * upTo(one.share / 0.02)), say });
  for (const one of piecesOf(seen, isOut, (q) => moved[q]! < way * STAYED).pieces) {
    const sure = Math.min(0.9, 0.55 + 0.35 * upTo(one.share / 0.02));
    // A hole in the cover got the light that the new color throws, and is half of both.
    faults.push(one.like > 0.5 ? { ...fault(one, missed(sideOf(one.box, box), one.share)), kind: 'old color', sure } : { ...fault(one, `The new color lies outside of the thing ${sideOf(one.box, box)}, too: keep it in with only(place) or an outline.`), sure });
  }
  for (const one of piecesOf(seen, isIn, (q) => cover[q]! < 0.1 && moved[q]! < way * STAYED).pieces) if (one.share < ANOTHER && one.cut >= CUT_OUTSIDE && one.long * one.cut >= LEAST / 2 && one.beside >= BESIDE) faults.push(fault(one, takenIn(sideOf(one.box, box))));
  return faults;
}

/** What lies between islands of a part is all right when it is the ground of a pattern, as between letters: then it is there around them, too, or has another hue. */
const BETWEEN = 0.2, ONE_PIECE = 0.6, KIN = Math.cos(80 / 180 * Math.PI), COLORED = 0.05, AROUND = 0.03;
function inIslands({ box, look, main }: Read, hasChanged: (q: number) => boolean, hasStayed: (q: number) => boolean): LineFault[] {
  const { cover, height, kept, was, width } = look, size = cover.length, on = Uint8Array.from({ length: size }, (_, q) => Number(cover[q]! > 0.5 && hasChanged(q))), { components } = labelComponents(on, width, height, 8), all = on.reduce((sum, is) => sum + is, 0);
  if (all < LEAST * 4 || Math.hypot(main[1], main[2]) < COLORED || components.some(({ pixels }) => pixels > all * ONE_PIECE)) return [];
  let rim = 0;
  for (let q = width; q < size - width; q += 1) if (on[q] && !(on[q - 1]! & on[q + 1]! & on[q - width]! & on[q + width]!)) rim += 1;
  // Closed over gaps as wide as the islands themselves.
  const by = Math.max(2, Math.round(all / Math.max(1, rim) * 2)), grid = { width, height }, wide = nearestSet(on, grid, by), hull = Uint8Array.from({ length: size }, (_, q) => Number(wide.far(q) <= by * by)), out = nearestSet(hull.map((is) => 1 - is), grid, by), around = new Map<number, number>(), binOf = (q: number): number => Math.round(was[q * 3]! * 12) * 10_000 + Math.round(was[q * 3 + 1]! * 25 + 50) * 100 + Math.round(was[q * 3 + 2]! * 25 + 50);
  let ring = 0;
  for (let q = 0; q < size; q += 1) if (!hull[q] && wide.far(q) <= (by * 3) ** 2) { ring += 1; around.set(binOf(q), (around.get(binOf(q)) ?? 0) + 1); }
  let between = 0, left = width, top = height, right = 0, bottom = 0;
  for (let q = 0; q < size; q += 1) {
    if (on[q] || !hull[q] || out.far(q) <= (by - 1) ** 2 || !hasStayed(q) || kept[q]! > 0.5) continue;
    const a = was[q * 3 + 1]!, b = was[q * 3 + 2]!, long = Math.hypot(a, b);
    if (long < COLORED || (a * main[1] + b * main[2]) / long / Math.hypot(main[1], main[2]) < KIN || (around.get(binOf(q)) ?? 0) > ring * AROUND) continue;
    const x = q % width, y = (q - x) / width;
    between += 1; left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
  }
  if (between < all * BETWEEN) return [];
  return [{ kind: 'patchy', box: boxOf(look, { x: left, y: top, width: right - left, height: bottom - top }), strong: upTo(between / all), sure: Math.min(0.9, 0.45 + 0.4 * upTo(between / all / 0.5)), say: `The new color came out in ${components.length.toString()} spots with others of a like color between them that kept theirs ${sideOf(boxOf(look, { x: left, y: top, width: right - left, height: bottom - top }), box)}: this part has several colors. Take all of it by its outline, find('…', [[x, y], [x, y], …]), and not by one color.` }];
}

/** So much lighter or darker than asked, or so far off in hue, in degrees, where both have one: then nobody would call it that color. */
const OFF_LIGHT = [0.12, 0.2] as const, OFF_HUE = [22, 45] as const;
function offColor({ box, own }: Read, came: Lab, asked: Lab, color: string): LineFault[] {
  if (own < LEAST) return [];
  const light = came[0] - asked[0], one = Math.hypot(came[1], came[2]), other = Math.hypot(asked[1], asked[2]), hue = one > COLORED && other > COLORED ? Math.acos(Math.max(-1, Math.min(1, (came[1] * asked[1] + came[2] * asked[2]) / one / other))) * 180 / Math.PI : 0, pale = other > COLORED ? 1 - one / other : 0;
  const much = Math.max((Math.abs(light) - OFF_LIGHT[0]) / (OFF_LIGHT[1] - OFF_LIGHT[0]), (hue - OFF_HUE[0]) / (OFF_HUE[1] - OFF_HUE[0]), (pale - 0.5) / 0.3);
  if (much <= 0) return [];
  return [{ kind: 'wrong color', box, strong: upTo(much), sure: Math.min(0.9, 0.5 + 0.4 * upTo(much)), say: `It was to be ${color}, but its middle came out ${Math.abs(light) > OFF_LIGHT[0] ? light > 0 ? 'much lighter' : 'much darker' : pale > 0.5 ? 'nearly gray' : 'in another hue'}: things of very different light are in one cut, as a dark window in a door. Give each a step of its own.` }];
}


/** A new edge through an even surface, so many cells long and in shares of the way round the thing; on which side of it something is wrong tells the photo: its color there is that of the thing's rim nearby or that of the ground, so much nearer to the one. */
const RUN = 14, RUN_SHARE = 0.015, NEARER = 0.45, /** A pale plate on pale stone has a rim as faint as that, so ground must be plainly ground. */ AS_GROUND = 0.13, RIM = 60, /** The piece has that color, so much nearer to it than to the other side; and it is no thin line. */ OF_IT = 0.35, THICK = 4, CLEAR = 0.05, /** A shadow or a frame of the same color goes on far from the edge; a piece is no longer than its edge, in shares of the root of its size. */ CLOSE = 1.25;
function cutThrough({ box, look, own }: Read, hasChanged: (q: number) => boolean, hasStayed: (q: number) => boolean): LineFault[] {
  const { height, now, was, width } = look, size = look.cover.length, line = new Uint8Array(size), cut: (readonly [inner: number, outer: number])[] = [], inner: number[] = [], outer: number[] = [];
  for (let y = 4; y < height - 4; y += 1) for (let x = 4; x < width - 4; x += 1) {
    const q = y * width + x;
    if (!hasChanged(q)) continue;
    for (const step of [-1, 1, -width, width]) {
      if (hasChanged(q + step)) continue;
      const far = hasStayed(q + step * 2) ? q + step * 2 : hasStayed(q + step * 3) ? q + step * 3 : -1;
      if (far < 0) continue;
      const near = hasChanged(q - step) ? q - step : q, stood = stepOn(was, near, far, step);
      if (stood < EVEN && apart(now, near, now, far) > Math.max(EDGE, stood * TIMES)) { cut.push([near, far]); for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) { line[near + v * width + u] = 1; line[far + v * width + u] = 1; } }
      else { inner.push(near); outer.push(far); }
    }
  }
  const { labels } = labelComponents(line, width, height, 8), runs = new Map<number, (readonly [number, number])[]>(), found: LineFault[] = [], least = Math.max(RUN, (inner.length + cut.length) * RUN_SHARE);
  for (const one of cut) { const id = labels[one[0]]!; (runs.get(id) ?? runs.set(id, []).get(id)!).push(one); }
  if (inner.length < RUN) return [];
  const stayed = labelComponents(Uint8Array.from({ length: size }, (_, q) => Number(hasStayed(q))), width, height, 4), goesOn = new Uint8Array(stayed.components.length + 1);
  for (const { id, pixels, touchesFrame } of stayed.components) goesOn[id] = Number(touchesFrame || pixels > own * ANOTHER);
  for (const run of runs.values()) {
    if (run.length < least) continue;
    const x = middle(run.map(([, q]) => q % width)), y = middle(run.map(([, q]) => Math.floor(q / width))), is = [0, 1, 2].map((c) => middle(run.map(([, q]) => was[q * 3 + c]!)));
    // Against the rim nearby, for light falls off along a thing and its ground.
    const to = (rim: readonly number[]): number => middle(rim.map((q) => [Math.hypot(q % width - x, Math.floor(q / width) - y), q] as const).sort((one, other) => one[0] - other[0]).slice(0, RIM).map(([, q]) => apart(was, q, is, 0))), toThing = to(inner), toGround = to(outer), isMissed = toThing < toGround * NEARER, isTaken = toGround < toThing * AS_GROUND && run.filter(([, q]) => goesOn[stayed.labels[q]!]).length > run.length / 2;
    if (!isMissed && !isTaken) continue;
    const near = Math.max(toThing, toGround) * OF_IT, front = run.map(([one, other]) => (isMissed ? other : one)), seenAt = new Uint8Array(size), isOf = isMissed ? hasStayed : hasChanged;
    let count = 0, left = width, top = height, right = 0, bottom = 0;
    while (front.length) {
      const q = front.pop()!;
      if (seenAt[q] || !isOf(q) || apart(was, q, is, 0) > near) continue;
      seenAt[q] = 1; count += 1;
      const u = q % width, v = (q - u) / width;
      left = Math.min(left, u); right = Math.max(right, u + 1); top = Math.min(top, v); bottom = Math.max(bottom, v + 1);
      if (u > 0) front.push(q - 1); if (u < width - 1) front.push(q + 1); if (v > 0) front.push(q - width); if (v < height - 1) front.push(q + width);
    }
    const share = count / Math.max(1, own), at = boxOf(look, { x: left, y: top, width: right - left, height: bottom - top });
    if (share < PIECE || share > ANOTHER || count < run.length * THICK || run.length < Math.sqrt(count) * CLOSE || Math.max(toThing, toGround) < CLEAR) continue;
    found.push({ kind: isMissed ? 'old color' : 'spilled', box: at, strong: upTo(Math.sqrt(share / 0.05)), sure: Math.min(0.9, 0.5 + 0.2 * upTo(run.length / 60) + 0.2 * upTo(share / 0.02)), say: isMissed ? missed(sideOf(at, box), share) : takenIn(sideOf(at, box)) });
  }
  return found;
}

/** A place is worked on at so many cells at most; and so far around it is read what is thing and what is ground, in shares of its longer side. */
const WORKED = 160_000, AROUND_IT = 0.3, /** One fault adds no more than this share of the cover: else it ran on into something else of the same color. */ MOST_MORE = 0.4, /** A flat way costs a little, too: else a flaw in the photo would lead round a corner. */ FLAT = 0.004;
/** Whether each open cell hangs together with the thing or with the ground: the way there with the fewest and smallest steps of the photo tells it. `is`: 1 thing, 2 ground, 0 open, 3 nobody's. */
function belonging(lab: Float32Array, is: Uint8Array, width: number): Uint8Array {
  const out = is.slice(), cost = new Float32Array(is.length).fill(Infinity), SLOTS = 4096, slots: number[][] = [];
  const push = (q: number, far: number, label: number): void => { if (far >= cost[q]!) return; cost[q] = far; out[q] = label; (slots[Math.min(SLOTS, Math.floor(far * 400))] ??= []).push(q); };
  for (let q = 0; q < is.length; q += 1) if (is[q] === 1 || is[q] === 2) push(q, 0, is[q]!);
  for (let slot = 0; slot < slots.length; slot += 1) for (let list = slots[slot]; list?.length;) {
    const q = list.pop()!, x = q % width, far = cost[q]!;
    if (Math.min(SLOTS, Math.floor(far * 400)) < slot) continue;
    for (const next of [x > 0 ? q - 1 : -1, x < width - 1 ? q + 1 : -1, q - width, q + width]) if (next >= 0 && next < is.length && is[next] === 0) push(next, far + FLAT + apart(lab, q, lab, next) ** 2 * 20, out[q]!);
  }
  return out;
}

/** A cover repaired where faults said that it is wrong, from the photo's own pixels: what was missed is joined, ground that was taken in goes, islands become one. Null when it cannot be better: then the color stopped inside of the cover, and `oneTone` helps. */
export function betterCover(photo: Picture, cover: Uint8Array, faults: readonly LineFault[]): Uint8Array | null {
  let now = cover;
  for (const { box, kind, say } of faults) if (kind === 'old color' || kind === 'patchy' || (kind === 'spilled' && say.includes(TAKEN_IN))) now = mended(photo, now, box, kind);
  let more = 0;
  for (let p = 0; p < cover.length; p += 1) if (Math.abs(now[p]! - cover[p]!) > 127) more += 1;
  return more < LEAST ? null : now;
}
function mended(photo: Picture, cover: Uint8Array, box: Box, kind: LineFault['kind']): Uint8Array {
  const room = Math.max(6, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * AROUND_IT)), l = Math.max(0, box.left - room), t = Math.max(0, box.top - room), r = Math.min(photo.width, box.right + room), b = Math.min(photo.height, box.bottom + room);
  const by = Math.max(1, Math.ceil(Math.sqrt((r - l) * (b - t) / WORKED))), width = Math.floor((r - l) / by), height = Math.floor((b - t) / by), size = width * height, lab = new Float32Array(size * 3), is = new Uint8Array(size), sum = [0, 0, 0];
  // The half-dyed rim of a hole lies outside of what the fault names: around it everything is open, and ground begins beyond.
  const isMissed = kind !== 'spilled', open = kind === 'old color' ? room / 2 : 0;
  for (let q = 0; q < size; q += 1) {
    const x = l + (q % width) * by, y = t + Math.floor(q / width) * by, isIn = x + by > box.left - open && x < box.right + open && y + by > box.top - open && y < box.bottom + open;
    let much = 0; sum.fill(0);
    for (let v = y; v < y + by; v += 1) for (let u = x; u < x + by; u += 1) { const p = v * photo.width + u; much += cover[p]!; for (let c = 0; c < 3; c += 1) sum[c]! += LINEAR[photo.data[p * 4 + c]!]!; }
    much /= by * by;
    lab.set(oklabOf(sum[0]! / by / by, sum[1]! / by / by, sum[2]! / by / by), q * 3);
    is[q] = isMissed ? (much > 230 ? 1 : isIn ? 0 : much < 25 ? 2 : 3) : (much < 25 ? 2 : isIn ? 0 : much > 230 ? 1 : 3);
  }
  // What the cover encloses on all sides holds no ground; what has another color there, like the coffee in a cup, stays out.
  const thing = [...is.keys()].filter((q) => is[q] === 1), isOwn = thing.length ? sameAs(mainOf(lab, thing)) : (): boolean => true;
  if (kind === 'old color') { const { components, labels } = labelComponents(Uint8Array.from(is, (one) => Number(one !== 1)), width, height, 4), isHole = new Set(components.filter(({ touchesFrame }) => !touchesFrame).map(({ id }) => id)); for (let q = 0; q < size; q += 1) if (is[q] !== 1 && isHole.has(labels[q]!)) is[q] = isOwn(lab, q) ? 0 : 2; }
  const of = kind === 'patchy' ? joined(lab, is, width, height) : belonging(lab, is, width), out = cover.slice();
  for (let q = 0; q < size; q += 1) {
    if (is[q] !== 0) continue;
    const x = l + (q % width) * by, y = t + Math.floor(q / width) * by;
    for (let v = y; v < y + by; v += 1) for (let u = x; u < x + by; u += 1) { const p = v * photo.width + u; if (isMissed ? of[q] === 1 : of[q] === 2) out[p] = isMissed ? 255 : 0; }
  }
  let more = 0, all = 0;
  for (let p = 0; p < out.length; p += 1) { all += Number(cover[p]! >= HALF); more += Number(out[p] !== cover[p]); }
  if (more > all * MOST_MORE) return cover;
  // The new part of the rim goes along the photo's own edge; the rest of it stays as it was.
  const w = r - l, h = b - t, part = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) part.set(out.subarray((y + t) * photo.width + l, (y + t) * photo.width + r), y * w);
  const whole = new Mask(cut(photo, { left: l + (photo.left || 0), top: t + (photo.top || 0), right: r + (photo.left || 0), bottom: b + (photo.top || 0) }), part).fillHoles(), rim = whole.toEdge(Math.max(3, by * 2)).data;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = (y + t) * photo.width + x + l, q = y * w + x, isNear = x + l >= box.left - open - by && x + l < box.right + open + by && y + t >= box.top - open - by && y + t < box.bottom + open + by;
    if (isNear) out[p] = isMissed ? Math.max(cover[p]!, rim[q]!) : Math.min(cover[p]!, rim[q]!);
  }
  return out;
}
/** Between islands of one part all is its own that has not the color of what lies around them. */
const UNLIKE = 0.07;
function joined(lab: Float32Array, is: Uint8Array, width: number, height: number): Uint8Array {
  const size = is.length, on = Uint8Array.from(is, (one) => Number(one === 1)), all = on.reduce((sum, one) => sum + one, 0);
  let rim = 0;
  for (let q = width; q < size - width; q += 1) if (on[q] && !(on[q - 1]! & on[q + 1]! & on[q - width]! & on[q + width]!)) rim += 1;
  const by = Math.max(3, Math.round(all / Math.max(1, rim) * 3)), grid = { width, height }, near = nearestSet(on, grid, by * 3), out = is.slice(), ground: number[] = [];
  for (let q = 0; q < size; q += 1) { const far = near.far(q); if (far > (by * 1.6) ** 2 && far < (by * 3) ** 2) ground.push(q); }
  const hop = Math.max(1, Math.floor(ground.length / 400)), some = ground.filter((_, n) => n % hop === 0);
  for (let q = 0; q < size; q += 1) if (!is[q] && near.far(q) <= by * by) { let least = Infinity; for (const one of some) least = Math.min(least, apart(lab, q, lab, one)); if (least > UNLIKE) out[q] = 1; }
  return out;
}

/** The photo with what lies in the cover in its own light but without its colors. Of a thing that has several, an opal or a sole with a grayer heel, `recolor` changes the main one only; cut out of this picture it takes the new color as a whole. */
export function oneTone(photo: Picture, cover: Uint8Array): Picture {
  const data = photo.data.slice();
  for (let p = 0; p < cover.length; p += 1) {
    if (!cover[p]) continue;
    const at = p * 4, light = labOf(data[at]!, data[at + 1]!, data[at + 2]!)[0] ** 3, gray = 255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055);
    for (let c = 0; c < 3; c += 1) data[at + c] = data[at + c]! + (gray - data[at + c]!) * cover[p]! / 255;
  }
  return { ...photo, data };
}
