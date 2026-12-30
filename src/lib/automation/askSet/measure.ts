/** Code measures what makes a set: where the product lies and how large, the ground, the shadow, the color of the light. The same for a given photo and for a finished one, so that before and after can be compared. */
import { boxOf, scaled } from '@/lib/automation/askChain/picture';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';

import type { Pixels, Rgb, SetFacts, Size } from './types';

/** Measured this large: enough for all of it, and quick. */
const EDGE = 480;
/** The edge of a mask is off by this many of its pixels, and light from the product lies there. */
const BESIDE = 3;
/** Within so much of the usual color, of 255, it is the ground. */
const SAME = 9;
/** A shadow keeps the tint of its ground; what differs more in it is something else. */
const TINT = 0.06;
export const luma = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const middleOf = (all: number[]): number => all.sort((a, b) => a - b)[all.length >> 1] ?? 0;

export function tintOf([r, g, b]: Rgb): { readonly warm: number; readonly green: number } {
  const top = Math.max(r, g, b, 64);
  return { warm: (r - b) / top, green: (g - (r + b) / 2) / top };
}

/** The usual color: the fullest of the coarse steps of light among what is given, and the middle of what lies near it. A shadow or a wall beside it does not pull it. */
function usual(all: readonly Rgb[]): Rgb {
  const counts = new Uint32Array(33);
  for (const one of all) counts[Math.round(luma(one) / 8)]! += 1;
  let best = 0, most = -1;
  for (let n = 0; n < 33; n += 1) { const sum = (counts[n - 1] ?? 0) + counts[n]! + (counts[n + 1] ?? 0); if (sum > most) { most = sum; best = n; } }
  const near = all.filter((one) => Math.abs(luma(one) / 8 - best) <= 1.5);
  return [0, 1, 2].map((c) => middleOf(near.map((one) => one[c]!))) as unknown as Rgb;
}

/** A small copy of a cover, each place as its nearest pixel; `by`: how much smaller. */
export const fewer = (cover: Uint8Array, width: number, wide: number, high: number, by: number): Uint8Array => Uint8Array.from({ length: wide * high }, (_, p) => cover[Math.min(cover.length / width - 1, Math.floor((Math.floor(p / wide) + 0.5) / by)) * width + Math.min(width - 1, Math.floor((p % wide + 0.5) / by))]!);
/** The most that one channel of a pixel is off a color. */
export const offBy = (data: Pixels['data'], p: number, [r, g, b]: ArrayLike<number> & Iterable<number>): number => Math.max(Math.abs(data[p * 4]! - r!), Math.abs(data[p * 4 + 1]! - g!), Math.abs(data[p * 4 + 2]! - b!));

const smallCover = (cover: Uint8Array, from: Size, to: Size): Uint8Array => {
  const out = new Uint8Array(to.width * to.height), kx = from.width / to.width, ky = from.height / to.height;
  for (let y = 0; y < to.height; y += 1) for (let x = 0; x < to.width; x += 1) {
    const x0 = Math.floor(x * kx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * kx)), y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.floor((y + 1) * ky));
    let sum = 0, n = 0;
    for (let v = y0; v < y1 && v < from.height; v += 1) for (let u = x0; u < x1 && u < from.width; u += 1) { sum += cover[v * from.width + u]!; n += 1; }
    out[y * to.width + x] = n ? sum / n : 0;
  }
  return out;
};

