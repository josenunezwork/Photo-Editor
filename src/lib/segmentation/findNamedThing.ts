/**
 * Finds the thing a sentence names ("the spoon", "the bottle on the left", "the crumbs in front of the mug") among the
 * outlines a text finder gives for plain words, and says how sure that is. No model and no canvas in here: whoever calls
 * it brings the finder (`LookForWords`), so Ask, a program and a test all get the same answer.
 */

/** One outline the finder gave for a word: 0 or 255 per pixel of the picture it looked at. */
export interface WordOutline { readonly alpha: Uint8Array; readonly score: number }
/** What fits one word, the likeliest first. `all`: every one of them together, where there were more than the list holds. */
export interface WordFinds { readonly outlines: readonly WordOutline[]; readonly all?: Uint8Array }
/** Null where the finder is not there or did not answer: that is not "nothing found". */
export type LookForWords = (words: string, signal: AbortSignal) => Promise<WordFinds | null>;

export interface NamedPlace {
  readonly alpha: Uint8Array;
  /** The finder's own sureness, 0 to 1. */
  readonly sure: number;
  /** The share of the photo it covers. */
  readonly area: number;
  /** Its edges as shares of the photo, 0 to 1. */
  readonly box: Readonly<{ left: number; top: number; right: number; bottom: number }>;
}
/**
 * `one`: exactly one thing fits and it is sure; go on with `places[0]`. `ask`: several fit, or it is unsure; show `places`
 * and let the person say. `none`: nothing in the photo fits the words. `places` holds what fits, the likeliest first.
 */
export interface NamedThing { readonly found: 'one' | 'ask' | 'none'; readonly places: readonly NamedPlace[] }

/** From here on the finder's answer needs no question. */
const SURE = 0.65;
/** Below this it is no answer. */
const LEAST = 0.5;
/** A speck this small is only believed where the finder is sure of it. */
const SPECK = 0.0003, SPECK_SURE = 0.8;
/** A thing this many times larger, and at least as sure, is what a plain word means: the woman, not the walkers behind her. */
const DWARFS = 10;
/** Someone who names a thing means the clear find beside a doubtful one. */
const CLEAR = 0.85, CLEARER_BY = 0.2;
/** Of several that are to go, one this many times smaller than the largest is most likely something else that only looks like them; crumbs and the like (`SMALL`) differ that much themselves. */
const ODD = 5, SMALL = 0.005;
/** Two outlines are the same thing at this overlap, and one is a part of the other when this much of it lies inside. */
const SAME = 0.7, INSIDE = 0.85;
/** "Left" and "right" are only told apart this far from each other, as a share of the photo. */
const APART = 0.05;
/** More than this many at once is no question any more. */
export const MOST_PLACES = 8;

