/** Folders of more files than anyone reads one by one: every picture small and numbered, files that are alike told as a group, and the odd ones by name. */
import type { ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';

import { resize, type Picture } from '../../src/codeBox/kit/pictures';
import { numbered } from '../../src/codeBox/kit/things';

/** More pictures than this are shown small, forty on a sheet, each with its number. */
export const MANY = 12;
const ON_A_SHEET = 40, SMALL = 192;
/** Ten sheets, about 20,000 tokens: what is beyond them is said, never silent. */
export const MOST_SEEN = ON_A_SHEET * 10;

export interface Numbered { readonly number: number; readonly picture: Picture }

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
