/** Folders of more files than anyone reads one by one: every picture small and numbered, files that are alike told as a group, and the odd ones by name. */
import type { ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';

import { parseListTable } from '@/lib/library/products-lazy/productListTable';

import { resize, type Picture } from '../../src/codeBox/kit/pictures';
import { numbered } from '../../src/codeBox/kit/things';

/** More pictures than this are shown small, forty on a sheet, each with its number. */
export const MANY = 12;
const ON_A_SHEET = 40, SMALL = 192;
/** Ten sheets, about 20,000 tokens: what is beyond them is said, never silent. */
export const MOST_SEEN = ON_A_SHEET * 10;

export interface Numbered { readonly number: number | string; readonly picture: Picture }

/** Small enough to keep by the hundred. */
export const smallOf = (picture: Picture): Picture => resize(picture, { width: Math.min(SMALL, picture.width), height: Math.min(SMALL, picture.height) });

export function numberedSheets(all: readonly Numbered[], sheetOf: (pictures: readonly Picture[], edge: number, most: number) => Picture): Picture[] {
  const cells = all.map(({ number, picture }) => {
    // A thin picture has no room for its number: it stands on a white cell.
    const cell: Picture = { width: SMALL, height: SMALL, left: 0, top: 0, data: new Uint8ClampedArray(SMALL * SMALL * 4).fill(255) };
    for (let y = 0; y < picture.height; y += 1) for (let x = 0; x < picture.width; x += 1) {
      const from = (y * picture.width + x) * 4, a = picture.data[from + 3]! / 255;
      for (let channel = 0; channel < 3; channel += 1) cell.data[(y * SMALL + x) * 4 + channel] = picture.data[from + channel]! * a + 255 * (1 - a);
    }
    return numbered(cell, [{ left: 0, right: 0, top: 0, number }], 1, 3);
  });
  return Array.from({ length: Math.ceil(cells.length / ON_A_SHEET) }, (_, sheet) => sheetOf(cells.slice(sheet * ON_A_SHEET, (sheet + 1) * ON_A_SHEET), SMALL, 5));
}

/** What each picture is called on a sheet: the number in its own name, which the person knows, too; its place in `files` when names have none or share one. */
export function numbersFor(names: readonly string[], isPicture: (name: string) => boolean): { readonly of: ReadonlyMap<string, string>; readonly areOwn: boolean } {
  const pictures = names.filter(isPicture), own = pictures.map((name) => /(\d{1,5})\D*$/u.exec(name.split('/').at(-1)!.replace(/\.[^.]*$/u, ''))?.[1] ?? '');
  const areOwn = own.every(Boolean) && new Set(own.map(Number)).size === own.length;
  return { areOwn, of: new Map(pictures.map((name, index) => [name, areOwn ? own[index]! : (names.indexOf(name) + 1).toString()])) };
}

/** Names in one line, each whole; when there are very many, how many more. */
export const namesOf = (names: readonly string[], most = 60): string => `${names.slice(0, most).join(', ')}${names.length > most ? ` and ${(names.length - most).toString()} more` : ''}`;

export function groupsOf<T>(all: readonly T[], by: (one: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const one of all) { const key = by(one), group = groups.get(key); if (group) group.push(one); else groups.set(key, [one]); }
  return [...groups].sort(([, a], [, b]) => b.length - a.length);
}

/** Which to show of too many: from the darkest to the lightest in even steps, so that both ends, where the odd ones are, are among them. */
export function spread<T extends { readonly picture: Picture }>(all: readonly T[], most: number): T[] {
  if (all.length <= most) return [...all];
  const light = ({ picture: { data } }: T): number => { let sum = 0; for (let at = 0; at < data.length; at += 4) sum += (data[at]! + data[at + 1]! + data[at + 2]!) * data[at + 3]! / 255 + 3 * (255 - data[at + 3]!); return sum / data.length; };
  const order = all.map((one) => ({ one, by: light(one) })).sort((a, b) => a.by - b.by), chosen = new Set(Array.from({ length: most }, (_, index) => order[Math.round(index * (order.length - 1) / (most - 1))]!.one));
  return all.filter((one) => chosen.has(one));
}

/** New names and places in words: many of them by folder, or a few as an example. */
export function movesInWords(moves: readonly Extract<ProgramBoxResult, { kind: 'move' }>[]): string[] {
  if (moves.length <= MANY) return moves.map(({ from, name }) => `${from} is called ${name} now.`);
  const last = (name: string): string => name.split('/').at(-1)!;
  return groupsOf(moves, ({ from, name }) => (last(from) === last(name) ? name.split('/').slice(0, -1).join('/') : ''))
    .map(([folder, some]) => (folder ? `Now in the folder ${folder} (${some.length.toString()}): ${namesOf(some.map(({ from }) => last(from)), 400)}.`
      : `${some.length.toString()} files have a new name, like ${some.slice(0, 8).map(({ from, name }) => `${from} → ${name}`).join('; ')}.`));
}

/** The given files that a program over many made nothing of. Null when it was not about most of them: then nobody waits for the others. */
export function leftAlone(given: readonly string[], touched: ReadonlySet<string>): string[] | null {
  const kind = (name: string): string => (/\.ps[db]$/iu.test(name) ? 'photoshop' : /\.(?:png|jpe?g|webp|tiff?)$/iu.test(name) ? 'picture' : 'other'), about = given.filter((name) => kind(name) !== 'other' && [...touched].some((one) => kind(one) === kind(name)));
  const left = about.filter((name) => !touched.has(name));
  return about.length > MANY && left.length > 0 && left.length * 2 < about.length ? left : null;
}

/** The odd ones of a list too long to be shown whole: cells that are empty or written unlike the others, and codes that stand there more than once. Null for a text that is no table. */
export function oddInTable(text: string): string | null {
  const [heads, ...rows] = parseListTable(text).rows;
  if (!heads || heads.length < 2 || rows.length < MANY) return null;
  const shape = (cell: string): string => (/^[\d.,]+$/u.test(cell.trim()) ? '9' : cell.trim()).replace(/\d+/gu, '9').replace(/\p{Lu}/gu, 'A').replace(/\p{Ll}/gu, 'a'), lines: string[] = [];
  heads.forEach((head, column) => {
    const cells = rows.map((row) => row[column] ?? '').filter((cell, _, all) => cell.trim() || all.some((one) => one.trim())), filled = cells.filter((cell) => cell.trim());
    // A column that is mostly empty holds remarks.
    if (filled.length * 2 < rows.length) { if (filled.length) lines.push(`${head}: filled in ${filled.length.toString()} rows only, like “${filled[0]!}”`); return; }
    const shapes = groupsOf(filled, shape), usual = shapes[0]![1].length * 10 >= filled.length * 7 ? shapes[0]![1][0]! : null, odd = usual === null ? [] : shapes.slice(1).flatMap(([, some]) => some), twice = groupsOf(filled, (cell) => cell.trim().toLowerCase()).filter(([, some]) => some.length > 1);
    const said = [
      cells.length > filled.length ? `empty in ${(cells.length - filled.length).toString()} rows` : '',
      odd.length ? `${odd.length.toString()} not written like “${usual!}”: ${namesOf([...new Set(odd)].map((cell) => `“${cell}”`), 16)}` : '',
      // Only where nearly every cell is one of a kind does a second one mean something.
      twice.length && twice.length * 10 < filled.length && new Set(filled).size * 10 > filled.length * 8 ? `more than once: ${namesOf(twice.map(([, some]) => `“${some[0]!}”`), 16)}` : '',
    ].filter(Boolean);
    if (said.length) lines.push(`${head}: ${said.join('; ')}`);
  });
  return lines.length ? `Looked through by program, all ${rows.length.toString()} rows under the heads:\n${lines.join('\n')}\nWhere such a row leaves something open, do not let the program choose by chance: treat it on purpose, and say so.` : null;
}
