/** Folders of more files than anyone reads one by one, in words: which result comes from which file, files that are alike as a group, and what was left alone. Used in the closed box and around it. */
import { countNoun } from '@/lib/shell/copyFormat';
import { oneLine } from './fileNames';
import { readingsOf, type Made } from './filesInHand';
import type { ProgramBoxResult } from './programBox';

/** More pictures than this are shown small, forty on a sheet, each with its number. */
export const MANY = 12;
export const ON_A_SHEET = 40;
/** Five sheets, about 10,000 tokens: what is beyond them is named, never silent. More would leave no room beside them for a look at a result. */
export const MOST_SEEN = ON_A_SHEET * 5;

const PHOTO = /\.(?:png|jpe?g|webp|tiff?)$/iu, PHOTOSHOP = /\.ps[db]$/iu;
export const isPicture = (name: string): boolean => PHOTO.test(name) || PHOTOSHOP.test(name);
/** A list, whose beginning a writer is told. Of any other file that is no picture it is told the name alone. */
export const isList = (name: string): boolean => /\.(?:csv|tsv|txt|json|md)$/iu.test(name);
/** The one photo without another picture beside it: a writer is told the things on it, too, with their places and colors. */
export function photoAlone(names: readonly string[]): string | null { const pictures = names.filter(isPicture); return pictures.length === 1 && PHOTO.test(pictures[0]!) ? pictures[0]! : null; }
const last = (name: string): string => name.split('/').at(-1)!, bare = (name: string): string => last(name).replace(/\.[^.]*$/u, '');
const stemOf = (name: string): string => ` ${bare(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/**
 * For each result the given file it comes from: what the app itself saw the program read for it, where it worked file by file; else the
 * one whose name stands in its name as whole words, or the only one there is.
 * A name that is a number alone stands in many others (“page-1”): behind other words it counts only when most of such files are met, and
 * never against the order in which the files were read: “product-2” may be the second of them and not the file “2”.
 * `anyKind`: a PNG may come from a Photoshop file, too; without it only what can be compared is named.
 */
export function sourcesOf(made: readonly Made[], given: readonly string[], { anyKind = false } = {}): (result: string) => string | null {
  const madeNames = made.map(one => (typeof one === 'string' ? one : one.name)), readings = readingsOf(made, given.filter(isPicture));
  const stems = new Map(given.map(name => [name, stemOf(name)])), numbers = given.filter(name => /^ \d+ $/u.test(stems.get(name)!)), isNumber = new Set(numbers);
  let areNumbered: boolean | null = null;
  const mostAreMet = (): boolean => { const words = madeNames.map(stemOf); return numbers.filter(name => words.some(one => one.includes(stems.get(name)!))).length * 2 > numbers.length; };
  const namesIn = (words: string, among: readonly string[]): string[] => among.filter((name) => { const stem = stems.get(name)!; return words.includes(stem) && (!isNumber.has(name) || words.startsWith(stem) || (areNumbered ??= mostAreMet())); });
  const namedIn = (result: string, among: readonly string[]): string | null => {
    const named = namesIn(stemOf(result), among);
    const [longest] = [...named].sort((a, b) => stems.get(b)!.length - stems.get(a)!.length);
    // “mug red” holds “mug”, too; “cat and dog” is made of both, and so of neither alone.
    if (longest === undefined || !named.every(name => stems.get(longest)!.includes(stems.get(name)!))) return null;
    const same = named.filter(name => stems.get(name) === stems.get(longest)), alike = same.filter(name => name.split('.').at(-1)!.toLowerCase() === result.split('.').at(-1)!.toLowerCase());
    return same.length === 1 ? longest : alike.length === 1 ? alike[0]! : null;
  };
  const photoshop = given.filter(name => PHOTOSHOP.test(name)), others = given.filter(name => !PHOTOSHOP.test(name));
  return (result) => {
    const [like, unlike] = PHOTOSHOP.test(result) ? [photoshop, others] : [others, photoshop], reading = readings.get(result);
    if (reading?.sure && (anyKind || like.includes(reading.sure))) {
      const words = namesIn(stemOf(result), given).filter(name => !isNumber.has(name));
      // Its name tells of another file: nobody can say which of the two is right.
      return words.length === 0 || words.includes(reading.sure) ? reading.sure : null;
    }
    if (reading?.likely && (anyKind || like.includes(reading.likely))) {
      const { likely } = reading, words = namesIn(stemOf(result), given);
      if (words.includes(likely) && (!isNumber.has(likely) || stemOf(result).startsWith(stems.get(likely)!)) && !words.some(name => name !== likely && stems.get(name)!.includes(stems.get(likely)!))) return likely;
    }
    const named = namedIn(result, like) ?? (anyKind ? namedIn(result, unlike) : null);
    if (named !== null) return reading?.speaksAgainst(named, isNumber) ? null : named;
    return like.length === 1 ? like[0]! : null;
  };
}
export const sourceOf = (result: string, given: readonly string[]): string | null => sourcesOf([result], given)(result);

/** What each picture is called on a sheet: the number in its own name, which the person knows, too; its place in `files` when names have none or share one. */
export function numbersFor(names: readonly string[]): { readonly of: ReadonlyMap<string, string>; readonly areOwn: boolean } {
  const pictures = names.filter(isPicture), own = pictures.map(name => /(\d{1,5})\D*$/u.exec(bare(name))?.[1] ?? '');
  const areOwn = own.every(Boolean) && new Set(own.map(Number)).size === own.length;
  return { areOwn, of: new Map(pictures.map((name, index) => [name, areOwn ? own[index]! : (names.indexOf(name) + 1).toString()])) };
}

/** Names in one line, each whole; when there are very many, how many more. */
export const namesOf = (names: readonly string[], most = 60): string => `${names.slice(0, most).map(oneLine).join(', ')}${names.length > most ? ` and ${(names.length - most).toString()} more` : ''}`;

export function groupsOf<T>(all: readonly T[], by: (one: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const one of all) { const key = by(one), group = groups.get(key); if (group) group.push(one); else groups.set(key, [one]); }
  return [...groups].sort(([, a], [, b]) => b.length - a.length);
}

type Move = Extract<ProgramBoxResult, { kind: 'move' }>;
/** New names and places in words: many of them by folder, or a few as an example. */
export function movesInWords(moves: readonly Move[]): string[] {
  if (moves.length <= MANY) return moves.map(({ from, name }) => `${oneLine(from)} is called ${name} now.`);
  return groupsOf(moves, ({ from, name }) => (last(from) === last(name) ? name.split('/').slice(0, -1).join('/') : ''))
    .map(([folder, some]) => (folder ? `Now in the folder ${folder} (${some.length.toString()}): ${namesOf(some.map(({ from }) => last(from)), 400)}.`
      : `${countNoun(some.length, 'file')} got a new name, like ${some.slice(0, 8).map(({ from, name }) => `${oneLine(from)} → ${name}`).join('; ')}.`));
}

/** The given files that results came from. */
export function touchedBy(results: readonly ProgramBoxResult[], given: readonly string[]): ReadonlySet<string> {
  const from = sourcesOf(results, given, { anyKind: true });
  return new Set(results.flatMap(one => (one.kind === 'layer' ? [] : [one.kind === 'move' ? one.from : from(one.name) ?? ''])));
}

/**
 * For the person: the files that a program over many made nothing of, unless its own answer names them. Null when it was not
 * about most of them: then nobody waits for the others.
 */
export function leftAlone(given: readonly string[], results: readonly ProgramBoxResult[], say: string): string | null {
  const touched = touchedBy(results, given), kind = (name: string): string => (PHOTOSHOP.test(name) ? 'photoshop' : PHOTO.test(name) ? 'picture' : 'other'), kinds = new Set([...touched].map(kind));
  const about = given.filter(name => kind(name) !== 'other' && kinds.has(kind(name))), left = about.filter(name => !touched.has(name));
  if (about.length <= MANY || left.length === 0 || left.length * 2 >= about.length || left.every(name => say.includes(bare(name)))) return null;
  return `Nothing was done with ${left.length === 1 ? 'this file' : `these ${countNoun(left.length, 'file')}`}: ${namesOf(left, 200)}.`;
}
