/**
 * The first sheet of an Excel file (.xlsx) as a plain table of what the person sees in it: the values, never the formulas, and nothing that is hidden. A file may come from anywhere, so
 * each part is read in one pass that never looks back, and only the parts that are needed are unpacked. It runs where it can be ended from outside (excelReading.ts).
 */
import { unzipSync } from 'fflate';

import { oneLine } from '@/lib/automation/programBox/fileNames';
import { countNoun } from '@/lib/shell/copyFormat';

import { formatByNumber, numberSeen, textSeen } from './excelNumber';

/** Why a file cannot be read, in a sentence for the person. */
export class UnreadTable extends Error {}
export interface ExcelTable {
  readonly sheet: string;
  readonly rows: readonly (readonly string[])[];
  /** What of the file is not in the table, for the person. */
  readonly without: readonly string[];
  /** What stands in the table otherwise than in the sheet: whole sentences. */
  readonly notes: readonly string[];
}

/** In bytes: the file, and all of its parts together that are read. */
export const MOST_EXCEL = 50_000_000;
const MOST_UNPACKED = 64_000_000;
/** How many times larger than in the file a part may be. Excel's own come to 50, and a small one does no harm. */
const MOST_RATIO = 200, SMALL = 1_000_000;
const MOST_CELLS = 500_000, MOST_LETTERS = 10_000_000, MOST_COLUMNS = 16_384, MOST_TAG = 100_000, MOST_FORMAT = 255;
export const NOT_WHOLE = 'It cannot be read: the file is damaged, or it is no Excel file.', TOO_LARGE = 'Its table is too large to be read here. Put the rows that are needed into a file of their own.';

