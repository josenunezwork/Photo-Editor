/**
 * One photo like another: the light, the tint of the lamp and the ground of the other one, while the thing keeps its own colors. What a paper is
 * and what the lamp did to it cannot be told from one photo; so the ground takes all of the difference, the thing only what a lamp can do.
 */
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';

import { changedColors } from './byColor';
import { cellsIn, fieldThrough, gridOf, lightOf, type Cells, type Field } from './evenField';
import { evenLightOf, lightestOf } from './evenLight';
import { maskOf } from './maskOf';
import type { CutThing } from './photoTools';
import { checkedPicture, type Picture } from './pictures';
import { shadow } from './setting';
import { grainAt, shownOf } from './shownLight';

/** false or 0 for none of it, 1 as it is by itself, or how much of it: 0.5 is half, 1.5 more. */
type Much = boolean | number;
export interface LikeOptions { readonly light?: Much; readonly color?: Much; readonly ground?: boolean; readonly shadow?: Much }
/** Said to whoever writes the program, behind what does not fit. */
export const LIKE_WAYS = 'To go on by hand: {light, color, shadow} each take a number for how much, 1 as it is by itself; .parts has the bare `ground` of the other photo and the `thing` in its light; or {ground: false}, and a ground of your own under it.';
/** A drawn shadow is as deep as it is and no deeper. */
const MOST_OF_IT = 4;
export interface Likeness { /** The other one is this photo in another light, so the thing changed with the lamp. */ readonly isSamePhoto: boolean; /** Made when they are asked for. `ground`: that of the other photo without its thing, as large as this one. `thing`: in the light of the other one. */ readonly parts: Readonly<Record<string, Picture>>; /** 0 to 1: how near it came to the look of the other one. Not `sure`: on a picture that is how well it was cut out, and too little of it stops whoever saves it. */ readonly near: number; /** What does not fit, in words; empty when all does. */ readonly misfits: readonly string[]; /** What followed. */ readonly took: readonly ('light' | 'color' | 'ground' | 'shadow')[] }

const EDGE = 200;

/** A cell belongs to the ground when its light is this near to it, as a logarithm, and its tint so near; in a shadow only the tint counts, and it may be a little bluer or warmer. */
const NEAR = 0.1, TINT = 0.05, SHADED_TINT = 0.12, FAINT = 0.03;
/** The rim of the photo tells the ground: so wide, and so much of it has to be alike. */
const RIM = 0.05, EVEN = 0.72, SOFTLY = 0.45;
interface Ground { readonly field: Field; readonly even: number; readonly cells: Cells; /** How deep its shadow is, as a logarithm; 0 for none, null when it cannot be told from a dark thing. */ readonly depth: number | null }
const tintOf = (logs: ArrayLike<number>, at: number): readonly [number, number] => [logs[at]! - logs[at + 1]!, logs[at + 2]! - logs[at + 1]!];

/** How much of a pixel of the photo is the thing's, 0 to 255. */
const coverOf = ({ left = 0, top = 0 }: Picture, thing: Picture | null): ((x: number, y: number) => number) => { if (!thing) return () => 0; const { data, height, width } = thing, l = Math.round(thing.left - left), t = Math.round(thing.top - top); return (x, y) => (x < l || y < t || x >= l + width || y >= t + height ? 0 : data[((y - t) * width + x - l) * 4 + 3]!); };

