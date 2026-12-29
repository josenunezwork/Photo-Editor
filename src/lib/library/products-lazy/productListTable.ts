/** A product list as a person has it: a pasted table or a CSV/TSV file, read on this device into rows and then products. */
import type { LibraryDocumentRef, LibraryProductShot } from '@/lib/library/types';
import { MAX_PRODUCTS, PRODUCT_LIMITS, cleanProductText, photoShotId, type ProductRow } from '@/lib/library/productSheet';
import { nameTokens } from './productText';

export const MAX_LIST_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 20_000;
const MAX_COLUMNS = 60;
const MAX_HINTS = 200;

export interface ListTable {
  /** Every row has the same number of cells. Blank rows are left out. */
  readonly rows: readonly (readonly string[])[];
  /** The 1-based line of the row in the list, counting rows, as a spreadsheet numbers them. */
  readonly lines: readonly number[];
  readonly cut: boolean;
}

export type ListColumn = 'name' | 'code' | 'variant' | 'note' | 'files';
/** The columns that become a product's details. */
export type ListDetail = Exclude<ListColumn, 'files'>;
export type ListMapping = Readonly<Record<ListColumn, number | null>>;

export interface ListedProduct {
  readonly key: string;
  readonly line: number;
  readonly name: string;
  readonly code?: string;
  readonly variant?: string;
  readonly note?: string;
  readonly files: readonly string[];
  /** Columns the list has, with nothing in them for this product. A column the list does not have is not named. */
  readonly emptied?: readonly ListDetail[];
}

export interface ListIssue {
  readonly line: number;
  readonly kind: 'empty' | 'same-code' | 'too-many';
  /** For `same-code`: the code, and the line whose details are used. */
  readonly code?: string;
  readonly usedLine?: number;
}

/** Spreadsheets save as UTF-8, UTF-16 with a mark, or the old Windows alphabet. */
export function decodeListBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('windows-1252').decode(bytes); }
}

function parseWith(text: string, delimiter: string): { rows: string[][]; cut: boolean } {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, closed = false;
  const endCell = () => { if (row.length < MAX_COLUMNS) row.push(cell.trim()); cell = ''; closed = false; };
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') { cell += '"'; at += 1; }
      else { quoted = false; closed = true; }
      continue;
    }
    // A quote inside a cell is an inch mark; only one that opens the cell quotes it.
    if (char === '"' && !closed && cell.trim() === '') { quoted = true; cell = ''; continue; }
    if (char === delimiter) { endCell(); continue; }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') at += 1;
      endCell(); rows.push(row); row = [];
      if (rows.length >= MAX_ROWS) return { rows, cut: at < text.length - 1 };
      continue;
    }
    cell += char;
  }
  if (cell !== '' || row.length > 0 || closed) { endCell(); rows.push(row); }
  return { rows, cut: false };
}

/** An unclosed quote swallows the rest of the list, so such a text is read again with quotes as plain characters. */
function closesItsQuotes(text: string): boolean {
  let count = 0;
  for (let at = text.indexOf('"'); at >= 0; at = text.indexOf('"', at + 1)) count += 1;
  return count % 2 === 0;
}

export function parseListTable(raw: string): ListTable {
  const text = raw.replace(/^\ufeff/u, '');
  const usable = closesItsQuotes(text) ? text : text.replaceAll('"', '\u201d');
  // The separator that splits the first lines into the same number of cells most often.
  const sample = usable.slice(0, 20_000);
  let best = { delimiter: ',', score: 0 };
  for (const delimiter of ['\t', ',', ';', '|']) {
    const widths = parseWith(sample, delimiter).rows.filter(cells => cells.some(Boolean)).slice(0, 20).map(cells => cells.length);
    const width = Math.max(1, ...widths);
    const score = width === 1 ? 0 : widths.filter(count => count === widths[0]).length / widths.length + Math.min(width, 10) / 100;
    if (score > best.score) best = { delimiter, score };
  }
  const { rows, cut } = parseWith(usable, best.delimiter);
  const kept: string[][] = [], lines: number[] = [];
  rows.forEach((cells, index) => { if (cells.some(Boolean)) { kept.push(cells); lines.push(index + 1); } });
  const width = Math.max(0, ...kept.map(cells => cells.length));
  return { rows: kept.map(cells => [...cells, ...Array<string>(width - cells.length).fill('')]), lines, cut };
}

