/**
 * Things that are found already, ready to be changed: `return found[2].color('#7C1F2B', {keep: [4]})` is a whole program at the desk. Nobody
 * types an outline: what is not among them is found by a box or a spot, and a rim is mended by one call along the edge in the photo.
 */
import { toSeen } from '@/lib/automation/programBox/seenUnit';
import { CAREFUL } from '@/lib/automation/programBox/seenWords';

import { clearCover } from './clearMask';
import { keepHues, keepOwn } from './keepOwn';
import { withFoot } from './footShade';
import { boxAt, coverInBox, edgeShare } from './inBox';
import { HANDED, TAKES } from './lineFront';
import { sameAs, SECOND } from './lineNames';
import { alongEdge } from './rimPath';
import { Mask, maskOf } from './maskOf';
import { outlinesOf } from './maskLines';
import { evened } from './maskEven';
import { HALF, shrunk } from './maskPixels';
import { hueOf, LIGHT, offHue, toneOf, type Tone } from './hues';
import { partOf } from './ownPlaces';
import { stepsTo } from '@/lib/pixelOps/stepsTo';
import { recolor } from './recolor';
import type { RecolorOptions } from './keptParts';
import type { CutThing } from './photoTools';
import { colorName, type Box, type Picture } from './pictures';

export type Stays = number | string | Found | object;
export interface ChangeHow { readonly keep?: Stays | readonly Stays[]; /** Of `color` alone: its surface. */ readonly finish?: RecolorOptions['finish'] }
interface FoundKit {
  readonly given: readonly string[];
  readonly readPicture: (name: string) => Promise<Picture>;
  readonly kept: (name: string) => Promise<unknown>;
  readonly keptNames: readonly string[];
  readonly print: (line: string) => void;
  readonly newGround: (photo: Picture, thing: CutThing, color: string, how?: object) => Picture;
  /** What a step made, as a line that goes on (photoChain.ts), and a line for the steps that a find has not itself. */
  readonly lineFrom?: (found: Found) => object;
  readonly goesOn?: (found: Found, step: readonly unknown[], says: string, made: () => Promise<Picture>) => PromiseLike<Picture>;
  /** The app's own filling, by outlines; null where no app stands behind the box. */
  readonly clear: ((photo: Picture, what: readonly number[][][], how: { readonly keep: readonly number[][][] }) => Picture | Promise<Picture>) | null;
}
/** Below this share of its rim on an edge of the photo a find is a guess. */
const SURE = 0.55, RIM = 3, /** What goes takes its soft rim along. */ AROUND = 2, /** Two that share less than this of the smaller one are neighbors, and no part and its whole. */ APART = 0.2;
const listed = <T>(value: T | readonly T[] | undefined): readonly T[] => (value === undefined ? [] : Array.isArray(value) ? (value as readonly T[]) : [value as T]);

/** The round shape in a box: most of what stays on a thing, a filling, a label, a badge, holds the middle of its box. */
const ROUND = Math.PI / 4, SURE_STAYS = 0.7;
function roundIn(photo: Picture, [left = 0, top = 0, right = 0, bottom = 0]: readonly number[]): Mask {
  const cover = new Uint8Array(photo.width * photo.height), x0 = (left + right) / 2, y0 = (top + bottom) / 2, wide = Math.max(1, (right - left) / 2), high = Math.max(1, (bottom - top) / 2);
  for (let y = Math.max(0, Math.floor(top)); y < Math.min(photo.height, bottom); y += 1) for (let x = Math.max(0, Math.floor(left)); x < Math.min(photo.width, right); x += 1) if (((x + 0.5 - x0) / wide) ** 2 + ((y + 0.5 - y0) / high) ** 2 <= 1) cover[y * photo.width + x] = 255;
  const made = new Mask(photo, cover);
  ROUGH.add(made);
  return made;
}
/** Of these only the place is known. */
const ROUGH = new WeakSet<Mask>();
const sameOf = ({ data }: Mask, other: Mask): number => data.reduce((sum, one, p) => sum + Number(one >= HALF && other.data[p]! >= HALF), 0);