/** `cover`: where the product is, 0 to 255, in the size of `picture`. `place`: what the set keeps free for a product; without one it is the whole picture. `smaller`: the same picture made small already. */
export function measureSetPhoto(picture: Pixels, cover: Uint8Array, place: Size | null = null, smaller: Pixels = picture): SetFacts | null {
  const exact = boxOf(cover, picture.width, 128);
  if (!exact) return null;
  const small = scaled(smaller, EDGE), { data, height, width } = small, mask = smallCover(cover, picture, small), far = stepsTo((p) => mask[p]! >= 40, width, height, BESIDE + 1);
  const around: Rgb[] = [], at: number[] = [];
  for (let p = 0; p < mask.length; p += 1) if (far[p]! > BESIDE) { around.push([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!]); at.push(p); }
  // A product that fills its picture leaves no ground to be read.
  if (around.length < width * height * 0.02) return null;
  const ground = usual(around), light = Math.max(1, luma(ground)), own = tintOf(ground), box = { left: exact.left / picture.width, top: exact.top / picture.height, right: exact.right / picture.width, bottom: exact.bottom / picture.height };
  const middle = (box.left + box.right) / 2, wide = box.right - box.left, tall = box.bottom - box.top, reach = Math.max(wide * width, tall * height) * 0.5;
  let same = 0, dark = 0, lean = 0;
  const darker: number[] = [];
  for (const [n, one] of around.entries()) {
    const p = at[n]!, x = p % width, y = (p - x) / width, by = 1 - luma(one) / light, tint = tintOf(one), isTint = Math.abs(tint.warm - own.warm) + Math.abs(tint.green - own.green) <= TINT;
    if (Math.max(...one.map((v, c) => Math.abs(v - ground[c]!))) <= SAME) same += 1;
    const dx = Math.max(box.left * width - x, x - box.right * width, 0), dy = Math.max(box.top * height - y, y - box.bottom * height, 0);
    if (Math.hypot(dx, dy) > reach) continue;
    // Clean ground beside the product counts as no shadow, or one dark speck would be a strong one.
    darker.push(isTint ? Math.max(0, by) : 0);
    if (isTint && by > 0.02) { dark += by; lean += by * Math.max(-1, Math.min(1, (x / width - middle) / Math.max(0.05, wide / 2))); }
  }
  darker.sort((a, b) => b - a);
  // As dark as the darkest spot of a thirtieth of the product's size: a thin product throws a small shadow, and it is as strong.
  let size = 0;
  for (const value of mask) if (value >= 128) size += 1;
  const strength = darker[Math.min(darker.length - 1, Math.round(size / 30))] ?? 0;
  const isEven = same >= around.length * 0.6, isGray = Math.hypot(own.warm, own.green * 2) < 0.16 && light > 70;
  return {
    box, foot: box.bottom, middle, size: Math.max(wide / (place ? place.width / picture.width : 1), tall / (place ? place.height / picture.height : 1)),
    ground, isEven, shadow: { strength, side: dark > darker.length * 0.002 ? lean / dark : 0 },
    tint: isGray && isEven ? own : null,
  };
}

/** Side by side these are about the smallest differences a person sees (photoSet/consistencyMatch.ts). */
export const SEEN = { size: 0.08, foot: 0.028, middle: 0.028, ground: 6, shadow: 0.08, side: 0.45, tint: 0.012 } as const;
export type Trait = keyof typeof SEEN;
export const TRAITS = Object.keys(SEEN) as Trait[];
/** Below this there is no shadow, so it falls to no side. */
const NO_SHADOW = 0.03;

export interface Usual { readonly size: number; readonly foot: number; readonly center: number; readonly middle: number; readonly ground: Rgb; readonly shadow: number; readonly side: number; readonly tint: { readonly warm: number; readonly green: number } }
const centerOf = ({ box }: SetFacts): number => (box.top + box.bottom) / 2;
export function usualOf(all: readonly SetFacts[]): Usual {
  const mid = (of: (one: SetFacts) => number): number => middleOf(all.map(of)), shaded = all.filter(({ shadow }) => shadow.strength > NO_SHADOW), tints = all.flatMap(({ tint }) => tint ?? []);
  return { size: mid(({ size }) => size), foot: mid(({ foot }) => foot), center: mid(centerOf), middle: mid(({ middle }) => middle), ground: [0, 1, 2].map((c) => mid(({ ground }) => ground[c]!)) as unknown as Rgb, shadow: mid(({ shadow }) => shadow.strength), side: middleOf(shaded.map(({ shadow }) => shadow.side)), tint: { warm: middleOf(tints.map(({ warm }) => warm)), green: middleOf(tints.map(({ green }) => green)) } };
}