const HEADINGS: Readonly<Record<ListColumn, readonly string[]>> = {
  code: ['sku', 'variant sku', 'product sku', 'item sku', 'code', 'product code', 'item code', 'item number', 'item no', 'item', 'part number', 'part no', 'model', 'model number', 'style', 'style number', 'article', 'article number', 'article no', 'number', 'ref', 'reference', 'id', 'barcode', 'ean', 'upc', 'gtin', 'handle'],
  name: ['name', 'product name', 'product', 'title', 'product title', 'item name', 'description', 'item description'],
  variant: ['colour', 'color', 'variant', 'finish', 'option', 'option1 value', 'option 1 value', 'colourway', 'colorway', 'size', 'material'],
  files: ['photo file names', 'file names', 'file name', 'filenames', 'filename', 'files', 'file', 'image file', 'image src', 'variant image', 'image url', 'photos', 'photo', 'images', 'image', 'pictures', 'picture'],
  note: ['note', 'notes', 'comment', 'comments', 'remarks'],
};
const COLUMN_ORDER: readonly ListColumn[] = ['code', 'name', 'variant', 'files', 'note'];

const heading = (cell: string): string => nameTokens(cell).join(' ');

/** Whether the first row names the columns, and which column is what. The person sees and can change both. */
export function guessListColumns(table: ListTable): { readonly hasHeadings: boolean; readonly mapping: ListMapping } {
  const first = (table.rows[0] ?? []).map(heading);
  const mapping: Record<ListColumn, number | null> = { name: null, code: null, variant: null, note: null, files: null };
  const used = new Set<number>();
  for (const column of COLUMN_ORDER) {
    for (const word of HEADINGS[column]) {
      const at = first.findIndex((cell, index) => cell === word && !used.has(index));
      if (at < 0) continue;
      mapping[column] = at; used.add(at);
      break;
    }
  }
  if (used.size > 0) return { hasHeadings: true, mapping };
  // No headings: the column of short values with digits is the code, the wordiest one the name.
  const width = first.length;
  const sample = table.rows.slice(0, 50);
  const share = (index: number, test: (cell: string) => boolean) => sample.filter(row => test(row[index] ?? '')).length / Math.max(1, sample.length);
  const columns = Array.from({ length: width }, (_, index) => index);
  const isFile = (cell: string) => /\.(?:jpe?g|png|webp|tiff?|avif|heic)\b/iu.test(cell);
  mapping.files = columns.find(index => share(index, isFile) > 0.4) ?? null;
  mapping.code = columns.find(index => index !== mapping.files && share(index, cell => /\d/u.test(cell) && !/\s/u.test(cell) && cell.length <= 32) > 0.6) ?? null;
  const letters = (index: number) => sample.reduce((sum, row) => sum + (row[index] ?? '').replace(/[^\p{L}]/gu, '').length, 0);
  const rest = columns.filter(index => index !== mapping.files && index !== mapping.code && letters(index) > 0).sort((a, b) => letters(b) - letters(a));
  mapping.name = rest[0] ?? null;
  return { hasHeadings: false, mapping };
}

export const compactCode = (code: string): string => nameTokens(code).join('');