/** With so much of it a thing lies on another one, and goes where that goes. */
const WHOLLY = 0.8, /** So much alike in light and dark is the same thing, whatever its color is by now. */ LIKE = 0.5;
/** Whether what was found still stands there, in a photo that was changed since: not where it went, or where all was turned or moved. */
function isStill(photo: Picture, mask: Mask): boolean {
  const { data, photo: was } = mask as unknown as { readonly data: Uint8Array; readonly photo: Picture };
  if (photo === was || photo.data === was.data) return true;
  if (photo.width !== was.width || photo.height !== was.height) return false;
  let many = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  for (let p = 0; p < data.length; p += 7) if (data[p]! > 250) { const [x, y] = [was, photo].map((one) => one.data[p * 4]! + one.data[p * 4 + 1]! * 2 + one.data[p * 4 + 2]!) as [number, number]; many += 1; a += x; b += y; aa += x * x; bb += y * y; ab += x * y; }
  return many * ab - a * b >= LIKE * Math.sqrt(Math.max(0, many * aa - a * a) * Math.max(0, many * bb - b * b));
}
/** So much of its colors a piece has in common with all that has no number. */
const GROUND = 0.4;
/** Where nothing stands out by itself the photo is looked through for pieces, and one of them may be the ground's own, a board of the wall behind: it ends where the photo ends, and has the colors of the rest. To hold that would leave a filling with nothing to go on from. */
function isGroundPiece({ data, height, width }: Picture, one: Mask, others: readonly Mask[]): boolean {
  const { box } = one, own = new Uint32Array(512), rest = new Uint32Array(512);
  if (box.left > 0 && box.top > 0 && box.right < width && box.bottom < height) return false;
  let many = 0, all = 0;
  for (let p = 0, hop = Math.max(1, Math.floor(one.data.length / 40_000)); p < one.data.length; p += hop) {
    const isOwn = one.data[p]! >= HALF, bin = (data[p * 4]! >> 5) * 64 + (data[p * 4 + 1]! >> 5) * 8 + (data[p * 4 + 2]! >> 5);
    if (isOwn) { own[bin]! += 1; many += 1; } else if (!others.some((other) => other.data[p]! > 0)) { rest[bin]! += 1; all += 1; }
  }
  return all > 0 && own.reduce((sum, count, bin) => sum + Math.min(count / many, rest[bin]! / all), 0) >= GROUND;
}
/** Where two have so much of the smaller one in common, the one grows out of the other, as a cord does out of a lamp: held up to that joint, it would leave a stub. */
const JOINT = 0.005;
/** So near, in shares of what goes, a filling could reach into another thing; what is farther off is safe by itself, and to hold it would only take ground away. */
const REACH = 0.07;
/** Of all that was found, what only stands close beside what goes, and stays: a thing goes along where it lies wholly on that, or shows through a hole of it, as the ground does in the handle of a cup. What goes may be a part of a larger one; that one is not beside it. A place drawn by hand that holds no numbered thing means something of its own, and may lie well on one of them. */
export function besideOne(photo: Picture, mask: Mask, all: readonly Mask[]): Mask[] {
  const whole = mask.fillHoles(Infinity), on = all.map((one) => sameOf(one, whole)), isAlong = (n: number): boolean => on[n]! >= WHOLLY * all[n]!.size, goes = all.filter((_, n) => isAlong(n)), { bottom, left, right, top } = mask.box, near = right ? mask.grow(Math.min(500, Math.max(8, REACH * Math.max(right - left, bottom - top)))) : mask;
  return all.filter((one, n) => !isAlong(n) && sameOf(one, near) > 0 && (goes.length ? goes.every((its) => sameOf(one, its) <= JOINT * Math.min(one.size, its.size)) : on[n]! < APART * mask.size) && isStill(photo, one) && !isGroundPiece(photo, one, [mask, ...all]));
}

