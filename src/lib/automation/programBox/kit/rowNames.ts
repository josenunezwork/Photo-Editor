/**
 * The names of the files that one row of a list gets in `layers(file).each(…)`: `.save('cards/{sku}.psd', 'cards/{sku}.jpg')` takes a column in
 * braces and `{number}` for the number of the row, or a function of the row gives the whole name. All files of a row share their folder and their
 * name and differ in their ending, as those of `variants` do.
 */
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';
import { countNoun } from '@/lib/shell/copyFormat';

import type { ListRow } from './filledPattern';
import { quoted } from './folder';

export type RowName = string | ((row: ListRow, number: number) => string);
export interface RowNames {
  /** Without a stroke at its end; empty for none. */
  readonly folder: string;
  /** 'psd' for the layered file, whatever its own ending; 'jpg', 'png', 'webp', 'tif'. */
  readonly endings: readonly string[];
  /** The name of this row's files, without folder and ending. */
  stem(row: ListRow, number: number): string;
}

const LIKE = ".save('{sku}.psd', '{sku}.jpg')", ENDINGS: Readonly<Record<string, string>> = { psd: 'psd', psb: 'psd', jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', tif: 'tif', tiff: 'tif' };
/** What a cell may bring into the name of a file. */
const inName = (text: string): string => text.replaceAll(/[/\\:*?"<>|\p{Cc}]+/gu, '-').replaceAll(/\s+/gu, ' ').replace(/^[.\s-]+|[.\s]+$/gu, '').slice(0, 100);
function parted(name: string): { readonly folder: string; readonly stem: string; readonly ending: string } {
  const slash = name.lastIndexOf('/'), dot = name.lastIndexOf('.'), ending = dot > slash ? ENDINGS[name.slice(dot + 1).toLowerCase()] : undefined;
  if (ending === undefined || dot === slash + 1) throw new Error(`“${name}” is no name for the files of each: it ends in .psd, .jpg, .png, .webp or .tif, like ${LIKE}.`);
  return { folder: name.slice(0, Math.max(0, slash)), stem: name.slice(slash + 1, dot), ending };
}

/** `file`: the layered file; without a name its rows are pictures in a folder that is called as it is. `unique`: the column that names them then (`nameColumn`); without one they are numbered. */
export function rowNames(names: readonly RowName[], file: string, columns: readonly string[], rows: readonly ListRow[], unique: string | null = null): RowNames {
  const digits = Math.max(2, rows.length.toString().length), numbered = (number: number): string => number.toString().padStart(digits, '0');
  if (!names.length) return { folder: file.replace(/^.*\//u, '').replace(/\.[^.]+$/u, ''), endings: ['jpg'], stem: (row, number) => inName(unique === null ? '' : row[unique] ?? '') || numbered(number) };
  const made = names.filter((name) => typeof name === 'function'), first = rows[0] ?? {};
  if (made.length && made.length < names.length) throw new Error(`The names of each are all written out or all made by a function of the row: ${LIKE}, or .save((row) => row.sku + '.jpg').`);
  const parts = names.map((name) => parted(typeof name === 'function' ? String(name(first, 1)) : name)), [{ folder, stem }] = parts as [typeof parts[number]];
  if (parts.some((one) => one.folder !== folder || one.stem !== stem)) throw new Error(`The files of one row share their folder and their name and differ in their ending: ${LIKE}, and not ${quoted(parts.map((one) => `${one.folder ? `${one.folder}/` : ''}${one.stem}`))}.`);
  const endings = [...new Set(parts.map(({ ending }) => ending))];
  if (made.length) return { folder, endings, stem: (row, number) => inName(parted(String((made[0] as (row: ListRow, number: number) => string)(row, number))).stem) || numbered(number) };
  const holes = [...stem.matchAll(/\{([^{}]+)\}/gu)].map(([, column]) => column!), like = (text: string): string => text.trim().toLowerCase(), columnFor = (hole: string): string | undefined => columns.find((one) => one === hole) ?? columns.find((one) => like(one) === like(hole));
  const missing = holes.find((hole) => hole !== 'number' && columnFor(hole) === undefined);
  if (missing !== undefined) throw new Error(`The list has no column “${missing}” for the name of a file. It has: ${quoted(columns)}; {number} counts the rows.`);
  if (!holes.length && rows.length > 1) throw new Error(`each saves a file for every row, so their names take a column in braces, or {number}: ${LIKE}.`);
  return { folder, endings, stem: (row, number) => inName(stem.replaceAll(/\{([^{}]+)\}/gu, (_, hole: string) => (hole === 'number' ? numbered(number) : row[columnFor(hole)!] ?? ''))) || numbered(number) };
}

/** One file too many and the host takes nothing of the program, so it is said before the first is made. */
export function checkCount(rows: number, sizes: number, kinds: number, others = 0): void {
  const each = sizes * kinds, most = PROGRAM_BOX_LIMITS.results - others;
  if (rows * each > most) throw new Error(`Nothing was made: ${countNoun(rows, 'row')}${sizes > 1 ? ` in ${sizes.toString()} sizes` : ''}${kinds > 1 ? ` as ${kinds.toString()} files each` : ''} would be ${(rows * each).toString()} files, and one program gives back ${PROGRAM_BOX_LIMITS.results.toString()} at most. Make ${Math.floor(most / each).toString()} rows at a time.`);
}
