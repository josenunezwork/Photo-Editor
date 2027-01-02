/**
 * What only one of two cuts of the same thing has. The app's two cut-out models are right on most photos alike, and each loses parts that the other has: toes in
 * the spray, the panels of a pale door, a mug of which only the mark on it was seen. The photo itself says what such a piece is: a part has an edge where it ends,
 * or the thing's own colors; ground has neither.
 */
import { scaledPart, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { grown } from '@/lib/automation/cutTool/grown';
import type { Lit } from '@/lib/automation/cutTool/cutOut';
import { atLeast, labelComponents } from '@/lib/automation/cutTool/labelled';
import { grownTo, shrunk } from '@/lib/automation/cutTool/small';
import { srgb8ToLabInto } from '@/lib/marketplace/color';
import { evenOut } from '@/lib/selection/subjectEdge';

/** What covers so much of a pixel has it. */
const HALF = 128, isOn = (value: number | undefined): boolean => value !== undefined && value >= HALF;
/** Of two masks: the share of what either has that both have, and the share of the first that lies in the other one. */
export function shared(one: Uint8Array, other: Uint8Array): { readonly same: number; readonly inside: number } {
  let both = 0, either = 0, own = 0;
  for (let p = 0; p < one.length; p += 1) { const a = isOn(one[p]), b = isOn(other[p]); both += Number(a && b); either += Number(a || b); own += Number(a); }
  return { same: either ? both / either : 0, inside: own ? both / own : 0 };
}

export interface Settled {
  /** The first cut, with the pieces of the other one that belong to the thing. */
  readonly cover: Uint8Array;
  /** What the other cut had and this one has now. */
  readonly taken: readonly Box[];
  /** Where the thing is open, as at the lenses of glasses, and one of the two cuts had filled it. */
  readonly open: readonly Box[];
  /** The first cut saw only something on the thing or beside it, as a print or a mark: where that is. The thing is in the other one. */
  readonly print: Box | null;
  /** Things with an outline of their own that the other cut has too, and that stayed out. */
  readonly beside: readonly Box[];
  /** Small pieces that hang on a hair or on nothing, of which the other cut has nothing, and that may be spots of the ground or a thing beside it. They stay in the cut: the knob of an antenna looks the same. */
  readonly loose: readonly Box[];
}

/** The long side of the copy on which it is told; how far apart two outlines are still the same one, in its pixels; and the room round both cuts. */
const SEES = 1024, SAME = 3, ROOM = 0.15;
/** A piece below this share of the thing, or as thin as this, is the finer line of one of the two and no part. */
export const LEAST = 0.0005;
const THIN = 10;
/** The other cut's mean cover of a piece, of 255, below which it is in doubt itself, as in a haze over hair: there the outline and the colors must both speak for it. */
const SURE = 230;
/** An edge: a step of this much from pixel to pixel in Lab, and of so many times what the ground beside it has. The share of its rim with one from which a piece has an outline of its own. */
const STEP = 1.2, TIMES = 3, OUTLINED = 0.7;
/** Of another color: farther than this in Lab. The shares from which a piece has the colors of the thing, and up to which it has none of the ground's. With an outline of its own it needs some of the thing's colors: else it is what stands behind the thing. */
const NEAR = 5, ITS_OWN = 0.8, NO_GROUND = 0.5, SOME = 0.1;
/** Shut in by the thing on so much of its rim, a piece is a gap in the first cut or a hole that the second one filled: this much of it in the thing's colors makes it a gap. Where it has as much of the ground's, it is a hole if an edge parts it from the thing and its color is nearer to the ground's. */
const SHUT_IN = 0.85, GAP = 0.7;
/** What the first cut alone has is a hole that it filled where the ground's light goes on in it, the thing lies round this much of it with a clear edge, in Lab, and where it has the ground's colors, this near in the middle: a white label on a white ground is a little grayer, and a white page takes no shadow of its frame. */
const ROUND = 0.5, ALL_GROUND = 0.9, CLEAR_EDGE = 20, ALIKE = 2.5;
/** From this share of the thing on, a piece behind an edge stronger than its own outline is a thing of its own; and this large one is told. Well away from the thing, and of other colors, it has to be larger: a small figure in a landscape is its ground. */
const LARGE = 0.03, TOLD = 0.02, TOLD_APART = 0.1;
/** So much of the first cut's outline lies inside of the other one where it saw only what is printed on the thing. */
const LIES_ON = 0.9;
/** What was taken fades out into the first cut over twice so many pixels of the copy. */
const FADES = 2;
/** A small piece: of this share of the thing at most, and of so many pixels at least. It hangs by no more than a hair where nothing wider than twice this leads to it, and the other cut has nothing of it below this mean cover, of 255. */
const SMALL = { most: 0.004, least: 12 }, HAIR = 2, UNSEEN = 24;
/** It is plainly the thing's own, as a tuft of fur, where its middle color lies less than this, in Lab, from that of so many pixels of the thing that lie nearest: a tuft lies at 10 or less, a spot of the ground on a hair at 18 or more. */
const OWN = 14, NEAREST = 80;
/** And where the ground beside it, as far as three times its length and at least so many pixels, has not half as much again that is nearer to its color than this. */
const LIKE = 8, AS_MUCH = 0.5, BESIDE = 24;
const SAMPLES = 1200, ASKED = 300;
/** So much of a piece lies in an opening that the light was asked about: it is a part of it. */
const LIES_IN = 0.8, areaOf = ({ bottom, left, right, top }: Box): number => Math.max(0, right - left) * Math.max(0, bottom - top);

/** Both cuts on a copy of the part of the photo that they lie in. */
function onCopy(photo: Pixels, own: Uint8Array, other: Uint8Array): { readonly area: Box; readonly small: Pixels; readonly a: Uint8Array; readonly b: Uint8Array; /** How much the other one covers. */ readonly theirs: Uint8Array; readonly inPhoto: (box: InCopy) => Box } | null {
  const area = roomRound(photo, own, other);
  if (!area) return null;
  const small = scaledPart(photo, area, SEES), size: Size = { width: area.right - area.left, height: area.bottom - area.top }, by = size.width / small.width, theirs = shrunk(partOf(other, photo.width, area), size, SEES);
  return { area, small, a: atLeast(shrunk(partOf(own, photo.width, area), size, SEES), HALF), b: atLeast(theirs, HALF), theirs, inPhoto: ({ height: high, width: wide, x, y }) => within({ left: area.left + x * by, top: area.top + y * by, right: area.left + (x + wide) * by, bottom: area.top + (y + high) * by }, photo) };
}
/** `lit`: what the light says of the larger openings in either of the two. */
export function settledPieces(photo: Pixels, own: Uint8Array, other: Uint8Array, lit: readonly Lit[] = []): Settled {
  const none: Settled = { cover: own, taken: [], open: [], print: null, beside: [], loose: [] }, copy = onCopy(photo, own, other);
  if (!copy) return none;
  const { a, area, b, inPhoto, small, theirs } = copy, { height, width } = small, all = a.reduce((sum, value, p) => sum + (value | b[p]!), 0);
  const added = onlyIn(b, a, small, all * LEAST), filled = onlyIn(a, b, small, all * LEAST), bits = apartIn(a, theirs, small, SMALL.most);
  if (!added.length && !filled.length && !bits.length) return none;
  const shows = (face: boolean, box: InCopy): boolean => { const its = inPhoto(box); return lit.some(({ box: one, isFace }) => isFace === face && areaOf({ left: Math.max(its.left, one.left), top: Math.max(its.top, one.top), right: Math.min(its.right, one.right), bottom: Math.min(its.bottom, one.bottom) }) >= areaOf(its) * LIES_IN); };
  const seen = looked(small, a, b), ownPixels = a.reduce((sum, value) => sum + value, 0), taken: Box[] = [], beside: Box[] = [], open: Box[] = [], parts = new Uint8Array(a.length), holes = new Uint8Array(a.length), mark = (on: Uint8Array, { piece }: Piece): void => { markIn(on, piece, small); };
  const pieces = added.map((one) => { const its = seen.of(one.piece); return { one, ...its, share: one.pixels / all, isOutlined: its.outlined >= OUTLINED }; });
  // A mark stands out more than the mug it lies on. What has an outline of its own and is larger than all of the first cut is the thing, but for what that shuts in, as a belt its own middle.
  const isPrint = pieces.some(({ isOutlined, one, shut: its }) => isOutlined && its < SHUT_IN && one.pixels > ownPixels) || (pieces.some(({ isOutlined }) => isOutlined) && liesOn(a, b, width, height));
  for (const { edgeBetween, edgeOut, fromGround, fromThing, ground, inner, isOutlined, one, share, shut, thing } of pieces) {
    const { box, core, pixels } = one, isSure = theirs.reduce((sum, value, p) => sum + value * core[p]!, 0) >= pixels * SURE;
    const isFace = shows(true, box), isShut = shut >= SHUT_IN && (thing >= GAP || isFace), isHole = !isFace && isShut && ground >= GAP && edgeBetween >= STEP && fromGround < fromThing, isPart = shut < SHUT_IN && shut > 0.05 && ((isOutlined && edgeOut >= edgeBetween && thing >= SOME && (isSure || thing > ground)) || (thing >= ITS_OWN && ground <= NO_GROUND)), isOwnThing = (isPrint && isOutlined) || (share >= LARGE && inner >= OUTLINED && edgeBetween > edgeOut);
    if (isHole) { if (share >= TOLD) open.push(inPhoto(box)); } else if (isShut || (isPart && !isOwnThing)) {
      mark(parts, one);
      taken.push(inPhoto(box));
    } else if (shut < SHUT_IN && isOutlined && share >= (shut > 0 || thing >= SOME ? TOLD : TOLD_APART)) beside.push(inPhoto(box));
  }
  for (const one of filled) {
    const { edgeBetween, fromGround, fromThing, ground, inner, outlined, shut } = seen.of(one.piece);
    if (shows(true, one.box) || !shows(false, one.box) || shut < ROUND || ground < ALL_GROUND || inner < OUTLINED || outlined >= OUTLINED || edgeBetween < CLEAR_EDGE || fromGround > ALIKE || fromGround >= fromThing) continue;
    mark(holes, one);
    if (one.pixels >= all * TOLD) open.push(inPhoto(one.box));
  }
  const loose = isPrint ? [] : bits.filter((one) => !seen.isOwn(one)).map(({ box }) => inPhoto(box));
  const full = taken.length ? joined(own, other, parts, small, area, photo.width) : own;
  return { cover: holes.includes(1) ? opened(full, other, holes, small, area, photo.width) : full, taken, open, print: isPrint ? boxOfOwn(a, width, inPhoto) : null, beside, loose };
}

/** A cut that takes over from a former one, and what lay apart from the rest of that one and is not in it at all. A small part stays in the cut, as nobody said why it went, and a large one is only told. */
export function withLeftBehind(photo: Pixels, cover: Uint8Array, former: Uint8Array): Pick<Settled, 'cover' | 'loose' | 'beside'> {
  const copy = onCopy(photo, former, cover), gone = copy ? apartIn(copy.a, copy.theirs, copy.small, Infinity) : [];
  if (!copy || !gone.length) return { cover, loose: [], beside: [] };
  const { a, area, b, inPhoto, small } = copy, most = a.reduce((sum, value) => sum + value, 0) * TOLD, bits = gone.filter(({ pixels }) => pixels < most), seen = looked(small, a, b), parts = new Uint8Array(a.length);
  for (const { core } of bits) markIn(parts, core, small);
  return { cover: bits.length ? joined(cover, former, parts, small, area, photo.width) : cover, loose: bits.filter((one) => !seen.isOwn(one)).map(({ box }) => inPhoto(box)), beside: gone.filter(({ pixels }) => pixels >= most).map(({ box }) => inPhoto(box)) };
}
const markIn = (on: Uint8Array, piece: Uint8Array, { height, width }: Size): void => { grown(piece, width, height, SAME + 2 + FADES).forEach((value, p) => { if (value) on[p] = 1; }); };

interface InCopy { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
/** A part in the copy: `core` is as the two outlines leave it, `piece` runs up to them. */
interface Piece { readonly box: InCopy; readonly core: Uint8Array; readonly piece: Uint8Array; readonly pixels: number }
type SmallPiece = Omit<Piece, 'piece'>;
/** The parts of some size that this mask has and the other one lacks. */
function onlyIn(mine: Uint8Array, its: Uint8Array, { height, width }: Size, least: number): readonly Piece[] {
  const nearIts = grown(its, width, height, SAME), { components, labels } = labelComponents(mine.map((value, p) => Number(value && !nearIts[p])), width, height);
  return components.filter(({ pixels }) => pixels >= least).flatMap(({ box, id, pixels }) => {
    const core = Uint8Array.from(labels, (one) => Number(one === id)), piece = grown(core, width, height, SAME + 1).map((value, p) => Number(value && mine[p] && !its[p]));
    return isThin(piece, width, height) ? [] : [{ box, core, piece, pixels }];
  });
}

/** What the first cut has at the end of a hair or apart from the rest, and the other one not at all; below the share `most` of the first. */
function apartIn(mine: Uint8Array, theirs: Uint8Array, { height, width }: Size, most: number): readonly SmallPiece[] {
  const deep = grown(mine.map((value) => 1 - value), width, height, HAIR).map((value) => 1 - value), { components, labels } = labelComponents(grown(deep, width, height, HAIR).map((value, p) => value & mine[p]!), width, height), all = mine.reduce((sum, value) => sum + value, 0);
  return components.filter(({ pixels }) => pixels >= SMALL.least && pixels < all * most).flatMap(({ box, id, pixels }) => {
    const core = Uint8Array.from(labels, (one) => Number(one === id));
    return theirs.reduce((sum, value, p) => sum + value * core[p]!, 0) < pixels * UNSEEN ? [{ box, core, pixels }] : [];
  });
}

function roomRound(photo: Size, own: Uint8Array, other: Uint8Array): Box | null {
  let left = photo.width, top = -1, right = 0, bottom = 0;
  for (let y = 0, p = 0; y < photo.height; y += 1) for (let x = 0; x < photo.width; x += 1, p += 1) if (isOn(own[p]) || isOn(other[p])) { if (top < 0) top = y; bottom = y + 1; if (x < left) left = x; if (x >= right) right = x + 1; }
  if (top < 0) return null;
  const room = Math.max(right - left, bottom - top) * ROOM + 8;
  return within({ left: left - room, top: top - room, right: right + room, bottom: bottom + room }, photo);
}
function partOf(cover: Uint8Array, wide: number, { bottom, left, right, top }: Box): Uint8Array {
  const width = right - left, out = new Uint8Array(width * (bottom - top));
  for (let y = top; y < bottom; y += 1) out.set(cover.subarray(y * wide + left, y * wide + right), (y - top) * width);
  return out;
}
/** Nothing of it is left once half of `THIN` is taken off on all sides. */
function isThin(piece: Uint8Array, width: number, height: number): boolean {
  const around = grown(piece.map((value) => 1 - value), width, height, THIN / 2 - 1);
  return !piece.some((value, p) => value && !around[p]);
}
function boxOfOwn(a: Uint8Array, width: number, inPhoto: (box: { x: number; y: number; width: number; height: number }) => Box): Box {
  let left = width, top = -1, right = 0, bottom = 0;
  a.forEach((value, p) => { if (!value) return; const x = p % width, y = Math.floor(p / width); if (top < 0) top = y; bottom = y + 1; left = Math.min(left, x); right = Math.max(right, x + 1); });
  return inPhoto({ x: left, y: top, width: right - left, height: bottom - top });
}
/** The outer outline of the first cut lies well inside of the other one. */
function liesOn(a: Uint8Array, b: Uint8Array, width: number, height: number): boolean {
  const out = labelComponents(a.map((value) => 1 - value), width, height, 4), isOut = new Uint8Array(out.components.length + 1), deep = grown(b.map((value) => 1 - value), width, height, 4);
  for (const { id, touchesFrame } of out.components) isOut[id] = Number(touchesFrame);
  let rim = 0, inside = 0;
  for (let p = 0; p < a.length; p += 1) {
    if (!a[p]) continue;
    const x = p % width;
    if (!((x > 0 && isOut[out.labels[p - 1]!]) || (x < width - 1 && isOut[out.labels[p + 1]!]) || (p >= width && isOut[out.labels[p - width]!]) || (p < a.length - width && isOut[out.labels[p + width]!]))) continue;
    rim += 1; inside += 1 - deep[p]!;
  }
  return rim > 0 && inside >= rim * LIES_ON;
}

interface Seen {
  /** The share of its rim that lies against the thing, and of each part of it that has an edge in the photo: outside, and against the thing. */
  readonly shut: number; readonly outlined: number; readonly inner: number;
  /** How strong those edges are. */
  readonly edgeOut: number; readonly edgeBetween: number;
  /** The share of it with colors that the ground near it has, and that the thing near it has, or all of the thing where none of it is near. */
  readonly ground: number; readonly thing: number;
  /** How far its middle color lies from that of the ground near it, and of the thing near it, in Lab. */
  readonly fromGround: number; readonly fromThing: number;
}
const apart = (lab: Float32Array, one: readonly number[], other: readonly number[]): number => (one.length && other.length ? Math.hypot(...[0, 1, 2].map((c) => mid(one.map((p) => lab[p * 3 + c]!)) - mid(other.map((p) => lab[p * 3 + c]!)))) : Infinity);
const mid = (values: number[]): number => (values.length ? values.sort((one, two) => one - two)[values.length >> 1]! : 0);
function looked(small: Pixels, a: Uint8Array, b: Uint8Array): { readonly of: (piece: Uint8Array) => Seen; /** Whether a small piece has the color of what it hangs on, and the ground beside it has not. */ readonly isOwn: (one: SmallPiece) => boolean } {
  const { height, width } = small, { lab, step } = edgesOf(small), either = a.map((value, p) => value | b[p]!), both = a.map((value, p) => value & b[p]!), nearBoth = grown(both, width, height, 2), nearEither = grown(either, width, height, SAME + 2);
  /** An edge drawn a little beside the rim is the rim's. */
  const stepNear = (p: number): number => { const x = p % width, y = Math.floor(p / width); let most = 0; for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u += 1) most = Math.max(most, step[v * width + u]!); return most; };
  let whole: number[] | null = null;
  const allOf = (): readonly number[] => { if (!whole) { whole = []; for (let p = 0; p < both.length; p += 1) if (both[p]) whole.push(p); } return whole; };
  const isOwn = ({ box, core, pixels }: SmallPiece): boolean => {
    const room = Math.max(BESIDE, 3 * Math.max(box.width, box.height)), isAtIt = grown(core, width, height, 2), mine: number[] = [], ground: number[] = [], thing: number[] = [], far = (p: number): number => Math.hypot(p % width - box.x - box.width / 2, Math.floor(p / width) - box.y - box.height / 2);
    for (let y = Math.max(0, box.y - room); y < Math.min(height, box.y + box.height + room); y += 1) for (let x = Math.max(0, box.x - room); x < Math.min(width, box.x + box.width + room); x += 1) { const p = y * width + x; if (core[p]) mine.push(p); else if (!nearEither[p]) ground.push(p); else if (either[p] && !isAtIt[p]) thing.push(p); }
    const reach = Float64Array.from(thing, far).sort()[Math.min(NEAREST, thing.length) - 1] ?? 0, middle = [0, 1, 2].map((c) => mid(mine.map((p) => lab[p * 3 + c]!)));
    return apart(lab, mine, thing.filter((p) => far(p) <= reach)) < OWN && ground.filter((p) => Math.hypot(...middle.map((value, c) => value - lab[p * 3 + c]!)) < LIKE).length < pixels * AS_MUCH;
  };
  return { isOwn, of: (piece) => {
    let left = width, top = height, right = 0, bottom = 0;
    piece.forEach((value, p) => { if (!value) return; const x = p % width, y = Math.floor(p / width); left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); });
    const room = Math.max(16, Math.floor(0.6 * Math.max(right - left, bottom - top))), places = { piece: [] as number[], ground: [] as number[], thing: [] as number[] }, outer: number[] = [], inner: number[] = [];
    for (let y = Math.max(0, top - room); y < Math.min(height, bottom + room); y += 1) for (let x = Math.max(0, left - room); x < Math.min(width, right + room); x += 1) {
      const p = y * width + x;
      if (!piece[p]) { if (both[p]) places.thing.push(p); else if (!nearEither[p]) places.ground.push(p); continue; }
      places.piece.push(p);
      if ((x > 0 && !piece[p - 1]) || (x < width - 1 && !piece[p + 1]) || (y > 0 && !piece[p - width]) || (y < height - 1 && !piece[p + width])) (nearBoth[p] ? inner : outer).push(stepNear(p));
    }
    const quiet = mid(places.ground.map((p) => step[p]!)), least = Math.max(STEP, TIMES * quiet), shared = (steps: readonly number[]): number => (steps.length ? steps.filter((one) => one > least).length / steps.length : 0);
    return { shut: inner.length / Math.max(1, inner.length + outer.length), outlined: shared(outer), inner: shared(inner), edgeOut: mid(outer), edgeBetween: mid(inner), ground: likeness(lab, places.piece, places.ground), thing: likeness(lab, places.piece, places.thing.length ? places.thing : allOf()), fromGround: apart(lab, places.piece, places.ground), fromThing: apart(lab, places.piece, places.thing) };
  } };
}
/** Evenly picked, so that the same photo always says the same. */
const some = (places: readonly number[], most: number): readonly number[] => (places.length <= most ? places : Array.from({ length: most }, (_, n) => places[Math.floor((n + 0.5) * places.length / most)]!));
function likeness(lab: Float32Array, piece: readonly number[], pool: readonly number[]): number {
  const asked = some(piece, ASKED), known = some(pool, SAMPLES), enough = known.length / 50 + 1;
  if (known.length < 20 || !asked.length) return 0;
  let like = 0;
  for (const p of asked) { let near = 0; for (const q of known) { const l = lab[p * 3]! - lab[q * 3]!, u = lab[p * 3 + 1]! - lab[q * 3 + 1]!, v = lab[p * 3 + 2]! - lab[q * 3 + 2]!; if (l * l + u * u + v * v < NEAR * NEAR) near += 1; } if (near >= enough) like += 1; }
  return like / asked.length;
}
/** Each pixel's color in Lab, a little smoothed against the grain, and how far it steps to its neighbors. */
function edgesOf({ data, height, width }: Pixels): { readonly lab: Float32Array; readonly step: Float32Array } {
  const lab = new Float32Array(width * height * 3), one = new Float64Array(3), step = new Float32Array(width * height), soft = smoothed(data, width, height);
  for (let p = 0; p < step.length; p += 1) { srgb8ToLabInto(soft[p * 3]!, soft[p * 3 + 1]!, soft[p * 3 + 2]!, one); lab.set(one, p * 3); }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const l = Math.max(0, x - 1), r = Math.min(width - 1, x + 1), u = Math.max(0, y - 1) * width, d = Math.min(height - 1, y + 1) * width, m = y * width;
    let sum = 0;
    for (let c = 0; c < 3; c += 1) {
      const at = (row: number, column: number): number => lab[(row + column) * 3 + c]!, across = (at(u, r) - at(u, l) + 2 * (at(m, r) - at(m, l)) + at(d, r) - at(d, l)) / 4, down = (at(d, l) - at(u, l) + 2 * (at(d, x) - at(u, x)) + at(d, r) - at(u, r)) / 4;
      sum += across * across + down * down;
    }
    step[m + x] = Math.sqrt(sum);
  }
  return { lab, step };
}
/** A pixel and its eight neighbors, the nearer ones more. */
function smoothed(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 3), side = 0.24, middle = 1 - 2 * side, across = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x, l = x ? p - 1 : p, r = x < width - 1 ? p + 1 : p; for (let c = 0; c < 3; c += 1) across[p * 3 + c] = middle * data[p * 4 + c]! + side * (data[l * 4 + c]! + data[r * 4 + c]!); }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x, u = y ? p - width : p, d = y < height - 1 ? p + width : p; for (let c = 0; c < 3; c += 1) out[p * 3 + c] = middle * across[p * 3 + c]! + side * (across[u * 3 + c]! + across[d * 3 + c]!); }
  return out;
}