/** Where a thing goes that stood close to another: the narrow strip of ground between them goes along, for left there it is a line of other light; and the rim of the one that stays, which holds some of the other's color, ends a pixel further in, soft and even. For each pixel of that rim how much of the photo stays. */
const STRIP = 0.04, MOST_STRIP = 24, RIM_NEAR = 5;
function seamOf(photo: Picture, going: Mask, kept: Mask, cover: Uint8Array): Map<number, number> {
  const { box } = going, strip = Math.min(MOST_STRIP, Math.max(3, Math.round(STRIP * Math.max(box.right - box.left, box.bottom - box.top)))), left = Math.max(0, box.left - strip * 2), top = Math.max(0, box.top - strip * 2), right = Math.min(photo.width, box.right + strip * 2), bottom = Math.min(photo.height, box.bottom + strip * 2), width = right - left, height = bottom - top, at = (p: number): number => (Math.floor(p / width) + top) * photo.width + p % width + left;
  const own = new Uint8Array(width * height), stays = new Uint8Array(width * height), soft = new Map<number, number>();
  for (let p = 0; p < own.length; p += 1) { own[p] = Number(going.data[at(p)]! >= HALF); stays[p] = kept.data[at(p)]!; }
  const toGoing = stepsTo((p) => own[p] === 1, width, height, strip + 1), toKept = stepsTo((p) => stays[p]! >= HALF, width, height, strip + 1), even = evened(shrunk(stays, { width, height }, 1), { width, height }, 2.5);
  for (let p = 0; p < own.length; p += 1) {
    if (stays[p]! < HALF && toGoing[p]! <= strip && toKept[p]! <= strip) cover[at(p)] = 255;
    if (toGoing[p]! <= RIM_NEAR + strip && toKept[p]! <= 2) soft.set(at(p), Math.min(even[p]!, 255));
  }
  return soft;
}
/** An outline runs a pixel or two past a seam: what still stands of the thing after the filling, as slivers, goes as well. */
function withoutRest(photo: Picture, made: Picture, { data: cover, box, width }: Mask, kept: Mask | null): Picture {
  const stands = (p: number): boolean => cover[p]! >= HALF && [0, 1, 2].every((c) => Math.abs(made.data[p * 4 + c]! - photo.data[p * 4 + c]!) < 2), rest = new Uint8Array(cover.length);
  let many = 0;
  for (let y = Math.max(1, box.top); y < Math.min(photo.height - 1, box.bottom); y += 1) for (let x = Math.max(1, box.left); x < Math.min(width - 1, box.right); x += 1) {
    const p = y * width + x;
    if (!stands(p)) continue;
    let near = 0;
    for (const q of [p - width - 1, p - width, p - width + 1, p - 1, p + 1, p + width - 1, p + width, p + width + 1]) if (stands(q)) near += 1;
    if (near > 2) { rest[p] = 255; many += 1; }
  }
  return many ? clearCover(made, rest, new Mask(photo, rest).box, kept?.data ?? null, false) : made;
}
/** So far from the ground's own range, of 255, a pixel is of no color that the ground has; and from this share of such pixels on a filling is looked at twice. */
const OFF_RANGE = 12, ODD = 0.04;
/** The share of a filling that has a light or a hue which the ground around it has nowhere: between two things that stay, their own colors and the dark at their feet are easily drawn across it. */
function oddIn(photo: Picture, made: Picture, { box, data: cover }: Mask, kept: Mask): number {
  const room = Math.round(Math.max(box.right - box.left, box.bottom - box.top) / 2), { height, width } = photo, near = kept.grow(6).data, tones = ({ data }: Picture, p: number): readonly number[] => { const r = data[p * 4]!, g = data[p * 4 + 1]!, b = data[p * 4 + 2]!; return [(r + 2 * g + b) / 4, r - g, b - g]; };
  const ground: number[][] = [[], [], []], filled: (readonly number[])[] = [], hop = Math.max(1, Math.round(Math.sqrt((box.right - box.left + 2 * room) * (box.bottom - box.top + 2 * room) / 40_000)));
  for (let y = Math.max(0, box.top - room); y < Math.min(height, box.bottom + room); y += hop) for (let x = Math.max(0, box.left - room); x < Math.min(width, box.right + room); x += hop) { const p = y * width + x; if (cover[p]! >= HALF) filled.push(tones(made, p)); else if (!near[p]) tones(photo, p).forEach((one, n) => { ground[n]!.push(one); }); }
  if (!filled.length || ground[0]!.length < 50) return 0;
  const ends = ground.map((all) => { all.sort((a, b) => a - b); return [all[Math.floor(all.length * 0.02)]! - OFF_RANGE, all[Math.floor(all.length * 0.98)]! + OFF_RANGE] as const; });
  return filled.filter((one) => one.some((tone, n) => tone < ends[n]![0] || tone > ends[n]![1])).length / filled.length;
}
/** A photo without one thing and without the dark at its foot; what stays is its own pixels up to the rim. A thing with a body goes by its outline, as the app fills it from the ground's own boards and threads; a cable or a frame has none, and there the light of the ground runs through. */
export async function withoutThing(clear: FoundKit['clear'], photo: Picture, mask: Mask, stays: readonly Mask[]): Promise<Picture> {
  const kept = stays.reduce<Mask | null>((all, one) => (all ? all.join(one) : one), null), going = mask.grow(AROUND), cover = withFoot(photo, going.data, going.box, kept?.data ?? null);
  const seam = kept && seamOf(photo, going, kept, cover);
  if (kept) for (let p = 0; p < cover.length; p += 1) if (kept.data[p]! >= HALF) cover[p] = 0;
  const goes = new Mask(photo, cover), lines = outlinesOf(goes), held = kept ? outlinesOf(kept.fillHoles(Infinity)) : [];
  let made: Picture | null = null;
  // With what stays held out there may be too little ground left to go on from: then without that, for it is laid back in the end, and at last without the strip between the two. Where no outline does it, the light of the ground runs through.
  let odd = Infinity;
  if (clear) for (const [what, keep] of [[() => lines, held], ...(kept ? [[() => lines, []], [() => outlinesOf(new Mask(photo, withFoot(photo, going.data, going.box, null))), []]] as const : [])] as const) if (odd >= ODD) try {
    const its = what(), now = its && keep && withoutRest(photo, await clear(photo, its, { keep }), goes, kept), share = now && kept ? oddIn(photo, now, goes, kept) : 0;
    if (now && share < odd) { made = now; odd = share; }
  } catch { /* The next way. */ }
  made ??= clearCover(photo, cover, goes.box, kept?.data ?? null, false);
  if (!kept) return made;
  const data = made.data.slice();
  kept.data.forEach((full, p) => { const by = seam?.get(p) ?? full; if (by) for (let c = p * 4; c < p * 4 + 3; c += 1) data[c] = Math.round(photo.data[c]! * by / 255 + made.data[c]! * (1 - by / 255)); });
  return { ...made, data };
}
/** What stays, as it was, where a filling ran over it. */
export function laidBack(photo: Picture, made: Picture, stays: readonly Mask[]): Picture {
  let data: Picture['data'] | null = null;
  for (const { data: cover } of stays) for (let p = 0; p < cover.length; p += 1) if (cover[p]) for (let c = p * 4; c < p * 4 + 4; c += 1) if (made.data[c] !== photo.data[c]) { data ??= made.data.slice(); data[c] = photo.data[c]! + (data[c]! - photo.data[c]!) * (1 - cover[p]! / 255); }
  return data ? { ...made, data } : made;
}

