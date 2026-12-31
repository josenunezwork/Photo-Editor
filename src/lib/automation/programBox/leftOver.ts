/** What goes wrong between photos and the list beside them. Photos named by a list: rows no photo got, beside photos that got no name, are often the same ones. */
import { countNoun } from '@/lib/shell/copyFormat';

import { oneLine } from './fileNames';
import { isList, isPicture, namesOf } from './manyNames';
import type { ProgramBoxAnswer, ProgramBoxResult } from './programBox';

const plain = (words: string): string => ` ${words.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()} `;

/** What the program called a file, and the given one it is. */
export interface Named { readonly name: string; readonly from: string | null }
/** A name that a file had before says nothing of the list. Null unless the names stand in one column of the list and both sides have something left, and when the answer (`say`) names all of both itself. */
export function leftOverIn(list: { readonly name: string; readonly text: string }, names: readonly Named[], untouched: readonly string[], say = ''): string | null {
  const photos = untouched.filter(isPicture), lines = list.text.split(/\r?\n/u).filter((line) => line.trim()), by = ['\t', ';', ','].find((mark) => lines[0]?.includes(mark));
  if (!by || photos.length === 0 || names.length === 0) return null;
  const rows = lines.slice(1).map((line) => line.split(by).map(plain)), bare = (name: string): string => plain(name.replace(/\.[^./]+$/u, '')), called = names.map(({ from, name }) => ({ now: bare(name), was: bare(from ?? '') }));
  const isGiven = (cell: string): boolean => /[\p{L}\p{N}]{2}/u.test(cell) && called.some(({ now, was }) => now.includes(cell) && !was.includes(cell));
  const most = Math.max(...rows.map((row) => row.length), 0), hits = Array.from({ length: most }, (_, at) => rows.filter((row) => isGiven(row[at] ?? '')).length), best = hits.indexOf(Math.max(...hits));
  if (best < 0 || hits[best]! * 2 < names.length) return null;
  const left = rows.flatMap((row, at) => (isGiven(row[best] ?? '') ? [] : [oneLine(lines[at + 1]!).slice(0, 60)]));
  const told = plain(say), isTold = (row: string): boolean => row.split(by).map(plain).some((cell) => /\p{L}{3}/u.test(cell) && told.includes(cell));
  if (left.every(isTold) && photos.every((name) => say.includes(name.split('/').at(-1)!))) return null;
  return left.length === 0 ? null : `${countNoun(photos.length, 'photo')} got no name from ${oneLine(list.name)} (${namesOf(photos, 12)}), and ${countNoun(left.length, 'row')} of it went to no photo (${left.slice(0, 12).join(' | ')}${left.length > 12 ? ` and ${(left.length - 12).toString()} more` : ''}). Does one belong to the other? The list may write a number or a thing in another way, and what is left on both sides often fits.`;
}

const namesIn = (text: string): string[] => text.split(/\s*(?:[,;\n]|\band\b)\s*/u).map((one) => one.replace(/^[\s“"']+|[\s”"'.]+$/gu, '')).filter(Boolean);
/** In a row with a photo, “a.jpg, list.csv”; “by list.csv” is only where it was looked up. */
function standsAmong(list: string, say: string, given: readonly string[]): boolean {
  const told = namesIn(say);
  return told.some((one, at) => one === list && [told[at - 1], told[at + 1]].some((beside) => beside !== undefined && given.some((name) => isPicture(name) && (beside.endsWith(name) || beside.startsWith(name)))));
}

/** `files` holds the lists, too, and a program that takes all of them for photos renames the list, or names it among the photos. */
export function listsAsPhotos(given: readonly string[], answer: ProgramBoxAnswer | null, results: readonly ProgramBoxResult[]): string[] {
  const lists = given.filter(isList), moved = results.flatMap((one) => (one.kind === 'move' ? [one.from] : [])), bare = answer?.value, told = Array.isArray(bare) ? bare.filter((one): one is string => typeof one === 'string') : typeof bare === 'string' ? namesIn(bare) : [];
  const among = (names: readonly string[]): string[] => (names.some((name) => isPicture(name)) ? lists.filter((name) => names.includes(name)) : []), sorted = among(moved), named = [...new Set([...among(told), ...lists.filter((name) => standsAmong(name, answer?.say ?? '', given))])];
  return [
    ...(sorted.length ? [`${namesOf(sorted)} got a new name or place together with the photos, and is no photo. Unless they asked for that, take \`files.photos\` in place of \`files\`.`] : []),
    ...(named.length ? [`${namesOf(named)} stands in the answer among the photos, and is none. Unless they asked for it, take \`files.photos\` in place of \`files\`, for \`say\`, too.`] : []),
  ];
}
