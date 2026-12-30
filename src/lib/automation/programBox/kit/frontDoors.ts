/**
 * A sketch, called by nothing yet: three front doors before the finer tools of the kit. Each takes photo, what, where, value and options in
 * this order, tries the ways there are by itself, and gives a picture with `said`, one line of what it did, and `look`, the places to see before
 * going on. None stops a program because it is unsure: it says how sure it is, and what is built on an unsure find must say so.
 */
import { clear } from './clear';
import { clearCover } from './clearMask';
import { fixLight } from './fixLight';
import { Mask, maskOf } from './maskOf';
import { biggest, HALF } from './maskPixels';
import type { CutThing } from './photoTools';
import { cut, resize, type Box, type Picture } from './pictures';
import { recolor } from './recolor';
import type { Named } from './setting';

type Four = readonly [left: number, top: number, right: number, bottom: number];
type Way = 'the edge all round' | 'an even place' | 'its color' | 'the cut-out model';
export interface Told { readonly said: string; readonly look: readonly Four[] }
export interface Found extends CutThing, Told { /** 0 to 1. */ readonly sure: number; readonly way: Way; readonly mask: Mask }
/** What works outside the box, as a program calls it. Without one, only the free ways are tried. */
export interface FarTools {
  readonly cutOut?: (photo: Picture, what: string, place: Four, how: { rough: true }) => Promise<Mask>;
  readonly imagine?: (photo: Picture, words: string, how: { at: Four; keep: readonly Picture[] }) => Promise<Picture>;
}

/** From here on a find is used without a word; below the second it is not used unless the caller says so. */
export const SURE = 0.8, DOUBTFUL = 0.7;
const ROOM = 0.12, RIM_STEP = 14;

interface Tried { readonly way: Way; readonly mask: Mask; readonly rim: number; readonly fits: number; readonly sure: number }

/** Share of the rim at which the photo changes, too. A cut that runs through an even place is no edge. */
function rimOnEdge({ data, height, width }: Picture, cover: Uint8Array): number {
  let rim = 0, real = 0;
  const reach = Math.max(2, Math.round(Math.max(width, height) / 400)), step = (p: number, q: number): number => Math.abs(data[p * 4]! - data[q * 4]!) + Math.abs(data[p * 4 + 1]! - data[q * 4 + 1]!) + Math.abs(data[p * 4 + 2]! - data[q * 4 + 2]!);
  for (let y = reach; y < height - reach; y += 1) for (let x = reach; x < width - reach; x += 1) {
    const p = y * width + x;
    if (cover[p]! < HALF) continue;
    for (const by of [1, -1, width, -width]) if (cover[p + by]! < HALF) { rim += 1; if (step(p - by * reach, p + by * reach) > RIM_STEP * 3) real += 1; break; }
  }
  return rim ? real / rim : 0;
}
const shared = (one: Box, two: Box): number => {
  const wide = Math.min(one.right, two.right) - Math.max(one.left, two.left), high = Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top), both = Math.max(0, wide) * Math.max(0, high);
  return both / Math.max(1, (one.right - one.left) * (one.bottom - one.top) + (two.right - two.left) * (two.bottom - two.top) - both);
};
function overlap(one: Uint8Array, two: Uint8Array): number { let both = 0, any = 0; for (let p = 0; p < one.length; p += 1) { const a = one[p]! >= HALF, b = two[p]! >= HALF; if (a && b) both += 1; if (a || b) any += 1; } return any ? both / any : 0; }
const orNull = (work: () => Mask | null): Mask | null => { try { return work(); } catch { return null; } };

/** The long side of the copy on which inside and outside meet; how unlike the ground a spot must be to count as inside; how far from the middle of the box spots are tried, and how far when nothing of it is there, as in a ring; how steep an edge an opening lies behind. */
const COPY = 480, UNLIKE = 26, MIDDLE = 0.36, WIDER = 0.5, BEHIND = 24;
/**
 * Inside and outside grow towards each other at once, always over the faintest step first, so they meet on the strongest edge between them. One after
 * the other, the first would run over a soft edge and take the shaded side of a candle along.
 */