/** By how much a photo is off in each trait, in steps that one can see: over 1 it stands out. */
export function offIn(one: SetFacts, usual: Usual): Readonly<Record<Trait, number>> {
  return {
    size: Math.abs(Math.log(one.size / usual.size)) / SEEN.size,
    // On one line with their feet or with their middles: either is a set.
    foot: Math.min(Math.abs(one.foot - usual.foot), Math.abs(centerOf(one) - usual.center)) / SEEN.foot, middle: Math.abs(one.middle - usual.middle) / SEEN.middle,
    ground: Math.max(...one.ground.map((v, c) => Math.abs(v - usual.ground[c]!))) / SEEN.ground + (one.isEven ? 0 : 1),
    shadow: Math.abs(one.shadow.strength - usual.shadow) / SEEN.shadow,
    side: Math.min(one.shadow.strength, usual.shadow) > NO_SHADOW ? Math.abs(one.shadow.side - usual.side) / SEEN.side : 0,
    // The light is read from the ground; a ground of many colors says nothing.
    tint: one.tint ? Math.hypot(one.tint.warm - usual.tint.warm, (one.tint.green - usual.tint.green) * 2) / SEEN.tint : 0,
  };
}

/** For each trait the share of photos that do not stand out, and the share with nothing that does. */
export interface Evenness { readonly of: number; readonly traits: Readonly<Record<Trait, number>>; readonly all: number }
export function howEven(all: readonly (SetFacts | null)[]): Evenness {
  const known = all.filter((one) => one !== null);
  if (!known.length) return { of: all.length, traits: Object.fromEntries(TRAITS.map((one) => [one, 0])) as Record<Trait, number>, all: 0 };
  const usual = usualOf(known), off = known.map((one) => offIn(one, usual)), share = (count: number): number => count / all.length;
  return { of: all.length, traits: Object.fromEntries(TRAITS.map((trait) => [trait, share(off.filter((one) => one[trait] <= 1).length)])) as Record<Trait, number>, all: share(off.filter((one) => TRAITS.every((trait) => one[trait] <= 1)).length) };
}

const WORDS: Readonly<Record<Trait, (one: SetFacts, usual: Usual) => string>> = {
  size: (one, { size }) => `${one.size > size ? 'larger' : 'smaller'} than the others`, foot: (one, { foot }) => `stands ${one.foot > foot ? 'lower' : 'higher'} than the others`,
  middle: (one, { middle }) => `further to the ${one.middle > middle ? 'right' : 'left'} than the others`, ground: ({ isEven }) => (isEven ? 'another ground' : 'a ground that is not even'),
  shadow: (one, { shadow }) => `${one.shadow.strength > shadow ? 'a stronger' : 'a weaker'} shadow`, side: () => 'its shadow falls to another side', tint: () => 'light of another color',
};
/** A pen is never as large as a jug. But where nearly all are of one size, so many at least, one that is off by so many steps that one can see is a mistake. */
const AGREE = 0.75, FEWEST = 4, CLEARLY = 1.6;
export function isOddSize(one: SetFacts, all: readonly SetFacts[]): boolean {
  const usual = usualOf(all), alike = all.filter((other) => offIn(other, usual).size <= 1).length;
  return alike >= FEWEST && alike >= AGREE * all.length && offIn(one, usual).size > CLEARLY;
}
/** What stands out in this photo, in words, the worst first. */
export function standsOut(one: SetFacts, usual: Usual): { readonly trait: Trait; readonly words: string }[] {
  const off = offIn(one, usual);
  return TRAITS.filter((trait) => off[trait] > 1).sort((a, b) => off[b] - off[a]).map((trait) => ({ trait, words: WORDS[trait](one, usual) }));
}