export function groundOf(photo: Picture, thing: Picture | null): Ground {
  const cells = cellsIn(photo, EDGE), { h, logs, w } = cells, count = w * h, isThing = new Uint8Array(count), coverAt = coverOf(photo, thing);
  if (thing) for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const l = Math.floor(x * photo.width / w), r = Math.floor((x + 1) * photo.width / w), t = Math.floor(y * photo.height / h), b = Math.floor((y + 1) * photo.height / h); for (const [u, v] of [[l, t], [r - 1, t], [l, b - 1], [r - 1, b - 1], [(l + r) >> 1, (t + b) >> 1]] as const) if (coverAt(u, v) > 8) isThing[y * w + x] = 1; }
  const rim: number[] = [], wide = Math.max(2, Math.round(Math.min(w, h) * RIM));
  for (let p = 0; p < count; p += 1) { const x = p % w, y = (p - x) / w; if (!isThing[p] && (x < wide || y < wide || x >= w - wide || y >= h - wide)) rim.push(p); }
  if (rim.length < 40) return { cells, depth: 0, even: 0, field: fieldThrough(cells, new Float32Array(count).fill(1), 0, 0) };
  const middle = [0, 1, 2].map((c) => rim.map((p) => logs[p * 3 + c]!).sort((a, b) => a - b)[rim.length >> 1]!), weights = new Float32Array(count);
  for (const p of rim) if ([0, 1, 2].every((c) => Math.abs(logs[p * 3 + c]! - middle[c]!) < 0.5)) weights[p] = 1;
  let field = fieldThrough(cells, weights, 1, 1);
  const offs = new Float32Array(count), tints = new Float32Array(count), plain = [0, 0, 0];
  for (let turn = 0; turn < 6; turn += 1) {
    const loose = turn < 3 ? 2.2 - turn * 0.4 : 1;
    weights.fill(0);
    for (let p = 0; p < count; p += 1) {
      const u = (p % w + 0.5) / w, v = (Math.floor(p / w) + 0.5) / h;
      for (let c = 0; c < 3; c += 1) plain[c] = logs[p * 3 + c]! - field.log(u, v, c);
      const off = lightOf(plain, 0), [red, blue] = tintOf(plain, 0);
      offs[p] = off; tints[p] = Math.hypot(red, blue);
      // A shadow is darker, never lighter: what is above the ground counts longer than what is below it.
      if (!isThing[p] && tints[p]! < TINT * loose && off < NEAR * loose && off > -NEAR * loose * 0.6) weights[p] = (1 - (off / (NEAR * loose)) ** 2) ** 2;
    }
    if (turn < 5) field = fieldThrough(cells, weights, turn < 2 ? 1 : 2, turn < 2 ? 1 : 2);
  }
  const even = rim.filter((p) => tints[p]! < TINT * 1.5 && Math.abs(offs[p]!) < NEAR * 1.5).length / rim.length;
  // The dark places of the ground right around the thing are its shadow: of its own tint, and running out softly.
  const shaded: number[] = [];
  for (let p = 0; p < count; p += 1) if (!isThing[p] && offs[p]! < -FAINT && offs[p]! > -1.8 && tints[p]! < SHADED_TINT) shaded.push(-offs[p]!);
  shaded.sort((a, b) => a - b);
  const depth = shaded.length > count * 0.004 ? shaded[Math.floor(shaded.length * 0.9)]! : 0;
  // A shadow runs out: many of its cells are faint. A dark thing nobody named begins at once.
  return { cells, field, even, depth: depth && shaded.filter((one) => one < depth / 2).length < shaded.length * SOFTLY ? null : depth };
}

/** The lamps of a room and the day differ along one line, from amber to blue, and little across it. */
const /** So much more or less blue than red may be the lamp; and of that a thing takes a part, for a cream paper looks just like it. */ LAMP = 0.5, ACROSS = 0.09, OF_IT = 0.5, MOST_LIGHT = 1.1, /** Lighter than this, in linear light, a photo begins to burn out. */ NEARLY = 0.82;
/** Cell by cell, of 255 and where nothing gets lighter, how near both photos come to one lamp over all; so much of the photo has to; and so many cells have to tell a lamp from a new ground behind a thing that stayed as it was. */
const ONE_LAMP = 9, NEARLY_ALL = 0.9, TELLING = 0.02, /** So much of the photo has to tell the lamp at all. */ LAMP_CELLS = 0.5, /** So much of a side one of them may have lost. */ CROPPED = 0.05,
  /** A lamp leaves nothing as it was: so much of the photo that went less than STAYED of the way, where the lamp would have changed it clearly, is a thing that stands before the same pattern in another color. */ STAYS = 0.002, STAYED = 0.25;