function metAtEdge(part: Picture, [left, top, right, bottom]: Four): Mask | null {
  const by = Math.max(1, Math.max(part.width, part.height) / COPY), small = by > 1 ? resize(part, { width: Math.round(part.width / by) }) : part, { data, height, width } = small, many = width * height;
  const apart = (p: number, q: number): number => Math.hypot(data[p * 4]! - data[q * 4]!, data[p * 4 + 1]! - data[q * 4 + 1]!, data[p * 4 + 2]! - data[q * 4 + 2]!);
  const step = new Uint16Array(many);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; step[p] = Math.round(Math.max(apart(x ? p - 1 : p, x < width - 1 ? p + 1 : p), apart(y ? p - width : p, y < height - 1 ? p + width : p))); }
  // Whoever draws a box means that nothing of the thing lies outside of it.
  const ring: number[] = [], [l, t, r, b] = [left / by, top / by, right / by, bottom / by];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (x < l || y < t || x >= r || y >= b || !x || !y || x === width - 1 || y === height - 1) ring.push(y * width + x);
  const some = ring.filter((_, n) => n % Math.max(1, Math.floor(ring.length / 60)) === 0), wide = r - l, high = b - t, inside: number[] = [], likeGround: number[] = [];
  for (const most of [MIDDLE, WIDER]) if (inside.length < 3) for (let v = 0.08; v < 0.95; v += 0.07) for (let u = 0.08; u < 0.95; u += 0.07) {
    if (Math.hypot(u - 0.5, v - 0.5) > most) continue;
    const p = Math.min(height - 1, Math.round(t + high * v)) * width + Math.min(width - 1, Math.round(l + wide * u)), near = Math.min(...some.map((q) => apart(p, q)));
    if (near > UNLIKE) inside.push(p); else likeGround.push(p);
  }
  if (!inside.length) return null;
  const grow = (outside: readonly number[]): { readonly side: Uint8Array; readonly at: Uint16Array } => {
    const side = new Uint8Array(many), at = new Uint16Array(many), rows: number[][] = [], put = (p: number, cost: number, which: number): void => { side[p] = which; at[p] = cost; (rows[cost] ??= []).push(p); };
    for (const p of outside) if (!side[p]) put(p, 0, 2);
    for (const p of inside) if (!side[p]) put(p, 0, 1);
    for (let cost = 0; cost < 450; cost += 1) for (let n = 0; n < (rows[cost]?.length ?? 0); n += 1) {
      const p = rows[cost]![n]!, x = p % width;
      for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < many && !side[q]) put(q, Math.max(cost, step[q]!), side[p]!);
    }
    return { side, at };
  };
  // What looks like the ground and lies behind an edge is an opening, such as the inside of a handle. Reached without one, it is the thing in its shade.
  const first = grow(ring), openings = likeGround.filter((p) => first.side[p] === 1 && first.at[p]! > BEHIND), { side } = openings.length ? grow([...ring, ...openings]) : first;
  const cover = new Uint8Array(part.width * part.height);
  for (let y = 0; y < part.height; y += 1) for (let x = 0; x < part.width; x += 1) cover[y * part.width + x] = side[Math.min(height - 1, Math.floor(y / by)) * width + Math.min(width - 1, Math.floor(x / by))] === 1 ? 255 : 0;
  return new Mask(part, biggest(cover, part, 1)).fillHoles().toEdge(Math.max(3, by * 2));
}

function freeWays(part: Picture, inner: Four): { readonly way: Way; readonly mask: Mask }[] {
  const [left, top, right, bottom] = inner, middle: [number, number] = [Math.round((left + right) / 2), Math.round((top + bottom) / 2)], all = maskOf(part), out: { way: Way; mask: Mask }[] = [];
  const tidy = (mask: Mask | null): Mask | null => mask && new Mask(part, biggest(mask.data, part, 1)).fillHoles();
  for (const [way, work] of [['the edge all round', () => metAtEdge(part, inner)], ['an even place', () => tidy(all.flood(middle))], ['its color', () => tidy(all.color(middle))]] as const) { const mask = orNull(work); if (mask?.size) out.push({ way, mask }); }
  return out;
}

