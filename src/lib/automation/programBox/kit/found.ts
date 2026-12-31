/**
 * Things that are found already, ready to be changed: `return found[2].color('#7C1F2B', {keep: [4]})` is a whole program at the desk. Nobody
 * types an outline: what is not among them is found by a box or a spot, and a rim is mended by one call along the edge in the photo.
 */
import { CAREFUL } from '@/lib/automation/programBox/seenWords';

import { clearCover } from './clearMask';
import { boxAt, coverInBox, edgeShare } from './inBox';
import { alongEdge } from './rimPath';
import { Mask, maskOf } from './maskOf';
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
}
/** Below this share of its rim on an edge of the photo a find is a guess. */
const SURE = 0.55, RIM = 3, /** What goes takes its soft rim along. */ AROUND = 2;
const listed = <T>(value: T | readonly T[] | undefined): readonly T[] => (value === undefined ? [] : Array.isArray(value) ? (value as readonly T[]) : [value as T]);

/** One thing. Its steps wait for each other, so a chain needs one `await` or a `return`. */
export class Found {
  constructor(private readonly kit: FoundKit, private readonly all: (n: number) => Found, private readonly end: (made: Promise<Picture>) => Promise<Picture>, private readonly load: () => Promise<{ readonly photo: Picture; readonly mask: Mask }>) {}
  private got: Promise<{ readonly photo: Picture; readonly mask: Mask }> | null = null;
  private read(): Promise<{ readonly photo: Picture; readonly mask: Mask }> { this.got ??= this.load(); return this.got; }
  private changed(change: (now: { readonly photo: Picture; readonly mask: Mask }) => Promise<Mask> | Mask): Found { return new Found(this.kit, this.all, this.end, async () => { const now = await this.read(); return { photo: now.photo, mask: await change(now) }; }); }
  private async stays(keep: ChangeHow['keep']): Promise<{ readonly masks: readonly Mask[]; readonly rest: readonly unknown[] }> {
    const { photo } = await this.read(), masks: Mask[] = [], rest: unknown[] = [];
    for (const one of listed(keep as Stays | readonly Stays[] | undefined)) { const it = await (typeof one === 'number' ? this.all(one) : one); if (it instanceof Found) masks.push((await it.read()).mask); else if (typeof it === 'string') rest.push(it); else masks.push(maskOf(photo, it)); }
    return { masks, rest };
  }

  /** The mask itself, for whatever the steps here do not do. */
  get mask(): Promise<Mask> { return this.read().then(({ mask }) => mask); }
  /** Its rim laid anew along the edge in the photo, at most so many pixels off. */
  rim(px = RIM): Found { return this.changed(({ photo, mask }) => new Mask(photo, alongEdge(photo, mask.data, photo, px, { left: 0, top: 0, right: photo.width, bottom: photo.height }, 1))); }
  join(other: unknown): Found { return this.changed(async ({ mask }) => mask.join(await this.masked(other))); }
  without(other: unknown): Found { return this.changed(async ({ mask }) => mask.without(await this.masked(other))); }
  grow(px: number): Found { return this.changed(({ mask }) => mask.grow(px)); }
  shrink(px: number): Found { return this.changed(({ mask }) => mask.shrink(px)); }
  private async masked(one: unknown): Promise<unknown> { const it = typeof one === 'number' ? this.all(one) : one; return it instanceof Found ? it.mask : it; }

  /** The photo with it in a new color; light, folds and shine stay. */
  color(color: string, { finish, keep }: ChangeHow = {}): Promise<Picture> {
    return this.end((async () => { const { photo, mask } = await this.read(), { masks, rest } = await this.stays(keep), how: RecolorOptions = { keep: [...masks.map((one) => one.cut('what stays')), ...rest as string[]] }; return recolor(photo, mask.cut('the thing'), color, { ...(masks.length || rest.length ? how : {}), ...(finish ? { finish } : {}) }); })());
  }
  recolor(color: string, how?: ChangeHow): Promise<Picture> { return this.color(color, how); }
  /** The photo without it: the ground goes on in its place. */
  away({ keep }: ChangeHow = {}): Promise<Picture> {
    return this.end((async () => { const { photo, mask } = await this.read(), { masks } = await this.stays(keep), kept = masks.reduce<Mask | null>((all, one) => (all ? all.join(one) : one), null); const going = mask.grow(AROUND); return clearCover(photo, going.data, going.box, kept?.data ?? null); })());
  }
  /** It alone: on nothing, or on a plain new ground. */
  async cut(name = 'the thing'): Promise<CutThing> { return (await this.read()).mask.cut(name); }
  ground(color: string, how?: object): Promise<Picture> {
    return this.end((async () => { const { photo, mask } = await this.read(), thing = mask.cut('the thing'); if (color !== 'transparent') return this.kit.newGround(photo, thing, color, how); const data = new Uint8ClampedArray(photo.data.length); for (let y = 0; y < thing.height; y += 1) data.set(thing.data.subarray(y * thing.width * 4, (y + 1) * thing.width * 4), ((y + thing.top) * photo.width + thing.left) * 4); return { ...photo, data }; })());
  }
}