/** Pure white and pure black tell nothing of the light. */
const BURNT = Math.log(0.95), BLACK = Math.log(0.02);
/** Whether both are one photo, of which the other is in another light. Then all of the difference is the lamp's, however strong it is: nothing else turns every color in one way, the thing's with the ground's. */
function isSamePhoto(own: Cells, other: Cells, from: readonly number[], to: readonly number[]): boolean { return lampOver(own, other, from, to).isAll; }
/** How many cells one lamp explains, and whether it is all of the photo: a thing that stayed as it was stands before the ground and not in that light. */
function lampOver({ h, logs, w }: Cells, other: Cells, from: readonly number[], to: readonly number[]): { readonly alike: number; readonly isAll: boolean } {
  if (w !== other.w || h !== other.h) return { alike: 0, isAll: false };
  const shown = (log: number): number => shownOf(Math.exp(log)), by = [0, 1, 2].map((c) => shown(to[c]!) / Math.max(1, shown(from[c]!)));
  let alike = 0, stays = 0, telling = 0, told = 0;
  for (let p = 0; p < w * h; p += 1) {
    let isAlike = true, isAsItWas = true, tells = false, wouldChange = false;
    for (let c = 0; c < 3; c += 1) {
      const log = logs[p * 3 + c]!, was = shown(log), now = shown(other.logs[p * 3 + c]!), lamp = Math.min(255, shown(log + to[c]! - from[c]!)), filter = Math.min(255, was * by[c]!), near = ONE_LAMP * Math.max(1, by[c]!);
      // A lamp works on light and a filter on the values of the file; in dark places these are two.
      if (now < Math.min(lamp, filter) - near || now > Math.max(lamp, filter) + near) isAlike = false;
      const way = Math.min(Math.abs(lamp - was), Math.abs(filter - was));
      if (Math.abs(now - was) > Math.max(near / 2, way * STAYED)) isAsItWas = false;
      if (way <= near * 2) continue;
      wouldChange = true;
      if (Math.abs(log - from[c]!) > 0.3) tells = true;
    }
    if (isAlike) alike += 1;
    else if (isAsItWas && wouldChange) stays += 1;
    if (tells) { told += 1; if (isAlike) telling += 1; }
  }
  return { alike, isAll: stays < w * h * STAYS && alike >= w * h * NEARLY_ALL && told >= w * h * TELLING && telling >= told * NEARLY_ALL };
}
/** On boards or stones no plain ground tells the lamp, and a cropped photo hides that it is the same one. But where both are the same scene, cell by cell, the middle of all that changed is the lamp, and `isSamePhoto` says whether it was one lamp over all. What is burnt out or black in one of them does not count. */
function oneLamp(own: Picture, lead: Picture): { readonly from: number[]; readonly to: number[] } | null {
  let best = 0, lamp: { readonly from: number[]; readonly to: number[] } | null = null;
  for (const [one, two] of framedAlike(own, lead)) {
    const here = cellsIn(one, EDGE), { h, logs, w } = here, there = cellsIn(two, EDGE), { logs: other } = there, tells = (log: number): boolean => log < BURNT && log > BLACK;
    if (w !== there.w || h !== there.h) continue;
    const cells = Array.from({ length: w * h }, (_, p) => p * 3).filter((at) => [0, 1, 2].every((c) => tells(logs[at + c]!) && tells(other[at + c]!)));
    if (cells.length < w * h * LAMP_CELLS) continue;
    const middle = (of: (at: number) => number): number => Float64Array.from(cells, of).sort()[cells.length >> 1]!, from = [0, 1, 2].map((c) => middle((at) => logs[at + c]!)), to = from.map((log, c) => log + middle((at) => other[at + c]! - logs[at + c]!));
    const over = lampOver(here, there, from, to);
    // On a soft ground the two seem to fit a little beside their place, too, and there nobody sees that the thing stayed: only where they fit best counts.
    if (over.alike > best) { best = over.alike; lamp = over.isAll ? { from, to } : null; }
  }
  return lamp;
}
/** Of two photos of one scene one may have lost a few rows or columns: then both are held against each other where they overlap, with the smaller one at each end and in the middle of the larger. */
function* framedAlike(own: Picture, lead: Picture): Generator<readonly [Picture, Picture]> {
  const width = Math.min(own.width, lead.width), height = Math.min(own.height, lead.height), across = Math.abs(own.width - lead.width), down = Math.abs(own.height - lead.height);
  // Another size altogether is the same photo made smaller, or none.
  if ((!across && !down) || across > width * CROPPED || down > height * CROPPED) { yield [own, lead]; return; }
  const placed = (one: Picture, x: number, y: number): Picture => {
    const left = one.width > width ? x : 0, top = one.height > height ? y : 0, data = new Uint8ClampedArray(width * height * 4);
    for (let row = 0; row < height; row += 1) { const from = ((row + top) * one.width + left) * 4; data.set(one.data.subarray(from, from + width * 4), row * width * 4); }
    return { width, height, left: 0, top: 0, data };
  };
  const places = (off: number): number[] => [...new Set([0, off, off >> 1])];
  for (const y of places(down)) for (const x of places(across)) yield [placed(own, x, y), placed(lead, x, y)];
}
interface Change { readonly gain: readonly [number, number, number]; readonly isLamp: boolean; readonly isLight: boolean }
/** What the lamp did, by the two grounds: from one to the other. */
function changeBetween(from: readonly number[], to: readonly number[], part: number, isSame: boolean): Change {
  const by = to.map((one, c) => one - from[c]!);
  if (isSame) return { gain: by.map(Math.exp) as [number, number, number], isLamp: true, isLight: true };
  const light = lightOf(by, 0), [red, blue] = tintOf(by, 0), warm = (red - blue) / 2, green = (red + blue) / 2, isLamp = Math.abs(warm) < LAMP && Math.abs(green) < ACROSS, isLight = Math.abs(light) < MOST_LIGHT;
  const much = isLamp ? warm * part : 0, gain = [much, 0, -much], level = lightOf(gain, 0), all = isLight ? light : 0;
  return { gain: gain.map((one) => Math.exp(one - level + all)) as [number, number, number], isLamp, isLight };
}
/** A new light on a color: it keeps its hue, and what comes near to white runs out softly. */
function lit(r: number, g: number, b: number, gain: readonly [number, number, number], into: Float64Array): void {
  let x = r * gain[0], y = g * gain[1], z = b * gain[2];
  const was = Math.max(r, g, b), now = Math.max(x, y, z);
  if (now > NEARLY && now > was) { const top = Math.max(was, NEARLY), soft = top + (1 - top) * (1 - Math.exp(-(now - top) / Math.max(1e-4, 1 - top))), by = Math.min(1, soft) / now; x *= by; y *= by; z *= by; }
  into[0] = x; into[1] = y; into[2] = z;
}

