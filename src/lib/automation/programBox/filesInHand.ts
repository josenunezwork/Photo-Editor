/**
 * Which photo a picture was made of, from what the app itself saw: the files a program had read when the picture came. Its name is only
 * the program's word. A wrong answer lays one product over another one's photo, and none only makes a new photo: in doubt there is none.
 */
import type { ProgramBoxResult } from './programBox';

/** A result, or its name alone where nobody wrote down what was read for it. */
export type Made = string | Pick<ProgramBoxResult, 'kind' | 'name' | 'read'>;
/** The pictures that came between two readings, and what was read just before them. */
interface Group { read: readonly string[]; readonly results: string[]; readonly before: ReadonlySet<string>; /** The one photo that was in hand. */ hand: string | null }

const shapeOf = (name: string): string => name.replace(/\d+/gu, '#');
const wordsOf = (name: string): string => ` ${name.split('/').at(-1)!.replace(/\.[^.]*$/u, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()} `;

/** A program often calls a photo by the one word in which its name differs: “vase-cream.jpg” of “sample-product-vase.jpg”. Such a word belongs to no other photo. */
function ownWordsOf(photos: readonly string[]): ReadonlyMap<string, string> {
  const of = new Map<string, string | null>();
  for (const name of photos) for (const word of new Set(wordsOf(name).trim().split(' '))) if (/\p{L}.*\p{L}/u.test(word)) of.set(word, of.has(word) ? null : name);
  return new Map([...of].flatMap(([word, name]) => (name === null ? [] : [[word, name] as const])));
}

function groupsIn(made: readonly Made[], isPhoto: ReadonlySet<string>): Group[] {
  const groups: Group[] = [], before = new Set<string>();
  let read: string[] = [];
  for (const one of made) {
    if (typeof one === 'string' || one.read === undefined || one.kind === 'layer') continue;
    read.push(...one.read.filter(name => isPhoto.has(name)));
    if (one.kind === 'move') read = [];
    if (one.kind !== 'picture' && one.kind !== 'photoshop') continue;
    for (const name of read) before.add(name);
    if (read.length > 0 || groups.length === 0) groups.push({ read, results: [one.name], before: new Set(before), hand: null }); else groups.at(-1)!.results.push(one.name);
    read = [];
  }
  const [first, ...others] = groups;
  if (others.length > 0) {
    // A logo that is read again for each photo is no photo of its own.
    const always = [...new Set(first!.read)].filter(name => groups.every(group => group.read.includes(name)));
    if (groups.every(group => group.read.some(name => !always.includes(name)))) for (const group of groups) group.read = group.read.filter(name => !always.includes(name));
  }
  for (const group of groups) if (new Set(group.read).size === 1) group.hand = group.read[0]!;
  // All measured first, then one by one: the first of them is read a second time, and the others come again, too.
  if (first && !first.hand && others.length > 0 && others.every(({ hand }) => hand !== null && first.read.includes(hand))) {
    const again = first.read.filter((name, at) => first.read.indexOf(name) < at), last = first.read.at(-1)!;
    if (new Set(again).size === 1 && again[0] === last) first.hand = last;
  }
  return groups;
}

/** Each answer is worked out once: a folder has up to a thousand photos and as many results. */
function once<T>(work: (name: string) => T): (name: string) => T {
  const known = new Map<string, T>();
  return (name) => { if (!known.has(name)) known.set(name, work(name)); return known.get(name)!; };
}

