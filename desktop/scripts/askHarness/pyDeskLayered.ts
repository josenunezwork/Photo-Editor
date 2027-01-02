/**
 * What cg.layered, cg.variants and the words of cg.fit and cg.sheet reach in the app: the kit's own `layers(…).set`, `variants` and `words`. Reading
 * a file and finding the layer of each column is done here; whatever sets words runs in the closed box, by the programs below, which never change.
 */
import { APP_NAME } from '@/lib/brand';
import { joinPsd, type PsdParts } from '@/lib/automation/programBox/kit/container';
import { whatCannotBeDrawn } from '@/lib/automation/programBox/kit/draw';
import { isFrame, PICTURE } from '@/lib/automation/programBox/kit/intoPlace';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { ListRow } from '@/lib/automation/programBox/kit/filledPattern';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import type { Doc, Layer } from '@/lib/automation/programBox/kit/kit';
import { namesIn } from '@/lib/automation/programBox/kit/layerList';
import { breaksOf, typeset } from '@/lib/automation/programBox/kit/lettering/type';
import * as records from '@/lib/automation/programBox/kit/records';
import { checkApart, rowNames } from '@/lib/automation/programBox/kit/rowNames';
import { contentsOf } from '@/lib/automation/programBox/kit/smartObject';
import { takeInto } from '@/lib/automation/programBox/kit/takeOut';
import { chunksOf, partBytes, PART_FILE, photosOfRow } from '@/lib/automation/programBox/kit/variantChunks';
import { nameColumn, pairsFor } from '@/lib/automation/programBox/kit/variants';
import { nameKey } from '@/lib/automation/programBox/fileNames';
import type { ProgramBoxGiven, ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { ToldFailure, type DeskPicture, type NamedTool } from '../pydesk/deskToolsPort';
import { isRecord } from '../pydesk/frames';
import type { BoxFiles, DeskBoxes } from './pyDeskBoxes';
import type { Rounds } from './pyDeskRounds';
import { rowsTool } from './pyDeskRows';

/** Goes into the print of each call: raise it when a function behind these gives something else, or old answers are given out for new ones. */
const MADE = 5;
const MOST_FILE = 480 * 1024 * 1024, MOST_ROWS = 1000, MOST_COLUMNS = 120, MOST_CELL = 5000, MOST_SIZES = 12, MOST_WORDS = 400;
/** The kit names no more than so many files in one of its sentences, so one program makes no more of them. */
const MOST_A_PROGRAM = 30;
type Size = Parameters<NamedTool>[1][number];
/** A picture that lies in a strip with others, one after the other, each row by row. */
interface Named extends Size { readonly name: string }

const isIn = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && value >= least && value <= most;
const isWhole = (value: unknown, least: number, most: number): value is number => Number.isSafeInteger(value) && isIn(value, least, most);
const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length <= most;
const isList = <T>(value: unknown, most: number, is: (one: unknown) => one is T): value is readonly T[] => Array.isArray(value) && value.length <= most && value.every(is);
const isName = (value: unknown): value is string => isText(value, 200) && value.length > 0;
const isFileName = (value: unknown): value is string => isName(value) && PICTURE.test(value) && !/[/\\\p{Cc}]/u.test(value) && !/^[.~]/u.test(value);
const isRow = (value: unknown): value is ListRow => isRecord(value) && Object.keys(value).length <= MOST_COLUMNS && Object.entries(value).every(([key, cell]) => isText(key, 200) && isText(cell, MOST_CELL));
const isBytes = (bytes: unknown, strip: Size | undefined): bytes is number => strip !== undefined && isWhole(bytes, 1, Math.min(MOST_FILE, strip.width * strip.height * 4));
const arePictures = (value: unknown, strip: Size | undefined): value is readonly Named[] => isList(value, MOST_ROWS, (one): one is Named => isRecord(one) && isFileName(one.name) && isWhole(one.width, 1, 30_000) && isWhole(one.height, 1, 30_000))
  && value.reduce((sum, { height, width }) => sum + width * height, 0) <= (strip ? strip.width * strip.height : 0) && new Set(value.map(({ name }) => nameKey(name))).size === value.length;

const bytesIn = ({ data }: DeskPicture, bytes: number): Uint8Array<ArrayBuffer> => new Uint8Array(data.buffer, data.byteOffset, bytes);
function picturesIn(all: readonly Named[], strip: DeskPicture | undefined): BoxFiles {
  let next = strip?.data.byteOffset ?? 0;
  return Object.fromEntries(all.map(({ height, name, width }): [string, ProgramBoxGiven] => { const from = next, size = width * height * 4; next += size; return [name, { width, height, data: new Uint8Array(strip!.data.buffer, from, size) }]; }));
}
/** What a layered file is called here and in the box, by its own version of the format. */
const cardOf = (bytes: Uint8Array): string => (bytes[5] === 2 ? 'card.psb' : 'card.psd');
const asJson = (value: unknown): ProgramBoxGiven => ({ bytes: new TextEncoder().encode(JSON.stringify(value)) });

/** Bytes that came out of the box, which nobody writes into: as they are, for a layered file can have hundreds of megabytes. */
const ownOf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => (bytes.buffer instanceof ArrayBuffer ? bytes as Uint8Array<ArrayBuffer> : new Uint8Array(bytes));
/** The file outside of the box: whoever asks changes no words in it. */
async function docOf(bytes: Uint8Array<ArrayBuffer>): Promise<Doc> {
  const name = cardOf(bytes), folder: KitFolder = { names: [name], open: null, results: [], print: () => undefined, letters: () => null, read: () => Promise.resolve(bytes), readLayer: () => Promise.reject(new Error('No picture is open.')) };
  try { return await (makeCommands(folder).names.openFile as (name: string) => Promise<Doc>)(name); } catch (error) { throw new ToldFailure((error as Error).message.replaceAll(`“${name}”`, 'The file')); }
}
/** What of the file the app cannot draw, in words. */
const undrawnIn = (doc: Doc): readonly string[] => (doc.file.depth === 8 && doc.file.mode === 3 ? whatCannotBeDrawn(doc.drawables()) : ['its colors are not 8-bit RGB']);
/** The fifth byte of resource 1057 says whether the finished picture in a file shows its layers. The kit sets it so where it could not draw them anew. */
export const isMarkedOld = ({ resources }: PsdParts): boolean => resources.some(({ data, id }) => id === 1057 && data.length > 4 && data[4] === 0);
/** What the kit tells of such a file, with the reason in it. */
const IS_OLD = /^The finished picture inside the file is the old one, because ([^]*?)\.(?: Previews show it|$)/u;
/** Programs that cannot read layers show that picture, whatever its mark says: an old price, an old name. So a white page takes its place, always marked as undrawn (resource 1057 hasRealMergedData = false) and without a stale thumbnail (1036), as in a file that Photoshop saves without one. */
export function withoutOldPicture(file: PsdParts): Uint8Array {
  const { channels, depth, height, version, width } = file, across = Math.ceil(width * depth / 8), wide = version === 2 ? 4 : 2, runs = Math.ceil(across / 128), rows = channels * height, picture = new Uint8Array(2 + rows * (wide + runs * 2)), view = new DataView(picture.buffer);
  view.setUint16(0, 1);
  for (let row = 0; row < rows; row += 1) {
    if (wide === 4) view.setUint32(2 + row * 4, runs * 2); else view.setUint16(2 + row * 2, runs * 2);
    // Each run is its length and the byte that it repeats; one alone is written as it is.
    for (let run = 0; run < runs; run += 1) { const at = 2 + rows * wide + (row * runs + run) * 2, many = Math.min(128, across - run * 128); picture[at] = many === 1 ? 0 : 257 - many; picture[at + 1] = 255; }
  }
  const has1057 = file.resources.some(({ data, id }) => id === 1057 && data.length > 4);
  const mark = has1057 ? [] : records.makeParts(file, { imageResources: { versionInfo: { hasRealMergedData: false, writerName: APP_NAME, readerName: 'Adobe Photoshop', fileVersion: 1 } } }).resources.filter(({ id }) => id === 1057);
  const resources = [
    ...file.resources
      .filter(({ id }) => id !== 1036)
      .map((res) => (res.id === 1057 && res.data.length > 4 ? { ...res, data: Uint8Array.from(res.data, (v, i) => (i === 4 ? 0 : v)) } : res)),
    ...mark,
  ];
  return joinPsd({ ...file, resources, picture });
}
const placeOf = ({ bottom, left, right, top }: Layer): readonly number[] => [left, top, right, bottom];
/** A photo that stands there free, without a ground, is no frame that another photo can fill. */
function isLoose(layer: Layer): boolean {
  if (layer.kind !== 'picture' || layer.hasMask || layer.clipping) return false;
  try { return !isFrame(layer.picture()); } catch { return false; }
}
/** Groups, and what has no pixels, are known by their path. Where a path is there twice each gets a number, and the kit does not know those names: `twins` are their numbers in the list. */
function calledIn(doc: Doc): { readonly names: ReadonlyMap<Layer, string>; readonly twins: readonly number[] } {
  const all = doc.all(), names = new Map(namesIn(doc)), others = all.filter((layer) => !names.has(layer)), paths = new Map<string, number>(), twins: number[] = [];
  for (const { path } of others) paths.set(nameKey(path), (paths.get(nameKey(path)) ?? 0) + 1);
  const taken = new Set([...names.values(), ...others.map(({ path }) => path)].map(nameKey));
  for (const layer of others) {
    if (paths.get(nameKey(layer.path)) === 1) { names.set(layer, layer.path); continue; }
    let n = 1;
    while (taken.has(nameKey(`${layer.path} ${n}`))) n += 1;
    const name = `${layer.path} ${n}`;
    taken.add(nameKey(name)); names.set(layer, name); twins.push(all.indexOf(layer));
  }
  return { names, twins };
}
function listed(doc: Doc): Readonly<Record<string, unknown>> {
  const { names, twins } = calledIn(doc);
  return {
    width: doc.width, height: doc.height,
    /** Why the file has no finished picture of its layers as they are; null where it has one. */
    undrawn: isMarkedOld(doc.file) ? undrawnIn(doc).join('; ') || 'it was saved without one' : null,
    twins,
    layers: doc.all().map((layer) => ({ name: names.get(layer)!, kind: layer.kind, text: layer.text, font: layer.fonts[0] ?? null, size: layer.fontSize, color: layer.color, opacity: layer.opacity, hidden: !layer.shown, group: layer.parent ? names.get(layer.parent)! : null, place: placeOf(layer) })),
  };
}
const listTool: NamedTool = ({ bytes }, [strip, ...more]) => (!isBytes(bytes, strip) || more.length ? null : {
  args: { made: MADE, bytes }, make: async ([one]) => { const doc = await docOf(bytesIn(one!, bytes)); return { value: { ...listed(doc), notes: doc.noted }, blocks: [] }; }, sizes: () => [],
});

const takeTool: NamedTool = ({ at, bytes }, [strip, ...more]) => (!isBytes(bytes, strip) || more.length || !isWhole(at, 0, 100_000) ? null : {
  args: { made: MADE, bytes, at },
  make: async ([one]) => {
    const source = await docOf(bytesIn(one!, bytes)), layer = source.all()[at];
    if (!layer) throw new ToldFailure('There is no such layer in this file.');
    let { bottom, left, right, top } = layer;
    if (right <= left || bottom <= top) {
      if (layer.kind === 'fill') { left = 0; top = 0; right = source.width; bottom = source.height; }
      else throw new ToldFailure(`“${layer.name}” is empty: there is nothing to take.`);
    }
    const width = right - left, height = bottom - top;
    if (width > 30_000 || height > 30_000) throw new ToldFailure(`“${layer.name}” is larger than 30,000 pixels.`);
    const folder: KitFolder = { names: [], open: null, results: [], print: () => undefined, letters: () => null, read: () => Promise.resolve(null), readLayer: () => Promise.reject(new Error('No picture is open.')) };
    const partDoc = (makeCommands(folder).names.newFile as (size: { readonly width: number; readonly height: number }) => Doc)({ width, height });
    const { notes: takenNotes } = takeInto(layer, partDoc, { shiftToOrigin: true });
    for (const note of takenNotes) partDoc.note(note);
    const { notes: saveNotes } = partDoc.saveCopy('part.psd'), saved = folder.results[0]!.bytes;
    const parsed = await docOf(ownOf(saved)), facts = listed(parsed);
    const why = saveNotes.map((note) => IS_OLD.exec(note)?.[1]).find(Boolean);
    const made = facts.undrawn === null ? saved : withoutOldPicture(parsed.file);
    const notes = [...new Set([...takenNotes, ...saveNotes.filter((note) => !IS_OLD.test(note) && !note.startsWith('Previews show it until'))])];
    return { value: { ...facts, undrawn: facts.undrawn === null ? null : why ?? facts.undrawn, bytes: made.length, notes }, blocks: [made] };
  },
  sizes: ({ bytes: size }) => (isWhole(size, 1, MOST_FILE) ? [size] : []),
});

/** One sentence each, without what stands for the words of the kit's own report. */
const notesOf = (said: string, more: readonly string[] = []): string[] => [...new Set([...said.replace('§', '').split(/(?<=[.!?]) (?=[\p{Lu}“])/u), ...more].map((one) => one.trim()).filter(Boolean))];
const CARD = 'files.find((name) => /^card\\.ps[db]$/u.test(name))';
const answered = <T>({ answer }: ProgramBoxOutcome): T => { if (!answer) throw new Error('The box gave no answer.'); return answer.value as T; };

/** A new picture is handed over as what a function makes of the old one: as large as that, it goes back to the pixel. `isNew`: nobody here can open the old one. Moved is by the number of a layer in the list, and so are the eyes of those that the kit cannot tell apart by name. */
const CHANGE = `const { eyes, moves, set } = JSON.parse(await readText('ask.json')), card = ${CARD}, ending = card.slice(-4);
let now = card, said = '';
if (set.length) {
  const made = await layers(card).set(Object.fromEntries(set.map(([name, value]) => [name, value === null || typeof value !== 'object' ? value : value.isNew ? value.picture : () => readPicture(value.picture)]))).say('§').save('set' + ending);
  now = 'set' + ending; said = made.said;
}
if (moves.length || eyes.length) {
  const doc = await openFile(now), all = doc.all();
  for (const [n, isHidden] of eyes) all[n].hidden = isHidden;
  for (const [n, left, top] of moves) all[n].move({ left, top });
  doc.saveCopy('moved' + ending);
}
answer({ say: 'Done.', value: said });`;
type Value = string | boolean | null | { readonly picture: string };
const isPair = (value: unknown): value is readonly [string, Value] => Array.isArray(value) && value.length === 2 && isName(value[0]) && (value[1] === null || typeof value[1] === 'boolean' || isText(value[1], MOST_CELL) || (isRecord(value[1]) && isFileName(value[1].picture)));
const isMove = (value: unknown): value is readonly [number, number, number] => Array.isArray(value) && value.length === 3 && isWhole(value[0], 0, 100_000) && isWhole(value[1], -30_000, 30_000) && isWhole(value[2], -30_000, 30_000);
const isEye = (value: unknown): value is readonly [number, boolean] => Array.isArray(value) && value.length === 2 && isWhole(value[0], 0, 100_000) && typeof value[1] === 'boolean';
/** Smart objects whose contents the app cannot open, such as a layered file: they take a picture as a photo is laid into a place. */
async function closedIn(card: Uint8Array<ArrayBuffer>): Promise<readonly string[]> {
  const doc = await docOf(card), names = namesIn(doc);
  return doc.all().flatMap((layer) => (layer.kind === 'smart object' && !contentsOf(layer) ? [names.get(layer) ?? layer.path] : []));
}
const changeTool = (boxes: DeskBoxes): NamedTool => ({ bytes, eyes, moves, pictures, set }, [strip, photos, ...more]) => {
  if (!isBytes(bytes, strip) || more.length || !isList(set, MOST_ROWS, isPair) || !isList(moves, MOST_ROWS, isMove) || !isList(eyes, MOST_ROWS, isEye) || !(set.length || moves.length || eyes.length) || !arePictures(pictures, photos)) return null;
  return {
    args: { made: MADE, bytes, eyes, moves, pictures, set },
    make: async ([one, other], signal) => {
      const card = bytesIn(one!, bytes), closed = pictures.length ? await closedIn(card) : [], asked = set.map(([name, value]): readonly [string, unknown] => [name, isRecord(value) && closed.includes(name) ? { ...value, isNew: true } : value]);
      const outcome = await boxes.run(CHANGE, { [cardOf(card)]: { bytes: card }, 'ask.json': asJson({ eyes, moves, set: asked }), ...picturesIn(pictures, other) }, signal), last = outcome.results.findLast((result) => result.kind === 'photoshop');
      if (!last) throw new Error('The box gave no file.');
      const doc = await docOf(ownOf(last.bytes)), said = notesOf(answered<string>(outcome), last.notes), why = last.notes.map((note) => IS_OLD.exec(note)?.[1]).find(Boolean), facts = listed(doc), made = facts.undrawn === null ? last.bytes : withoutOldPicture(doc.file);
      return { value: { ...facts, undrawn: facts.undrawn === null ? null : why ?? facts.undrawn, bytes: made.length, notes: said.filter((note) => !IS_OLD.test(note) && !note.startsWith('Previews show it until')) }, blocks: [made] };
    },
    sizes: ({ bytes: size }) => (isWhole(size, 1, MOST_FILE) ? [size] : []),
  };
};

const isPut = (value: unknown): value is Readonly<Record<string, string>> => isRow(value);
const areRows = (rows: unknown): rows is readonly ListRow[] => isList(rows, MOST_ROWS, isRow) && rows.length > 0;
const columnsOf = (rows: readonly ListRow[]): string[] => [...new Set(rows.flatMap((row) => Object.keys(row)))];
/** `names`: of the pictures that are there. */
const pairsTool: NamedTool = ({ bytes, names, put, rows }, [strip, ...more]) => (!isBytes(bytes, strip) || more.length || !areRows(rows) || !isPut(put) || !isList(names, 5000, isFileName) ? null : {
  args: { made: MADE, bytes, names, put, rows }, sizes: () => [],
  make: async ([one]) => {
    const doc = await docOf(bytesIn(one!, bytes)), called = namesIn(doc);
    if (doc.file.depth !== 8 || doc.file.mode !== 3) throw new ToldFailure('In this file the colors are not kept as 8-bit RGB, so nothing in it can be drawn anew. Save a copy from Photoshop with Image > Mode > RGB Color and 8 Bits/Channel, and use that.');
    let found: ReturnType<typeof pairsFor>;
    try { found = pairsFor(doc, names, columnsOf(rows), rows, put); } catch (error) { throw new ToldFailure((error as Error).message.replace(/ For words of your own:.*$/u, '')); }
    const { lost, pairs, unused } = found;
    return { value: { pairs: pairs.map(({ kind, layer, take }) => ({ layer: called.get(layer) ?? layer.path, column: take, kind, isLoose: kind === 'photo' && isLoose(layer), place: placeOf(layer) })), unused, lost, named: nameColumn(names, columnsOf(rows), rows), undrawn: undrawnIn(doc), width: doc.width, height: doc.height }, blocks: [] };
  },
});

const VARIANTS = `const { put, rows, sizes } = JSON.parse(await readText('ask.json'));
const { said, wrong } = await variants(${CARD}, rows, { as: ['psd'], folder: '', put, name: (_, n) => 'row' + String(n).padStart(4, '0'), ...(sizes.length ? { sizes } : {}) });
answer({ say: 'Made.', value: { said, wrong: wrong || [] } });`;
/** For a card that cannot be drawn here: the layered files alone, which Photoshop draws when it opens them (kit/layerSet.ts). `photos`: the layers that take one, and an empty cell is a fault there, as above. */
const WITHOUT_PICTURES = `const { photos, put, rows, todo } = JSON.parse(await readText('ask.json')), valueOf = (row) => ([layer, column]) => {
  if (photos.includes(layer) && !row[column].trim()) throw new Error('“' + layer + '” stays as in the pattern: the cell for it is empty');
  return [layer, row[column]];
};
const list = todo.map((n) => ({ ...rows[n], '§': 'row' + String(n + 1).padStart(4, '0') })), { said, wrong } = await layers(${CARD}).each(list, (row) => Object.fromEntries(Object.entries(put).filter(([, column]) => column in row).map(valueOf(row)))).say('§').save((row) => row['§'] + '.psd');
answer({ say: 'Made.', value: { said, wrong } });`;
/** There the kit names the file first: "To look at: row0001: … row0002: …". */
const LOOKS = /(?:^| )To look at: ([^]*)$/u, LOOK = /(row\d{4}): ([^]*?)(?= row\d{4}: | And \d+ more\.|$)/gu;
const CANNOT_BE_DRAWN = / cannot be drawn here: /u;
const ROW = /^row(\d{4})(?:-(\d+x\d+))?$/u, ROWS = /row(\d{4})(?:-(\d+x\d+))?/gu;
interface MadeRow { readonly row: number; readonly size: string }
/** `isDrawn`: false for a layered file without a finished picture. `isUndrawn`: only the picture of it could not be made. */
interface Finished extends MadeRow { readonly bytes: number; readonly isDrawn: boolean }
interface Refused extends MadeRow { readonly why: string; readonly isUndrawn: boolean }
/** Of these sentences those that name files, each once for each file it names, and the others. The kit lists the names at the end of a sentence. */
function sorted(said: string): { readonly doubts: readonly (MadeRow & { readonly say: string })[]; readonly notes: readonly string[] } {
  const doubts = [...(LOOKS.exec(said)?.[1] ?? '').matchAll(LOOK)].map(([, name = '', say = '']): MadeRow & { readonly say: string } => ({ row: Number(name.slice(3)) - 1, size: '', say })), notes: string[] = [];
  for (const one of notesOf(said.replace(LOOKS, ''))) {
    const files = [...one.matchAll(ROWS)];
    // How many are done, and what is not made: that is told row by row.
    if (/^\d+ of \d+ variants are done/u.test(one) || /^(?:Not made|Left out: )/u.test(one)) continue;
    if (!files.length) { notes.push(one); continue; }
    const say = one.replace(/(?:: | on (?:the photos of )?| of )?row\d{4}[^]*$/u, '').trim();
    for (const [, row, size = ''] of files) doubts.push({ row: Number(row) - 1, size, say: `${say}.` });
  }
  return { doubts, notes };
}
const fileNames = (naming: unknown, rows: readonly ListRow[], names: readonly string[]): string[] => {
  const columns = columnsOf(rows), isGiven = Array.isArray(naming), list = isGiven ? (naming as readonly string[]).map((name) => ({ name })) : rows;
  try {
    const how = isGiven ? ['{name}.psd'] : naming === null ? [] : [`${String(naming)}.psd`], places = rowNames(how, 'card.psd', isGiven ? ['name'] : columns, list, naming === null ? nameColumn(names, columns, rows) : null, true);
    if (naming !== null) checkApart(places, list);
    const taken = new Set<string>();
    // Two rows of one name that nobody asked for get a number, as the kit gives them one.
    return list.map((row, n) => { const { stem } = places.place(row, n + 1); let own = stem; for (let twice = 2; taken.has(nameKey(own)); twice += 1) own = `${stem}-${twice}`; taken.add(nameKey(own)); return own; });
  } catch (error) { throw new ToldFailure((error as Error).message.replace(/^Nothing was made: /u, '').replace(/(?::|,) (?:the count of the rows: )?\.save\(.*$/u, '.').replace(/ or the count of the rows.*$/u, ' or {number}, which counts the rows.')); }
};
const isNaming = (value: unknown): value is string | null | readonly string[] => value === null || isName(value) || isList(value, MOST_ROWS, (one): one is string => isText(one, 500));
/**
 * `naming`: 'card {sku}', a name for each row, or null for the column that is another one in each row. `from`, `to`: the rows of the whole list that this
 * call makes. `layered`: null where each gets its finished picture, and else, for the layered files alone, the layers that take a photo.
 */
const variantsTool = (boxes: DeskBoxes): NamedTool => ({ bytes, from, layered, naming, pictures, put, rows, sizes, to }, [strip, photos, ...more]) => {
  if (!isBytes(bytes, strip) || more.length || !areRows(rows) || !isPut(put) || !isNaming(naming) || (Array.isArray(naming) && naming.length !== rows.length) || !arePictures(pictures, photos)) return null;
  if (!(layered === null || (isList(layered, MOST_ROWS, isName) && Array.isArray(sizes) && !sizes.length))) return null;
  if (!isWhole(from, 0, rows.length - 1) || !isWhole(to, from + 1, rows.length) || !isList(sizes, MOST_SIZES, (one): one is string => isText(one, 20) && /^\d{2,5}x\d{2,5}$/u.test(one))) return null;
  return {
    args: { made: MADE, bytes, from, layered, naming, pictures, put, rows, sizes, to },
    make: async ([one, other], signal) => {
      const card = bytesIn(one!, bytes), given = picturesIn(pictures, other), names = pictures.map(({ name }) => name), called = fileNames(naming, rows, names), todo = Array.from({ length: to - from }, (_, n) => from + n);
      // Without the columns that go nowhere: the kit would look for a layer for each of them, also for one that is to stay as it is.
      const taken = new Set(Object.values(put)), cells = rows.map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => taken.has(column))));
      const each = Math.max(1, Math.min(Math.floor(MOST_A_PROGRAM / Math.max(1, sizes.length)), Math.ceil(todo.length / boxes.most))), ask = asJson({ put, rows: cells, sizes });
      const outcomes = await Promise.all(chunksOf(cells.map((row) => photosOfRow(names, row)), todo, each).map((part) => boxes.run(layered ? WITHOUT_PICTURES : VARIANTS, { [cardOf(card)]: { bytes: card }, ...(layered ? { 'ask.json': asJson({ photos: layered, put, rows: cells, todo: part }) } : { 'ask.json': ask, [PART_FILE]: { bytes: partBytes(part) } }), ...given }, signal)));
      const made: Finished[] = [], left: Refused[] = [], doubts: (MadeRow & { readonly say: string })[] = [], notes = new Set<string>(), blocks: Uint8Array[] = [];
      for (const outcome of outcomes) {
        const { said, wrong } = answered<{ readonly said: string; readonly wrong: readonly string[] }>(outcome), found = sorted(said);
        for (const result of outcome.results) {
          const [, row, size = ''] = result.kind === 'photoshop' ? ROW.exec(result.name.replace(/\.ps[db]$/u, '')) ?? [] : [];
          if (row === undefined || result.kind !== 'photoshop') continue;
          const { file } = layered ? await docOf(ownOf(result.bytes)) : { file: null }, isDrawn = !file || !isMarkedOld(file), own = isDrawn ? result.bytes : withoutOldPicture(file);
          made.push({ row: Number(row) - 1, size, bytes: own.length, isDrawn }); blocks.push(own);
          for (const note of result.notes) if (!IS_OLD.test(note)) notes.add(note);
        }
        for (const one of wrong) { const [, name = '', why = ''] = /^(\S+) \(([^]*)\)$/u.exec(one) ?? [], [, row, size = ''] = ROW.exec(name) ?? []; if (row !== undefined) left.push({ row: Number(row) - 1, size, why, isUndrawn: CANNOT_BE_DRAWN.test(why) }); }
        doubts.push(...found.doubts);
        for (const note of found.notes) notes.add(note);
      }
      return { value: { names: called, made, left, doubts, notes: [...notes] }, blocks };
    },
    sizes: ({ made }) => (Array.isArray(made) ? made.map((one: unknown) => (isRecord(one) && isWhole(one.bytes, 1, MOST_FILE) ? one.bytes : -1)) : []),
  };
};