const relit = (data: Uint8ClampedArray, gain: readonly [number, number, number]): Uint8ClampedArray<ArrayBuffer> => changedColors(data, (r, g, b, into) => { lit(LINEAR[r]!, LINEAR[g]!, LINEAR[b]!, gain, into); for (let c = 0; c < 3; c += 1) into[c] = shownOf(into[c]!); });

/** Where a lamp or a window colors the ground more on one side, it colors the thing there more, too, and often much more: a rim takes the light that runs along a wall. */
const /** The tint of the ground changes at least so much along the thing, as a logarithm, */ SIDED = 0.04, /** so much of how the thing's own tint changes goes along with it, */ TOGETHER = 0.5, /** and it is taken for at most so many times as strong on the thing. */ STRONGER = 4, THING_CELLS = 60;
/** The thing without the colored light of the room it was taken in, as far as the ground tells it; null where the ground shows none, or has that color itself. Its own colors stay. */
export function withoutRoomLight<T extends Picture>(photo: Picture, thing: T): T | null {
  const { left = 0, top = 0 } = photo, { data, height, width } = thing, { field } = groundOf(photo, thing), l = Math.round(thing.left - left), t = Math.round(thing.top - top), tintAt = (u: number, v: number): readonly [number, number] => tintOf([0, 1, 2].map((c) => field.log(u, v, c)), 0);
  const cells = cellsIn(thing, THING_CELLS), seen: (readonly [number, number, number, number])[] = [];
  for (let y = 0; y < cells.h; y += 1) for (let x = 0; x < cells.w; x += 1) { const px = Math.floor((x + 0.5) * width / cells.w), py = Math.floor((y + 0.5) * height / cells.h); if (data[(py * width + px) * 4 + 3]! >= 250) seen.push([...tintAt((px + l) / photo.width, (py + t) / photo.height), ...tintOf(cells.logs, (y * cells.w + x) * 3)]); }
  if (!seen.length) return null;
  const mean = (of: (one: typeof seen[number]) => number): number => seen.reduce((sum, one) => sum + of(one), 0) / seen.length, [red, blue, ownRed, ownBlue] = [0, 1, 2, 3].map((n) => mean((one) => one[n]!)) as [number, number, number, number];
  const u = (l + width / 2) / photo.width, v = (t + height / 2) / photo.height, shown = [0, 1, 2].map((c) => shownOf(field.at(u, v, c))) as [number, number, number], even = evenLightOf(shown, true, lightestOf(thing, Uint8Array.from({ length: width * height }, (_, p) => data[p * 4 + 3]!)));
  if (Math.max(...even) - Math.min(...even) < 0.012) return null;
  const both = mean(([r, b, r2, b2]) => (r - red) * (r2 - ownRed) + (b - blue) * (b2 - ownBlue)), ground = mean(([r, b]) => (r - red) ** 2 + (b - blue) ** 2), own = mean(([, , r, b]) => (r - ownRed) ** 2 + (b - ownBlue) ** 2);
  const by = Math.sqrt(ground) >= SIDED && both > 0 && both * both >= TOGETHER * ground * own ? Math.min(STRONGER, Math.max(1, both / ground)) : 1;
  // Never past what the light there can have done, nor against it: where the ground shows none, none is taken off.
  const off = (at: number, usual: number): number => -Math.min(Math.max(at + (at - usual) * (by - 1), Math.min(0, at * by)), Math.max(0, at * by));
  const { row } = gridOf((x, y, c) => { const [r, b] = tintAt(x, y), logs = [off(r, red), 0, off(b, blue)]; return Math.exp(logs[c]! - lightOf(logs, 0)); }, 24), gains = new Float32Array(photo.width * 3), out = new Uint8ClampedArray(data.length), made = new Float64Array(3), gain: [number, number, number] = [1, 1, 1];
  for (let y = 0; y < height; y += 1) {
    row((y + t + 0.5) / photo.height, photo.width, gains);
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4, i = Math.min(photo.width - 1, Math.max(0, x + l)) * 3;
      if (!data[at + 3]) continue;
      gain[0] = gains[i]!; gain[1] = gains[i + 1]!; gain[2] = gains[i + 2]!; lit(LINEAR[data[at]!]!, LINEAR[data[at + 1]!]!, LINEAR[data[at + 2]!]!, gain, made);
      for (let c = 0; c < 3; c += 1) out[at + c] = shownOf(made[c]!);
      out[at + 3] = data[at + 3]!;
    }
  }
  return { ...thing, data: out };
}

