/**
 * What only one of two cuts of the same thing has. The app's two cut-out models are right on most photos alike, and each loses parts that the other has: toes in
 * the spray, the panels of a pale door, a box of which only the print was seen. The photo itself says what such a piece is: a part has an edge where it ends, or the
 * thing's own colors; ground has neither.
 */
import { scaledPart, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { grown } from '@/lib/automation/cutTool/grown';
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
  /** The first cut saw only what lies on the thing: where that is. */
  readonly print: Box | null;
  /** Things with an outline of their own that the other cut has too, and that stayed out. */
  readonly beside: readonly Box[];
}

/** The long side of the copy on which it is told; how far apart two outlines are still the same one, in its pixels; and the room round both cuts. */
const SEES = 1024, SAME = 3, ROOM = 0.15;
/** A piece below this share of the thing, or as thin as this, is the finer line of one of the two and no part. */
const LEAST = 0.0005, THIN = 10;
/** The other cut's mean cover of a piece, of 255, below which it is in doubt itself, as in a haze over hair: there the outline and the colors must both speak for it. */
const SURE = 230;
/** An edge: a step of this much from pixel to pixel in Lab, and of so many times what the ground beside it has. The share of its rim with one from which a piece has an outline of its own. */
const STEP = 1.2, TIMES = 3, OUTLINED = 0.7;
/** Of another color: farther than this in Lab. The shares from which a piece has the colors of the thing, and up to which it has none of the ground's. */
const NEAR = 5, ITS_OWN = 0.8, NO_GROUND = 0.5;
/** Shut in by the thing on so much of its rim, a piece is a gap in the first cut or a hole that the second one filled: this much of it in the thing's colors makes it a gap. */
const SHUT_IN = 0.85, GAP = 0.7;
/** From this share of the thing on, a piece behind an edge half as strong as its own outline is a thing of its own; and this large one is told. */
const LARGE = 0.03, BETWEEN = 0.5, TOLD = 0.02;
/** So much of the first cut's outline lies inside of the other one where it saw only what is printed on the thing. */
const LIES_ON = 0.9;
/** What was taken fades out into the first cut over twice so many pixels of the copy. */
const FADES = 2;
const SAMPLES = 1200, ASKED = 300;

export function settledPieces(photo: Pixels, own: Uint8Array, other: Uint8Array): Settled {
  const none: Settled = { cover: own, taken: [], print: null, beside: [] }, area = roomRound(photo, own, other);
  if (!area) return none;
  const small = scaledPart(photo, area, SEES), { height, width } = small, size: Size = { width: area.right - area.left, height: area.bottom - area.top }, by = size.width / width;
  const theirs = shrunk(partOf(other, photo.width, area), size, SEES), a = atLeast(shrunk(partOf(own, photo.width, area), size, SEES), HALF), b = atLeast(theirs, HALF), nearOwn = grown(a, width, height, SAME), all = a.reduce((sum, value, p) => sum + (value | b[p]!), 0);
  const parts = labelComponents(b.map((value, p) => Number(value && !nearOwn[p])), width, height), large = parts.components.filter(({ pixels }) => pixels >= all * LEAST);
  if (!large.length) return none;
  const inPhoto = ({ height: high, width: wide, x, y }: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }): Box => within({ left: area.left + x * by, top: area.top + y * by, right: area.left + (x + wide) * by, bottom: area.top + (y + high) * by }, photo);
  const seen = looked(small, a, b), isPrint = liesOn(a, b, width, height), taken: Box[] = [], beside: Box[] = [], region = new Uint8Array(a.length);
  let print: Box | null = null;
  for (const { box, id, pixels } of large) {
    const core = Uint8Array.from(parts.labels, (one) => Number(one === id)), reach = grown(core, width, height, SAME + 1), piece = reach.map((value, p) => Number(value && b[p] && !a[p]));
    if (isThin(piece, width, height)) continue;
    const { edgeBetween, edgeOut, inner, ground, outlined, shut, thing } = seen.of(piece), isOutlined = outlined >= OUTLINED, share = pixels / all, isSure = theirs.reduce((sum, value, p) => sum + value * core[p]!, 0) >= pixels * SURE;
    const isCarrier = isPrint && isOutlined, isGap = shut >= SHUT_IN && thing >= GAP, isPart = shut < SHUT_IN && shut > 0.05 && ((isOutlined && edgeOut >= edgeBetween && (isSure || thing > ground)) || (thing >= ITS_OWN && ground <= NO_GROUND)), isOwnThing = share >= LARGE && inner >= OUTLINED && edgeBetween > edgeOut * BETWEEN;
    if (isCarrier || isGap || (isPart && !isOwnThing)) {
      grown(piece, width, height, SAME + 2 + FADES).forEach((value, p) => { if (value) region[p] = 1; });
      if (isCarrier) print = boxOfOwn(a, width, inPhoto); else taken.push(inPhoto(box));
    } else if (shut < SHUT_IN && isOutlined && share >= TOLD) beside.push(inPhoto(box));
  }
  return { cover: taken.length || print ? joined(own, other, region, { width, height }, area, photo.width) : own, taken, print, beside };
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
  /** The share of it with colors that the ground near it has, and that the thing near it has. */
  readonly ground: number; readonly thing: number;
}
const mid = (values: number[]): number => (values.length ? values.sort((one, two) => one - two)[values.length >> 1]! : 0);
function looked(small: Pixels, a: Uint8Array, b: Uint8Array): { readonly of: (piece: Uint8Array) => Seen } {
  const { height, width } = small, { lab, step } = edgesOf(small), either = a.map((value, p) => value | b[p]!), both = a.map((value, p) => value & b[p]!), nearBoth = grown(both, width, height, 2), nearEither = grown(either, width, height, SAME + 2);
  /** An edge drawn a little beside the rim is the rim's. */
  const stepNear = (p: number): number => { const x = p % width, y = Math.floor(p / width); let most = 0; for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u += 1) most = Math.max(most, step[v * width + u]!); return most; };
  return { of: (piece) => {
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
    return { shut: inner.length / Math.max(1, inner.length + outer.length), outlined: shared(outer), inner: shared(inner), edgeOut: mid(outer), edgeBetween: mid(inner), ground: likeness(lab, places.piece, places.ground), thing: likeness(lab, places.piece, places.thing) };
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
function joined(own: Uint8Array, other: Uint8Array, region: Uint8Array, { height, width }: Size, { bottom, left, right, top }: Box, wide: number): Uint8Array {
  const out = own.slice(), w = right - left, share = grownTo(Uint8Array.from(evenOut(Float32Array.from(region), width, height, FADES), (value) => Math.round(value * 255)), { width, height }, { width: w, height: bottom - top });
  for (let y = top, from = 0; y < bottom; y += 1) for (let p = y * wide + left, end = p + w; p < end; p += 1, from += 1) { const most = other[p]! * share[from]! / 255; if (most > out[p]!) out[p] = Math.round(most); }
  return out;
}