/** `place`: a box around it, about as seen, with a little ground on every side. */
export async function find(photo: Picture, what: string, place: Four, { cutOut }: FarTools = {}): Promise<Found> {
  const [left, top, right, bottom] = place.map(Math.round) as unknown as Four, room = Math.round(Math.max(right - left, bottom - top) * ROOM);
  const near = { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(photo.width, right + room), bottom: Math.min(photo.height, bottom + room) }, part = { ...cut(photo, near), left: 0, top: 0 };
  const inner: Four = [left - near.left, top - near.top, right - near.left, bottom - near.top], asBox = { left: inner[0], top: inner[1], right: inner[2], bottom: inner[3] };
  const ways: { way: Way; mask: Mask }[] = freeWays(part, inner);
  if (cutOut) { const far = await cutOut(photo, what, place, { rough: true }); ways.push({ way: 'the cut-out model', mask: maskOf(part, cutOf(far.data, photo.width, near)) }); }
  const tried: Tried[] = ways.filter(({ mask }) => mask.size > 0).map(({ mask, way }) => {
    const rim = rimOnEdge(part, mask.data), fits = shared(mask.box, asBox);
    return { way, mask, rim, fits, sure: Math.min(1, rim * 1.05) * Math.min(1, fits * 1.15) };
  }).sort((one, two) => two.sure - one.sure);
  const best = tried[0];
  if (!best) throw new Error(`find: nothing stands out in that box for “${what}”. Look at that place, enlarged, and give a box with all of it and a little ground on every side.`);
  // Two ways that know nothing of each other and find the same are worth more than either.
  const second = tried.find(({ way }) => way !== best.way), agree = second ? overlap(best.mask.data, second.mask.data) : 0, sure = Math.min(1, best.sure + (agree > 0.9 ? (1 - best.sure) / 2 : 0));
  const full = new Uint8Array(photo.width * photo.height), even = best.mask.smooth(3);
  for (let y = 0; y < part.height; y += 1) full.set(even.data.subarray(y * part.width, (y + 1) * part.width), (y + near.top) * photo.width + near.left);
  const mask = new Mask(photo, full), look = second ? unlike(best.mask.data, second.mask.data, part.width, near) : [], thing = mask.cut(what);
  const said = `“${what}” found by ${best.way}${agree > 0.9 ? `, and ${second!.way} finds the same` : ''}: ${thing.width} × ${thing.height} at [${thing.left}, ${thing.top}], sure ${sure.toFixed(2)}.${sure < SURE ? ` CAREFUL: ${best.rim < 0.8 ? `${Math.round((1 - best.rim) * 100)} % of its rim lies on no edge of the photo` : 'it does not fill the box as you drew it'}; look at its line there.` : ''}`;
  return { ...thing, sure, way: best.way, mask, said, look };
}
function cutOf(cover: Uint8Array, wide: number, { bottom, left, right, top }: Box): Picture {
  const width = right - left, height = bottom - top, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data[(y * width + x) * 4 + 3] = cover[(y + top) * wide + x + left]!;
  return { width, height, left: 0, top: 0, data };
}
/** The three largest pieces that one way has and the other has not. */
function unlike(one: Uint8Array, two: Uint8Array, width: number, { left, top }: Box): Four[] {
  const height = one.length / width, apart = new Uint8Array(one.length), out: Four[] = [];
  for (let p = 0; p < apart.length; p += 1) if ((one[p]! >= HALF) !== (two[p]! >= HALF)) apart[p] = 255;
  for (let rest = apart; out.length < 3;) {
    const piece = biggest(rest, { width, height }, 1);
    let l = width, t = height, r = 0, b = 0;
    for (let p = 0; p < piece.length; p += 1) if (piece[p]) { const x = p % width, y = (p - x) / width; l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); }
    if (r - l < 6 || b - t < 6) break;
    out.push([l + left, t + top, r + left, b + top]);
    rest = rest.map((value, p) => (piece[p] ? 0 : value));
  }
  return out;
}

const isFound = (thing: unknown): thing is Found => typeof thing === 'object' && thing !== null && 'sure' in thing && 'mask' in thing;
function mayUse(thing: unknown, anyway: boolean, call: string): void {
  if (isFound(thing) && thing.sure < DOUBTFUL && !anyway) throw new Error(`${call}: what find gave is not sure (${thing.sure.toFixed(2)}). ${thing.said} Mend its mask, or give {anyway: true} when you have seen that its line is right.`);
}