const /** As a logarithm, so much of a difference is seen. */ SEEN = 0.035;
/** A shadow is made at most so many times deeper or fainter: more would show the steps of the file. */
const DEEPER = [0.35, 2.2] as const, POWERS = 1024, /** So far, in pixels, a rim looks for its ground. */ REACH = 9;
const isPicture = (value: unknown): value is Picture => typeof value === 'object' && value !== null && 'data' in value && (value as Picture).data instanceof Uint8ClampedArray;
const middleLogs = ({ cells: { h, logs, w } }: Ground, isIn: (p: number) => boolean): number[] => [0, 1, 2].map((c) => { const all: number[] = []; for (let p = 0; p < w * h; p += 1) if (isIn(p)) all.push(logs[p * 3 + c]!); return all.sort((a, b) => a - b)[all.length >> 1] ?? 0; });

/** With the thing in it, what cutOut gave or a mask, the ground follows too; without one only light and tint can, for all of the photo. */
export function like<T extends Picture>(photo: T, other: Picture, how?: LikeOptions): T & Likeness;
export function like<T extends Picture>(photo: T, thing: unknown, other: Picture, how?: LikeOptions): T & Likeness;
export function like<T extends Picture>(photo: T, second: unknown, third?: Picture | LikeOptions, fourth?: LikeOptions): T & Likeness {
  const isNamed = isPicture(third), how = (isNamed ? fourth : third as LikeOptions | undefined) ?? {}, odd = Object.keys(how).find((name) => !['light', 'color', 'ground', 'shadow'].includes(name));
  if (odd) throw new Error(`like(photo, thing, other, {light, color, ground, shadow}) knows no ${odd}.`);
  const own = checkedPicture(photo), lead = checkedPicture((isNamed ? third : second) as Picture), much = (one: keyof LikeOptions): number => (how[one] === undefined || how[one] === true ? 1 : Number(how[one])), wants = (one: keyof LikeOptions): boolean => much(one) > 0, wild = (['light', 'color', 'shadow'] as const).find((one) => !(much(one) >= 0 && much(one) <= MOST_OF_IT));
  if (wild) throw new Error(`like(…, {${wild}}) takes true, false or how much of it, from 0 to ${MOST_OF_IT.toString()}: 1 is as it is by itself.`);
  if (own.data === lead.data) throw new Error('like(photo, thing, other): both photos are the same one. The last is the one that leads.');
  const thing = !isNamed ? null : isPicture(second) ? second as CutThing : maskOf(own, second).cut();
  if (how.ground === true && !thing) throw new Error("like(photo, other, {ground: true}) needs the thing, or it would change along with the ground: like(photo, await cutOut(photo, 'the mug', box), other).");
  const here = groundOf(own, thing), there = groundOf(lead, null), misfits: string[] = [], took: Likeness['took'][number][] = [], isEvenHere = here.even >= EVEN, isEvenThere = there.even >= EVEN, areEven = isEvenHere && isEvenThere;

  // What the light did: by the two grounds where both are even, else by the middle of all that is nearly gray, and then only part of it.
  const plainly = (one: Ground): number[] => (areEven ? [0, 1, 2].map((c) => one.field.log(0.5, 0.5, c)) : middleLogs(one, (p) => { const [red, blue] = tintOf(one.cells.logs, p * 3); return Math.hypot(red, blue) < 0.7; }));
  const plain = [plainly(here), plainly(there)] as const, isPlainly = areEven && isSamePhoto(here.cells, there.cells, ...plain), scene = isPlainly ? null : oneLamp(own, lead), from = scene?.from ?? plain[0], to = scene?.to ?? plain[1], isSame = isPlainly || scene !== null, change = changeBetween(from, to, !isSame && (!areEven || thing) ? OF_IT : 1, isSame), isTold = areEven && [from, to].every((one) => lightOf(one, 0) < BURNT && lightOf(one, 0) > BLACK), diff = to.map((one, c) => one - from[c]!), tint = Math.hypot(...tintOf(diff, 0));
  const gain = change.gain.slice() as [number, number, number], level = Math.log(lightOf(gain, 0)), sameLight = !wants('light') || !change.isLight || (areEven && !isTold), part = isSame || (areEven && !thing) ? 1 : OF_IT;
  for (let c = 0; c < 3; c += 1) gain[c]! = (gain[c]! / Math.exp(level)) ** much('color') * (sameLight ? 1 : Math.exp(level * part * much('light')));
  if (!sameLight && Math.abs(level * part) > SEEN) took.push('light');
  if (wants('color') && change.isLamp && tint > SEEN) took.push('color');
  if (!areEven && !scene) misfits.push(`${isEvenThere ? 'This photo' : 'The photo that leads'} has no even ground, so its light and tint could only be brought near`);
  else if (wants('color') && !change.isLamp) misfits.push('The two grounds are of different colors and not one ground in another light, so the colors of the thing stay as they are');

  let data: Uint8ClampedArray<ArrayBuffer>;
  if (thing && wants('ground') && isEvenThere && !scene) {
    const power = wants('shadow') && !isSame && here.depth && there.depth ? Math.min(DEEPER[1], Math.max(DEEPER[0], there.depth / here.depth)) : 1;
    took.push('ground');
    if (wants('shadow') && isEvenHere && here.depth && there.depth && Math.abs(power - 1) > 0.1) took.push('shadow');
    else if (wants('shadow') && !isSame && isEvenHere && there.depth === null) misfits.push('How deep the shadow of the other photo is could not be told, so the shadow stays as deep as it was');
    data = isEvenHere ? onGround(own, thing, gain, here.field, there.field, power ** much('shadow')) : onNewGround(own, thing, gain, there.field, much('shadow'));
    if (!isEvenHere) misfits.push('Its own ground was not even, so the shadow is a new one');
  } else {
    data = relit(own.data, gain);
    if (scene) { if (thing && wants('ground')) took.push('ground'); } else if (wants('ground') && !isEvenThere && thing) misfits.push('The ground of the other photo is not even, so it cannot be laid behind another thing: the ground stays');
    else if (wants('ground') && areEven && !thing && Math.hypot(...diff.map((one, c) => one - Math.log(gain[c]!))) > SEEN * 2) misfits.push('The ground is still another one: only with the thing named, by `find` in a line, can it follow');
  }
  const parts = Object.defineProperties({}, {
    ...(isEvenThere ? { ground: { enumerable: true, get: () => bareGround(own, there.field) } } : {}),
    ...(thing ? { thing: { enumerable: true, get: () => ({ ...thing, data: relit(thing.data, gain) }) } } : {}),
  }) as Likeness['parts'];
  return { ...photo, data, parts, near: scene ? 1 : Math.round(100 * Math.min(1, there.even, areEven ? 1 : 0.5) * (misfits.length > 1 ? 0.8 : 1)) / 100, misfits, took, isSamePhoto: isSame };
}