type Beside = (photo: Picture, goes: Mask) => Promise<Mask[]>;
type End = (found: Found, step: readonly unknown[], says: string, work: () => Promise<Picture>) => PromiseLike<Picture>;
/** One thing. Its steps wait for each other, so a chain needs one `await` or a `return`. */
export class Found {
  constructor(private readonly kit: FoundKit, private readonly all: (n: number) => Found, private readonly end: End, private readonly load: () => Promise<{ readonly photo: Picture; readonly mask: Mask }>, private readonly beside: Beside = () => Promise.resolve([]), /** What it was found by, and what was done to its outline since. */ readonly made: readonly unknown[] | null = null, /** A box that was typed for it; `place` is a step. */ private readonly typed: readonly number[] | null = null) {
    // What it does not do itself a line does that begins with it.
    const { lineFrom } = kit, own = this as unknown as Record<string, (...all: unknown[]) => unknown>;
    if (lineFrom) for (const { isGiven, mine, step } of HANDS_ON) if (!(step in this)) {
      const line = (): Record<string, unknown> => lineFrom(this) as Record<string, unknown>;
      Object.defineProperty(this, step, isGiven ? { get: () => line()[step] } : { value: (...given: unknown[]) => (mine ? own[mine]!(...given) : (line()[step] as (...all: unknown[]) => unknown)(...given)) });
    }
  }
  private got: Promise<{ readonly photo: Picture; readonly mask: Mask }> | null = null;
  private read(): Promise<{ readonly photo: Picture; readonly mask: Mask }> { this.got ??= this.load(); return this.got; }
  private changed(change: (now: { readonly photo: Picture; readonly mask: Mask }) => Promise<Mask> | Mask, ...step: readonly unknown[]): Found { return new Found(this.kit, this.all, this.end, async () => { const now = await this.read(); return { photo: now.photo, mask: await change(now) }; }, this.beside, this.made && [this.made, step]); }
  private async stays(keep: ChangeHow['keep']): Promise<{ readonly masks: readonly Mask[]; readonly rest: readonly unknown[] }> {
    const { photo } = await this.read(), masks: Mask[] = [], rest: unknown[] = [];
    for (const one of listed(keep as Stays | readonly Stays[] | undefined)) { const it = await (typeof one === 'number' ? this.all(one) : one); if (it instanceof Found) masks.push(await it.asStaying(photo)); else if (typeof it === 'string') rest.push(it); else masks.push(maskOf(photo, it)); }
    return { masks, rest };
  }

  /** As a part that stays: a box is enough where no edge tells it apart, for its border is settled by the colors on both sides (keepOwn.ts). */
  private async asStaying(photo: Picture): Promise<Mask> {
    const { typed: place } = this;
    if (place?.length !== 4) return (await this.read()).mask;
    const found = await this.read().then(({ mask }) => mask, () => null);
    return found && edgeShare(photo, found.data, found.box) >= SURE_STAYS && found.size > ROUND * (place[2]! - place[0]!) * (place[3]! - place[1]!) * 0.7 ? found : roundIn(photo, place);
  }
  /** The mask itself, for whatever the steps here do not do. */
  get mask(): Promise<Mask> { return this.read().then(({ mask }) => mask); }
  /** Its rim laid anew along the edge in the photo, at most so many pixels off. */
  rim(px = RIM): Found { return this.changed(({ photo, mask }) => new Mask(photo, alongEdge(photo, mask.data, photo, px, { left: 0, top: 0, right: photo.width, bottom: photo.height }, 1)), 'rim', px); }
  join(other: unknown): Found { return this.changed(async ({ mask }) => mask.join(await this.masked(other)), 'join', other); }
  without(other: unknown): Found { return this.changed(async ({ mask }) => mask.without(await this.masked(other)), 'without', other); }
  /** Only what of it lies there, and what of it has that color, as in the lines (lineFront.ts). */
  only(place: unknown): Found { return this.changed(async ({ mask }) => mask.only(await this.masked(place)), 'only', place); }
  part(color: string, place?: unknown): Found { return this.changed(async ({ photo, mask }) => maskOf(photo, partOf(photo, (place === undefined ? mask : maskOf(photo, await this.masked(place))).cut('the thing'), color)), 'part', color, place); }
  grow(px: number): Found { return this.changed(({ mask }) => mask.grow(px), 'grow', px); }
  shrink(px: number): Found { return this.changed(({ mask }) => mask.shrink(px), 'shrink', px); }
  private async masked(one: unknown): Promise<unknown> { const it = typeof one === 'number' ? this.all(one) : one; return it instanceof Found ? it.mask : it; }

