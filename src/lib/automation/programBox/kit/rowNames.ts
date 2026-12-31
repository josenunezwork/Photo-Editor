/**
 * The names of the files that one row of a list gets in `layers(file).each(…)`: `.save('cards/{sku}.psd', 'cards/{sku}.jpg')` takes a column in
 * braces, in the folder too, and `{number}` for the number of the row, or a function of the row gives the whole name. All files of a row share
 * their folder and their name and differ in their ending, as those of `variants` do.
 */
import { nameKey, oneLine } from '@/lib/automation/programBox/fileNames';
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';
import { countNoun } from '@/lib/shell/copyFormat';

import type { ListRow } from './filledPattern';
import { quoted } from './folder';
import { noSlip } from './slips';

export type RowName = string | ((row: ListRow, number: number) => string);
export interface RowPlace { readonly folder: string; readonly stem: string }
export interface RowNames {
  /** 'psd' for the layered file, whatever its own ending; 'jpg', 'png', 'webp', 'tif'. */
  readonly endings: readonly string[];
  /** Where this row's files go and what they are called: `folder` ends with a stroke or is empty, `stem` is without folder and ending. */
  place(row: ListRow, number: number): RowPlace;
}

const LIKE = ".save('{sku}.psd', '{sku}.jpg')", ENDINGS: Readonly<Record<string, string>> = { psd: 'psd', psb: 'psd', jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', tif: 'tif', tiff: 'tif' };
/** What a cell may bring into the name of a file. */
const inName = (text: string): string => text.replaceAll(/[/\\:*?"<>|\p{Cc}]+/gu, '-').replaceAll(/\s+/gu, ' ').replace(/^[.\s-]+|[.\s]+$/gu, '').slice(0, 100);
function parted(name: string): { readonly folder: string; readonly stem: string; readonly ending: string } {
  const slash = name.lastIndexOf('/'), dot = name.lastIndexOf('.'), ending = dot > slash ? ENDINGS[name.slice(dot + 1).toLowerCase()] : undefined;
  if (ending === undefined || dot === slash + 1) throw new Error(`“${name}” is no name for the files of each: it ends in .psd, .jpg, .png, .webp or .tif, like ${LIKE}.`);
  return { folder: name.slice(0, Math.max(0, slash)), stem: name.slice(slash + 1, dot), ending };
}

/** Why a program's function of a row stopped; most often it reads a cell that this row does not have. */
export const rowFault = (row: ListRow, error: unknown): unknown => (error instanceof TypeError ? new Error(`the function of the row stops at something that is not there (${error.message}). This row has: ${quoted(Object.keys(row))}`) : error);
/** The names of one row, taken apart; what they share is one place. */
function together(names: readonly string[]): { readonly folder: string; readonly stem: string; readonly endings: readonly string[] } {
  const parts = names.map(parted), [{ folder, stem }] = parts as [typeof parts[number]];
  if (parts.some((one) => one.folder !== folder || one.stem !== stem)) throw new Error(`The files of one row share their folder and their name and differ in their ending: ${LIKE}, and not ${quoted(parts.map((one) => `${one.folder ? `${one.folder}/` : ''}${one.stem}`))}.`);
  return { folder, stem, endings: [...new Set(parts.map(({ ending }) => ending))] };
}

/**
 * `file`: the layered file; without a name its rows are pictures in a folder that is called as it is. `unique`: the column that names them then (`nameColumn`);
 * without one they are numbered. `ownNumber`: under front 4 `{number}` is the list's own column of that name, where it has one.
 */
export function rowNames(names: readonly RowName[], file: string, columns: readonly string[], rows: readonly ListRow[], unique: string | null = null, ownNumber = false): RowNames {
  const digits = Math.max(2, rows.length.toString().length), numbered = (number: number): string => number.toString().padStart(digits, '0'), placed = (folder: string, stem: string, number: number): RowPlace => ({ folder: folder ? `${folder}/` : '', stem: stem || numbered(number) });
  if (!names.length) return { endings: ['jpg'], place: (row, number) => placed(file.replace(/^.*\//u, '').replace(/\.[^.]+$/u, ''), inName(unique === null ? '' : row[unique] ?? ''), number) };
  const functions = names.filter((name) => typeof name === 'function');
  if (functions.length && functions.length < names.length) throw new Error(`The names of each are all written out or all made by a function of the row: ${LIKE}, or .save((row) => row.sku + '.jpg').`);
  if (functions.length) {
    const madeFor = (row: ListRow, number: number): ReturnType<typeof together> => together(functions.map((name) => { let own: string; try { own = String(name(row, number)); } catch (error) { throw rowFault(row, error); } noSlip(own, Object.values(row).join('\n'), 'the name of a file'); return own; }));
    let endings: readonly string[] | null = null, why: unknown = null;
    // A row whose name cannot be made is left out like any other: which files there are, the next one says.
    for (const [n, row] of rows.entries()) try { ({ endings } = madeFor(row, n + 1)); break; } catch (error) { why ??= error; }
    if (!endings) throw why;
    const kinds = endings.join(' and .');
    return { endings, place: (row, number) => { const own = madeFor(row, number); if (own.endings.join(' and .') !== kinds) throw new Error(`its name ends in .${own.endings.join(' and .')}, and those of the other rows in .${kinds}: every row gets the same kinds of files`); return placed(own.folder, inName(own.stem), number); } };
  }
  const { endings, folder, stem } = together(names.map(String)), like = (text: string): string => text.trim().toLowerCase(), HOLE = /\{([^{}]+)\}/gu, holes = [...`${folder}/${stem}`.matchAll(HOLE)].map(([, column]) => column!), columnFor = (hole: string): string | undefined => columns.find((one) => one === hole) ?? columns.find((one) => like(one) === like(hole)), isCount = (hole: string): boolean => hole === 'number' && !(ownNumber && columnFor(hole) !== undefined);
  const missing = holes.find((hole) => !isCount(hole) && columnFor(hole) === undefined);
  if (missing !== undefined) throw new Error(`The list has no column “${missing}” for the name of a file. It has: ${quoted(columns)}; {number} counts the rows.`);
  if (!holes.length && rows.length > 1) throw new Error(`each saves a file for every row, so their names take a column in braces, or {number}: ${LIKE}.`);
  const filled = (text: string, row: ListRow, number: number): string => inName(text.replaceAll(HOLE, (_, hole: string) => (isCount(hole) ? numbered(number) : row[columnFor(hole)!] ?? '')));
  // What is written out stays as it is; a cell makes no folder of its own, and an empty one leaves its folder out.
  return { endings, place: (row, number) => placed(folder.split('/').flatMap((part) => (part.includes('{') ? filled(part, row, number) || [] : part)).join('/'), filled(stem, row, number), number) };
}

/** Two rows with one name: the second would take a name that nobody wrote. Said before the first file is made, with both rows. */
export function checkApart(naming: RowNames, rows: readonly ListRow[]): void {
  const known = new Map<string, number>(), told = (n: number): string => { const cells = Object.values(rows[n]!).map((cell) => String(cell).trim()).filter(Boolean).slice(0, 3); return `row ${(n + 1).toString()}${cells.length ? ` (${oneLine(cells.join(', ')).slice(0, 80)})` : ''}`; };
  for (const [n, row] of rows.entries()) {
    let place: RowPlace;
    // A row whose name cannot be made is left out and named when its turn comes.
    try { place = naming.place(row, n + 1); } catch { continue; }
    const name = `${place.folder}${place.stem}`, other = known.get(nameKey(name));
    if (other !== undefined) throw new Error(`Nothing was made: ${told(other)} and ${told(n)} would both be “${name}”. Put a column that differs into the name, too, or the count of the rows: .save((row, n) => \`\${row.name}-\${n}.jpg\`).`);
    known.set(nameKey(name), n);
  }
}

/** One file too many and the host takes nothing of the program, so it is said before the first is made. */
export function checkCount(rows: number, sizes: number, kinds: number, others = 0): void {
  const each = sizes * kinds, most = PROGRAM_BOX_LIMITS.results - others;
  if (rows * each > most) throw new Error(`Nothing was made: ${countNoun(rows, 'row')}${sizes > 1 ? ` in ${sizes.toString()} sizes` : ''}${kinds > 1 ? ` as ${kinds.toString()} files each` : ''} would be ${(rows * each).toString()} files, and one program gives back ${PROGRAM_BOX_LIMITS.results.toString()} at most. Make ${Math.floor(most / each).toString()} rows at a time.`);
}