/** The thing in its own light over a ground, `under` in linear light, along its soft rim. */
function laidOn(out: Uint8ClampedArray, to: number, from: number, thing: Picture, gain: readonly [number, number, number], under: Float64Array, made: Float64Array): void {
  const { data } = thing, a = data[from + 3]! / 255;
  lit(LINEAR[data[from]!]!, LINEAR[data[from + 1]!]!, LINEAR[data[from + 2]!]!, gain, made);
  for (let c = 0; c < 3; c += 1) out[to + c] = shownOf(made[c]!) * a + (a < 1 ? shownOf(under[c]!) * (1 - a) : 0);
}

/** The ground in the new light and color, with its grain and its shadow; the thing in its own light. */
function onGround(photo: Picture, thing: Picture, gain: readonly [number, number, number], here: Field, there: Field, power: number): Uint8ClampedArray<ArrayBuffer> {
  const { data: old, height, left = 0, top = 0, width } = photo, out = new Uint8ClampedArray(old.length), was = gridOf(here.at, 24), ratio = gridOf((u, v, c) => there.at(u, v, c) / Math.max(1e-4, here.at(u, v, c)), 24), bareBy = new Float32Array(width * 3), by = new Float32Array(width * 3), bare = new Float32Array(width), made = new Float64Array(3), under = new Float64Array(3), l = Math.round(thing.left - left), t = Math.round(thing.top - top);
  const coverAt = coverOf(photo, thing);
  // How much less light there is than on the bare ground: what the grain does is none of it.
  const deeper = Float32Array.from({ length: POWERS + 1 }, (_, n) => Math.min(1, Math.max(0.004, n / POWERS) / (1 - FAINT)) ** (power - 1));
  const ground = (r: number, g: number, b: number, x: number): void => {
    const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) * bare[x]!, k = power === 1 || light >= 1 ? 1 : deeper[Math.floor(light * POWERS)]!;
    under[0] = r * k * by[x * 3]!; under[1] = g * k * by[x * 3 + 1]!; under[2] = b * k * by[x * 3 + 2]!;
  };
  /** What lies under a pixel of the rim is seen a few pixels beside it. */
  const besideIt = (x: number, y: number): void => {
    let r = 0, g = 0, b = 0, many = 0;
    for (let far = 1; far <= REACH && !many; far += 1) for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) {
      const px = x + u * (far + 1), py = y + v * (far + 1);
      if ((!u && !v) || px < 0 || py < 0 || px >= width || py >= height || coverAt(x + u * far, y + v * far) || coverAt(px, py)) continue;
      const at = (py * width + px) * 4; r += LINEAR[old[at]!]!; g += LINEAR[old[at + 1]!]!; b += LINEAR[old[at + 2]!]!; many += 1;
    }
    if (many) ground(r / many, g / many, b / many, x); else { const at = (y * width + x) * 4; ground(LINEAR[old[at]!]!, LINEAR[old[at + 1]!]!, LINEAR[old[at + 2]!]!, x); }
  };
  for (let y = 0; y < height; y += 1) {
    was.row((y + 0.5) / height, width, bareBy); ratio.row((y + 0.5) / height, width, by);
    for (let x = 0; x < width; x += 1) bare[x] = 1 / Math.max(1e-4, 0.2126 * bareBy[x * 3]! + 0.7152 * bareBy[x * 3 + 1]! + 0.0722 * bareBy[x * 3 + 2]!);
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4, a = coverAt(x, y);
      out[at + 3] = old[at + 3]!;
      if (a === 255) laidOn(out, at, ((y - t) * thing.width + x - l) * 4, thing, gain, under, made);
      else if (a) { besideIt(x, y); laidOn(out, at, ((y - t) * thing.width + x - l) * 4, thing, gain, under, made); }
      else {
        // The same as `ground`, written out: most of a photo comes through here.
        const i = x * 3, r = LINEAR[old[at]!]!, g = LINEAR[old[at + 1]!]!, b = LINEAR[old[at + 2]!]!;
        let k = 1;
        if (power !== 1) { const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) * bare[x]!; if (light < 1) k = deeper[(light * POWERS) | 0]!; }
        out[at] = shownOf(r * k * by[i]!); out[at + 1] = shownOf(g * k * by[i + 1]!); out[at + 2] = shownOf(b * k * by[i + 2]!);
      }
    }
  }
  return out;
}