/** Of several ways to write each text the one that comes out largest in the place; of two that are nearly as large the first. */
const SET_WORDS = `const { asked, height, how, least, most, width } = JSON.parse(await readText('ask.json')), PROBE = 100, set = [];
for (const [n, ways] of asked.entries()) {
  let best = null;
  for (const text of ways) {
    const probe = words(text, { ...how, size: PROBE });
    let size = Math.min(most, Math.floor(PROBE * 10 * Math.min(width / probe.width, height / probe.height)) / 10), made = null;
    for (; size >= least; size = Math.floor(size * 9.8) / 10) { made = words(text, { ...how, size }); if (made.width <= width && made.height <= height) break; made = null; }
    if (made && (!best || size > best.size * 1.05)) best = { made, size, text };
  }
  if (best) savePicture(best.made, n + '.png');
  set.push(best && { text: best.text, size: best.size, left: best.made.left, top: best.made.top, width: best.made.width, height: best.made.height });
}
answer({ say: 'Set.', value: set });`;
const LETTERS_OF_CODE = /courier|mono/iu;
/** Shorter and shorter in the middle, where names of files differ least. */
const shortened = (text: string): string[] => [text, ...[0.8, 0.64, 0.5, 0.4, 0.3, 0.2, 0.12].flatMap((share) => { const many = Math.floor([...text].length * share); return many >= 4 ? [`${[...text].slice(0, Math.ceil(many / 2)).join('').trimEnd()}…${[...text].slice(-Math.floor(many / 2)).join('').trimStart()}`] : []; })];
/** `lines`: at most so many; 0 for one line that is made shorter where it has no room. */
const setTool = (boxes: DeskBoxes): NamedTool => ({ bold, color, font, height, least, lines, most, texts, width }, [...none]) => {
  if (none.length || !isList(texts, MOST_ROWS, (one): one is string => isText(one, MOST_WORDS) && one.trim().length > 0) || !texts.length || !isWhole(width, 1, 30_000) || !isWhole(height, 1, 30_000) || !isIn(least, 4, 4000) || !isIn(most, least, 4000) || !isWhole(lines, 0, 6)) return null;
  if (typeof bold !== 'boolean' || typeof color !== 'string' || !/^#[0-9a-f]{6}$/u.test(color) || !isName(font)) return null;
  const how = { bold, color, font };
  return {
    args: { made: MADE, ...how, height, least, lines, most, texts, width },
    make: async (_, signal) => {
      const asked = texts.map((text) => { const said = LETTERS_OF_CODE.test(font) ? text : typeset(text); return lines === 0 ? shortened(said.replaceAll(/\s+/gu, ' ').trim()) : breaksOf(said, lines).map((one) => one.join('\n')); });
      const outcome = await boxes.run(SET_WORDS, { 'ask.json': asJson({ asked, height, how, least, most, width }) }, signal), set = answered<readonly (Size | null)[]>(outcome), pictures = new Map(outcome.results.map((one) => [one.kind === 'layer' ? '' : one.name, one.bytes]));
      return { value: { set }, blocks: set.flatMap((one, n) => (one ? [pictures.get(`${n}.png`)!] : [])) };
    },
    sizes: ({ set }) => (Array.isArray(set) ? set.flatMap((one: unknown) => (isRecord(one) ? [Number(one.width) * Number(one.height) * 4] : [])) : []),
  };
};

export const layeredTools = (boxes: DeskBoxes, { of }: Rounds): Readonly<Record<string, NamedTool>> => ({ layered: listTool, layered_take: takeTool, layered_set: of(changeTool(boxes)), rows: rowsTool, pairs: pairsTool, variants: of(variantsTool(boxes)), fit: setTool(boxes) });