/** By the name of each picture; null: nobody can tell. Empty when no photo was read, as far as anybody wrote down. */
export function sourcesSeen(made: readonly Made[], photos: readonly string[]): ReadonlyMap<string, string | null> {
  const groups = groupsIn(made, new Set(photos)), out = new Map<string, string | null>();
  if (!groups.some(({ before }) => before.size > 0)) return out;
  const most = Math.max(photos.length, made.length), stems = new Map(photos.map(name => [name, wordsOf(name)]));
  // “10023” is as good as a word. “2” may be a place in a row as well.
  const isPlace = (name: string): boolean => /^ \d+ $/u.test(stems.get(name)!) && Number(stems.get(name)) <= most, holds = (result: string, name: string): boolean => wordsIn(result).includes(stems.get(name)!);
  const wordsIn = once(wordsOf), words = photos.filter(name => stems.get(name)!.trim() !== '' && !isPlace(name)), places = photos.filter(isPlace);
  /** Those whose whole name stands in it, without one that is only a part of another one's name. */
  const longestIn = once((result: string): string[] => { const all = words.filter(name => holds(result, name)); return all.filter(name => !all.some(other => stems.get(other) !== stems.get(name) && stems.get(other)!.includes(stems.get(name)!))); });
  // In the results of several photos: “mug logo”, “cup logo” are not made of the logo.
  const met = new Map<string, number>(), isEverywhere = new Set<string>();
  for (const { hand, results } of groups) for (const name of new Set(results.flatMap(longestIn))) if (name !== hand) { met.set(name, (met.get(name) ?? 0) + 1); if (met.get(name)! > 1) isEverywhere.add(name); }
  const own = ownWordsOf(photos), calledIn = once((result: string): string | null => { const called = new Set(longestIn(result).length > 0 ? [] : wordsIn(result).trim().split(' ').flatMap(word => own.get(word) ?? [])); return called.size === 1 ? [...called][0]! : null; });
  /** What is left of such a name without the photo's own word: “cream” of “vase-cream”. */
  const restOf = (result: string): string => wordsIn(result).trim().split(' ').filter(word => !own.get(word)).join(' ');
  const calls = groups.flatMap(({ hand, results }) => results.flatMap((result) => { const name = calledIn(result); return name === null ? [] : [{ name, rest: restOf(result), fits: hand === name }]; }));
  // One such word may be chance: “summer” for a sheet, or “banner-red” of a red and a blue shirt. It is how this program calls its photos only where each was in hand, and several were called so.
  const fitsAll = calls.every(({ fits }) => fits), isCalledSo = (result: string): boolean => fitsAll && new Set(calls.filter(({ rest }) => rest === restOf(result)).map(({ name }) => name)).size > 1;
  const namedBy = once((result: string): string[] => longestIn(result).filter(name => !isEverywhere.has(name)));
  // The next one is read while this one is worked on: what is in hand is always one too far, and the names tell so.
  const isAhead = groups.some(({ hand, results }, at) => at > 0 && hand !== null && results.some((result) => { const [name, other] = namedBy(result); return name !== undefined && other === undefined && name !== hand && !holds(result, hand) && groups[at - 1]!.read.includes(name); }));
  const all = groups.flatMap(({ results }) => results), isByWords = all.filter(result => namedBy(result).length > 0).length * 2 > all.length, isOneByOne = !isAhead && groups[0]!.hand !== null;
  const order = [...new Set(groups.flatMap(({ read }) => read))], shape = once(shapeOf), byShape = new Map<string, { readonly results: string[]; readonly groups: Set<Group> }>();
  for (const group of groups) for (const result of group.results) { const one = byShape.get(shape(result)) ?? { results: [], groups: new Set() }; one.results.push(result); one.groups.add(group); byShape.set(shape(result), one); }
  const placeIn = once((result: string): string | null => { const [name, other] = places.filter(one => holds(result, one)); return other === undefined ? name ?? null : null; });
  /** A number in a name is the photo's own when it cannot be a mere count, or when both come to the same. */
  const areOwnNumbers = once((shaped: string): boolean => {
    const row = byShape.get(shaped)!.results.map(one => ({ one, name: placeIn(one) }));
    if (row.some(({ name }) => name === null)) return false;
    const numbers = row.map(({ name }) => Number(stems.get(name!))), isCount = numbers[0]! <= 1 && numbers.every((number, at) => at === 0 || number - numbers[at - 1]! === 0 || number - numbers[at - 1]! === 1);
    if (!isCount && row.every(({ name, one }) => wordsIn(one).startsWith(stems.get(name!)!))) return true;
    return Math.max(...numbers) === order.length && row.every(({ name }, at) => order[numbers[at]! - 1] === name);
  });
  groups.forEach((group, at) => {
    const { before, hand, results } = group;
    for (const result of results) {
      const named = namedBy(result);
      out.set(result, ((): string | null => {
        if (hand !== null && !isAhead && holds(result, hand) && !isEverywhere.has(hand) && (words.includes(hand) || isOneByOne)) return hand;
        const called = isCalledSo(result) ? calledIn(result) : null;
        if (called !== null) return called;
        if (named.length > 0) {
          const [name, other] = named;
          // Its name tells of another one than the one in hand: nobody can say which of the two is right.
          return other === undefined && before.has(name!) && (hand === null || isAhead) ? name! : null;
        }
        // Behind the last photo, or after those of a folder, there may be a sheet of them all.
        const isLikeOthers = byShape.get(shape(result))!.groups.size > 1;
        if (hand !== null && isOneByOne) return !isByWords && (isLikeOthers || at < groups.length - 1) ? hand : null;
        const place = placeIn(result);
        return place !== null && before.has(place) && areOwnNumbers(shape(result)) ? place : null;
      })());
    }
  });
  return out;
}