  /** The photo with it in a new color; light, folds and shine stay. */
  color(color: string, how: ChangeHow = {}): PromiseLike<Picture> {
    const { finish, keep } = how;
    return this.end(this, ['color', color, how], `it is ${color} now`, async () => {
      const { photo, mask } = await this.read(), { masks: named, rest } = await this.stays(keep), masks = named.map((one) => (one.size ? new Mask(photo, keepOwn(photo, mask.data, one.data, one.box, ROUGH.has(one))) : one));
      // What is not there needs no keeping.
      const made = (stay: readonly Mask[], colors: readonly unknown[]): Picture => { const all = [...stay.filter((one) => one.size > 0).map((one) => one.cut('what stays')), ...colors as string[]]; return recolor(photo, mask.cut('the thing'), color, { ...(all.length ? { keep: all } : {}), ...(finish ? { finish } : {}) } satisfies RecolorOptions); };
      const colors = rest.map(rgbOf);
      const byHue = (isSure: boolean): Picture | null => { const stay = colors.length && colors.every((one) => one !== null) ? keepHues(photo, mask.data, mask.box, colors, isSure) : null; return stay?.some((one) => one >= HALF) ? made([...masks, new Mask(photo, stay).toEdge(5)], []) : null; };
      // Leather and brass on a navy bag are told by their hue, over whole pieces. So is what is too near for a border in one pixel, beige cloth on a green sofa; a white print is told in each pixel.
      const sure = byHue(true);
      if (sure) return sure;
      try { return made(masks, rest); } catch (refused) { const near = byHue(false); if (near) return near; throw refused; }
    });
  }
  recolor(color: string, how?: ChangeHow): PromiseLike<Picture> { return this.color(color, how); }
  /** The photo without it: the ground goes on in its place. What was found beside it stays as it is, asked for or not. */
  away(how: ChangeHow = {}): PromiseLike<Picture> {
    const { keep } = how;
    return this.end(this, ['away', how], 'it is gone, and the ground goes on there', async () => { const { photo, mask } = await this.read(), { masks } = await this.stays(keep), beside = await this.beside(photo, mask); return withoutThing(this.kit.clear, photo, mask, [...masks, ...beside]); });
  }
  /** It alone: on nothing, or on a plain new ground. */
  async cut(name = 'the thing'): Promise<CutThing> { return (await this.read()).mask.cut(name); }
  ground(color: string, how?: object): PromiseLike<Picture> {
    return this.end(this, ['ground', color, how], color === 'transparent' ? 'it has no ground any more' : `it is on a plain ground now, ${color}`, async () => { const { photo, mask } = await this.read(), thing = mask.cut('the thing'); if (color !== 'transparent') return this.kit.newGround(photo, thing, color, how); const data = new Uint8ClampedArray(photo.data.length); for (let y = 0; y < thing.height; y += 1) data.set(thing.data.subarray(y * thing.width * 4, (y + 1) * thing.width * 4), ((y + thing.top) * photo.width + thing.left) * 4); return { ...photo, data }; });
  }
}