const DETERMINER = /^(?:the|your|my|our|his|her|their|its|this|that|these|those|a|an|some|any|all|both) (?:of the )?/iu;
const RELATION = / (?:(?:that|which)(?: is|'s| are)? )?(on|in|at|of|by|with|behind|under|underneath|beneath|below|above|over|beside|near|next to|in front of|on top of|inside|around|from|off)\b(?: (.*))?$/iu;
type Side = 'left' | 'right' | 'top' | 'bottom' | 'middle' | 'corner' | 'back' | 'front';
const SIDES: readonly (readonly [RegExp, Side])[] = [
  [/\bleft(?:most)?\b/iu, 'left'], [/\bright(?:most)?\b/iu, 'right'], [/\b(?:top|upper|highest)\b/iu, 'top'], [/\b(?:bottom|lower|lowest)\b/iu, 'bottom'],
  [/\b(?:middle|center|centre)\b/iu, 'middle'], [/\bcorner\b/iu, 'corner'], [/\b(?:back|background|distance|far)\b/iu, 'back'], [/\b(?:front|foreground)\b/iu, 'front'],
];
const LEADING_SIDE = /^(?:left|right|leftmost|rightmost|upper|lower|top|bottom|middle)(?:[- ]hand)? (?=\S)/iu;
const ONLY_A_SIDE = /^(?:(?:the|your|my|far|very|upper|lower|top|bottom|left|right|hand) )*(?:left|right|top|bottom|middle|center|centre|corner|back|background|distance|front|foreground)(?: (?:side|hand side|corner|edge|end))?(?: of (?:the |this |my )?(?:photo|picture|image|shot))?$/iu;
/** One thing with a plural name. */
const A_PAIR = /(?:glasses|headphones|earphones|scissors|jeans|trousers|pants|shorts|tights|binoculars|pliers|tweezers|tongs)$/iu;
const MANY = /(?:[^su'’i]s|sses|shes|ches|people|men|children|feet|teeth|leaves)$/iu;
/** Asked for as well where the person's own word finds nothing sure: the finder knows some things by one name only. */
const OTHER_WORD: Readonly<Record<string, string>> = {
  bicycle: 'bike', bike: 'bicycle', cap: 'lid', carpet: 'rug', cord: 'cable', couch: 'sofa', cup: 'mug', cushion: 'pillow', lid: 'cap', mug: 'cup', napkin: 'cloth', painting: 'picture', picture: 'painting', pillow: 'cushion', sneaker: 'shoe', sofa: 'couch', trainer: 'shoe', wire: 'cable',
};

/** Someone who wants the coffee gone wants the cup gone with it. */
const DRINK = /^(?:(coffee|tea|latte|cappuccino|espresso|cocoa)|(wine|beer|juice|water|lemonade))$/iu;

/** A name taken apart: "the bottle on the left" is a bottle, left; "the box behind the shoe" is a box, beside a shoe. */
export interface ReadName { readonly full: string; readonly noun: string; readonly side: Side | null; readonly beside: string | null; /** What stands beside it belongs to it: "the person with the umbrella". */ readonly isWith: boolean; readonly isMany: boolean }
export function readThingName(name: string): ReadName | null {
  const full = name.toLowerCase().replace(/[.,;:!?"]+/gu, '').replace(/\s+/gu, ' ').trim().replace(DETERMINER, '');
  if (!full || full.length > 120) return null;
  const relation = RELATION.exec(full), tail = (relation?.[2] ?? '').trim(), stem = relation ? full.slice(0, relation.index) : full;
  if (!stem) return null;
  const told = SIDES.find(([word]) => word.test(relation && ONLY_A_SIDE.test(tail) ? tail : LEADING_SIDE.exec(stem)?.[0] ?? ''));
  const noun = stem.replace(LEADING_SIDE, '');
  return { full, noun, side: told?.[1] ?? null, beside: relation && tail && !ONLY_A_SIDE.test(tail) ? tail.replace(DETERMINER, '') : null, isWith: relation?.[1]?.toLowerCase() === 'with', isMany: MANY.test(noun) && !A_PAIR.test(noun) };
}

function placeOf(alpha: Uint8Array, width: number, height: number, sure: number): NamedPlace | null {
  let left = width, top = height, right = -1, bottom = -1, on = 0;
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) if (alpha[i]! > 127) {
    on += 1; bottom = y;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
  }
  return on === 0 ? null : { alpha, sure, area: on / (width * height), box: { left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height } };
}

/** How much of the smaller one lies in the other, and how far the two are the same. */
function overlap(a: NamedPlace, b: NamedPlace): { readonly inside: number; readonly same: number } {
  if (a.box.right <= b.box.left || b.box.right <= a.box.left || a.box.bottom <= b.box.top || b.box.bottom <= a.box.top) return { inside: 0, same: 0 };
  let both = 0;
  for (let i = 0; i < a.alpha.length; i += 1) if (a.alpha[i]! > 127 && b.alpha[i]! > 127) both += 1;
  const share = both / a.alpha.length;
  return { inside: share / Math.min(a.area, b.area), same: share / (a.area + b.area - share) };
}

const byLikeliest = (a: NamedPlace, b: NamedPlace): number => b.sure - a.sure;
function placesOf(finds: WordFinds, width: number, height: number): NamedPlace[] {
  const kept: NamedPlace[] = [];
  for (const { alpha, score } of finds.outlines) {
    const place = alpha.length === width * height && score >= LEAST ? placeOf(alpha, width, height, score) : null;
    if (place && (place.area >= SPECK || place.sure >= SPECK_SURE) && !kept.some(other => overlap(place, other).same >= SAME)) kept.push(place);
  }
  return kept.sort(byLikeliest);
}

/** A part of a thing that has the thing's name too is the thing: the wax in the candle, the shade of the lamp. */
const withoutParts = (places: readonly NamedPlace[]): NamedPlace[] => places.filter(place => !places.some(other => other !== place && other.sure >= SURE && other.area > place.area && overlap(place, other).inside >= INSIDE));

/** What a plain word can mean. `takesOut`: what goes is never picked by its size alone, so the walker behind the woman still counts. */
function meant(places: readonly NamedPlace[], takesOut: boolean): NamedPlace[] {
  const whole = withoutParts(places), best = whole[0];
  if (!best) return [];
  return whole.filter(place => !(best.sure >= CLEAR && place.sure < best.sure - CLEARER_BY) && (takesOut || !whole.some(other => other.area > place.area * DWARFS && other.sure >= place.sure)));
}

const middle = ({ box }: NamedPlace) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
/** The one that stands furthest to the side that was said, where it does so clearly. */
function atSide(places: readonly NamedPlace[], side: Side): NamedPlace | null {
  if (places.length < 2) return places[0] ?? null;
  if (side === 'back' || side === 'front') {
    const bySize = [...places].sort((a, b) => (side === 'back' ? a.area - b.area : b.area - a.area)), [first, second] = bySize as [NamedPlace, NamedPlace];
    return Math.max(first.area, second.area) >= 2 * Math.min(first.area, second.area) ? first : null;
  }
  const far = (place: NamedPlace): number => {
    const { x, y } = middle(place);
    return side === 'left' ? x : side === 'right' ? -x : side === 'top' ? y : side === 'bottom' ? -y : side === 'middle' ? Math.abs(x - 0.5) : Math.hypot(Math.min(x, 1 - x), Math.min(y, 1 - y));
  };
  const [first, second] = [...places].sort((a, b) => far(a) - far(b)) as [NamedPlace, NamedPlace];
  return far(second) - far(first) >= APART ? first : null;
}

const gapBetween = ({ box: a }: NamedPlace, { box: b }: NamedPlace): number => Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));

function together(places: readonly NamedPlace[], all: Uint8Array | undefined, width: number, height: number): NamedPlace | null {
  const alpha = all?.length === width * height ? all.slice() : new Uint8Array(width * height);
  for (const place of places) for (let i = 0; i < alpha.length; i += 1) if (place.alpha[i]! > 127) alpha[i] = 255;
  return placeOf(alpha, width, height, places[0]?.sure ?? 0);
}

/** Those of several that stand where it was said: "the people in the back" are not the woman in front of them. */
function manyAtSide(places: readonly NamedPlace[], side: Side): NamedPlace[] {
  const largest = Math.max(...places.map(({ area }) => area));
  return places.filter(place => {
    const { x, y } = middle(place);
    return side === 'back' ? place.area * 4 <= largest : side === 'front' ? place.area * 4 > largest : side === 'left' ? x < 0.5 : side === 'right' ? x > 0.5 : side === 'top' ? y < 0.5 : side === 'bottom' ? y > 0.5
      : side === 'middle' ? Math.abs(x - 0.5) < 0.25 : Math.min(x, 1 - x) < 0.3 && Math.min(y, 1 - y) < 0.3;
  });
}

const answer = (places: readonly NamedPlace[]): NamedThing => {
  const [first] = places;
  return !first ? { found: 'none', places: [] } : { found: places.length === 1 && first.sure >= SURE ? 'one' : 'ask', places: places.slice(0, MOST_PLACES) };
};

export interface FindNamedThingOptions {
  /** The size of the picture the finder looks at. */
  readonly width: number;
  readonly height: number;
  /** The thing is to go: a doubt then counts for more. */
  readonly takesOut?: boolean;
  readonly signal?: AbortSignal;
}

/** The thing called `name`; null where nothing can be said, because the finder is not there or no name was read. */
export async function findNamedThing(name: string, look: LookForWords, { width, height, takesOut = false, signal = new AbortController().signal }: FindNamedThingOptions): Promise<NamedThing | null> {
  const read = readThingName(name);
  if (!read) return null;
  const ask = async (words: string): Promise<{ readonly places: NamedPlace[]; readonly all?: Uint8Array | undefined } | null> => {
    signal.throwIfAborted();
    const finds = await look(words, signal);
    signal.throwIfAborted();
    return finds && { places: placesOf(finds, width, height), all: finds.all };
  };
  const drink = takesOut ? DRINK.exec(read.noun) : null;
  let plain = await ask(drink ? `${drink[1] ? 'cup' : 'glass'} of ${read.noun}` : read.noun);
  if (!plain) return null;
  const byFullName = read.full === read.noun ? null : (await ask(read.full))?.places ?? null;
  const last = read.noun.split(' ').at(-1)!, other = OTHER_WORD[last];
  if ((plain.places[0]?.sure ?? 0) < SURE && other && !byFullName?.some(({ sure }) => sure >= SURE)) {
    const again = await ask(read.noun.slice(0, -last.length) + other);
    if (again && (again.places[0]?.sure ?? 0) > (plain.places[0]?.sure ?? 0)) plain = again;
  }
  const { places, all } = plain;
  // The words as they were said may be all the finder knows it by.
  if (places.length === 0) return answer(byFullName ? meant(byFullName, takesOut) : []);
  if (read.isMany) {
    const largest = Math.max(...places.map(({ area }) => area)), alike = takesOut && largest >= SMALL ? places.filter(({ area }) => area * ODD >= largest) : places;
    const there = read.side ? manyAtSide(places, read.side) : read.beside && byFullName?.length ? byFullName : alike;
    // Where none stands there, all of them are shown.
    if (there.length === 0) return { found: 'ask', places: places.slice(0, MOST_PLACES) };
    const every = together(there, there === places ? all : undefined, width, height);
    return answer(every ? [every] : []);
  }
  if (!read.side && !read.beside) return answer(meant(places, takesOut));

  // From here on the place was said. A single one that fits is it, wherever it stands.
  const whole = withoutParts(places), named = byFullName ? withoutParts(byFullName).filter(({ sure }) => sure >= SURE) : [];
  /** What is to go goes with what it carries: a person taken out of the photo leaves no umbrella in the air. */
  const withItsOwn = async (place: NamedPlace): Promise<NamedThing> => {
    const own = takesOut && read.isWith && read.beside ? (await ask(read.beside))?.places.filter(one => one.sure >= SURE && gapBetween(one, place) === 0) ?? [] : [];
    const both = own.length > 0 ? together([place, ...own], undefined, width, height) : null;
    return answer([both ? { ...both, sure: place.sure } : place]);
  };
  if (whole.length < 2) return whole[0] ? withItsOwn(whole[0]) : answer(whole);
  const alike = named.length === 1 ? whole.find(place => overlap(place, named[0]!).same >= SAME) ?? null : null;
  if (read.side) {
    const there = atSide(whole, read.side);
    if (there && (!alike || alike === there)) return answer([there]);
    return { found: 'ask', places: [...new Set([...(there ? [there] : []), ...(alike ? [alike] : []), ...whole])].slice(0, MOST_PLACES) };
  }
  if (alike) return withItsOwn(alike);
  const beside = (await ask(read.beside!))?.places[0];
  if (beside) {
    const near = whole.filter(place => overlap(place, beside).same < SAME).sort((a, b) => gapBetween(a, beside) - gapBetween(b, beside)), [first, second] = near;
    if (first && (!second || gapBetween(second, beside) - gapBetween(first, beside) >= APART)) return answer([first]);
  }
  return { found: 'ask', places: whole.slice(0, MOST_PLACES) };
}
