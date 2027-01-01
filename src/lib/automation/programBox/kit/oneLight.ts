/** On one ground all shadows fall to one side, whatever light the photos were taken in. And where two things are lit from two sides that is told, for no shadow can hide it. */
import { awayFrom, castOf, shadow } from './castShadow';
import type { Layer } from './kit';
import { fallsAs, LEANS, lightSide } from './lightSide';
import { checkedPicture, type Picture } from './pictures';
import type { Named } from './setting';
import { rememberSign } from './standing';
import { darkUnder } from './thingShadow';

/** From here on, of -1 to 1, a thing is lit from one side. */
const ONE_SIDE = 0.35;
interface Lit { readonly name: string; readonly side: number }
const lights = new WeakMap<object, { readonly first: Lit; readonly others: Set<string> }>(), /** Files whose layers were looked at once. */ looked = new WeakSet<object>();

const isApart = (one: number, other: number): boolean => Math.min(Math.abs(one), Math.abs(other)) >= ONE_SIDE && one * other < 0;
const nameOf = ({ name }: Named): string => name ?? 'the thing';
function saysOf(name: string, side: number, others: readonly string[]): string {
  const [from, other] = side < 0 ? ['left', 'right'] : ['right', 'left'];
  return `${others.map((one) => `“${one}”`).join(' and ')} ${others.length > 1 ? 'are' : 'is'} lit from the ${other!} and “${name}” from the ${from!}: they do not look like one photo, though their shadows fall to one side now. Mirror one of them with flip before it is set down, unless words are on it.`;
}

/** What lies between the two that a thing throws to either side tells nothing of a side when it is in the middle, nor does a thing for which those two hardly differ, as a shoe. */
const MIDDLE = 0.25, APART = 0.3, /** To look at more things takes too long. */ MOST_LOOKS = 6;
/** From which side the thing in a file was lit by whoever drew its shadow, -1 or 1; 0 where that does not tell. */
function sideByShadow(dark: Picture, thing: Picture): number {
  const [left, right, own] = [shadow(thing, { toRight: -LEANS }), shadow(thing, { toRight: LEANS }), dark].map((one) => fallsAs(one, thing).toRight) as [number, number, number], on = (own - left) / (right - left);
  return right - left < APART ? 0 : on <= MIDDLE ? 1 : on >= 1 - MIDDLE ? -1 : 0;
}
/** A file that was opened has its light from before: the first shadow in it that lies to one side of its thing tells it. */
function lightIn(layers: readonly Layer[]): Lit | null {
  let looks = 0;
  const all = (of: readonly Layer[]): Layer[] => of.flatMap((one) => (one.kind === 'group' ? all(one.layers) : [one]));
  for (const one of all(layers)) {
    const dark = looks < MOST_LOOKS ? darkUnder(one) : null;
    if (!dark) continue;
    looks += 1;
    const side = sideByShadow(dark, one.picture());
    if (side) return { name: one.name, side };
  }
  return null;
}

/** A shadow that goes on this ground, a file by its layers: one that was not told where to fall falls as the first one there whose thing shows its light. */
export function inOneLight(ground: object, picture: Picture, layers: () => readonly Layer[] = () => []): Picture {
  const cast = castOf(picture);
  if (!cast) return picture;
  if (!lights.has(ground) && !looked.has(ground)) {
    looked.add(ground);
    const first = lightIn(layers());
    if (first) lights.set(ground, { first, others: new Set() });
  }
  const { how, side, thing } = cast, there = lights.get(ground);
  if (!there) { if (Math.abs(side) >= ONE_SIDE) lights.set(ground, { first: { name: nameOf(thing), side }, others: new Set() }); return picture; }
  if (Math.abs(side) >= ONE_SIDE && side * there.first.side > 0) return picture;
  if (isApart(side, there.first.side)) there.others.add(nameOf(thing));
  return shadow(thing, { ...how, toRight: awayFrom(there.first.side, how.on) });
}
/** Whoever saves the picture of that ground hears that it has two lights. */
export function rememberLights<T extends Picture>(ground: object, picture: T): T {
  const there = lights.get(ground);
  return there?.others.size ? rememberSign(picture, saysOf(there.first.name, there.first.side, [...there.others])) : picture;
}

/** For things that are set down all at once: the side from which most of what one sees of them is lit, and what is to be said where one is lit from the other. */
export function lightOver(things: readonly Named[]): { readonly side: number; readonly says: string | null } {
  const all = things.map((one) => ({ name: nameOf(one), side: lightSide(checkedPicture(one)), much: one.width * one.height })), way = Math.sign(all.reduce((sum, { much, side }) => sum + much * side, 0));
  const [first] = all.filter(({ side }) => side * way > 0).sort((one, other) => Math.abs(other.side) * other.much - Math.abs(one.side) * one.much), others = first ? all.filter(({ side }) => isApart(side, first.side)).map(({ name }) => name) : [];
  return { side: first?.side ?? 0, says: first && others.length ? saysOf(first.name, first.side, others) : null };
}