interface Tag { readonly name: string; readonly of: Readonly<Record<string, string | undefined>>; readonly end: boolean; /** Nothing stands in it. */ readonly isEmpty: boolean }
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const letterOf = (code: number): string => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '');
const said = (text: string): string => (text.includes('&') ? text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{2,4}));/giu, (all: string, hex?: string, number?: string, name?: string) => (hex ? letterOf(parseInt(hex, 16)) : number ? letterOf(Number(number)) : NAMED[name!] ?? all)) : text);
/** Signs that no one sees and that do something: to a terminal, or to the order in which words are read. Ends of lines and tabs stay. */
const UNSEEN = /[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
/** With Excel's own way to write a sign that XML cannot hold. */
const plain = (text: string): string => text.replace(/_x([0-9a-f]{4})_/giu, (_, code: string) => letterOf(parseInt(code, 16))).replace(/\r\n?/gu, '\n').replace(UNSEEN, '');

function tagIn(body: string): Tag {
  const end = body.startsWith('/'), isEmpty = body.endsWith('/'), from = Number(end), stop = /[\s/]/u.exec(body.slice(from))?.index ?? body.length - from, of: Record<string, string> = {}, next = /\s*([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/uy;
  next.lastIndex = from + stop;
  for (let found = next.exec(body); found; found = next.exec(body)) of[found[1]!.replace(/^(?!r:)[^:]*:/u, '')] = said(found[2] ?? found[3] ?? '');
  const name = body.slice(from, from + stop);
  return { name: name.slice(name.indexOf(':') + 1), of, end, isEmpty };
}
/** Walks through a part once, from its first letter to its last. What has no end is no part of Excel's. Names go without the short word of their namespace. */
function walk(xml: string, onTag: (tag: Tag) => void, onText: (text: string) => void = () => undefined): void {
  const after = (mark: string, from: number): number => { const at = xml.indexOf(mark, from); if (at < 0) throw new UnreadTable(NOT_WHOLE); return at + mark.length; };
  for (let at = 0; at < xml.length;) {
    const open = xml.indexOf('<', at), to = open < 0 ? xml.length : open;
    if (to > at) onText(said(xml.slice(at, to)));
    if (open < 0) return;
    if (xml.startsWith('<!--', open)) at = after('-->', open + 4);
    else if (xml.startsWith('<![CDATA[', open)) { at = after(']]>', open + 9); onText(xml.slice(open + 9, at - 3)); }
    else if (xml.startsWith('<?', open)) at = after('?>', open + 2);
    // A DOCTYPE can hold names that grow into more without limit, and Excel writes none.
    else if (xml.startsWith('<!', open)) throw new UnreadTable(NOT_WHOLE);
    else {
      let end = open + 1, quote = 0;
      for (; ; end += 1) {
        const letter = xml.charCodeAt(end);
        if (end >= xml.length || end - open > MOST_TAG) throw new UnreadTable(NOT_WHOLE);
        if (quote) { if (letter === quote) quote = 0; } else if (letter === 34 || letter === 39) quote = letter; else if (letter === 62) break;
      }
      onTag(tagIn(xml.slice(open + 1, end)));
      at = end + 1;
    }
  }
}
const isOn = (value: string | undefined): boolean => value === '1' || value === 'true';

/** Each part is unpacked when it is asked for, and no other. */
function partsIn(bytes: Uint8Array): (path: string) => string | null {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new UnreadTable('It is locked with a password, or it is of the old kind (.xls). Save it in Excel as .xlsx without a password, or as CSV.');
  let left = MOST_UNPACKED;
  return (path) => {
    const wanted = path.replace(/^\//u, '').toLowerCase();
    let isFound = false, isTooLarge = false, file: Uint8Array | undefined;
    try {
      // The size that the file names is made room for, and no more than that is unpacked.
      [file] = Object.values(unzipSync(bytes, { filter: ({ name, originalSize, size }) => {
        if (isFound || name.toLowerCase() !== wanted) return false;
        isFound = true;
        isTooLarge = originalSize > left || (originalSize > SMALL && originalSize > size * MOST_RATIO);
        left -= originalSize;
        return !isTooLarge;
      } }));
    } catch { throw new UnreadTable(NOT_WHOLE); }
    if (isTooLarge) throw new UnreadTable(TOO_LARGE);
    return file ? new TextDecoder().decode(file) : null;
  };
}

/** `theme`: the name of one that the theme of the file gives, which another theme would change. */
type Color = readonly [red: number, green: number, blue: number] & { readonly theme?: string };
const BLACK: Color = [0, 0, 0], WHITE: Color = [255, 255, 255], FIRST: readonly Color[] = [BLACK, WHITE, [255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255]];
/** Words of so nearly the color of their ground that nobody reads them. */
const isLost = (color: Color, ground: Color): boolean => color.every((one, n) => Math.abs(one - ground[n]!) <= 16);
const hexColor = (text: string | undefined): Color | null => { const hex = /([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(text ?? ''); return hex ? [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)] : null; };
/** How a color is named in this file; null where that is not known here. */
function colorsIn(theme: string): (of: Tag['of']) => Color | null {
  const own: (Color | null)[] = [];
  let isScheme = false;
  walk(theme, ({ end, name, of }) => { if (name === 'clrScheme') isScheme = !end; else if (isScheme && !end && (name === 'sysClr' || name === 'srgbClr')) own.push(hexColor(name === 'sysClr' ? of.lastClr : of.val)); });
  return (of) => {
    const number = Number(of.theme), named = Number(of.indexed);
    const color = of.rgb ? hexColor(of.rgb) : of.theme !== undefined ? own[number < 4 ? [1, 0, 3, 2][number]! : number] ?? [WHITE, BLACK][number] ?? null : of.indexed !== undefined ? (named === 64 ? BLACK : named === 65 ? WHITE : FIRST[named < 8 ? named : named - 8] ?? null) : null;
    const tint = Math.max(-1, Math.min(1, Number(of.tint ?? 0) || 0));
    return color && (Object.assign(color.map((one) => (tint < 0 ? one * (1 + tint) : one + (255 - one) * tint)), !of.rgb && of.theme !== undefined ? { theme: `${number} ${tint}` } : {}) as unknown as Color);
  };
}
type ColorOf = ReturnType<typeof colorsIn>;

interface Piece { text: string; readonly color: Color | null; /** Null: as the cell. */ readonly isTiny: boolean | null }
interface Words { readonly text: string; /** Where pieces of it have a look of their own. */ readonly pieces: readonly Piece[] | null }
const NONE: Words = { text: '', pieces: null };
/** Puts the words of one cell together out of its pieces. */
function wordsReader(colorOf: ColorOf) {
  let pieces: Piece[] = [], color: Color | null = null, isTiny: boolean | null = null, isText = false, isSound = false, isLook = false;
  return {
    onTag: ({ end, isEmpty, name, of }: Tag): void => {
      const isIn = !end && !isEmpty;
      if (name === 'r') { color = null; isTiny = null; }
      else if (name === 'rPr') isLook = isIn;
      else if (name === 'color' && isLook && !end) color = colorOf(of);
      else if (name === 'sz' && isLook && !end) isTiny = Number(of.val) < TINY;
      // How a Japanese name is said, which stands small above it.
      else if (name === 'rPh') isSound = isIn;
      else if (name === 't') isText = isIn;
    },
    onText: (text: string): void => { if (isText && !isSound) pieces.push({ text, color, isTiny }); },
    take: (): Words => {
      const own = pieces.map((one) => ({ ...one, text: plain(one.text) })), text = own.length === 1 ? own[0]!.text : own.map((one) => one.text).join('');
      pieces = []; color = null; isTiny = null; isText = false; isSound = false; isLook = false;
      return { text, pieces: own.some((one) => one.color || one.isTiny !== null) ? own : null };
    },
  };
}
function sharedWords(xml: string, colorOf: ColorOf): readonly Words[] {
  const all: Words[] = [], words = wordsReader(colorOf);
  walk(xml, (tag) => { if (tag.name !== 'si') words.onTag(tag); else if (tag.end || tag.isEmpty) all.push(words.take()); }, words.onText);
  return all;
}

/** `ground`: `none` is that of the sheet, or of what lies behind the cell. Null: not known here. */
interface Look { readonly format: string; readonly color: Color | null; readonly ground: Color | 'none' | null; /** Its letters are too small to be seen. */ readonly isTiny: boolean }
const PLAIN_LOOK: Look = { format: 'General', color: BLACK, ground: 'none', isTiny: false }, TINY = 2;
function looksIn(xml: string, colorOf: ColorOf): readonly Look[] {
  const own = new Map<number, string>(), fonts: (Color | null)[] = [], fills: Look['ground'][] = [], tiny = new Set<number>(), all: Look[] = [];
  let list = '', isSolid = false;
  walk(xml, ({ end, name, of }) => {
    if (['fonts', 'fills', 'cellXfs', 'numFmts'].includes(name)) { list = end ? '' : name; return; }
    if (end) return;
    if (list === 'numFmts' && name === 'numFmt') own.set(Number(of.numFmtId), (of.formatCode ?? '').length > MOST_FORMAT ? 'General' : of.formatCode ?? 'General');
    else if (list === 'fonts' && name === 'font') fonts.push(BLACK);
    else if (list === 'fonts' && name === 'color') fonts[fonts.length - 1] = isOn(of.auto) ? BLACK : colorOf(of);
    else if (list === 'fonts' && name === 'sz') { if (Number(of.val) < TINY) tiny.add(fonts.length - 1); }
    else if (list === 'fills' && name === 'fill') fills.push('none');
    else if (list === 'fills' && name === 'patternFill') { isSolid = of.patternType === 'solid'; if (!isSolid && of.patternType && of.patternType !== 'none') fills[fills.length - 1] = null; }
    else if (list === 'fills' && name === 'gradientFill') fills[fills.length - 1] = null;
    else if (list === 'fills' && name === 'fgColor' && isSolid) fills[fills.length - 1] = colorOf(of);
    else if (list === 'cellXfs' && name === 'xf') {
      const id = Number(of.numFmtId ?? 0), font = fonts[Number(of.fontId ?? 0)], fill = fills[Number(of.fillId ?? 0)];
      all.push({ format: own.get(id) ?? formatByNumber(id), color: font === undefined ? BLACK : font, ground: fill === undefined ? 'none' : fill, isTiny: tiny.has(Number(of.fontId ?? 0)) });
    }
  });
  return all;
}

/** Column and row, from 0. */
function placeOf(place: string | undefined): readonly [column: number, row: number] | null {
  const found = /^([A-Z]{1,3})(\d{1,7})$/iu.exec(place ?? '');
  return found ? [[...found[1]!.toUpperCase()].reduce((sum, one) => sum * 26 + one.charCodeAt(0) - 64, 0) - 1, Number(found[2]) - 1] : null;
}

export function excelTable(bytes: Uint8Array, locale: string): ExcelTable {
  const part = partsIn(bytes);
  let top = 'xl/workbook.xml', is1904 = false;
  walk(part('_rels/.rels') ?? '', ({ name, of }) => { if (name === 'Relationship' && of.Type?.endsWith('/officeDocument') && of.Target) top = of.Target.replace(/^\//u, ''); });
  const book = part(top);
  if (book === null) throw new UnreadTable(NOT_WHOLE);
  const folder = top.slice(0, top.lastIndexOf('/') + 1), leads = new Map<string, { readonly to: string; readonly type: string }>(), sheets: { readonly name: string; readonly id: string; readonly isHidden: boolean }[] = [];
  walk(part(`${folder}_rels/${top.slice(folder.length)}.rels`) ?? '', ({ name, of }) => { if (name === 'Relationship' && of.Id && of.Target) leads.set(of.Id, { to: of.Target.startsWith('/') ? of.Target : `${folder}${of.Target}`, type: of.Type?.split('/').at(-1) ?? '' }); });
  walk(book, ({ end, name, of }) => {
    if (end) return;
    if (name === 'workbookPr') is1904 = isOn(of.date1904);
    if (name === 'sheet') sheets.push({ name: oneLine(of.name ?? '').slice(0, 60), id: of['r:id'] ?? of.id ?? '', isHidden: of.state === 'hidden' || of.state === 'veryHidden' });
  });
  const sheet = sheets.find(({ id, isHidden }) => !isHidden && leads.get(id)?.type === 'worksheet'), xml = sheet && part(leads.get(sheet.id)!.to);
  if (!xml) throw new UnreadTable(NOT_WHOLE);
  const partOf = (type: string): string => { const lead = [...leads.values()].find((one) => one.type === type); return (lead && part(lead.to)) ?? ''; };
  const colorOf = colorsIn(partOf('theme')), words = sharedWords(partOf('sharedStrings'), colorOf), looks = looksIn(partOf('styles'), colorOf), manner = { is1904, locale };

  // The style of a table, a rule or a picture behind the cells can give them a ground of which the cell says nothing.
  const to = leads.get(sheet.id)!.to, cut = to.lastIndexOf('/') + 1, hasRules = xml.includes('conditionalFormatting');
  let isBare = !hasRules && !xml.includes('tablePart') && !/<(?:[\w.-]{1,40}:)?picture\b/u.test(xml);
  walk(part(`${to.slice(0, cut)}_rels/${to.slice(cut)}.rels`) ?? '', ({ name, of }) => { if (name === 'Relationship' && /\/(?:table|pivotTable)$/u.test(of.Type ?? '')) isBare = false; });

  interface Row { readonly at: number; readonly cells: Map<number, string> }
  interface Cell { readonly type: string; readonly look: Look }
  const rows: Row[] = [], merged: (readonly [from: readonly [number, number], to: readonly [number, number]])[] = [], hiddenFrom = new Int32Array(MOST_COLUMNS + 1), hiddenTo = new Int32Array(MOST_COLUMNS + 1), hidden = new Set<number>(), isHiddenColumn = new Uint8Array(MOST_COLUMNS), inCell = wordsReader(colorOf);
  let row: Row | null = null, isHiddenRow = false, column = -1, line = -1, cell: Cell | null = null, value = '', isValue = false, hasFormula = false, showsZero = true, hasPicture = false, hiddenRows = 0, unseen = 0, empty = 0, plainly = 0, unsure = 0, cells = 0, letters = 0;
  /** What of the cell can be seen, and whether something in it cannot. */
  const shown = ({ look: { color, format, ground: own, isTiny }, type }: Cell): { readonly text: string; readonly isLess: boolean } => {
    const ground = own === 'none' ? (isBare ? WHITE : null) : hasRules ? null : own, seen = (one: Color | null, isSmall = isTiny): boolean => !isSmall && (!one || !ground || !(ground.theme === undefined ? isLost(one, ground) : one.theme === ground.theme));
    if (type === 's' || type === 'str' || type === 'inlineStr') {
      const { pieces, text } = type === 's' ? words[Number(value)] ?? NONE : type === 'str' ? { text: plain(value), pieces: null } : inCell.take(), left = pieces ? pieces.filter((one) => seen(one.color ?? color, one.isTiny ?? isTiny)).map((one) => one.text).join('') : seen(color) ? text : '', formed = textSeen(left, format), out = left.trim() && (formed.color === null || seen(hexColor(formed.color), false)) ? formed.text : '';
      return { text: out, isLess: left.trim() !== text.trim() || (!out.trim() && text.trim() !== '') };
    }
    const number = type === 'n' ? Number(value) : NaN;
    if (!value.trim()) return { text: '', isLess: false };
    if (!seen(color) || (number === 0 && !showsZero)) return { text: '', isLess: true };
    if (type === 'b') return { text: isOn(value.trim()) ? 'TRUE' : 'FALSE', isLess: false };
    if (!Number.isFinite(number)) return { text: plain(type === 'd' ? value.replace(/T00:00(?::00(?:\.0{1,9})?)?Z?$/u, '') : value), isLess: false };
    const { color: painted, isPlain, text } = numberSeen(number, format, manner), isSeen = painted === null || seen(hexColor(painted));
    plainly += Number(isPlain);
    return { text: isSeen ? plain(text) : '', isLess: !isSeen || !text.trim() };
  };
  const close = (): void => {
    if (!cell || !row) return;
    if (hasFormula && !value) empty += 1;
    const { look: { color, ground } } = cell, { isLess, text } = shown(cell);
    cell = null;
    if (!text && !isLess) return;
    cells += 1; letters += text.length;
    if (cells > MOST_CELLS || letters > MOST_LETTERS) throw new UnreadTable(TOO_LARGE);
    if (isHiddenRow) { if (text.trim() || isLess) row.cells.set(column, ''); return; }
    if (isHiddenColumn[column]) { if (text.trim() || isLess) hidden.add(column); return; }
    unseen += Number(isLess);
    unsure += Number(text !== '' && color !== null && (ground === 'none' ? !isBare && isLost(color, WHITE) : ground?.theme !== undefined && isLost(color, ground)));
    if (text.trim()) row.cells.set(column, text);
  };
  walk(xml, (tag) => {
    const { end, isEmpty, name, of } = tag;
    if (name === 'col' && !end) {
      const from = Math.max(0, Number(of.min) - 1), to = Math.min(MOST_COLUMNS, Number(of.max));
      if ((isOn(of.hidden) || Number(of.width ?? 9) < 0.5) && from < to) { hiddenFrom[from]! += 1; hiddenTo[to]! += 1; }
    } else if (name === 'sheetView' && !end) showsZero = of.showZeros === undefined || isOn(of.showZeros);
    else if (name === 'sheetData' && !end) { for (let n = 0, open = 0; n < MOST_COLUMNS; n += 1) { open += hiddenFrom[n]! - hiddenTo[n]!; isHiddenColumn[n] = Number(open > 0); } }
    else if (name === 'row') {
      if ((end || isEmpty) && row) { if (isHiddenRow) hiddenRows += Number(row.cells.size > 0); else if (row.cells.size) rows.push(row); row = null; }
      if (!end) { line = of.r ? Number(of.r) - 1 : line + 1; column = -1; }
      if (!end && !isEmpty) { row = { at: line, cells: new Map() }; isHiddenRow = isOn(of.hidden) || Number(of.ht ?? 9) < 1; }
    } else if (name === 'c' && row) {
      if (!end) {
        column = placeOf(of.r)?.[0] ?? column + 1;
        if (column >= MOST_COLUMNS) throw new UnreadTable(NOT_WHOLE);
        cell = { type: of.t ?? 'n', look: looks[Number(of.s ?? 0)] ?? PLAIN_LOOK }; value = ''; hasFormula = false; inCell.take();
      }
      if (end || isEmpty) close();
    } else if (name === 'f') hasFormula = true;
    else if (name === 'v') isValue = !end && !isEmpty;
    else if (name === 'drawing' || name === 'picture') hasPicture = true;
    else if (name === 'mergeCell' && !end) { const [from, to] = (of.ref ?? '').split(':').map(placeOf); if (from && to) merged.push([from, to]); }
    else if (cell?.type === 'inlineStr') inCell.onTag(tag);
  }, (text) => { if (!cell) return; if (isValue) value += text; else if (cell.type === 'inlineStr') inCell.onText(text); });

  // What lies under a merged field is still in the file, and nobody sees it.
  const byPlace = new Map(rows.map((one) => [one.at, one.cells])), last = rows.reduce((most, one) => Math.max(most, one.at), -1);
  for (const [[left, upper], [right, lower]] of merged) {
    for (let at = upper; at <= Math.min(lower, last); at += 1) {
      const under = byPlace.get(at);
      if (!under) continue;
      const drop = (one: number): void => { if ((one !== left || at !== upper) && under.delete(one)) unseen += 1; };
      if (right - left < under.size) for (let one = left; one <= right; one += 1) drop(one); else for (const one of [...under.keys()]) if (one >= left && one <= right) drop(one);
    }
  }
  const seenRows = rows.filter((one) => one.cells.size), used = new Set<number>();
  for (const one of seenRows) for (const at of one.cells.keys()) used.add(at);
  if (used.size * seenRows.length > 4 * MOST_CELLS) throw new UnreadTable(TOO_LARGE);
  const columns = [...used].sort((a, b) => a - b), table = seenRows.map((one) => columns.map((at) => one.cells.get(at) ?? ''));

  const without: string[] = [], notes: string[] = [], others = sheets.length - 1;
  if (others) without.push(countNoun(others, 'other sheet'));
  if (hidden.size) without.push(countNoun(hidden.size, 'hidden column'));
  if (hiddenRows) without.push(countNoun(hiddenRows, 'hidden row'));
  if (unseen) without.push(`what ${countNoun(unseen, 'cell')} ${unseen === 1 ? 'holds' : 'hold'} that cannot be seen in the sheet`);
  if (!table.length) throw new UnreadTable(`Its first sheet, “${sheet.name}”, has nothing in it that can be seen.${without.length ? ` Not read: ${without.join('; ')}.` : ''}`);
  if (hasPicture) without.push('the pictures and charts on the sheet');
  if (empty) without.push(`${countNoun(empty, 'cell')} with a formula that has no value in the file (open it in Excel and save it once)`);
  if (merged.length) notes.push(`What stands in a merged field stands in its first cell, and its other cells are empty (${countNoun(merged.length, 'field')}).`);
  if (hasRules) notes.push('The sheet has rules that color or hide cells by what they hold (conditional formats). What only such a rule hides was read.');
  if (unsure) notes.push(`${countNoun(unsure, 'cell')} with words that may not be seen ${unsure === 1 ? 'was' : 'were'} read, for ${unsure === 1 ? 'its' : 'their'} ground is not known for sure.`);
  if (plainly) notes.push(`${countNoun(plainly, 'number')} ${plainly === 1 ? 'stands' : 'stand'} there without ${plainly === 1 ? 'its' : 'their'} format.`);
  return { sheet: sheet.name, rows: table, without, notes };
}

export const csvText = (rows: ExcelTable['rows']): string => rows.map((row) => `${row.map((one) => (/[",\n]|^\s|\s$/u.test(one) ? `"${one.replaceAll('"', '""')}"` : one)).join(',')}\n`).join('');
