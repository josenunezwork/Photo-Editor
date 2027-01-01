/**
 * Whether a step of a line did what it says, told from the pixels before and after it: no model, nothing drawn, only in and round the changed
 * place. A real fold, a gleam, a shadow, leather or print of another color are no fault; in doubt there is none, or one with `sure` under 0.5.
 */
import { oklabOf } from '@/lib/color/oklab';
import { applyHomography, homographyFromUnitSquare, type QuadCorners } from '@/lib/homography';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { squaresAlike } from '@/lib/pixelOps/squaresAlike';
import { placeLook, softSays } from './clearMask';
import { patchesIn } from './clearTold';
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
  return isSame ? { ...look, now: look.was } : look;
}
/** A hue counts for more than light, for a thing has its shade. */
const HUE = 1.6;
const apart = (one: ArrayLike<number>, p: number, other: ArrayLike<number>, q: number): number => Math.hypot(one[p * 3]! - other[q * 3]!, (one[p * 3 + 1]! - other[q * 3 + 1]!) * HUE, (one[p * 3 + 2]! - other[q * 3 + 2]!) * HUE);
/** A color is told by its strength for its light, so it is the same one in shade: the first two are how much less and more of it there may be, then how far aside, with so much more for what is nearly gray. Its light may be so much less and more. */
const LEAST_TINT = 0.5, MOST_TINT = 1.9, ASIDE = 0.3, GRAY = 0.035, DARKER = 0.45, LIGHTER = 1.5;
/** What has so little color for its light is told by its light, too, within these shares of it. */
const TINTED = 0.07, GRAY_LIGHT = [0.62, 1.3] as const;
/** So dark is a shadow on any ground, and a black thing as well: what was missed or taken in there nobody can tell, and nothing is said. */
const NIGHT = 0.2;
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
const MOST = 4, OTHER_TINT = 0.1;
/** However little of a large piece in the cover lies beside the new color: with less of a change than the second it is as it was. It is cut off at the cover, for a ground of the same color runs on from it. */
const LARGE = 0.08, AS_IT_WAS = 0.02;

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
const middle = (all: ArrayLike<number>): number => Float32Array.from(all).sort()[all.length >> 1] ?? 0;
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
  const moved = new Float32Array(size).map((_, q) => apart(was, q, now, q)), hasChanged = (q: number): boolean => moved[q]! > way * CHANGED, hasStayed = (q: number): boolean => moved[q]! < way * STAYED;
  const old = new Uint8Array(size).map((_, q) => Number(hasStayed(q) && isLike(was, q)));
  const dyed: number[] = [];
  for (let q = 0; q < size; q += 1) if (look.cover[q]! > 0.5 && hasChanged(q) && isLike(was, q)) dyed.push(q);
  const tintOf = (cells: readonly number[]): readonly number[] => [1, 2].map((c) => middle(cells.map((q) => was[q * 3 + c]! / Math.max(0.05, was[q * 3]!)))), own = tintOf(dyed), { labels, pieces } = piecesOf(seen, old, hasChanged);
  // And what is near the new color already needs no change.
  const isAsItWas = (cells: readonly number[]): boolean => middle(cells.map((q) => moved[q]!)) < AS_IT_WAS && apart([0, 1, 2].map((c) => middle(cells.map((q) => was[q * 3 + c]!))), 0, asked, 0) > way * CHANGED;
  const stillOld = ({ box: at, share }: Piece): string => `A piece ${sideOf(at, box)}, ${percent(Math.min(1, share))} of the thing, still has its old color, though it was to change: give the whole thing with find('…', box), or this piece a step of its own.`;
  const inner = piecesOf(seen, old.map((is, q) => Number(is && look.cover[q]! > 0.5)), hasChanged);
  for (const one of inner.pieces) if (one.share >= LARGE && one.inKept <= 0.5 && isAsItWas([...inner.labels.keys()].filter((q) => inner.labels[q] === one.id))) faults.push({ kind: 'old color', box: one.box, strong: upTo(Math.sqrt(one.share / 0.05)), sure: 0.95, say: stillOld(one) });
  for (const one of pieces) {
    const isKept = one.inKept > 0.5, isInside = one.inCover > 0.5 && !isKept, where = sideOf(one.box, box);
    if (one.share > ANOTHER && !isInside) continue;
    if (isInside ? one.cut < CUT_INSIDE || one.beside < BESIDE : one.cut < CUT_OUTSIDE || one.long * one.cut < LEAST / 2) continue;
    // A leg under a red hem is nearly red, too: what only touches the thing, or has a tint of its own, is no piece of it.
    if (!isInside && !isKept) { const tint = tintOf([...labels.keys()].filter((q) => labels[q] === one.id)); if (one.long < Math.sqrt(one.cells) * CLOSE || Math.hypot(tint[0]! - own[0]!, tint[1]! - own[1]!) > OTHER_TINT) continue; }
    faults.push({
      kind: 'old color', box: one.box, strong: upTo(one.step / 0.25) * upTo(Math.sqrt(one.share / 0.05)), sure: Math.min(0.95, 0.4 + 0.35 * upTo(one.cut / (isInside ? 0.4 : 0.9)) + 0.2 * upTo(one.share / 0.02)),
      say: isKept ? `What was to stay ${where} holds some of the thing itself, ${percent(one.share)} of it, and that kept its old color: name what stays, {keep: find('the label', box)}, or draw its outline close round it.`
        : isInside ? stillOld(one)
          : missed(where, one.share),
    });
  }
  const came = [0, 1, 2].map((c) => middle(dyed.map((q) => now[q * 3 + c]!))) as unknown as Lab;
  faults.push(...cutThrough(seen, hasChanged, hasStayed));
  faults.push(...spilledOver(seen, moved, way, came), ...inIslands(seen, hasChanged, hasStayed), ...offColor(seen, came, asked, color));
  return told(faults);
}
/** A filling that does not fit has one and the same step of light all the way round; an edge of the ground itself changes its sign. In so many parts of the way round, so many of them alike, and as much more than the ground has beside it. */
const PARTS = 16, ALIKE = 0.8, STEP = 0.014, OVER = 1.6;
function stepRound({ now, width }: Look, pairs: readonly (readonly [near: number, far: number, step: number])[]): { readonly much: number; readonly isAlike: boolean; readonly shows: boolean } {
  const mid = [0, 1].map((n) => pairs.reduce((sum, [q]) => sum + (n ? Math.floor(q / width) : q % width), 0) / Math.max(1, pairs.length)), light = (q: number): number => now[q * 3]!;
  const parts = Array.from({ length: PARTS }, () => ({ at: [] as number[], beside: [] as number[] }));
  for (const [near, far, step] of pairs) { const part = parts[Math.floor((Math.atan2(Math.floor(near / width) - mid[1]!, near % width - mid[0]!) / Math.PI / 2 + 0.5) * PARTS) % PARTS]!; part.at.push(light(near) - light(far)); part.beside.push(light(far) - light(far + step * 2)); }
  const mean = (all: readonly number[]): number => all.reduce((sum, one) => sum + one, 0) / all.length, full = parts.filter(({ at }) => at.length > 2), steps = full.map(({ at }) => mean(at)), much = middle(steps), rough = middle(full.map(({ beside }) => Math.abs(mean(beside))));
  const isAlike = full.length >= PARTS / 2 && steps.filter((one) => one * much > 0).length >= full.length * ALIKE;
  return { much, isAlike, shows: isAlike && Math.abs(much) >= Math.max(STEP, rough * OVER) };
}
/** Of what went: where it ran on evenly over the edge of the cover and now breaks off there. So many cells along the edge at least; a filled place shows from so many times on what `patchesIn` begins with. */
const BREAK = 8, RESEMBLES = 0.06, /** A softer patch no eye sees. */ SEEN = 0.04;
/** The steps in which shades are told apart, for one of light; the ground is read from so many cells beside the cover on, a shade in less than this share of it is a stray, and fewer cells tell nothing. */
const TONES = 20, AROUND_COVER = 3, COMMON = 0.001, GROUND = 40, /** Nearer to what stood there than to the ground, by this, and at least so much of the cover: then it is still there. */ AS_BEFORE = 0.6, STANDS = 0.01;
/** With less light and dark than this a thing is plain; one in the ground's own color still stands there when its light and dark is the same as before, and so many times what the ground has. */
const PLAIN = 4e-6, UNCHANGED = 0.8, MORE = 2, /** Of the squares of the ground those with the most count, as where a wall meets a table. */ MOST_OF = 0.98;
/** One number for each shade of color, with room for the next one on each side. */
const shadeIn = (of: Float32Array, q: number): number => Math.floor(of[q * 3]! * TONES + 0.5) * 10_000 + Math.floor(of[q * 3 + 1]! * HUE * TONES + 0.5) * 100 + Math.floor(of[q * 3 + 2]! * HUE * TONES + 0.5);
/** The shades of these cells of which there are more than strays, by this share, and the next ones to them. */
function shadesNear(of: Float32Array, cells: readonly number[], common: number): Set<number> {
  const many = new Map<number, number>(), near = new Set<number>(), least = Math.max(2, cells.length * common);
  for (const q of cells) { const shade = shadeIn(of, q); many.set(shade, (many.get(shade) ?? 0) + 1); }
  for (const [shade, count] of many) if (count >= least) for (const l of [-1, 0, 1]) for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) near.add(shade + l * 10_000 + a * 100 + b);
  return near;
}
/** Less than this changed a cell is as it was; with less than this share of the cover cleared nothing was taken away; and a piece as large as this, in a color of its own, is another thing, wherever it stands. */
const UNTOUCHED = 0.01, CLEARED = 0.01, ANOTHER_THING = 0.1, /** More than this changed it was plainly another color, and of those the main ones. */ MOVED = 0.05, MAIN = 0.05;
/** For each piece whether it is a rest of what was cleared: the photo ran on evenly from the one into the other, or both had one color. Where an edge stood between two colors, all of a thing went, and the piece is ground that a wide cover holds as well. */
function restsOfCleared({ now, was, width }: Look, inCover: Uint8Array, labels: Int32Array, pieces: number, own: number): (id: number) => boolean {
  const isCleared = inCover.map((is, q) => Number(is === 1 && apart(was, q, now, q) > UNTOUCHED));
  if (isCleared.reduce((sum, is) => sum + is, 0) < own * CLEARED) return () => true;
  const [even, all, changed, cells, alike] = [0, 1, 2, 3, 4].map(() => new Uint32Array(pieces + 1)) as [Uint32Array, Uint32Array, Uint32Array, Uint32Array, Uint32Array], ofCleared = shadesNear(was, [...inCover.keys()].filter((q) => inCover[q] && apart(was, q, now, q) > MOVED), MAIN);
  for (let q = 0; q < labels.length; q += 1) {
    const id = labels[q]!;
    if (!id) continue;
    cells[id]! += 1; changed[id]! += isCleared[q]!; alike[id]! += Number(ofCleared.has(shadeIn(was, q)));
    if (!isCleared[q]) for (const step of [-1, 1, -width, width]) if (q + step * 3 >= 0 && q + step * 3 < labels.length && isCleared[q + step]) { all[id]! += 1; if (stepOn(was, q, q + step * 3, step) < EVEN) even[id]! += 1; }
  }
  return (id) => even[id]! * 2 > all[id]! || changed[id]! * 2 > cells[id]! || alike[id]! * 2 > cells[id]!;
}
/** Whether the ground beside the cover is another one than before: it changed by more than the first in most of it, and in less than the second of it its own light and dark is still to be seen. Then nothing can be told of what was done in it. */
const CHANGED_GROUND = 0.04, STILL_SEEN = 0.2;
function isOtherGround({ cover, height, now, was, width }: Look): boolean {
  const on = Uint8Array.from(cover, (much) => Number(much < 0.02)), cells = [...on.keys()].filter((q) => on[q]);
  if (cells.length < GROUND || middle(cells.map((q) => apart(was, q, now, q))) <= CHANGED_GROUND) return false;
  const lightOf = (of: Float32Array): Float32Array => cover.map((_, q) => of[q * 3]!), { alike } = squaresAlike(lightOf(was), lightOf(now), on, width, height, SHOWN);
  return cells.reduce((sum, q) => sum + alike[q]!, 0) < cells.length * STILL_SEEN;
}
/** So much in common a square has with itself in another light. */
const SHOWN = 0.35;
/** Pieces in the cover in which the light and dark of the photo is still to be seen, and that are no ground: they have a color that the ground around has nowhere, or far more light and dark than it has. */
function stillThere(look: Look, own: number): readonly { readonly pixels: number; readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } }[] {
  const { cover, height, kept, now, was, width } = look, size = cover.length, near = new Uint8Array(size), ground: number[] = [];
  for (let q = 0; q < size; q += 1) if (cover[q]! > 0.02) { const x = q % width, y = (q - x) / width; for (let v = Math.max(0, y - AROUND_COVER); v <= Math.min(height - 1, y + AROUND_COVER); v += 1) near.fill(1, v * width + Math.max(0, x - AROUND_COVER), v * width + Math.min(width, x + AROUND_COVER + 1)); }
  for (let q = 0; q < size; q += 1) if (!near[q]) ground.push(q);
  const hasGround = ground.length >= GROUND, known = shadesNear(now, ground, COMMON);
  const usual = [0, 1, 2].map((c) => middle(ground.map((q) => now[q * 3 + c]!))), inCover = Uint8Array.from(cover, (much, q) => Number(much > 0.5 && kept[q]! < 0.5)), isBare = new Uint8Array(size);
  for (const q of ground) isBare[q] = 1;
  const lightOf = (of: Float32Array): Float32Array => cover.map((_, q) => of[q * 3]!), one = lightOf(was), other = lightOf(now), { alike, much } = squaresAlike(one, other, inCover, width, height), { alike: same } = squaresAlike(one, other, inCover, width, height, UNCHANGED);
  const ofGround = squaresAlike(one, other, isBare, width, height).much, usually = hasGround ? Float64Array.from(ground, (q) => ofGround[q]!).sort()[Math.floor(ground.length * MOST_OF)]! : 0;
  const isStrange = (q: number): boolean => hasGround && !known.has(shadeIn(now, q)) && (alike[q] === 1 || much[q]! < PLAIN) && apart(was, q, now, q) < apart(was, q, usual, 0) * AS_BEFORE, stands = inCover.map((is, q) => Number(is === 1 && (isStrange(q) || (same[q] === 1 && much[q]! > Math.max(PLAIN, usually * MORE)))));
  const { components, labels } = labelComponents(stands, width, height, 4), isRest = restsOfCleared(look, inCover, labels, components.length, own), strange = new Uint32Array(components.length + 1);
  for (let q = 0; q < size; q += 1) if (labels[q] && !known.has(shadeIn(now, q)) && hasGround) strange[labels[q]!]! += 1;
  return components.filter(({ id, pixels }) => pixels >= Math.max(LEAST, own * STANDS) && (isRest(id) || (pixels >= own * ANOTHER_THING && strange[id]! > pixels * 0.5))).sort((one, other) => other.pixels - one.pixels);
}
/** After `away`. `cover`: what was to go; `box`: where it was told to be. */
export function afterAway(before: Picture, after: Picture, { box, cover, kept = null }: { readonly cover: Uint8Array; readonly box: Box; /** What was named to stay. */ readonly kept?: Uint8Array | null }): LineFault[] {
  const mask = new Mask(before, cover).box;
  if (!mask.right) return [];
  const look = lookAt(before, after, cover, kept, mask), { by, height, now, was, width } = look, size = look.cover.length, faults: LineFault[] = [], isIn = (q: number): boolean => look.cover[q]! > 0.5, isOut = (q: number): boolean => look.cover[q]! < 0.05 && apart(was, q, now, q) < 0.02;
  const own = look.cover.reduce((sum, much) => sum + Number(much > 0.5), 0), seenAt = new Uint8Array(size), starts: (readonly [near: number, far: number])[] = [], round: (readonly [number, number, number])[] = [];
  if (isOtherGround(look)) return [{ kind: 'left over', box: mask, strong: 1, sure: 0.95, say: 'The ground around the place is not that of the photo any more, so nothing can be told of what was taken away.' }];
  for (const { box: where, pixels } of stillThere(look, own)) { const at = boxOf(look, where); faults.push({ kind: 'left over', box: at, strong: upTo(Math.sqrt(pixels / own / 0.03)), sure: 0.95, say: `What was to go still stands ${sideOf(at, mask)}, ${percent(pixels / own)} of all that the cover holds: it was not taken away there. Take it away by a step of its own.` }); }
  for (let y = 4; y < height - 4; y += 1) for (let x = 4; x < width - 4; x += 1) {
    const q = y * width + x;
    if (!isIn(q)) continue;
    for (const step of [-1, 1, -width, width]) {
      if (isIn(q + step)) continue;
      const far = [2, 3, 4].map((n) => q + step * n).find(isOut);
      if (far === undefined) continue;
      const stood = stepOn(was, q - step, far, step), beyond = far + step * 2;
      if (beyond >= 0 && beyond < size && isOut(beyond)) round.push([q - step, far, step]);
      if (stood < EVEN && apart(now, q - step, now, far) > Math.max(EDGE, stood * TIMES) && apart(was, q - step, now, q - step) > EDGE) starts.push([q - step, far]);
    }
  }
  for (const [, start] of starts) {
    if (seenAt[start]) continue;
    const front = [start], is = [0, 1, 2].map((c) => was[start * 3 + c]!);
    let count = 0, along = 0, left = width, top = height, right = 0, bottom = 0, goesOn = false;
    seenAt[start] = 1;
    while (front.length) {
      const q = front.pop()!, x = q % width, y = (q - x) / width;
      count += 1; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) { goesOn = true; continue; }
      for (const next of [q - 1, q + 1, q - width, q + width]) if (!seenAt[next] && isOut(next) && apart(was, next, is, 0) < RESEMBLES * 2 && apart(was, next, was, q) < RESEMBLES) { seenAt[next] = 1; front.push(next); }
    }
    for (const [, far] of starts) along += Number(far % width >= left && far % width < right && far >= top * width && far < bottom * width);
    const share = count / Math.max(1, own);
    if (goesOn || along < BREAK || share > ANOTHER) continue;
    const at = boxOf(look, { x: left, y: top, width: right - left, height: bottom - top });
    faults.push({ kind: 'left over', box: at, strong: upTo(Math.sqrt(share / 0.03)), sure: Math.min(0.95, 0.45 + 0.25 * upTo(along / 30) + 0.25 * upTo(share / 0.01)), say: `A piece of what went still stands ${sideOf(at, mask)}: it ran on over the edge of the cover and breaks off there now. ${at.left < box.left || at.top < box.top || at.right > box.right || at.bottom > box.bottom ? 'It reaches beyond the box: give a wider one' : 'Draw the outline a little wider there'}, or name this piece in the same list of what goes.` });
  }
  const { isAlike, much, shows } = stepRound(look, round), room = Math.ceil(Math.max(mask.right - mask.left, mask.bottom - mask.top) * 0.55) + 12 + by, part: Box = { left: Math.max(0, mask.left - room), top: Math.max(0, mask.top - room), right: Math.min(before.width, mask.right + room), bottom: Math.min(before.height, mask.bottom + room) }, of = (from: Picture): Picture => cut(from, { left: part.left + (from.left || 0), top: part.top + (from.top || 0), right: part.right + (from.left || 0), bottom: part.bottom + (from.top || 0) });
  const patch = (where: Box, by: number, sure: number): LineFault => ({ kind: 'left over', box: where, strong: upTo(Math.abs(by) / 0.2), sure, say: `The filled place is ${by < 0 ? 'darker' : 'lighter'} than the ground around it, by about ${percent(Math.abs(by))}, so its edge shows: ${by < 0 ? 'take its shadow into the outline, too' : 'draw the outline closer, so that less of the ground is made anew'}.` });
  if (shows) faults.push(patch(mask, much, Math.min(0.95, 0.5 + 0.4 * upTo((Math.abs(much) - STEP) / 0.04))));
  // `patchesIn` knows a soft patch too; with a step the other way at its rim it is the ground's own light.
  else for (const { piece, place, share } of patchesIn(of(before), of(after))) {
    const there = ([l, t, r, b]: readonly [number, number, number, number]): Box => ({ left: l + part.left, top: t + part.top, right: r + part.left, bottom: b + part.top });
    if (share !== null) faults.push(patch(there(place), share, isAlike && share * much > 0 && Math.abs(share) > SEEN ? Math.min(0.75, 0.5 + Math.abs(share)) : 0.45));
    if (piece && !faults.some((one) => inside(one.box, there(piece)) > 0)) faults.push({ kind: 'left over', box: there(piece), strong: 0.4, sure: 0.45, say: `Something is cut off ${sideOf(there(piece), mask)}: if it is a piece of what went, take it into the cover.` });
  }
  const soft = placeLook(before, after, cover, mask, kept), says = softSays(soft);
  if (soft && says) faults.push({ kind: 'left over', box: mask, strong: upTo(1.2 - soft.has), sure: Math.min(0.95, 1.1 - soft.has), say: says });
  return told(faults);
}

