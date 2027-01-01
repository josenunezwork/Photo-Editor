/** One layered file as a pattern, a list, and out come as many finished files as the list has rows: by code alone, and each one checked. */
import { nameKey } from '@/lib/automation/programBox/fileNames';
import { parseListTable, tooManyCells } from '@/lib/library/products-lazy/listTable';

import { inLine, HEX, hexOf, keyOf, lookOver, makeOne, pathed, patternOf, shareOf, type Kind, type ListRow, type Pair, type Pattern, type Take } from './filledPattern';
import { quoted } from './folder';
import { filling, isFrame, photosFor, PICTURE, type Caution } from './intoPlace';
import type { Doc, Layer } from './kit';
import { isMadeHere } from './madeHere';
import { resize, type Box, type Picture } from './pictures';
import { laidAnew, widestOf, type Widest } from './relay';
import { isGround, placedIn, roomOf, type Placed } from './room';
import { checkCount } from './rowNames';
import { rememberVariant } from './whole';

export interface VariantsHow {
  /** Layer (its name or path) → column of the list, or a function of the row. What is left out is found by itself. */
  readonly put?: Readonly<Record<string, Take>>;
  /** Column, 'text with {column}', or a function. */
  readonly name?: string | ((row: ListRow, number: number) => string);
  /** '1080x1350' and so on: the same design laid out anew in each. */
  readonly sizes?: readonly string[];
  readonly as?: readonly string[];
  /** A folder for the results. */ readonly folder?: string;
  /** Only the first so many rows. */ readonly only?: number;
}
export interface Variant { readonly name: string; readonly row: ListRow; readonly size: string; readonly picture: Picture; /** The places that differ from the pattern. */ readonly places: readonly Box[]; readonly faults: readonly string[] }
export interface Made { readonly variants: readonly Variant[]; /** Which layer takes which column, in words. */ readonly put: string; readonly said: string; readonly wrong: readonly { readonly name: string; readonly why: string }[] }

export interface VariantTools {
  readonly names: readonly string[];
  openFile(name: string): Promise<Doc>;
  readPicture(name: string): Promise<Picture>;
  readText(name: string): Promise<string>;
  savePicture(picture: Picture, name: string, how?: { quality?: number }): void;
  /** Lets finished files out, so that many have room. */
  makeRoom?(): Promise<void>;
}