/** Parts that were cut one by one leave slivers between them and along the rim, which only their whole has. */
function seamsOf(photo: Picture, parts: Mask, whole: Mask): Mask {
  const { bottom, left, right, top } = parts.box, width = right - left, height = bottom - top, far = Math.min(MOST_STRIP, Math.max(3, Math.round(STRIP * Math.max(width, height)))), at = (p: number): number => (Math.floor(p / width) + top) * photo.width + p % width + left, near = stepsTo((p) => parts.data[at(p)]! >= HALF, width, height, far + 1), cover = parts.data.slice();
  for (let p = 0; p < near.length; p += 1) if (near[p]! <= far) cover[at(p)] = Math.max(cover[at(p)]!, whole.data[at(p)]!);
  return new Mask(photo, cover);
}
/** Every step of a line and all that one hands back. `mine`: under a second word, the step of that pair which a find does itself. */
const HANDS_ON = [...Object.keys(TAKES), ...HANDED, ...Object.keys(SECOND)].map((step) => { const pair = sameAs(step); return { step, mine: pair.find((name) => typeof Object.getOwnPropertyDescriptor(Found.prototype, name)?.value === 'function'), isGiven: [step, ...pair].some((name) => (HANDED as readonly string[]).includes(name)) }; });
type Rgb = readonly [number, number, number];
const rgbOf = (one: unknown): Rgb | null => { const hex = /^#?([0-9a-f]{6})$/iu.exec(String(one).trim())?.[1]; return hex ? [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb : null; };
/** Two boxes that share this much of what they cover together are around one thing; its color as a person reads it off is this near to its middle one. */
const SAME_PLACE = 0.6, /** So much of it lies in the box, which whoever reads it off a smaller picture lays this share of its size off. */ IN_PLACE = 0.95, OFF = 0.08, ITS_HUE = 0.035, ITS_LIGHT = 0.16;
/** What was found lies in the photo it was found in; in one that was changed since it is looked for. */
function isOneSight(one: Picture, other: Picture): boolean { if (one === other || one.data === other.data) return true; if (one.width !== other.width || one.height !== other.height) return false; for (let p = 0; p < one.data.length; p += 997) if (one.data[p] !== other.data[p]) return false; return true; }
function isItsColor(photo: Picture, mask: Mask, color: Rgb): boolean { const [own, named] = [middleOf(photo, mask), color].map(([r, g, b]) => toneOf(Math.round(r), Math.round(g), Math.round(b))) as [Tone, Tone]; return offHue(hueOf(own), hueOf(named)) < ITS_HUE && Math.abs(own[0] - named[0]) / LIGHT < ITS_LIGHT; }

/** `found[1]`, `found[2]`, … and `find(box or spot, color)`; `end`: what the last step made, when the program handed nothing back itself. */
export function foundThings(kit: FoundKit): { readonly found: readonly Found[]; readonly find: (...given: unknown[]) => Found; readonly last: () => PromiseLike<Picture> | null; /** What `find` does, for a line, too. */ readonly findAt: (photo: Picture, place: readonly number[], color: string | null, told?: ToldAs) => Promise<Mask>; /** What has a number and stays when this goes. */ readonly beside: Beside } {
  let made: PromiseLike<Picture> | null = null;
  const end: End = (found, step, says, work) => { if (kit.goesOn) { made = kit.goesOn(found, step, says, work); return made; } const one = work(); one.catch(() => undefined); made = one; return one; };
  const many = kit.keptNames.filter((name) => /^found\d+$/u.test(name)).length;
  const allOf = (): Promise<Mask[]> => Promise.all(Array.from({ length: many }, (_, at) => kit.kept(`found${(at + 1).toString()}`) as Promise<Mask>)), beside: Beside = async (photo, goes) => (many ? besideOne(photo, goes, (await allOf()).filter(({ height, width }) => width === photo.width && height === photo.height)) : []);
  const number = (n: number): Found => {
    if (!Number.isInteger(n) || n < 1 || n > many) throw new Error(many ? `found[${String(n)}] is not there: they go from 1 to ${many.toString()}. Something else is found by a box around it, or a spot on it: find([left, top, right, bottom]), find([x, y], '#e8e0d0').` : "Nothing was found before you began. A box around the thing, or a spot on it, finds it: find([left, top, right, bottom]), find([x, y], '#e8e0d0').");
    return new Found(kit, number, end, async () => { const mask = await kit.kept(`found${n.toString()}`) as Mask; return { photo: mask.picture, mask }; }, beside, ['found', n]);
  };
  /** A box around what has a number, with its own color, is that thing, or those parts of it: they are cut already, and a flood from the color would bring back a piece. */
  const numberedIn = async (photo: Picture, place: readonly number[], color: string | null): Promise<Mask | null> => {
    const want = rgbOf(color), its: number[] = [];
    if (place.length !== 4 || !want) return null;
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = place, wide = (x1 - x0) * OFF, high = (y1 - y0) * OFF, around = [x0 - wide, y0 - high, x1 + wide, y1 + high];
    let all: Mask | null = null;
    const numbered = await allOf();
    for (const [at, mask] of numbered.entries()) {
      if (mask.only(around).size < IN_PLACE * mask.size || !isOneSight(photo, mask.picture) || !isItsColor(photo, mask, want)) continue;
      all = all ? all.join(mask) : mask;
      its.push(at + 1);
    }
    if (!all || sameBox(all.box, { left: x0, top: y0, right: x1, bottom: y1 }) < SAME_PLACE) return null;
    kit.print(`find: that is ${its.map((n) => `found[${n.toString()}]`).join(' and ')}.`);
    const parts = all, whole = its.length > 1 ? numbered.find((one, at) => !its.includes(at + 1) && sameOf(one, parts) > IN_PLACE * parts.size) : undefined;
    return whole ? seamsOf(photo, parts, whole) : parts;
  };
  const findAt = async (photo: Picture, place: readonly number[], color: string | null, told?: ToldAs): Promise<Mask> => await numberedIn(photo, place, color) ?? await foundIn(photo, place, color, kit.print, told);
  const find = (...given: unknown[]): Found => {
    const [name, place, color] = typeof given[0] === 'string' ? given : typeof given[0] === 'object' && given[0] !== null && 'data' in given[0] ? given : [kit.given[0], ...given];
    return new Found(kit, number, end, async () => {
      const photo = typeof name === 'string' ? await kit.readPicture(name) : name as Picture, all = Array.isArray(place) ? place as unknown[] : [];
      if (![2, 4].includes(all.length) || !all.every((one) => typeof one === 'number' && Number.isFinite(one))) throw new Error('find takes a box around the thing, [left, top, right, bottom], or a spot on it, [x, y], and the color it has, if that helps: find([120, 80, 340, 300], \'#e8e0d0\').');
      return { photo, mask: await findAt(photo, all as number[], typeof color === 'string' ? color : null) };
    }, beside, ['find', name, place, color], Array.isArray(place) ? place as number[] : null);
  };
  // A number that is not there says so, instead of “undefined has no color”.
  const found = new Proxy([] as Found[], { get: (own, key) => (typeof key === 'string' && /^\d+$/u.test(key) ? number(Number(key)) : key === 'length' ? many : Reflect.get(own, key) as unknown) });
  return { found, find, findAt, beside, last: () => made };
}

/** How large the desk shows a whole photo (`timesOf` in askDesk/ruled.ts, which a test holds this to): its longest side at 1000 pixels, and as it is from half of that to a little above it. */
export const viewTimes = ({ height, width }: { readonly height: number; readonly width: number }): number => { const by = 1000 / Math.max(width, height); return (by > 1 ? by < 2 : by >= 0.8 && width * height <= 1_050_000) ? 1 : Math.min(8, by); };
/** Where a thing fills this share of a box that was typed, the box was meant for it. */
const CLOSE = 0.7, /** Below this it is a piece of something else. */ PIECE = 0.25, /** So near the ground's color, in each part, and so much of it: that is ground, seen through an opening. */ ALIKE = 16, BARE = 0.9;
interface Seen { readonly mask: Mask; readonly sure: number }
const sameBox = (one: Box, other: Box): number => { const both = Math.max(0, Math.min(one.right, other.right) - Math.max(one.left, other.left)) * Math.max(0, Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top)), size = ({ bottom, left, right, top }: Box): number => (right - left) * (bottom - top); return both / Math.max(1, size(one) + size(other) - both); };
const listOf = (box: Box): string => toSeen(box, null, 'own').join(', ');
const boxOf = ({ height, width }: Picture, [left = 0, top = 0, right = 0, bottom = 0]: readonly number[]): Box | null => { const box = { left: Math.max(0, left), top: Math.max(0, top), right: Math.min(width, right), bottom: Math.min(height, bottom) }; return box.right - box.left < 4 || box.bottom - box.top < 4 ? null : box; };

