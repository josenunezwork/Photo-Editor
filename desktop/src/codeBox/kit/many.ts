/** Many pictures at once: small, forty on a sheet, each with its number; and the odd ones of a list too long to be shown. */
import { parseListTable } from '@/lib/library/products-lazy/listTable';

import { groupsOf, MANY, namesOf, ON_A_SHEET } from '../../../../src/lib/automation/program/manyNames';
import { fill, resize, type Picture } from './pictures';
import { numbered } from './things';

const SMALL = 192;
export interface Numbered { readonly number: number | string; readonly picture: Picture }

/** Small enough to keep by the hundred. */
export const smallOf = (picture: Picture): Picture => resize(picture, { width: Math.min(SMALL, picture.width), height: Math.min(SMALL, picture.height) });

export function numberedSheets(all: readonly Numbered[], sheetOf: (pictures: readonly Picture[], edge: number, most: number) => Picture): Picture[] {
  const cells = all.map(({ number, picture }) => {
    // A thin picture has no room for its number: it stands on a white cell.
    const cell = fill(SMALL, SMALL, '#ffffff');
    for (let y = 0; y < picture.height; y += 1) for (let x = 0; x < picture.width; x += 1) {
      const from = (y * picture.width + x) * 4, a = picture.data[from + 3]! / 255;
      for (let channel = 0; channel < 3; channel += 1) cell.data[(y * SMALL + x) * 4 + channel] = picture.data[from + channel]! * a + 255 * (1 - a);
    }
    return numbered(cell, [{ left: 0, right: 0, top: 0, number }], 1, 3);
  });
  return Array.from({ length: Math.ceil(cells.length / ON_A_SHEET) }, (_, sheet) => sheetOf(cells.slice(sheet * ON_A_SHEET, (sheet + 1) * ON_A_SHEET), SMALL, 5));
}

/** Which to show of too many: from the darkest to the lightest in even steps, so that both ends, where the odd ones are, are among them. */
export function spread<T extends { readonly picture: Picture }>(all: readonly T[], most: number): T[] {
  if (all.length <= most) return [...all];
  const light = ({ picture: { data } }: T): number => { let sum = 0; for (let at = 0; at < data.length; at += 4) sum += (data[at]! + data[at + 1]! + data[at + 2]!) * data[at + 3]! / 255 + 3 * (255 - data[at + 3]!); return sum / data.length; };
  const order = all.map((one) => ({ one, by: light(one) })).sort((a, b) => a.by - b.by), chosen = new Set(Array.from({ length: most }, (_, index) => order[Math.round(index * (order.length - 1) / (most - 1))]!.one));
  return all.filter((one) => chosen.has(one));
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