type Kept = NonNullable<Parameters<typeof recolor>[3]> extends infer How ? How extends { readonly keep?: infer Keep } ? Keep : never : never;
export interface To { readonly color?: string; /** -1 to 1. */ readonly light?: number; readonly keep?: Kept; readonly anyway?: boolean }
/** One door for color and light. `thing`: what find gave, a box, or null for the whole photo. */
export function changeTo(photo: Picture, thing: Named | Four | null, { anyway = false, color, keep, light }: To): Picture & Told {
  mayUse(thing, anyway, 'changeTo');
  if (color === undefined && light === undefined) throw new Error("changeTo(photo, thing, {color: '#7c1f2b'}) or {light: 0.4}: say what it is to become.");
  let made: Picture = photo;
  if (light !== undefined) made = thing ? laidBack(made, thing, fixLight(made, { by: light })) : fixLight(made, { by: light });
  if (color !== undefined) {
    if (!thing) throw new Error('changeTo: a new color is for one thing. Give what find gave of it, or a box.');
    made = Array.isArray(thing) ? recolor(made, thing as readonly number[], color, { ...(keep ? { keep } : {}) }) : recolor(made, thing as Named, color, { ...(keep ? { keep } : {}) });
  }
  const { box, share } = changed(photo, made);
  return { ...made, said: `${Math.round(share * 1000) / 10} % of the photo changed, all of it in [${box.join(', ')}].`, look: [box] };
}
function laidBack(photo: Picture, thing: Named | Four, made: Picture): Picture {
  const cover = maskOf(photo, thing).data, data = new Uint8ClampedArray(photo.data);
  for (let p = 0; p < cover.length; p += 1) if (cover[p]) for (let c = 0; c < 3; c += 1) data[p * 4 + c] = photo.data[p * 4 + c]! + (made.data[p * 4 + c]! - photo.data[p * 4 + c]!) * cover[p]! / 255;
  return { ...photo, data };
}
function changed(before: Picture, after: Picture): { readonly box: Four; readonly share: number } {
  let left = before.width, top = before.height, right = 0, bottom = 0, many = 0;
  for (let p = 0; p < before.width * before.height; p += 1) if ([0, 1, 2].some((c) => Math.abs(before.data[p * 4 + c]! - after.data[p * 4 + c]!) > 2)) { const x = p % before.width, y = (p - x) / before.width; many += 1; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  return { box: right ? [left, top, right, bottom] : [0, 0, 0, 0], share: many / (before.width * before.height) };
}

export interface Away { readonly keep?: readonly Picture[]; /** What stands there afterwards, for the image model. Only then it is asked, and only after the free ways. */ readonly instead?: string }
/** The free ways first: along the thing's own line with its shadow, then a wider place. Only with `instead` an image model is asked. */
export async function takeAway(photo: Picture, thing: Found | Four, { instead, keep = [] }: Away = {}, { imagine }: FarTools = {}): Promise<Picture & Told> {
  mayUse(thing, false, 'takeAway');
  const why: string[] = [], isBox = Array.isArray(thing), mask = isBox ? null : (thing as Found).mask, box = isBox ? thing as Four : grownBox(mask!.box, 0.1, photo);
  const kept = keep.length ? maskOf(photo, keep).data : null, ways: [string, () => Picture][] = mask
    ? [3, 8].map((by) => { const wider = withShadow(photo, mask.grow(by)); return [`along its line, ${by} px wider${wider.has ? ', with its shadow' : ''}`, () => clearCover(photo, wider.mask.data, wider.mask.box, kept)]; })
    : [['the box as it was drawn', () => clear(photo, box, [], keep)]];
  for (const [how, work] of ways) try {
    const made = work(), { box: at } = changed(photo, made);
    return { ...made, said: `Filled from the ground around it (${how}), nothing left the device. Whether it is good was not checked: look at that place with strong contrast.`, look: [at] };
  } catch (error) { why.push(`${how}: ${error instanceof Error ? error.message : String(error)}`); }
  if (instead && imagine) return { ...await imagine(photo, `Take it away. ${instead}`, { at: box, keep }), said: 'Gone; an image model drew what stands there now.', look: [box] };
  throw new Error(`takeAway: the ground does not go on there by itself. ${why.at(-1)} Say what is to be seen there: takeAway(photo, thing, {instead: 'the plain wall and the edge of the table'}).`);
}
const grownBox = ({ bottom, left, right, top }: Box, by: number, { height, width }: Picture): Four => { const more = Math.max(right - left, bottom - top) * by; return [Math.max(0, left - more), Math.max(0, top - more), Math.min(width, right + more), Math.min(height, bottom + more)].map(Math.round) as unknown as Four; };
/** What is darker than the ground beside it and hangs on to the thing. */
function withShadow(photo: Picture, mask: Mask): { readonly mask: Mask; readonly has: boolean } {
  const { box } = mask, wide = grownBox(box, 0.45, photo), { data, width } = photo, light = (p: number): number => (data[p * 4]! + data[p * 4 + 1]! + data[p * 4 + 2]!) / 3, rows: number[] = [];
  for (let y = wide[1]; y < wide[3]; y += 1) for (const x of [wide[0], wide[2] - 1]) if (!mask.data[y * width + x]) rows.push(light(y * width + x));
  const usual = rows.sort((one, two) => one - two)[rows.length >> 1] ?? 255, cover = new Uint8Array(mask.data);
  for (let y = wide[1]; y < wide[3]; y += 1) for (let x = wide[0]; x < wide[2]; x += 1) { const p = y * width + x; if (light(p) < usual - 9 && light(p) > usual * 0.45) cover[p] = Math.max(cover[p]!, 255); }
  const whole = new Mask(photo, cover).biggest(), has = whole.size > mask.size * 1.03 && whole.size < mask.size * 2.2;
  return { mask: has ? whole.join(mask).fillHoles() : mask, has };
}