/** Accents do not count; the marks that make another letter in other scripts (パ, not バ) do. */
const plain = (text: string): string => text.toLowerCase().normalize('NFKD').replaceAll(/[\u0300-\u036F]+/gu, '').normalize('NFC').replaceAll(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
const PHOTO_HEADS = ['photo', 'picture', 'image', 'file', 'product photo', 'foto', 'bild'], COLOR_HEADS = ['color', 'colour', 'hex', 'farbe', 'color code', 'colour code'];
/** Words that stand for each other in the heads of lists and the names of layers. */
const ALIKE: readonly (readonly string[])[] = [['name', 'title', 'headline', 'product', 'heading'], ['price', 'amount', 'preis'], ['old price', 'was', 'before', 'regular price', 'list price'], PHOTO_HEADS, ['description', 'text', 'subtitle', 'line', 'tagline', 'body', 'copy'], ['button', 'cta', 'button text'], COLOR_HEADS, ['badge', 'offer', 'label']];

/** `joined`: amounts whose comma had no quotes around it, read as one. `unread`: rows with more cells than the first line, by their number, and why nobody can read them: they are left out and named. */
export interface RowsRead { readonly columns: string[]; readonly rows: ListRow[]; readonly joined: readonly string[]; readonly unread: ReadonlyMap<number, string> }
export const saidJoined = (joined: readonly string[]): string => `Read as one amount, though its comma has no quotes around it: ${joined.slice(0, 12).join('; ')}${joined.length > 12 ? `; and ${(joined.length - 12).toString()} more` : ''}.`;
/** `to`: the command that a program hands the list to. */
export async function readRows(tools: Pick<VariantTools, 'readText'>, list: string | readonly ListRow[], to = 'variants'): Promise<RowsRead> {
  if (typeof list !== 'string') {
    if (!Array.isArray(list) || !list.length) throw new Error("variants takes a list: 'products.csv', or [{name: 'Mug', price: '$16'}, …].");
    const none = (list as readonly unknown[]).findIndex((row) => row === null || row === undefined);
    if (none >= 0) throw new Error(`Row ${(none + 1).toString()} of the list is ${String(list[none])}. A row is {column: value}, like {name: 'Mug', price: '$16'}: leave out the rows that are empty, list.filter(Boolean).`);
    const rows = (list as readonly ListRow[]).map((row) => Object.fromEntries(Object.entries(row).flatMap(([key, value]) => ((value as unknown) === undefined || (value as unknown) === null ? [] : [[key, String(value)]]))));
    return { columns: [...new Set(rows.flatMap((row) => Object.keys(row)))], rows, joined: [], unread: new Map() };
  }
  const table = parseListTable(await tools.readText(list)), [heads = [], ...lines] = table.rows, columns = heads.slice(0, table.across).map((head, at) => head.trim() || `column ${(at + 1).toString()}`), twice = columns.find((head, at) => columns.indexOf(head) !== at);
  if (!lines.length) throw new Error(`“${list}” has no rows under its first line.`);
  if (twice) throw new Error(`Two columns of “${list}” are called “${twice}”. Read it with readText, and give ${to} rows of your own.`);
  return { columns, rows: lines.map((line) => Object.fromEntries(columns.map((column, at) => [column, line[at] ?? '']))), joined: table.joined.map(({ text }) => text), unread: new Map(table.longer.map((row) => [row - 1, tooManyCells(table, row)])) };
}

interface Holds { readonly photo: boolean; /** Photos and surely nothing else. */ readonly onlyPhoto: boolean; readonly color: boolean }
/** What a column can be. Names of products can be names of photos, too, and an article number can look like a color: the layer decides. */
function holdsIn(names: readonly string[], head: string, cells: readonly string[]): Holds {
  const filled = cells.map((cell) => cell.trim()).filter(Boolean), most = (is: (cell: string) => boolean): boolean => filled.length > 0 && filled.filter(is).length * 2 >= filled.length, own = plain(head), onlyPhoto = most((cell) => PICTURE.test(cell)) || (filled.length > 0 && PHOTO_HEADS.includes(own));
  return { onlyPhoto, photo: onlyPhoto || most((cell) => photosFor(names, cell).length > 0), color: most((cell) => HEX.test(cell)) && (COLOR_HEADS.includes(own) || most((cell) => cell.startsWith('#'))) };
}
const isPhotoLayer = ({ kind }: Layer): boolean => kind === 'picture' || kind === 'smart object';
/** What this layer would take from it; null when it cannot. */
function kindFor(layer: Layer, { color, onlyPhoto, photo }: Holds): Kind | null {
  if (layer.kind === 'text') return onlyPhoto || color ? null : 'words';
  return isPhotoLayer(layer) && photo ? 'photo' : color && (isPhotoLayer(layer) || layer.kind === 'shape' || layer.kind === 'fill') ? 'color' : null;
}

/** How well a column belongs to a layer: the pattern's own words stand in the list, the names agree, or both look alike. */
function likelihood(layer: Placed, column: string, cells: readonly string[], kind: Kind, isLargest: boolean): number {
  const { colors, name, text } = layer.layer, own = plain(name), head = plain(column), near = ALIKE.some((words) => words.includes(own) && words.includes(head)), named = own === head ? 5 : own.split(' ').some((word) => word.length > 2 && head.split(' ').includes(word)) ? 2 : near ? 3 : 0;
  if (kind === 'words') {
    if (text === null) return 0;
    const says = cells.some((cell) => cell.trim() && plain(cell) === plain(text)), shape = (one: string): string => one.replaceAll(/[\d.,\s]+/gu, '9').replaceAll(/\p{L}+/gu, 'a'), alike = cells.filter((cell) => shape(cell) === shape(text)).length > cells.length / 2 && /\d/u.test(text);
    return named + (says ? 6 : 0) + (alike ? 1 : 0);
  }
  if (kind === 'color') return colors.some((color) => cells.some((cell) => HEX.test(cell.trim()) && hexOf(cell) === color)) ? 6 : named;
  return named + (isLargest ? 2 : 0) + (PHOTO_HEADS.includes(head) ? 1 : 0);
}

/** Which layer takes which column. */
export function pairsFor(doc: Doc, names: readonly string[], columns: readonly string[], rows: readonly ListRow[], put: VariantsHow['put'] = {}): { pairs: Pair[]; unused: string[]; lost: string[] } {
  const placed = placedIn(doc.all()), pairs: Pair[] = [], area = ({ box }: Placed): number => (box.right - box.left) * (box.bottom - box.top), pictures = placed.filter((one) => isPhotoLayer(one.layer) && !isGround(one, doc.width, doc.height)), largest = [...pictures].sort((a, b) => area(b) - area(a))[0], cellsOf = (column: string): string[] => rows.map((row) => row[column] ?? '');
  for (const [name, take] of Object.entries(put)) {
    if (typeof take !== 'string' && typeof take !== 'function') throw new Error(`put: “${name}” needs the name of a column, or (row) => '…'.`);
    const layer = doc.one(name), head = typeof take === 'string' ? columns.find((column) => plain(column) === plain(take)) : undefined;
    if (typeof take === 'string' && !head) throw new Error(`put: the list has no column “${take}”. It has: ${quoted(columns)}. For words of your own: (row) => '…'.`);
    if (!layer.shown || layer.width === 0) throw new Error(`put: “${layer.name}” is hidden or empty in the pattern. Show it first, or leave it out.`);
    const cells = head ? cellsOf(head) : rows.map((row) => String((take as (row: ListRow) => unknown)(row) ?? '')), filled = cells.filter((cell) => cell.trim()), share = (is: (cell: string) => boolean): boolean => filled.length > 0 && filled.filter(is).length * 2 >= filled.length, holds = holdsIn(names, head ?? '', cells), areColors = share((cell) => HEX.test(cell.trim()));
    const kind: Kind | null = layer.kind === 'text' ? (areColors && share((cell) => cell.trim().startsWith('#')) ? 'color' : holds.onlyPhoto ? null : 'words') : isPhotoLayer(layer) && (holds.photo || (!areColors && filled.some((cell) => PICTURE.test(cell.trim())))) ? 'photo' : areColors && layer.kind !== 'group' && layer.kind !== 'adjustment' ? 'color' : null;
    if (!kind) throw new Error(`put: “${layer.name}” is a ${layer.kind} and cannot take ${holds.onlyPhoto ? 'a photo' : `“${filled[0] ?? ''}”`}${isPhotoLayer(layer) ? ': it takes names of photos in the folder, or colors like #2f6b46' : layer.kind === 'text' ? '' : ': it takes colors like #2f6b46'}.`);
    pairs.push({ layer, key: keyOf(doc, layer), take: head ?? take, kind });
  }
  const free = columns.filter((column) => !pairs.some(({ take }) => take === column)), held = new Map(free.map((column) => [column, holdsIn(names, column, cellsOf(column))]));
  const ways = free.flatMap((column) => placed.filter(({ layer }) => !pairs.some((pair) => pair.layer.record === layer.record)).flatMap((one) => { const kind = kindFor(one.layer, held.get(column)!); return kind ? [{ column, kind, one, by: likelihood(one, column, cellsOf(column), kind, one === largest) }] : []; })).filter(({ by }) => by >= 2).sort((a, b) => b.by - a.by);
  const taken = new Set<string>(), used = new Set<Layer>();
  for (const { column, kind, one } of ways) {
    if (used.has(one.layer) || (taken.has(column) && kind !== 'color')) continue;
    pairs.push({ layer: one.layer, key: keyOf(doc, one.layer), take: column, kind }); taken.add(column); used.add(one.layer);
  }
  const unused = free.filter((column) => !taken.has(column));
  // What a program's own words read is used, too.
  const read = new Set<string>(), watched = rows.map((row) => new Proxy(row, { get: (own, key) => { if (typeof key === 'string') read.add(key); return own[key as string]; } }));
  for (const { take } of pairs) if (typeof take === 'function') for (const row of watched) take(row);
  const left = unused.filter((column) => !read.has(column));
  // The person gave photos or colors, and every file would show the ones of the pattern.
  return { pairs, unused: left, lost: left.filter((column) => held.get(column)!.onlyPhoto || held.get(column)!.color) };
}

// ── One variant ──

const safe = (name: string): string => name.replaceAll(/[/\\:*?"<>|\p{Cc}]+/gu, '-').replaceAll(/\s+/gu, ' ').replace(/^[.\s-]+|[.\s]+$/gu, '').slice(0, 100);

const OPTIONS = ['put', 'name', 'sizes', 'as', 'folder', 'only'];
/** What a program can write wrongly is said in words that tell it what to write. */
function checkHow(how: VariantsHow): void {
  const { as, folder, name, only, put, sizes } = how as Record<string, unknown>, wrong = Object.keys(how).find((key) => !OPTIONS.includes(key));
  if (wrong) throw new Error(`variants has no option “${wrong}”. It has: ${OPTIONS.join(', ')}.`);
  if (as !== undefined && (!Array.isArray(as) || !as.length)) throw new Error("as is a list of endings: as: ['psd', 'jpg'].");
  if (sizes !== undefined && !Array.isArray(sizes)) throw new Error("sizes is a list: sizes: ['1080x1080', '1920x1080'].");
  if (put !== undefined && (typeof put !== 'object' || put === null || Array.isArray(put))) throw new Error("put is written {'Layer': 'column'}.");
  if (name !== undefined && typeof name !== 'string' && typeof name !== 'function') throw new Error("name is a column, 'card {column}', or (row, number) => '…'.");
  if (folder !== undefined && typeof folder !== 'string') throw new Error("folder is a name, or '' for none.");
  if (only !== undefined && !(Number.isInteger(only) && (only as number) > 0)) throw new Error('only is how many rows to make: 1 or more.');
}
/** The column that names the files: one that is different in each row, a number or a name before all else, and never a price. */
export function nameColumn(names: readonly string[], columns: readonly string[], rows: readonly ListRow[]): string | null {
  const cellsOf = (column: string): string[] => rows.map((row) => row[column]?.trim() ?? ''), isPrice = (cell: string): boolean => /\p{Sc}|^\d+[.,]\d\d$/u.test(cell), can = columns.filter((column) => { const cells = cellsOf(column), { color, onlyPhoto } = holdsIn(names, column, cells); return !onlyPhoto && !color && cells.every(Boolean) && !cells.every(isPrice); });
  const isCalled = (column: string): boolean => /\b(?:sku|code|id|nr|no|number|article|artikel|item|file|name|title|product)\b/iu.test(column), unique = can.filter((column) => new Set(cellsOf(column).map(nameKey)).size === rows.length);
  return unique.find(isCalled) ?? unique[0] ?? can.find(isCalled) ?? null;
}
const CAUTIONS: Readonly<Record<Caution, (names: string) => string>> = {
  cut: (names) => `The frame cuts a part of the thing off on ${names}.`,
  busy: (names) => `On a busy ground it cannot be told by code whether the frame cuts something off, so look at the photos of ${names}.`,
  small: (names) => `The photo is much smaller than its frame and looks soft on ${names}.`,
  pale: (names) => `Words can hardly be told from the color under them on ${names}.`,
  restless: (names) => `Words lie on a restless part of the photo on ${names}: look whether they can be read.`,
  loose: (names) => `The thing was cut out of its photo here, so look at its edge on ${names}.`,
};

/** Photos held at once: those of one row, and what the next rows name again. */
const REMEMBERED = 4;

/**
 * Everything else is code: `variants('card.psd', 'products.csv')`. `part`: the host's, where a long list is made in several boxes
 * (variantChunks.ts): only these rows, by their place in the list, are made here, and each file is the one that a single program gives.
 */
export async function variants(tools: VariantTools, pattern: string, list: string | readonly ListRow[], how: VariantsHow = {}, part: readonly number[] | null = null): Promise<Made> {
  checkHow(how);
  const { as = ['jpg'], folder = 'variants', name, only, put, sizes = [] } = how, kinds = [...new Set(as.map((one) => String(one).replace('.', '').toLowerCase().replace('jpeg', 'jpg')))], odd = kinds.find((one) => !['psd', 'jpg', 'png', 'webp', 'tif'].includes(one));
  if (odd !== undefined) throw new Error(`as takes 'psd', 'jpg', 'png', 'webp' or 'tif', not '${odd}'.`);
  const { columns, joined, rows: all, unread } = await readRows(tools, list), rows = only === undefined ? all : all.slice(0, only), first = await tools.openFile(pattern), { lost, pairs, unused } = pairsFor(first, tools.names, columns, all, put);
  if (!pairs.length) throw new Error(`No column of the list belongs to a layer by its name or its words. Say which: variants(pattern, list, {put: {'layer': 'column'}}). Columns: ${quoted(columns)}. Layers: ${quoted(placedIn(first.all()).map(({ layer }) => layer.path))}.`);
  const holes = typeof name === 'string' && !columns.some((one) => plain(one) === plain(name)) ? [...name.matchAll(/\{([^}]+)\}/gu)].map(([, column]) => column!) : [], missing = holes.find((hole) => hole !== 'number' && !columns.some((one) => plain(one) === plain(hole)));
  if (typeof name === 'string' && (missing !== undefined || (!holes.length && !columns.some((one) => plain(one) === plain(name))))) throw new Error(`name: the list has no column “${missing ?? name}”. It has: ${quoted(columns)}.`);
  const formats = sizes.length ? sizes.map((size) => { const [, width, height] = /^\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\s*$/iu.exec(String(size)) ?? []; if (!width || !height) throw new Error(`sizes are written like '1080x1350', not '${String(size)}'.`); return { width: Number(width), height: Number(height) }; }) : [{ width: first.width, height: first.height }];
  // Beside them one overview is saved. A part of a list has been counted by the host.
  if (!part) checkCount(rows.length, formats.length, kinds.length, 1);
  // A second line needs its room when the design is laid out: how long each text gets is seen before.
  const more = new Map<string, number>(), widest = new Map<string, Widest>();
  if (sizes.length) for (const { key, kind, layer, take } of pairs) if (kind === 'words') {
    const longest = [...new Set(all.map((row) => shareOf(row, take) ?? ''))].filter((value) => value && !value.includes('\n')).sort((a, b) => b.length - a.length).slice(0, 3), trial = pathed(first.again());
    const width = Math.max(0, ...longest.map((value) => trial.get(key)!.setText(value).width));
    if (!layer.isBoxOfWords) widest.set(layer.path, widestOf(all.map((row) => shareOf(row, take) ?? ''), (value) => { try { return trial.get(key)!.setText(value).width; } catch { return 0; } }));
    if (width > layer.width * 1.16 && !layer.isBoxOfWords && !roomOf(placedIn(first.all()).find((one) => one.layer === layer)!, placedIn(first.all()), first.width, first.height).plate) more.set(layer.path, layer.fontSize! * 1.2);
  }
  /** `why`: the design does not go into this size at all. */
  const patterns = formats.map(({ height, width }): { readonly size: string; readonly why: string | null; readonly made: Pattern | null; readonly notes: readonly string[] } => {
    const size = `${width.toString()}x${height.toString()}`, isSame = width === first.width && height === first.height;
    if (isSame) return { size, why: null, made: patternOf(first, size, false, pairs), notes: [] };
    try { const doc = laidAnew(first.again(), width, height, { filling, isFrame, isOurs: isMadeHere(first.file), more, widest }), { notes, why } = lookOver(first, doc); return { size, why, made: why ? null : patternOf(doc, size, true, pairs), notes }; }
    catch (error) { return { size, why: (error instanceof Error ? error.message : String(error)).replace(/\.$/u, ''), made: null, notes: [] }; }
  });
  const unique = nameColumn(tools.names, columns, all), cell = (row: ListRow, column: string): string => row[columns.find((one) => plain(one) === plain(column)) ?? ''] ?? '';
  const nameOf = (row: ListRow, at: number): string => { const number = (at + 1).toString().padStart(2, '0'); return safe(typeof name === 'function' ? String(name(row, at + 1)) : name && !holes.length ? cell(row, name) : name ? name.replaceAll(/\{([^}]+)\}/gu, (_, column: string) => (column === 'number' ? number : cell(row, column))) : unique ? row[unique] ?? '' : number) || number; };
  const looks = new Map<Caution, string[]>(), left = new Map<string, string[]>(), made: Variant[] = [], wrong: { name: string; why: string }[] = [], taken = new Set<string>(), told = new Set<string>([...(joined.length ? [saidJoined(joined)] : []), ...patterns.flatMap(({ made: one, notes }) => [...notes, ...(one?.notes ?? [])])]);
  /** They are kept to the end for the overview, which shows many of them smaller. */
  const toShow = rows.length * patterns.length, edge = toShow > 300 ? 240 : toShow > 60 ? 420 : 900;
  const held = new Map<string, Promise<Picture>>(), note = <K>(notes: Map<K, string[]>, key: K, own: string): void => { notes.set(key, [...notes.get(key) ?? [], own]); };
  const photoNamed = (wanted: string): Promise<Picture> => { const known = held.get(wanted) ?? tools.readPicture(wanted); held.delete(wanted); held.set(wanted, known); for (const oldest of held.keys()) { if (held.size <= REMEMBERED) break; held.delete(oldest); } return known; };
  // A name goes by the place of its row in the whole list, whichever rows are made here and in which order.
  const called = rows.flatMap((row, at) => patterns.map(({ size }) => {
    let own = `${nameOf(row, at)}${patterns.length > 1 ? `-${size}` : ''}`;
    for (let n = 2, plainName = own; taken.has(nameKey(own)); n += 1) own = `${plainName}-${n.toString()}`;
    taken.add(nameKey(own));
    return own;
  }));
  // Rows that name the same photo are made one after the other, so that it is read once.
  const photosOf = rows.map((row) => pairs.flatMap(({ kind, take }) => (kind === 'photo' ? [shareOf(row, take) ?? ''] : [])).join('\n')), mine = [...rows.keys()].filter((at) => !part || part.includes(at)), here = mine.filter((at) => !unread.has(at)), unsaid = new Set<string>();
  for (const at of mine) if (unread.has(at)) for (const n of patterns.keys()) { const own = called[at * patterns.length + n]!; unsaid.add(own); wrong.push({ name: own, why: unread.get(at)! }); }
  const finished: ({ readonly variant: Variant; readonly notes: readonly Caution[]; readonly empty: readonly string[]; readonly noted: readonly string[] } | undefined)[] = [];
  for (const at of [...here].sort((a, b) => (photosOf[a]! < photosOf[b]! ? -1 : photosOf[a]! > photosOf[b]! ? 1 : a - b))) for (const [n, { made: one }] of patterns.entries()) {
    const own = called[at * patterns.length + n]!, row = rows[at]!;
    if (!one) continue;
    const { cautions, doc, doubts, empty, faults, picture: result, places } = await makeOne(tools.names, one, pairs, row, photoNamed), drawn = result!, where = `${folder ? `${folder}/` : ''}${own}`;
    // Among other sizes a cut-out of one looks like a picture that lacks something.
    const differs = patterns.length === 1 ? places : [{ left: 0, top: 0, right: drawn.width, bottom: drawn.height }], picture = rememberVariant({ ...drawn }, pattern, differs), shown = rememberVariant(doc.outside(picture), pattern, differs);
    // What is known to be wrong is named and not handed over as if it were done.
    if (!faults.length) for (const kind of kinds) { if (kind === 'psd') doc.saveCopy(`${where}${/\.psb$/iu.test(pattern) ? '.psb' : '.psd'}`, picture); else tools.savePicture(shown, `${where}.${kind}`, kind === 'jpg' ? { quality: 92 } : undefined); }
    await tools.makeRoom?.();
    const small = resize(shown, { width: edge, height: edge, fit: 'inside' }), by = small.width / picture.width;
    finished[at * patterns.length + n] = {
      variant: { name: own, row, size: one.size, faults, picture: small.width < picture.width ? small : picture, places: places.map((place) => ({ left: place.left * by, top: place.top * by, right: place.right * by, bottom: place.bottom * by })) },
      notes: [...new Set([...(cautions.includes('cut') ? cautions.filter((other) => other !== 'busy') : cautions), ...doubts.filter((other) => other.caution === 'restless').map((other) => other.caution)])], empty,
      // The app tells the notes of a layered file by itself, once for all that have them.
      noted: kinds.includes('psd') ? [] : doc.noted,
    };
  }
  // What is told of them stands in the order of the list.
  for (const one of finished) if (one) {
    const { empty, noted, notes, variant } = one;
    if (variant.faults.length) wrong.push({ name: variant.name, why: variant.faults.join('; ') });
    for (const sentence of noted) told.add(sentence);
    if (!variant.faults.length) { for (const caution of notes) note(looks, caution, variant.name); for (const layer of empty) note(left, layer, variant.name); }
    made.push(variant);
  }
  const not = patterns.filter(({ why }) => why !== null), count = mine.length * patterns.length, done = made.filter(({ faults }) => !faults.length).length, some = (names: readonly string[]): string => `${names.slice(0, 30).join(', ')}${names.length > 30 ? ` and ${(names.length - 30).toString()} more` : ''}`, stays = placedIn(first.all()).filter(({ layer }) => layer.kind === 'text' && !pairs.some((pair) => pair.layer.record === layer.record)).map(({ layer }) => `“${layer.name}” (${inLine(layer.text ?? '').slice(0, 40)})`);
  for (const { size, why } of not) for (const at of here) wrong.push({ name: `${nameOf(rows[at]!, at)}${patterns.length > 1 ? `-${size}` : ''}`, why: `${size}: ${why!}` });
  const layerWords = pairs.map(({ kind, layer, take }) => `“${layer.name}” ← ${typeof take === 'string' ? `“${take}”` : 'your own words'}${kind === 'words' ? '' : ` (${kind})`}`).join(', ');
  const said = [
    lost.length ? `Careful: ${quoted(lost)} of the list went to no layer, so every file shows what the pattern has. Say where it belongs with put.` : '',
    `${done.toString()} of ${count.toString()} variants are done (${mine.length.toString()} rows${patterns.length > 1 ? ` in ${patterns.length.toString()} sizes` : ''}).`,
    ...not.map(({ size, why }) => `Not made in ${size}: ${why!}.`),
    unsaid.size || made.some(({ faults }) => faults.length) ? `Not made: ${wrong.filter((one) => unsaid.has(one.name) || made.some((variant) => variant.name === one.name)).slice(0, 30).map((one) => `${one.name} (${one.why})`).join('; ')}.` : '',
    ...[...looks].map(([caution, names]) => CAUTIONS[caution](some(names))),
    ...[...left].map(([layer, names]) => `“${layer}” is left out where its cell is empty: ${some(names)}.`),
    ...[...told].slice(0, 6),
  ].filter(Boolean).join(' ');
  return { variants: made, put: `${layerWords}${stays.length ? `. Stays as in the pattern: ${stays.join(', ')}` : ''}${unused.length ? `. Not used: ${quoted(unused)}` : ''}`, said, wrong };
}