/** Several ways side by side, and the one whose rim lies on edges of the photo. */
async function seenIn(photo: Picture, box: Box, seed: readonly [number, number] | null): Promise<Seen | null> {
  const tries: { readonly mask: Mask; readonly way: string }[] = [], byEdge = await coverInBox(photo, box);
  if (byEdge) tries.push({ mask: new Mask(photo, byEdge), way: 'edges' });
  if (seed) { try { const flood = maskOf(photo, [box.left, box.top, box.right, box.bottom]).flood([...seed]).only([box.left, box.top, box.right, box.bottom]).fillHoles(); if (flood.size > 40) tries.push({ mask: flood, way: 'color' }); } catch { /* No even place there: the other way stands. */ } }
  const all = tries.map((one) => ({ ...one, sure: edgeShare(photo, one.mask.data, one.mask.box), size: one.mask.size })).filter(({ size }) => size > 0).sort((a, b) => b.sure - a.sure), best = all[0];
  // Two that are about as sure: the one of the edges takes light and dark sides together.
  return best ? all.find(({ sure, way }) => way === 'edges' && sure > best.sure - 0.1) ?? best : null;
}
/** A box typed in pixels of the view, where the photo has others: said with the right numbers, and only where the box as typed holds nothing sure, or a small piece, and that one closes round something sure. */
async function asViewed(photo: Picture, place: readonly number[], color: string | null): Promise<string> {
  const times = viewTimes(photo), by = 1 / times, box = place.length === 4 && times !== 1 ? boxOf(photo, place.map((one) => Math.round(one * by))) : null, seen = box && await seenIn(photo, box, color ? spotOf(photo, box, color) : null);
  return box && seen && seen.sure >= SURE && sameBox(seen.mask.box, box) >= CLOSE ? ` These numbers fit as pixels of the view, which shows the photo's ${photo.width.toString()} × ${photo.height.toString()} at ${Math.round(times * 100).toString()} %: in the photo's own pixels, those of the ruler, they are [${listOf(box)}], and there is a thing of ${mainOf(photo, seen.mask)}, ${Math.round(seen.sure * 100).toString()} % of its rim on an edge. If you meant that one, type it so, and all other places of this program, too.` : '';
}
/** A box, or a spot, and what lies there, with how sure that is. */
/** Under front 4: a place in the photo's own pixels as a line names it. */
export type ToldAs = (place: Box | readonly number[]) => string;
export async function foundIn(photo: Picture, place: readonly number[], color: string | null, print: (line: string) => void, told?: ToldAs): Promise<Mask> {
  const viewedAs = (): Promise<string> => (told ? Promise.resolve('') : asViewed(photo, place, color));
  const spot = place.length === 2 ? place as [number, number] : null, box = spot ? boxAt(photo, spot) : boxOf(photo, place), size = told ? told([0, 0, photo.width, photo.height]) : `${photo.width.toString()} × ${photo.height.toString()}`;
  if (!box) throw new Error(`find: the place ${told ? told(place) : place.join(', ')} is empty or outside of the photo, which is ${size}.${await viewedAs()}`);
  const one = await seenIn(photo, box, spot ?? (color ? spotOf(photo, box, color) : null));
  if (!one) throw new Error(`find: nothing in that box differs from what is around it, in a photo of ${size}. Give a box that holds all of the thing with a little ground on every side, or a spot on it.${await viewedAs()}`);
  const isSure = one.sure >= SURE, isGround = groundShare(photo, one.mask, groundOf(photo, spot ? { left: 0, top: 0, right: photo.width, bottom: photo.height } : box)) > BARE, viewed = isSure && (spot || sameBox(one.mask.box, box) >= PIECE) ? '' : await viewedAs();
  print(`${isSure && !viewed && !isGround ? '' : CAREFUL}find: a thing of ${mainOf(photo, one.mask)} at ${told ? told(one.mask.box) : listOf(one.mask.box)}, ${Math.round(one.sure * 100).toString()} % of its rim on an edge of the photo.${isGround ? ' All of it has the color of the ground, as an opening has: if you meant what lies around it, give a box around all of that.' : ''}${viewed}`);
  return one.mask;
}
const middle = (all: readonly number[][]): number[] => all.map((one) => one.sort((a, b) => a - b)[one.length >> 1] ?? 0);
const hopOf = (mask: Mask): number => Math.max(1, Math.floor(mask.data.length / 40_000));
function middleOf({ data }: Picture, mask: Mask): Rgb { const all: number[][] = [[], [], []], hop = hopOf(mask); for (let p = 0; p < mask.data.length; p += hop) if (mask.data[p]! > 250) for (let c = 0; c < 3; c += 1) all[c]!.push(data[p * 4 + c]!); return middle(all) as unknown as Rgb; }
const mainOf = (photo: Picture, mask: Mask): string => colorName([...middleOf(photo, mask)]);
function groundShare({ data }: Picture, mask: Mask, ground: readonly number[]): number { let all = 0, own = 0; const hop = hopOf(mask); for (let p = 0; p < mask.data.length; p += hop) if (mask.data[p]! > 250) { all += 1; if (ground.every((value, c) => Math.abs(value - data[p * 4 + c]!) <= ALIKE)) own += 1; } return own / Math.max(1, all); }
/** The color along the border of a box. */
function groundOf({ data, width }: Picture, { bottom, left, right, top }: Box): number[] {
  const all: number[][] = [[], [], []], add = (x: number, y: number): void => { for (let c = 0; c < 3; c += 1) all[c]!.push(data[(Math.floor(y) * width + Math.floor(x)) * 4 + c]!); };
  for (let n = 0; n < 1; n += 0.01) { const x = left + (right - left) * n, y = top + (bottom - top) * n; add(x, top); add(x, bottom - 1); add(left, y); add(right - 1, y); }
  return middle(all);
}
/** Where in the box the photo comes nearest to that color. */
function spotOf({ data, width }: Picture, box: Box, color: string): [number, number] | null {
  const hex = /^#?([0-9a-f]{6})$/iu.exec(color.trim())?.[1];
  if (!hex) return null;
  const want = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)), hop = Math.max(1, Math.round(Math.max(box.right - box.left, box.bottom - box.top) / 60)), r = Math.max(1, hop >> 1);
  let best = Infinity, at: [number, number] | null = null;
  for (let y = Math.ceil(box.top) + r; y < box.bottom - r; y += hop) for (let x = Math.ceil(box.left) + r; x < box.right - r; x += hop) {
    let off = 0;
    for (const [u, v] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]] as const) for (let c = 0; c < 3; c += 1) off += Math.abs(data[((y + v) * width + x + u) * 4 + c]! - want[c]!);
    if (off < best) { best = off; at = [x, y]; }
  }
  return at;
}
