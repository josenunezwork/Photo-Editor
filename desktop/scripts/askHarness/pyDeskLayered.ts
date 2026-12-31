/**
 * What cg.layered, cg.variants and the words of cg.fit and cg.sheet reach in the app: the kit's own `layers(…).set`, `variants` and `words`. Reading
 * a file and finding the layer of each column is done here; whatever sets words runs in the closed box, by the programs below, which never change.
 */
import { isFrame, PICTURE } from '@/lib/automation/programBox/kit/intoPlace';
import { makeCommands } from '@/lib/automation/programBox/kit/commands';
import type { ListRow } from '@/lib/automation/programBox/kit/filledPattern';
import type { KitFolder } from '@/lib/automation/programBox/kit/folder';
import type { Doc, Layer } from '@/lib/automation/programBox/kit/kit';
import { namesIn } from '@/lib/automation/programBox/kit/layerList';
import { breaksOf, typeset } from '@/lib/automation/programBox/kit/lettering/type';
import { checkApart, rowNames } from '@/lib/automation/programBox/kit/rowNames';
import { chunksOf, partBytes, PART_FILE, photosOfRow } from '@/lib/automation/programBox/kit/variantChunks';
import { nameColumn, pairsFor, readRows } from '@/lib/automation/programBox/kit/variants';
import { nameKey } from '@/lib/automation/programBox/fileNames';
import type { ProgramBoxGiven, ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';

import { ToldFailure, type DeskPicture, type NamedTool } from '../pydesk/deskToolsPort';
import { isRecord } from '../pydesk/frames';
import type { BoxFiles, DeskBoxes } from './pyDeskBoxes';
import type { Rounds } from './pyDeskRounds';

/** Goes into the print of each call: raise it when a function behind these gives something else, or old answers are given out for new ones. */
const MADE = 1;
const MOST_FILE = 480 * 1024 * 1024, MOST_ROWS = 1000, MOST_COLUMNS = 60, MOST_CELL = 5000, MOST_SIZES = 12, MOST_WORDS = 400;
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

/** The file outside of the box: whoever asks changes no words in it. */
async function docOf(bytes: Uint8Array<ArrayBuffer>): Promise<Doc> {
  const name = cardOf(bytes), folder: KitFolder = { names: [name], open: null, results: [], print: () => undefined, letters: () => null, read: () => Promise.resolve(bytes), readLayer: () => Promise.reject(new Error('No picture is open.')) };
  try { return await (makeCommands(folder).names.openFile as (name: string) => Promise<Doc>)(name); } catch (error) { throw new ToldFailure((error as Error).message.replaceAll(`“${name}”`, 'The file')); }
}
const placeOf = ({ bottom, left, right, top }: Layer): readonly number[] => [left, top, right, bottom];
/** A photo that stands there free, without a ground, is no frame that another photo can fill. */
function isLoose(layer: Layer): boolean {
  if (layer.kind !== 'picture' || layer.hasMask || layer.clipping) return false;
  try { return !isFrame(layer.picture()); } catch { return false; }
}
function listed(doc: Doc): Readonly<Record<string, unknown>> {
  const names = namesIn(doc);
  return {
    width: doc.width, height: doc.height,
    layers: doc.all().map((layer) => ({ name: names.get(layer) ?? layer.path, kind: layer.kind, text: layer.text, font: layer.fonts[0] ?? null, size: layer.fontSize, color: layer.color, opacity: layer.opacity, hidden: !layer.shown, group: layer.parent?.path ?? null, place: placeOf(layer) })),
  };
}
const listTool: NamedTool = ({ bytes }, [strip, ...more]) => (!isBytes(bytes, strip) || more.length ? null : {
  args: { made: MADE, bytes }, make: async ([one]) => { const doc = await docOf(bytesIn(one!, bytes)); return { value: { ...listed(doc), notes: doc.noted }, blocks: [] }; }, sizes: () => [],
});

/** One sentence each, without what stands for the words of the kit's own report. */
const notesOf = (said: string, more: readonly string[] = []): string[] => [...new Set([...said.replace('§', '').split(/(?<=[.!?]) (?=[\p{Lu}“])/u), ...more].map((one) => one.trim()).filter(Boolean))];
const CARD = 'files.find((name) => /^card\\.ps[db]$/u.test(name))';
const answered = <T>({ answer }: ProgramBoxOutcome): T => { if (!answer) throw new Error('The box gave no answer.'); return answer.value as T; };

/** A new picture is handed over as what a function makes of the old one: as large as that, it goes back to the pixel. Moved is by the number of a layer in the list. */
const CHANGE = `const { moves, set } = JSON.parse(await readText('ask.json')), card = ${CARD}, ending = card.slice(-4);
let now = card, said = '';
if (set.length) {
  const made = await layers(card).set(Object.fromEntries(set.map(([name, value]) => [name, value !== null && typeof value === 'object' ? () => readPicture(value.picture) : value]))).say('§').save('set' + ending);
  now = 'set' + ending; said = made.said;
}
if (moves.length) {
  const doc = await openFile(now), all = doc.all();
  for (const [n, left, top] of moves) all[n].move({ left, top });
  doc.saveCopy('moved' + ending);
}
answer({ say: 'Done.', value: said });`;
type Value = string | boolean | null | { readonly picture: string };
const isPair = (value: unknown): value is readonly [string, Value] => Array.isArray(value) && value.length === 2 && isName(value[0]) && (value[1] === null || typeof value[1] === 'boolean' || isText(value[1], MOST_CELL) || (isRecord(value[1]) && isFileName(value[1].picture)));
const isMove = (value: unknown): value is readonly [number, number, number] => Array.isArray(value) && value.length === 3 && isWhole(value[0], 0, 100_000) && isWhole(value[1], -30_000, 30_000) && isWhole(value[2], -30_000, 30_000);
const changeTool = (boxes: DeskBoxes): NamedTool => ({ bytes, moves, pictures, set }, [strip, photos, ...more]) => {
  if (!isBytes(bytes, strip) || more.length || !isList(set, MOST_ROWS, isPair) || !isList(moves, MOST_ROWS, isMove) || !(set.length || moves.length) || !arePictures(pictures, photos)) return null;
  return {
    args: { made: MADE, bytes, moves, pictures, set },
    make: async ([one, other], signal) => {
      const card = bytesIn(one!, bytes), outcome = await boxes.run(CHANGE, { [cardOf(card)]: { bytes: card }, 'ask.json': asJson({ moves, set }), ...picturesIn(pictures, other) }, signal), last = outcome.results.findLast((result) => result.kind === 'photoshop');
      if (!last) throw new Error('The box gave no file.');
      const made = Uint8Array.from(last.bytes);
      return { value: { ...listed(await docOf(made)), bytes: made.length, notes: notesOf(answered<string>(outcome), last.notes) }, blocks: [made] };
    },
    sizes: ({ bytes: size }) => (isWhole(size, 1, MOST_FILE) ? [size] : []),
  };
};

/** A list as a person saved it: its separator, its quotes and its empty lines are read as everywhere in the app. */
const rowsTool: NamedTool = ({ name, text }, [...none]) => (none.length || !isText(text, 3_000_000) || !isName(name) ? null : {
  args: { made: MADE, name, text }, sizes: () => [],
  make: async () => { try { const { columns, rows } = await readRows({ readText: () => Promise.resolve(text) }, name, 'cg.variants'); return { value: { columns, rows }, blocks: [] }; } catch (error) { throw new ToldFailure((error as Error).message.replace(/ Read it with readText.*$/u, ' Give each column a name of its own.')); } },
});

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
    return { value: { pairs: pairs.map(({ kind, layer, take }) => ({ layer: called.get(layer) ?? layer.path, column: take, kind, isLoose: kind === 'photo' && isLoose(layer), place: placeOf(layer) })), unused, lost, width: doc.width, height: doc.height }, blocks: [] };
  },
});