/** `found[1]`, `found[2]`, … and `find(box or spot, color)`; `end`: what the last step made, when the program handed nothing back itself. */
export function foundThings(kit: FoundKit): { readonly found: readonly Found[]; readonly find: (...given: unknown[]) => Found; readonly last: () => Promise<Picture> | null } {
  let made: Promise<Picture> | null = null;
  const end = (one: Promise<Picture>): Promise<Picture> => { made = one; one.catch(() => undefined); return one; };
  const many = kit.keptNames.filter((name) => /^found\d+$/u.test(name)).length;
  const number = (n: number): Found => {
    if (!Number.isInteger(n) || n < 1 || n > many) throw new Error(many ? `found[${String(n)}] is not there: they go from 1 to ${many.toString()}. Something else is found by a box around it, or a spot on it: find([left, top, right, bottom]), find([x, y], '#e8e0d0').` : "Nothing was found before you began. A box around the thing, or a spot on it, finds it: find([left, top, right, bottom]), find([x, y], '#e8e0d0').");
    return new Found(kit, number, end, async () => { const mask = await kit.kept(`found${n.toString()}`) as Mask; return { photo: (mask as unknown as { photo: Picture }).photo, mask }; });
  };
  const find = (...given: unknown[]): Found => {
    const [name, place, color] = typeof given[0] === 'string' ? given : typeof given[0] === 'object' && given[0] !== null && 'data' in given[0] ? given : [kit.given[0], ...given];
    return new Found(kit, number, end, async () => {
      const photo = typeof name === 'string' ? await kit.readPicture(name) : name as Picture, all = Array.isArray(place) ? place as unknown[] : [];
      if (![2, 4].includes(all.length) || !all.every((one) => typeof one === 'number' && Number.isFinite(one))) throw new Error('find takes a box around the thing, [left, top, right, bottom], or a spot on it, [x, y], and the color it has, if that helps: find([120, 80, 340, 300], \'#e8e0d0\').');
      return { photo, mask: await foundIn(photo, all as number[], typeof color === 'string' ? color : null, kit.print) };
    });
  };
  // A number that is not there says so, instead of “undefined has no color”.
  const found = new Proxy([] as Found[], { get: (own, key) => (typeof key === 'string' && /^\d+$/u.test(key) ? number(Number(key)) : key === 'length' ? many : Reflect.get(own, key) as unknown) });
  return { found, find, last: () => made };
}

/** Several ways side by side, and the one whose rim lies on edges of the photo. */
async function foundIn(photo: Picture, place: readonly number[], color: string | null, print: (line: string) => void): Promise<Mask> {
  const spot = place.length === 2 ? place as [number, number] : null, box: Box = spot ? boxAt(photo, spot) : { left: Math.max(0, place[0]!), top: Math.max(0, place[1]!), right: Math.min(photo.width, place[2]!), bottom: Math.min(photo.height, place[3]!) };
  if (box.right - box.left < 4 || box.bottom - box.top < 4) throw new Error(`find: the place ${place.join(', ')} is empty or outside of the photo, which is ${photo.width.toString()} × ${photo.height.toString()}.`);
  const tries: { readonly mask: Mask; readonly way: string }[] = [], byEdge = await coverInBox(photo, box);
  if (byEdge) tries.push({ mask: new Mask(photo, byEdge), way: 'edges' });
  const seed = spot ?? (color ? spotOf(photo, box, color) : null);
  if (seed) { try { const flood = maskOf(photo, [box.left, box.top, box.right, box.bottom]).flood(seed).only([box.left, box.top, box.right, box.bottom]).fillHoles(); if (flood.size > 40) tries.push({ mask: flood, way: 'color' }); } catch { /* No even place there: the other way stands. */ } }
  const all = tries.map((one) => ({ ...one, sure: edgeShare(photo, one.mask.data, one.mask.box), size: one.mask.size })).filter(({ size }) => size > 0).sort((a, b) => b.sure - a.sure), best = all[0];
  if (!best) throw new Error('find: nothing in that box differs from what is around it. Give a box that holds all of the thing with a little ground on every side, or a spot on it.');
  // Two that are about as sure: the one of the edges takes light and dark sides together.
  const one = all.find(({ sure, way }) => way === 'edges' && sure > best.sure - 0.1) ?? best, { bottom, left, right, top } = one.mask.box;
  print(`${one.sure < SURE ? CAREFUL : ''}find: a thing of ${mainOf(photo, one.mask)} at ${[left, top, right, bottom].join(', ')}, ${Math.round(one.sure * 100).toString()} % of its rim on an edge of the photo.`);
  return one.mask;
}
function mainOf({ data }: Picture, mask: Mask): string { const all: number[][] = [[], [], []], hop = Math.max(1, Math.floor(mask.data.length / 40_000)); for (let p = 0; p < mask.data.length; p += hop) if (mask.data[p]! > 250) for (let c = 0; c < 3; c += 1) all[c]!.push(data[p * 4 + c]!); return colorName(all.map((one) => one.sort((a, b) => a - b)[one.length >> 1] ?? 0)); }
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
