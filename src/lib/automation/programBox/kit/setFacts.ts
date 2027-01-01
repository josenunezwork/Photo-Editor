/**
 * What makes a set, and by how much one photo is off it: the facts of a photo, the usual of many, and what a person sees side by side. The set in
 * the box and the host around it both reckon here and nowhere else. How the facts are measured stands in askSet/measure.ts and projectGist/facts.ts.
 */
import type { Box, Size } from '@/lib/automation/askChain/types';

import type { SmallCopy } from './doubles';

export type Rgb = readonly [number, number, number];

/** What makes a set, read from one picture and the place of its product in it. Places are shares of the picture, 0 to 1. */
export interface SetFacts {
  readonly box: Box;
  /** The lowest edge of the product, and how far its middle is from the left. */
  readonly foot: number;
  readonly middle: number;
  /** The place of the product that is filled: 1 when it reaches its sides or its top. */
  readonly size: number;
  /** The usual color around the product; `isEven` when nearly all around it is that color. */
  readonly ground: Rgb;
  readonly isEven: boolean;
  /** How much darker than the ground it gets beside the product, 0 to 1, and on which side: -1 left to 1 right. */
  readonly shadow: { readonly strength: number; readonly side: number };
  /** False where a room, cloth or other things are around it: what is dark there is no shadow of it. */
  readonly isShadowRead?: boolean;
  /** The tint of the light on the product: of a ground that is close to gray, in a result of what its photo's ground leaves over. Null when the photo does not show it. */
  readonly tint: { readonly warm: number; readonly green: number } | null;
}

/** `even`: one color. `soft`: it runs from light to dark. `busy`: things, cloth, wood, a room. */
export type GroundKind = 'even' | 'soft' | 'busy';
export interface ThingGist {
  /** Of the photo, 0 to 1. */
  readonly share: number;
  /** Width by height. */
  readonly shape: number;
  /** Large parts that hang together: 1 for one thing. */
  readonly pieces: number;
  /** Around the largest of these parts, in shares of the photo: a mug without the spoon beside it. */
  readonly main: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  /** It goes on beyond the photo there. */
  readonly beyond: readonly ('left' | 'top' | 'right' | 'bottom')[];
  readonly colors: readonly { readonly name: string; readonly color: string; readonly share: number }[];
  /** 0 to 255, the middle of it, and how far that is from the ground: near 0 is pale on pale or dark on dark. */
  readonly light: number;
  readonly apart: number;
  /** Of what the mask holds, the share it is not sure of: hair, glass, a clear stand. */
  readonly unsure: number;
}
export interface PhotoGist extends Size {
  readonly name: string;
  readonly facts: SetFacts | null;
  readonly ground: { readonly kind: GroundKind; readonly color: Rgb; /** The share of it that is no plain ground. */ readonly rough: number; /** The photo is one color all around its edge, and yet much stands in it that the mask does not hold. */ readonly isMissed: boolean } | null;
  readonly thing: ThingGist | null;
  /** Mostly writing or a drawn page: a screenshot, a label sheet, an advert. */
  readonly isWritten: boolean;
  /** Its strongest edges: about 0.6 and more is sharp, under 0.35 soft. */
  readonly sharp: number;
  /** All of the photo, 0 to 255. */
  readonly light: number;
  readonly copy: SmallCopy;
}

export const middleOf = (all: number[]): number => all.sort((a, b) => a - b)[all.length >> 1] ?? 0;

/** Side by side these are about the smallest differences a person sees (photoSet/consistencyMatch.ts). */
export const SEEN = { size: 0.08, foot: 0.028, middle: 0.028, ground: 6, shadow: 0.08, side: 0.45, tint: 0.012 } as const;
export type Trait = keyof typeof SEEN;
export const TRAITS = Object.keys(SEEN) as Trait[];
/** Below this there is no shadow, so it falls to no side. */
const NO_SHADOW = 0.03;

export interface Usual { readonly size: number; readonly foot: number; readonly center: number; readonly middle: number; readonly ground: Rgb; readonly shadow: number; readonly side: number; readonly tint: { readonly warm: number; readonly green: number }; /** The one line on which more of them stand: of their feet, or of their middles. */ readonly line: 'foot' | 'center' }
const hasShadowRead = ({ isShadowRead }: SetFacts): boolean => isShadowRead !== false;
const centerOf = ({ box }: SetFacts): number => (box.top + box.bottom) / 2;
export function usualOf(all: readonly SetFacts[]): Usual {
  const read = all.filter(hasShadowRead), mid = (of: (one: SetFacts) => number, some = all): number => middleOf(some.map(of)), shaded = read.filter(({ shadow }) => shadow.strength > NO_SHADOW), tints = all.flatMap(({ tint }) => tint ?? []);
  const foot = mid(({ foot: own }) => own), center = mid(centerOf), near = (of: (one: SetFacts) => number, line: number): number => all.filter((one) => Math.abs(of(one) - line) <= SEEN.foot).length;
  return { size: mid(({ size }) => size), foot, center, line: near(centerOf, center) > near(({ foot: own }) => own, foot) ? 'center' : 'foot', middle: mid(({ middle }) => middle), ground: [0, 1, 2].map((c) => mid(({ ground }) => ground[c]!)) as unknown as Rgb, shadow: mid(({ shadow }) => shadow.strength, read.length ? read : all), side: middleOf(shaded.map(({ shadow }) => shadow.side)), tint: { warm: middleOf(tints.map(({ warm }) => warm)), green: middleOf(tints.map(({ green }) => green)) } };
}

/** By how much a photo is off in each trait, in steps that one can see: over 1 it stands out. */
export function offIn(one: SetFacts, usual: Usual): Readonly<Record<Trait, number>> {
  return {
    size: Math.abs(Math.log(one.size / usual.size)) / SEEN.size,
    // On one line with their feet or with their middles: either is a set. Each photo by the line that suits it would be none.
    foot: (usual.line === 'foot' ? Math.abs(one.foot - usual.foot) : Math.abs(centerOf(one) - usual.center)) / SEEN.foot, middle: Math.abs(one.middle - usual.middle) / SEEN.middle,
    ground: Math.max(...one.ground.map((v, c) => Math.abs(v - usual.ground[c]!))) / SEEN.ground + (one.isEven ? 0 : 1),
    shadow: !hasShadowRead(one) ? 0 : Math.abs(one.shadow.strength - usual.shadow) / SEEN.shadow,
    side: hasShadowRead(one) && Math.min(one.shadow.strength, usual.shadow) > NO_SHADOW ? Math.abs(one.shadow.side - usual.side) / SEEN.side : 0,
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
  size: (one, { size }) => `${one.size > size ? 'larger' : 'smaller'} than the others`, foot: (one, { center, foot, line }) => (line === 'foot' ? `stands ${one.foot > foot ? 'lower' : 'higher'} than the others` : `its middle lies ${centerOf(one) > center ? 'lower' : 'higher'} than those of the others`),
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