const VARIANTS = `const { put, rows, sizes } = JSON.parse(await readText('ask.json'));
const { said, wrong } = await variants(${CARD}, rows, { as: ['psd'], folder: '', put, name: (_, n) => 'row' + String(n).padStart(4, '0'), ...(sizes.length ? { sizes } : {}) });
answer({ say: 'Made.', value: { said, wrong: wrong || [] } });`;
const ROW = /^row(\d{4})(?:-(\d+x\d+))?$/u, ROWS = /row(\d{4})(?:-(\d+x\d+))?/gu;
interface MadeRow { readonly row: number; readonly size: string }
/** Of these sentences those that name files, each once for each file it names, and the others. The kit lists the names at the end of a sentence. */
function sorted(said: string): { readonly doubts: readonly (MadeRow & { readonly say: string })[]; readonly notes: readonly string[] } {
  const doubts: (MadeRow & { readonly say: string })[] = [], notes: string[] = [];
  for (const one of notesOf(said)) {
    const files = [...one.matchAll(ROWS)];
    // How many are done, and what is not made: that is told row by row.
    if (/^\d+ of \d+ variants are done/u.test(one) || /^Not made/u.test(one)) continue;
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
/** `naming`: 'card {sku}', a name for each row, or null for the column that is another one in each row. `from`, `to`: the rows of the whole list that this call makes. */
const variantsTool = (boxes: DeskBoxes): NamedTool => ({ bytes, from, naming, pictures, put, rows, sizes, to }, [strip, photos, ...more]) => {
  if (!isBytes(bytes, strip) || more.length || !areRows(rows) || !isPut(put) || !isNaming(naming) || (Array.isArray(naming) && naming.length !== rows.length) || !arePictures(pictures, photos)) return null;
  if (!isWhole(from, 0, rows.length - 1) || !isWhole(to, from + 1, rows.length) || !isList(sizes, MOST_SIZES, (one): one is string => isText(one, 20) && /^\d{2,5}x\d{2,5}$/u.test(one))) return null;
  return {
    args: { made: MADE, bytes, from, naming, pictures, put, rows, sizes, to },
    make: async ([one, other], signal) => {
      const card = bytesIn(one!, bytes), given = picturesIn(pictures, other), names = pictures.map(({ name }) => name), called = fileNames(naming, rows, names), todo = Array.from({ length: to - from }, (_, n) => from + n);
      const each = Math.max(1, Math.min(Math.floor(MOST_A_PROGRAM / Math.max(1, sizes.length)), Math.ceil(todo.length / boxes.most))), ask = asJson({ put, rows, sizes });
      const outcomes = await Promise.all(chunksOf(rows.map((row) => photosOfRow(names, row)), todo, each).map((part) => boxes.run(VARIANTS, { [cardOf(card)]: { bytes: card }, 'ask.json': ask, [PART_FILE]: { bytes: partBytes(part) }, ...given }, signal)));
      const made: (MadeRow & { readonly bytes: number })[] = [], left: (MadeRow & { readonly why: string })[] = [], doubts: (MadeRow & { readonly say: string })[] = [], notes = new Set<string>(), blocks: Uint8Array[] = [];
      for (const outcome of outcomes) {
        const { said, wrong } = answered<{ readonly said: string; readonly wrong: readonly string[] }>(outcome), found = sorted(said);
        for (const result of outcome.results) {
          const [, row, size = ''] = result.kind === 'photoshop' ? ROW.exec(result.name.replace(/\.ps[db]$/u, '')) ?? [] : [];
          if (row === undefined || result.kind !== 'photoshop') continue;
          made.push({ row: Number(row) - 1, size, bytes: result.bytes.length }); blocks.push(result.bytes);
          for (const note of result.notes) notes.add(note);
        }
        for (const one of wrong) { const [, name = '', why = ''] = /^(\S+) \(([^]*)\)$/u.exec(one) ?? [], [, row, size = ''] = ROW.exec(name) ?? []; if (row !== undefined) left.push({ row: Number(row) - 1, size, why }); }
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

export const layeredTools = (boxes: DeskBoxes, { of }: Rounds): Readonly<Record<string, NamedTool>> => ({ layered: listTool, layered_set: of(changeTool(boxes)), rows: rowsTool, pairs: pairsTool, variants: of(variantsTool(boxes)), fit: setTool(boxes) });
