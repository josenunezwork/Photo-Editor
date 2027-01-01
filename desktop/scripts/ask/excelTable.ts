/** The first sheet of an Excel file (.xlsx) as a plain table of what the person sees in it: the values, never the formulas, and nothing that is hidden. */
import { unzipSync } from 'fflate';

import { countNoun } from '@/lib/shell/copyFormat';

import { formatByNumber, numberSeen, textSeen } from './excelNumber';

/** Why a file cannot be read, in a sentence for the person. */
export class UnreadTable extends Error {}
export interface ExcelTable {
  readonly sheet: string;
  readonly rows: readonly (readonly string[])[];
  /** What of the file is not in the table, for the person. */
  readonly without: readonly string[];
}

const MOST_FILE = 50_000_000, MOST_PART = 100_000_000, MOST_CELLS = 500_000, MOST_COLUMNS = 16_384, NOT_WHOLE = 'It cannot be read: the file is damaged, or it is no Excel file.';
interface Tag { readonly name: string; readonly of: Readonly<Record<string, string>>; readonly end: boolean; /** Nothing stands in it. */ readonly isEmpty: boolean }

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const letterOf = (code: number): string => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '');
const said = (text: string): string => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{2,4}));/giu, (all: string, hex?: string, number?: string, name?: string) => (hex ? letterOf(parseInt(hex, 16)) : number ? letterOf(Number(number)) : NAMED[name!] ?? all));
/** Excel's own way to write a sign that XML cannot hold. */
const plain = (text: string): string => text.replace(/_x([0-9a-f]{4})_/giu, (_, code: string) => letterOf(parseInt(code, 16))).replace(/\r\n?/gu, '\n');

/** Walks through the tags of a part. Names go without the short word of their namespace. */
function walk(xml: string, onTag: (tag: Tag) => void, onText: (text: string) => void = () => undefined): void {
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) throw new UnreadTable(NOT_WHOLE);
  for (const [all, note, held, isEnd, name, given, isEmpty] of xml.matchAll(/<!--([\s\S]*?)-->|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>|<\?[^>]*>|[^<]+/gu)) {
    if (note !== undefined) continue;
    if (held !== undefined) onText(held);
    else if (name === undefined) { if (!all.startsWith('<')) onText(said(all)); }
    else {
      const of: Record<string, string> = {};
      for (const [, key, one, other] of given!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)) of[key!.replace(/^(?!r:).*:/u, '')] = said(one ?? other ?? '');
      onTag({ name: name.replace(/^.*:/u, ''), of, end: isEnd === '/', isEmpty: isEmpty === '/' });
    }
  }
}
const isOn = (value: string | undefined): boolean => value === '1' || value === 'true';