/** A print changes at least so much of the face; its middle is off its place from so much of the face's side on, and plainly so from there. */
const LAID = 0.001, OFF = 0.1, FAR = 0.2;
/** After `print`. `corners`: the face as `printOn` takes it, 4 points or on a round body 6, in the photo's own pixels; `at`: the middle that was asked for, in shares of that face; null for a spot that the kit looks for itself. */
export function afterPrint(before: Picture, after: Picture, { at, corners }: { readonly corners: readonly (readonly number[])[]; readonly at: readonly [number, number] | null }): LineFault[] {
  const xs = corners.map(([x]) => x!), ys = corners.map(([, y]) => y!), place: Box = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) }, long = Math.max(place.right - place.left, place.bottom - place.top), high = Math.min(place.right - place.left, place.bottom - place.top);
  if (!corners.length || !(long > 0)) return [];
  const faceCover = new Uint8Array(before.width * before.height);
  for (let y = Math.max(0, Math.floor(place.top)); y < Math.min(before.height, place.bottom); y += 1) faceCover.fill(255, y * before.width + Math.max(0, Math.floor(place.left)), y * before.width + Math.max(0, Math.min(before.width, Math.ceil(place.right))));
  const onPhoto = new Mask(before, faceCover).box;
  if (onPhoto.right && isOtherGround(lookAt(before, after, faceCover, null, onPhoto))) return [{ kind: 'not there', box: place, strong: 1, sure: 0.95, say: 'All around the face is not as in the photo any more, so no print can be told from the rest.' }];
  const room = Math.ceil(long * 0.5), box: Box = { left: Math.max(0, Math.floor(place.left - room)), top: Math.max(0, Math.floor(place.top - room)), right: Math.min(before.width, Math.ceil(place.right + room)), bottom: Math.min(before.height, Math.ceil(place.bottom + room)) }, hop = Math.max(1, Math.floor((box.right - box.left) / 800)), cols = new Map<number, number>(), rows = new Map<number, number>();
  let count = 0, all = 0;
  for (let y = box.top; y < box.bottom; y += hop) for (let x = box.left; x < box.right; x += hop) {
    const p = (y * before.width + x) * 4, isIn = x >= place.left && x < place.right && y >= place.top && y < place.bottom;
    all += Number(isIn);
    if (Math.max(Math.abs(before.data[p]! - after.data[p]!), Math.abs(before.data[p + 1]! - after.data[p + 1]!), Math.abs(before.data[p + 2]! - after.data[p + 2]!)) < 16) continue;
    count += 1; cols.set(x, (cols.get(x) ?? 0) + 1); rows.set(y, (rows.get(y) ?? 0) + 1);
  }
  if (count < Math.max(6, all * LAID)) return [{ kind: 'not there', box: place, strong: 1, sure: count ? 0.6 : 0.95, say: 'Of the print hardly anything is to be seen where it was put: its color is that of the ground there, or it lies outside of the photo or under something. Give it a color that stands out, or another place.' }];
  if (!at) return [];
  // From rim to rim, for a word has its weight anywhere; a few strays at either end do not count.
  const between = (of: Map<number, number>): number => { const keys = [...of.keys()].sort((one, other) => one - other); let sum = 0; const from = keys.find((key) => (sum += of.get(key)!) > count * 0.01)!; sum = 0; const to = keys.reverse().find((key) => (sum += of.get(key)!) > count * 0.01)!; return (from + to + hop) / 2; };
  const quad = corners.length === 6 ? [corners[0]!, corners[2]!, corners[3]!, corners[5]!] : corners, to = homographyFromUnitSquare(quad.map(([x, y]) => ({ x: x!, y: y! })) as unknown as QuadCorners), asked = to && applyHomography(to, { x: at[0], y: at[1] });
  if (!asked) return [];
  const x = between(cols), y = between(rows), offX = x - asked.x, offY = y - asked.y, off = Math.max(Math.abs(offX), Math.abs(offY)) / high;
  if (off < OFF) return [];
  const pixels = (by: number): string => `${Math.round(Math.abs(by)).toString()} pixels`, ways = [Math.abs(offX) > high * OFF / 2 ? `${pixels(offX)} too far ${offX > 0 ? 'right' : 'left'}` : '', Math.abs(offY) > high * OFF / 2 ? `${pixels(offY)} too ${offY > 0 ? 'low' : 'high'}` : ''].filter(Boolean).join(' and '), last = [cols, rows].map((of) => { const keys = [...of.keys()]; return [Math.min(...keys), Math.max(...keys) + hop] as const; }) as [readonly [number, number], readonly [number, number]];
  return [{ kind: 'off its place', box: { left: last[0][0], top: last[1][0], right: last[0][1], bottom: last[1][1] }, strong: upTo(off / FAR), sure: Math.min(0.95, 0.4 + 0.5 * upTo((off - OFF) / (FAR - OFF))), say: `The middle of the print stands ${ways} from where it was asked for: give the corners of the whole free face, and at: [0.5, 0.5] for its middle.` }];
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
    else if (cover[q]! > 0.5 && moved[q]! > Math.max(THROWN, way * IN_OTHER) && was[q * 3]! >= NIGHT && !isLike(was, q)) isIn[q] = 1;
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
  const stayed = labelComponents(new Uint8Array(size).map((_, q) => Number(hasStayed(q))), width, height, 4), goesOn = new Uint8Array(stayed.components.length + 1);
  for (const { id, pixels, touchesFrame } of stayed.components) goesOn[id] = Number(touchesFrame || pixels > own * ANOTHER);
  for (const run of runs.values()) {
    if (run.length < least) continue;
    const x = middle(run.map(([, q]) => q % width)), y = middle(run.map(([, q]) => Math.floor(q / width))), is = [0, 1, 2].map((c) => middle(run.map(([, q]) => was[q * 3 + c]!)));
    // Against the rim nearby, for light falls off along a thing and its ground.
    const to = (rim: readonly number[]): number => middle(rim.map((q) => [Math.hypot(q % width - x, Math.floor(q / width) - y), q] as const).sort((one, other) => one[0] - other[0]).slice(0, RIM).map(([, q]) => apart(was, q, is, 0))), toThing = to(inner), toGround = to(outer), isMissed = toThing < toGround * NEARER, isTaken = toGround < toThing * AS_GROUND && run.filter(([, q]) => goesOn[stayed.labels[q]!]).length > run.length / 2;
    if ((!isMissed && !isTaken) || is[0]! < NIGHT) continue;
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
const WORKED = 160_000, AROUND_IT = 0.3, /** No more than this share of the cover is added or taken: else it ran on into something else of the same color, like the next door of a locker. Between islands there may be more. */ MOST_MORE = 0.4, MOST_FILLED = 1.5, /** A flat way costs a little, too: else a flaw in the photo would lead round a corner. */ FLAT = 0.004;
/** Whether each open cell hangs together with the thing or with the ground: the way there with the fewest and smallest steps of the photo tells it. `is`: 1 thing, 2 ground, 0 open, 3 nobody's. */
function belonging(lab: Float32Array, is: Uint8Array, width: number): Uint8Array {
  const out = is.slice(), cost = new Float32Array(is.length).fill(Infinity), SLOTS = 4096, slots: number[][] = [];
  // Rounded as it is stored: else a way would seem shorter than itself, again and again.
  const push = (q: number, way: number, label: number): void => { const far = Math.fround(way); if (far >= cost[q]!) return; cost[q] = far; out[q] = label; (slots[Math.min(SLOTS, Math.floor(far * 400))] ??= []).push(q); };
  for (let q = 0; q < is.length; q += 1) if (is[q] === 1 || is[q] === 2) push(q, 0, is[q]!);
  for (let slot = 0; slot < slots.length; slot += 1) for (const list = slots[slot]; list?.length;) {
    const q = list.pop()!, x = q % width, far = cost[q]!;
    if (Math.min(SLOTS, Math.floor(far * 400)) < slot) continue;
    for (const next of [x > 0 ? q - 1 : -1, x < width - 1 ? q + 1 : -1, q - width, q + width]) if (next >= 0 && next < is.length && is[next] === 0) push(next, far + FLAT + apart(lab, q, lab, next) ** 2 * 20, out[q]!);
  }
  return out;
}

/** What a color is by itself: 1 of the thing, 2 of the ground, 0 of both or none. Its nearest few among samples of each tell it. */
const SAMPLES = 250, PLAINLY = 0.4, SHADES = 48;
function kindBy(lab: ArrayLike<number>, thing: readonly number[], ground: readonly number[]): (q: number) => 0 | 1 | 2 {
  const some = (all: readonly number[]): number[] => all.filter((_, n) => n % Math.max(1, Math.floor(all.length / SAMPLES)) === 0), one = some(thing), other = some(ground), known = new Map<number, 0 | 1 | 2>();
  const to = (all: readonly number[], q: number): number => { let a = Infinity, b = Infinity, c = Infinity; for (const p of all) { const far = apart(lab, p, lab, q); if (far < a) { c = b; b = a; a = far; } else if (far < b) { c = b; b = far; } else if (far < c) c = far; } return c; };
  return (q) => {
    const shade = [0, 1, 2].reduce((sum, c) => sum * 256 + Math.round((lab[q * 3 + c]! + (c ? 0.5 : 0)) * SHADES * (c ? 3 : 1)), 0), had = known.get(shade);
    if (had !== undefined) return had;
    const toThing = to(one, q), toGround = to(other, q), kind = toGround < toThing * PLAINLY ? 2 : toThing < toGround * PLAINLY ? 1 : 0;
    known.set(shade, kind);
    return kind;
  };
}

/** A cover repaired where faults said that it is wrong, from the photo's own pixels: what was missed is joined, ground that was taken in goes, islands become one. Null when it cannot be better: then the color stopped inside of the cover, and `oneTone` helps. */
export function betterCover(photo: Picture, cover: Uint8Array, faults: readonly LineFault[]): Uint8Array | null {
  const isAlone = faults.some(({ kind }) => kind === 'old color') && !goesOnAround(photo, cover);
  let now = cover, isIslands = false;
  for (const { box, kind, say } of faults) if (kind === 'old color' || kind === 'patchy' || (kind === 'spilled' && say.includes(TAKEN_IN))) { now = mended(photo, now, box, kind, isAlone); isIslands ||= kind === 'patchy'; }
  let more = 0, all = 0;
  for (let p = 0; p < cover.length; p += 1) { all += Number(cover[p]! >= HALF); more += Number(Math.abs(now[p]! - cover[p]!) >= HALF); }
  return more < LEAST || more > all * (isIslands ? MOST_FILLED : MOST_MORE) ? null : now;
}
/** Whether the very color of the thing stands all around it, like the frame and the next door of a locker: then nothing in the photo tells where it ends, and only holes in its cover can be filled. */
const THE_SAME = 0.05;
function goesOnAround(photo: Picture, cover: Uint8Array): boolean {
  const seen = read(photo, photo, cover, null), count = [0, 0];
  if (seen) for (let q = 0; q < seen.look.cover.length; q += 1) { const much = seen.look.cover[q]!; if ((much < 0.05 || much > 0.9) && apart(seen.look.was, q, seen.main, 0) < THE_SAME) count[much > 0.9 ? 1 : 0]! += 1; }
  return count[0]! > count[1]!;
}
function mended(photo: Picture, cover: Uint8Array, box: Box, kind: LineFault['kind'], isAlone: boolean): Uint8Array {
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
  if (kind === 'old color') { const { components, labels } = labelComponents(Uint8Array.from(is, (one) => Number(one !== 1)), width, height, 4), isHole = new Set(components.filter(({ touchesFrame }) => !touchesFrame).map(({ id }) => id)); for (let q = 0; q < size; q += 1) if (is[q] !== 1 && isHole.has(labels[q]!)) is[q] = isOwn(lab, q) ? 0 : 2; else if (!isAlone && is[q] === 0) is[q] = 2; }
  if (kind === 'old color') { const kindOf = kindBy(lab, thing, [...is.keys()].filter((q) => is[q] === 2 && !isOwn(lab, q))); for (let q = 0; q < size; q += 1) if (is[q] === 0 && !isOwn(lab, q) && kindOf(q) === 2) is[q] = 2; }
  const of = kind === 'patchy' ? joined(lab, is, width, height) : belonging(lab, is, width), out = cover.slice();
  for (let q = 0; q < size; q += 1) {
    if (is[q] !== 0) continue;
    const x = l + (q % width) * by, y = t + Math.floor(q / width) * by;
    for (let v = y; v < y + by; v += 1) for (let u = x; u < x + by; u += 1) { const p = v * photo.width + u; if (isMissed ? of[q] === 1 : of[q] === 2) out[p] = isMissed ? 255 : 0; }
  }
  // The new part of the rim gets one even, soft line; the rest of it stays as it was.
  const w = r - l, h = b - t, part = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) part.set(out.subarray((y + t) * photo.width + l, (y + t) * photo.width + r), y * w);
  const whole = new Mask(cut(photo, { left: l + (photo.left || 0), top: t + (photo.top || 0), right: r + (photo.left || 0), bottom: b + (photo.top || 0) }), part).fillHoles(), rim = whole.smooth(Math.max(2, by * 1.5)).data;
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