/** Where a piece belongs to the thing the fuller of the two covers counts, a few pixels into the first cut too: its soft rim would else stay as a pale line in the middle of the thing. */
const joined = (own: Uint8Array, other: Uint8Array, ...where: Where): Uint8Array => blended(own, ...where, (p, share) => Math.max(own[p]!, Math.round(other[p]! * share / 255)));
/** And the lesser one where the thing is open. */
const opened = (own: Uint8Array, other: Uint8Array, ...where: Where): Uint8Array => blended(own, ...where, (p, share) => Math.min(own[p]!, Math.round(255 - (255 - other[p]!) * share / 255)));
type Where = [region: Uint8Array, copy: Size, area: Box, wide: number];
function blended(own: Uint8Array, region: Uint8Array, { height, width }: Size, { bottom, left, right, top }: Box, wide: number, says: (p: number, share: number) => number): Uint8Array {
  const out = own.slice(), w = right - left, share = grownTo(Uint8Array.from(evenOut(Float32Array.from(region), width, height, FADES), (value) => Math.round(value * 255)), { width, height }, { width: w, height: bottom - top });
  for (let y = top, from = 0; y < bottom; y += 1) for (let p = y * wide + left, end = p + w; p < end; p += 1, from += 1) if (share[from]) out[p] = says(p, share[from]!);
  return out;
}