/** The file's own name from a path or a web address; nothing is ever fetched. */
function fileHint(value: string): string | null {
  const trimmed = value.trim();
  const web = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed);
  const last = (web ? trimmed.split(/[?#]/u)[0]! : trimmed).split(/[/\\]/u).pop() ?? '';
  let name = last;
  if (web) { try { name = decodeURIComponent(last); } catch { /* Not an encoded address: use it as written. */ } }
  return cleanProductText(name, 256) ?? null;
}

const FILE_RANGE = /^([^\d]*?)(\d{2,8})\s*[-–]\s*([^\d]*?)(\d{2,8})(\.[a-z0-9]{1,8})?$/iu;

/** Expands a camera-order range such as `IMG_5201-5204` or `DSC0098-0102.jpg`, leaving dates and ordinary dashes alone. */
function fileHints(value: string): string[] {
  const single = fileHint(value);
  if (!single) return [];
  const match = FILE_RANGE.exec(single);
  if (!match) return [single];
  const [, prefix = '', startText = '', repeatPrefix = '', endText = '', ext = ''] = match;
  if (repeatPrefix !== '' && repeatPrefix.toLowerCase() !== prefix.toLowerCase()) return [single];
  // Without a prefix, require at least 3 digits so short numbers are not treated as ranges.
  if (prefix === '' && startText.length < 3) return [single];
  const start = Number(startText), end = Number(endText);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || end - start >= MAX_HINTS) return [single];
  if (endText.length < startText.length || endText.length > startText.length + 1) return [single];
  const width = startText.length;
  const expanded: string[] = [];
  for (let current = start; current <= end; current += 1) {
    expanded.push(`${prefix}${current.toString().padStart(width, '0')}${ext}`);
  }
  return expanded;
}

type ProductInReading = { -readonly [Key in keyof ListedProduct]: ListedProduct[Key] } & { files: string[]; emptied: readonly ListDetail[] };

/**
 * Rows as products. Rows that repeat a code are one product: the first row that has a detail counts for it, and every
 * row's file names do. A row with only a file name belongs to the product above it, as store exports write it.
 */
export function listedProducts(table: ListTable, mapping: ListMapping, hasHeadings: boolean): { readonly products: ListedProduct[]; readonly issues: ListIssue[] } {
  const products: ProductInReading[] = [];
  const issues: ListIssue[] = [];
  const byKey = new Map<string, ProductInReading>();
  let above: ProductInReading | null = null;
  for (let index = hasHeadings ? 1 : 0; index < table.rows.length; index += 1) {
    const row = table.rows[index]!, line = table.lines[index]!;
    // Without the mark `csvCell` puts before a formula, so a saved list opened again changes nothing.
    const cell = (column: ListColumn) => (mapping[column] === null ? '' : row[mapping[column]] ?? '').replace(/^'(?=\s*[=+@-])/u, '');
    const code = cleanProductText(cell('code'), PRODUCT_LIMITS.code);
    const listedName = cleanProductText(cell('name'), PRODUCT_LIMITS.name);
    const variant = cleanProductText(cell('variant'), PRODUCT_LIMITS.variant);
    const note = cleanProductText(cell('note'), PRODUCT_LIMITS.note);
    const files = cell('files').split(/[|;\n]+/u).flatMap(fileHints);
    const name = listedName ?? code;
    if (!name) {
      if (files.length > 0 && above) for (const file of files) addFile(above.files, file);
      else issues.push({ line, kind: 'empty' });
      continue;
    }
    const key = code && compactCode(code) ? `code:${compactCode(code)}` : `name:${nameTokens(name).join(' ')}|${nameTokens(variant ?? '').join(' ')}`;
    const earlier = byKey.get(key);
    if (earlier) {
      for (const file of files) addFile(earlier.files, file);
      above = earlier;
      for (const [column, value] of [['name', listedName], ['variant', variant], ['note', note]] as const) {
        if (value === undefined || !earlier.emptied.includes(column)) continue;
        earlier[column] = value;
        earlier.emptied = earlier.emptied.filter(other => other !== column);
      }
      // Another row of the same product, such as one per photo, needs no word; different details do.
      if (code && ((listedName !== undefined && listedName !== earlier.name) || (variant !== undefined && variant !== earlier.variant))) {
        issues.push({ line, kind: 'same-code', code, usedLine: earlier.line });
      }
      continue;
    }
    if (products.length >= MAX_PRODUCTS) { issues.push({ line, kind: 'too-many' }); break; }
    const details = { name: listedName, code, variant, note };
    const emptied = (Object.keys(details) as ListDetail[]).filter(column => mapping[column] !== null && details[column] === undefined);
    const product: ProductInReading = { key, line, name, ...(code ? { code } : {}), ...(variant ? { variant } : {}), ...(note ? { note } : {}), files: [], emptied };
    for (const file of files) addFile(product.files, file);
    byKey.set(key, product);
    products.push(product);
    above = product;
  }
  return { products, issues };
}

function addFile(files: string[], file: string): void {
  if (files.length < MAX_HINTS && !files.includes(file)) files.push(file);
}

/** A cell for a spreadsheet: quoted when needed, and never read as a formula. */
export function csvCell(value: string): string {
  const safe = /^\s*[=+@-]/u.test(value) ? `'${value}` : value;
  return /[",;\r\n\t]/u.test(safe) || safe !== value ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** With the mark that makes spreadsheets read accents correctly. */
export function csvText(rows: readonly (readonly string[])[]): string {
  return `\ufeff${rows.map(row => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Rows for "Save Product List…", with both the original file names and each photo's current name in the project. */
export function productListCsvRows(
  rows: readonly ProductRow[],
  shots: readonly LibraryProductShot[],
  fileNameOf: (photo: LibraryDocumentRef) => string | undefined,
): string[][] {
  const shotCount = (row: ProductRow, wantedShot: string) => row.photos.filter(photo => photoShotId(photo, shots) === wantedShot).length.toString();
  return [
    ['Name', 'Code', 'Color', 'Note', 'Photos', 'Photo file names', 'Name in the project', ...shots.map(shot => shot.label)],
    ...rows.map(row => [
      row.name,
      row.code ?? '',
      row.variant ?? '',
      row.note ?? '',
      row.photos.length.toString(),
      row.photos.map(photo => fileNameOf(photo) ?? photo.title).join(' | '),
      row.photos.map(photo => photo.title).join(' | '),
      ...shots.map(shot => shotCount(row, shot.id)),
    ]),
  ];
}
