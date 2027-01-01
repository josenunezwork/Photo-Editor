/** The list of `cards`: its rows, what each card is called, and which photo of the run a row means. It reads files and starts nothing. */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { nameKey } from '@/lib/automation/programBox/fileNames';
import { parseListTable, tooManyCells } from '@/lib/library/products-lazy/listTable';

import type { PhotoRow } from './askHands';
import { Sentence } from './askWords';

export type Row = Readonly<Record<string, string>>;
export interface CardList { readonly columns: readonly string[]; readonly rows: readonly Row[]; /** What the files of each row are called, one for each and no two alike. */ readonly names: readonly string[]; /** Rows with more cells than the first line, by their number, and why no card is made of them. */ readonly unread: ReadonlyMap<number, string> }

const PICTURE = /\.(?:png|jpe?g|webp|tiff?)$/iu, CALLED = /\b(?:sku|code|id|nr|no|number|article|artikel|item|file|name|title|product)\b/iu;
/** What a cell may bring into the name of a file. */
const inName = (text: string): string => text.replaceAll(/[/\\:*?"<>|\p{Cc}]+/gu, '-').replaceAll(/\s+/gu, ' ').replace(/^[.\s-]+|[.\s]+$/gu, '').slice(0, 80);

/** Named by the first column that has another word in each row and is called like a number or a name; without one by the photo, and else by the number of the row. */
function namesOf(columns: readonly string[], rows: readonly Row[]): string[] {
  const cells = (column: string): string[] => rows.map((row) => row[column]!), is = (column: string): boolean => cells(column).every(Boolean) && new Set(cells(column).map((cell) => nameKey(inName(cell.replace(PICTURE, ''))))).size === rows.length;
  const by = columns.find((column) => CALLED.test(column) && !cells(column).some((cell) => PICTURE.test(cell)) && is(column)) ?? columns.find((column) => cells(column).every((cell) => PICTURE.test(cell)) && is(column)), digits = Math.max(2, rows.length.toString().length);
  return rows.map((row, n) => (by === undefined ? '' : inName(basename(row[by]!).replace(PICTURE, ''))) || (n + 1).toString().padStart(digits, '0'));
}

export function readCardList(path: string): CardList {
  if (!existsSync(path)) throw new Sentence(`There is nothing at ${path}. Look at the path after --list.`);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path)); } catch { throw new Sentence(`${path} cannot be read as a list. Save it as CSV, in UTF-8, with the names of its columns in the first line.`); }
  const table = parseListTable(text), { across, cut, longer, rows: [heads = [], ...lines] } = table, columns = heads.slice(0, across).map((head, at) => head.trim() || `column ${(at + 1).toString()}`), twice = columns.find((head, at) => columns.indexOf(head) !== at);
  if (!lines.length) throw new Sentence(`${path} has no rows under its first line. The first line names the columns, and each line below it is a card.`);
  if (twice) throw new Sentence(`Two columns of ${path} are called “${twice}”. Give each a name of its own.`);
  if (cut) throw new Sentence(`${path} is too long to be read whole. Put fewer rows into a list.`);
  const rows = lines.map((line): Row => Object.fromEntries(columns.map((column, at) => [column, (line[at] ?? '').trim()])));
  return { columns, rows, names: namesOf(columns, rows), unread: new Map(longer.map((row) => [row - 1, `In the list ${tooManyCells(table, row)}.`])) };
}

export type Found = { readonly file: string } | { readonly why: string };
const bare = (name: string): string => nameKey(basename(name).replace(PICTURE, ''));
/** The picture that the run made of the photo in this cell, where code found nothing against it or a person accepted it; else why there is none. */
export function pictureFor(cell: string, photos: readonly PhotoRow[], from: string): Found {
  if (!cell) return { why: 'The list names no photo for it.' };
  const exact = photos.filter(({ files, name }) => [name, ...files].some((one) => nameKey(one) === nameKey(cell))), all = exact.length ? exact : photos.filter(({ name }) => bare(name) === bare(cell)), [one] = all;
  if (!one) return { why: `${cell} is not in this run.` };
  if (all.length > 1) return { why: `${cell} can be ${all.map(({ name }) => name).join(' or ')}: write the whole name.` };
  const file = one.files.find((name) => PICTURE.test(name)), why = one.why || 'nothing was made of it';
  if (one.state === 'check') return { why: `${one.name} is to look at, and nobody has accepted it: ${why}` };
  if (one.state === 'left') return { why: one.was ? `A person said no to ${one.name}: ${why}` : `${one.name} was left: ${why}` };
  if (!one.files.length) return { why: `Nothing was made of ${one.name} itself: ${why}` };
  if (file === undefined || !existsSync(join(from, file))) return { why: `What the run made of ${one.name} is not there any more.` };
  return { file };
}