function bareGround(photo: Picture, there: Field): Picture {
  const { height, width } = photo, data = new Uint8ClampedArray(width * height * 4).fill(255), { row } = gridOf(there.at, 24), by = new Float32Array(width * 3);
  for (let y = 0, at = 0; y < height; y += 1) { row((y + 0.5) / height, width, by); for (let x = 0; x < width; x += 1, at += 4) for (let c = 0; c < 3; c += 1) data[at + c] = shownOf(by[x * 3 + c]!) + grainAt(at + c); }
  return { ...photo, data };
}
/** The bare ground of the other photo behind the thing, with a drawn shadow: nothing of the old ground is left. `much`: of the shadow. */
function onNewGround({ height, left = 0, top = 0, width }: Picture, thing: CutThing, gain: readonly [number, number, number], there: Field, much: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(width * height * 4).fill(255), { row } = gridOf(there.at, 24), by = new Float32Array(width * 3), made = new Float64Array(3), under = new Float64Array(3), cast = !much || thing.cutOff?.includes('bottom') ? null : shadow(thing, { on: 'floor' });
  const placeIn = (one: Picture | null, x: number, y: number): number => { if (!one) return -1; const u = x + left - Math.round(one.left), v = y + top - Math.round(one.top); return u < 0 || v < 0 || u >= one.width || v >= one.height ? -1 : (v * one.width + u) * 4; };
  for (let y = 0; y < height; y += 1) {
    row((y + 0.5) / height, width, by);
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4, dark = placeIn(cast, x, y), from = placeIn(thing, x, y), shade = dark < 0 ? 1 : (1 - cast!.data[dark + 3]! / 255) ** (2.2 * much);
      for (let c = 0; c < 3; c += 1) under[c] = by[x * 3 + c]! * shade;
      if (from >= 0 && thing.data[from + 3]!) laidOn(out, at, from, thing, gain, under, made); else for (let c = 0; c < 3; c += 1) out[at + c] = shownOf(under[c]!) + grainAt(at + c);
    }
  }
  return out;
}