function partsIn(bytes: Uint8Array): (path: string) => string | null {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new UnreadTable('It is locked with a password, or it is of the old kind (.xls). Save it in Excel as .xlsx without a password, or as CSV.');
  if (bytes.length > MOST_FILE) throw new UnreadTable('It is larger than 50 MB. Put the list alone into a file of its own.');
  let isTooLarge = false, files: Readonly<Record<string, Uint8Array>>;
  try {
    // The unpacked size that the file names is made room for, and no more than that is unpacked.
    files = unzipSync(bytes, { filter: ({ name, originalSize }) => { if (!/\.(?:xml|rels)$/iu.test(name)) return false; if (originalSize > MOST_PART) isTooLarge = true; return originalSize <= MOST_PART; } });
  } catch { throw new UnreadTable(NOT_WHOLE); }
  if (isTooLarge) throw new UnreadTable('Its table is too large to be read here. Put the rows that are needed into a file of their own.');
  const byName = new Map(Object.entries(files).map(([name, file]) => [name.toLowerCase(), file]));
  return (path) => { const file = byName.get(path.replace(/^\//u, '').toLowerCase()); return file ? new TextDecoder().decode(file) : null; };
}

function wordsIn(xml: string): readonly string[] {
  const all: string[] = [];
  let text = '', isText = false, isSound = false;
  walk(xml, ({ end, isEmpty, name }) => {
    if (name === 'si') { if (end || isEmpty) all.push(plain(text)); text = ''; }
    // How a Japanese name is said, which stands small above it.
    else if (name === 'rPh') isSound = !end && !isEmpty;
    else if (name === 't') isText = !end && !isEmpty;
  }, (one) => { if (isText && !isSound) text += one; });
  return all;
}
function formatsIn(xml: string): readonly string[] {
  const own = new Map<number, string>(), all: string[] = [];
  let isCells = false;
  walk(xml, ({ end, name, of }) => {
    if (name === 'cellXfs') isCells = !end;
    else if (end) return;
    else if (name === 'numFmt') own.set(Number(of.numFmtId), of.formatCode ?? 'General');
    else if (name === 'xf' && isCells) { const id = Number(of.numFmtId ?? 0); all.push(own.get(id) ?? formatByNumber(id)); }
  });
  return all;
}
function columnOf(place: string | undefined): number | null {
  const letters = /^([A-Z]{1,3})\d+$/iu.exec(place ?? '')?.[1];
  return letters ? [...letters.toUpperCase()].reduce((sum, one) => sum * 26 + one.charCodeAt(0) - 64, 0) - 1 : null;
}

export function excelTable(bytes: Uint8Array, locale = Intl.DateTimeFormat().resolvedOptions().locale): ExcelTable {
  const part = partsIn(bytes), top = (() => { let at: string | null = null; walk(part('_rels/.rels') ?? '', ({ name, of }) => { if (name === 'Relationship' && of.Type?.endsWith('/officeDocument')) at = of.Target ?? null; }); return (at as string | null)?.replace(/^\//u, '') ?? 'xl/workbook.xml'; })(), book = part(top);
  if (book === null) throw new UnreadTable(NOT_WHOLE);
  const folder = top.slice(0, top.lastIndexOf('/') + 1), leads = new Map<string, { readonly to: string; readonly type: string }>(), sheets: { readonly name: string; readonly id: string; readonly isHidden: boolean }[] = [];
  let is1904 = false;
  walk(part(`${folder}_rels/${top.slice(folder.length)}.rels`) ?? '', ({ name, of }) => { if (name === 'Relationship' && of.Id && of.Target) leads.set(of.Id, { to: of.Target.startsWith('/') ? of.Target : `${folder}${of.Target}`, type: of.Type?.split('/').at(-1) ?? '' }); });
  walk(book, ({ end, name, of }) => {
    if (end) return;
    if (name === 'workbookPr') is1904 = isOn(of.date1904);
    if (name === 'sheet') sheets.push({ name: of.name ?? '', id: of['r:id'] ?? of.id ?? '', isHidden: of.state === 'hidden' || of.state === 'veryHidden' });
  });
  const tables = sheets.filter(({ id }) => leads.get(id)?.type === 'worksheet'), sheet = tables.find(({ isHidden }) => !isHidden), xml = sheet && part(leads.get(sheet.id)!.to);
  if (!xml) throw new UnreadTable(NOT_WHOLE);
  const partOf = (type: string): string => { const lead = [...leads.values()].find((one) => one.type === type); return (lead && part(lead.to)) ?? ''; };
  const words = wordsIn(partOf('sharedStrings')), formats = formatsIn(partOf('styles')), manner = { is1904, locale };

  const rows: Map<number, string>[] = [], hiddenColumns: (readonly [from: number, to: number])[] = [], used = new Set<number>(), hidden = new Set<number>();
  let row: Map<number, string> | null = null, isHiddenRow = false, column = -1, cell: { readonly type: string; readonly format: string } | null = null, value = '', inside: 'v' | 't' | null = null, isSound = false, hasFormula = false, hiddenRows = 0, empty = 0, plainly = 0, cells = 0, hasPicture = false;
  const shown = (): string => {
    const { format, type } = cell!;
    if (type === 's') return textSeen(words[Number(value)] ?? '', format);
    if (type === 'str' || type === 'inlineStr') return textSeen(plain(value), format);
    if (type === 'b') return isOn(value.trim()) ? 'TRUE' : 'FALSE';
    if (type === 'e') return value;
    if (type === 'd') return value.replace(/T00:00(?::00(?:\.0+)?)?Z?$/u, '');
    const number = Number(value);
    if (!Number.isFinite(number)) return value;
    const { isPlain, text } = numberSeen(number, format, manner);
    plainly += Number(isPlain);
    return text;
  };
  const close = (): void => {
    if (!cell) return;
    if (hasFormula && !value) empty += 1;
    const text = value ? shown() : '';
    if (text.trim()) {
      if (hiddenColumns.some(([from, to]) => column >= from && column <= to)) hidden.add(column);
      else {
        row!.set(column, text); used.add(column); cells += 1;
        if (cells > MOST_CELLS || used.size * (rows.length + 1) > 4 * MOST_CELLS) throw new UnreadTable('Its table is too large to be read here. Put the rows that are needed into a file of their own.');
      }
    }
    cell = null;
  };
  walk(xml, ({ end, isEmpty, name, of }) => {
    if (name === 'col' && !end) { if (isOn(of.hidden) || of.width === '0') hiddenColumns.push([Number(of.min) - 1, Number(of.max) - 1]); }
    else if (name === 'row') {
      if (end || isEmpty) { if (row?.size) { if (isHiddenRow) hiddenRows += 1; else rows.push(row); } row = null; }
      if (!end && !isEmpty) { row = new Map(); isHiddenRow = isOn(of.hidden); column = -1; }
    } else if (name === 'c' && row) {
      if (!end) {
        column = columnOf(of.r) ?? column + 1;
        if (column >= MOST_COLUMNS) throw new UnreadTable(NOT_WHOLE);
        cell = { type: of.t ?? 'n', format: formats[Number(of.s ?? 0)] ?? 'General' }; value = ''; hasFormula = false;
      }
      if (end || isEmpty) close();
    } else if (name === 'f') hasFormula = true;
    else if (name === 'rPh') isSound = !end && !isEmpty;
    else if (name === 'v' || name === 't') inside = end || isEmpty ? null : name;
    else if (name === 'drawing' || name === 'picture') hasPicture = true;
  }, (text) => { if (cell && inside && !isSound && !(inside === 't' && cell.type !== 'inlineStr')) value += text; });
  // The hidden columns count only in rows that are seen; a column that is empty from top to bottom is none.
  const columns = [...used].filter((one) => rows.some((of) => of.has(one))).sort((a, b) => a - b), without: string[] = [];
  if (!rows.length) throw new UnreadTable(`Its first sheet, “${sheet.name}”, has nothing in it that can be seen.`);
  const others = sheets.length - 1;
  if (others) without.push(countNoun(others, 'other sheet'));
  if (hidden.size) without.push(countNoun(hidden.size, 'hidden column'));
  if (hiddenRows) without.push(countNoun(hiddenRows, 'hidden row'));
  if (hasPicture) without.push('the pictures and charts on the sheet');
  if (empty) without.push(`${countNoun(empty, 'cell')} with a formula that has no value in the file (open it in Excel and save it once)`);
  if (plainly) without.push(`the format of ${countNoun(plainly, 'number')}, which ${plainly === 1 ? 'stands' : 'stand'} there plainly`);
  return { sheet: sheet.name, rows: rows.map((of) => columns.map((one) => of.get(one) ?? '')), without };
}

export const csvText = (rows: ExcelTable['rows']): string => rows.map((row) => `${row.map((one) => (/[",\n]|^\s|\s$/u.test(one) ? `"${one.replaceAll('"', '""')}"` : one)).join(',')}\n`).join('');
