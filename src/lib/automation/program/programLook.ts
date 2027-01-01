/**
 * The two looks a writer gets, for the app and for the runner that measures models: the files before it writes, and what its
 * program made of them. The looking itself runs in the closed box (src/lib/automation/programBox/kit/looks.ts), so no Photoshop file is
 * opened outside it; here is only what is handed over and the words around it.
 */
import type { Front, ProgramBoxGiven, ProgramBoxOutcome, ProgramBoxResult, ProgramBoxVariant } from '@/lib/automation/programBox/programBox';
import { runProgramInBox, type ProgramBoxPort } from '@/lib/automation/programBox/programBoxRun';

import { groupsOf, isPicture, MANY, MOST_SEEN, movesInWords, namesOf, numbersFor, sourcesOf, touchedBy } from '@/lib/automation/programBox/manyNames';
import { leftOverIn, listsAsPhotos } from '@/lib/automation/programBox/leftOver';
import type { SeenPicture } from './programTask';
import { oneLine } from '@/lib/automation/programBox/fileNames';
import { asData, beginningOf, CAREFUL, signsOf } from '@/lib/automation/programBox/seenWords';
import { textOf } from '@/lib/automation/programBox/wordFiles';

export interface Look { readonly words: string; readonly pictures: readonly SeenPicture[] }
type Read = (name: string) => Promise<ProgramBoxGiven | null>;
export interface LookTools {
  readonly port: ProgramBoxPort;
  readonly readFile: Read;
  readonly jpeg: (picture: { readonly width: number; readonly height: number; readonly bytes: Uint8Array }) => Promise<Uint8Array<ArrayBuffer>>;
  readonly signal?: AbortSignal;
  /** The pixels of a picture that is held as a file. */
  readonly unpack?: (file: Blob) => Promise<ProgramBoxGiven | null>;
}

/** The app writes these programs itself, in the words of front 3, and says so with each: whatever a writer is told, they run as they are. */
const OWN_FRONT = 3;
async function look({ jpeg, port, signal }: LookTools, files: readonly string[], program: string, readFile: Read): Promise<Look> {
  const { printed, results } = await runProgramInBox(port, { folder: { files, open: null }, program, front: OWN_FRONT, readFile }, signal), pictures: SeenPicture[] = [];
  // A sheet is called by its place and what it shows; the names of many files come as a text of their own.
  for (const one of results) if (one.kind === 'picture') { const shows = one.name.replace(/^\d+ |\.jpg$/gu, ''); pictures.push({ jpeg: await jpeg(one), width: one.width, height: one.height, ...(shows ? { shows } : {}) }); }
  return { words: [...results.flatMap(one => (one.kind === 'file' ? [new TextDecoder().decode(one.bytes)] : [])), printed].filter(Boolean).join('\n'), pictures };
}

/** `each`: every one of a few photos as a picture of its own, for a writer that reads places off them; `front`: the one that writer is told, for it says how large they are shown and what a place counts. */
export const lookAtFiles = (tools: LookTools, files: readonly string[], each = false, front: Front = 3): Promise<Look> => look(tools, files, each ? `await showGiven({each: true${front === 4 ? ', front: 4' : ''}});` : 'await showGiven();', tools.readFile);

/** Every word in several Photoshop files, a line for each: a writer sees one of many alike, and whoever checks its answer needs all. Empty for one file, which is told whole. */
export async function wordsInFiles({ port, readFile, signal }: Pick<LookTools, 'port' | 'readFile' | 'signal'>, files: readonly string[]): Promise<string> {
  const many = files.filter((name) => isPhotoshop(name));
  if (many.length < 2) return '';
  const { results } = await runProgramInBox(port, { folder: { files: many, open: null }, readFile, front: OWN_FRONT, program: `const lines = []; for (const name of files) { try { const doc = await openFile(name); lines.push(name + ': ' + doc.all().filter((one) => one.text !== null || !one.shown).map((one) => one.path + (one.shown ? '' : ' (not seen)') + (one.text === null ? '' : ' “' + one.text.replace(/\\s+/g, ' ') + '”')).join(', ')); } catch { lines.push(name + ': cannot be read'); } } saveFile(lines.join('\\n'), 'words.txt');` }, signal);
  return results.flatMap((one) => (one.kind === 'file' ? [new TextDecoder().decode(one.bytes)] : [])).join('\n');
}

const isTable = (name: string): boolean => /\.(?:csv|tsv|txt)$/iu.test(name);
const isPhotoshop = (name: string): boolean => /\.ps[db]$/iu.test(name), endingOf = (name: string): string => /\.[^./]+$/u.exec(name)?.[0] ?? '';

/** The given Photoshop file these bytes are: the one it was made of, or, when no name tells that, any of a few. A file nobody changed is written back byte for byte, whatever its new name. */
async function copyOf(bytes: Uint8Array, from: string | null, given: readonly string[], readFile: Read): Promise<string | null> {
  for (const name of from === null ? given.filter(isPhotoshop).slice(0, 12) : [from]) {
    const file = await readFile(name);
    if (file && 'bytes' in file && file.bytes.byteLength === bytes.byteLength && file.bytes.every((byte, at) => byte === bytes[at])) return name;
  }
  return null;
}

/** A large result is held as a file (packedPictures.ts). */
const bytesOf = async ({ bytes, packed }: ProgramBoxResult): Promise<Uint8Array> => (packed ? new Uint8Array(await packed.file.arrayBuffer()) : bytes);

/** Results compared at once. The box takes 1000 files, each result is two, and the folders have some. */
const ROWS_AT_ONCE = 350;

/** Pictures a program saved only to look at them: so few, none like a given one. */
const SHEETS_TO_LOOK_AT = 6;
/** Many photos sorted into folders, with the numbers they had: seen together, one in the wrong place stands out. */
function foldersOf(results: readonly ProgramBoxResult[], given: readonly string[]): [string, { readonly from: string; readonly number: string }[]][] {
  const { of } = numbersFor(given), moves = results.flatMap(one => (one.kind === 'move' && one.name.includes('/') && isPicture(one.from) && !isPhotoshop(one.from) ? [{ from: one.from, number: of.get(one.from) ?? '', to: one.name.split('/').slice(0, -1).join('/') }] : []));
  return moves.length > MANY && moves.length <= MOST_SEEN ? groupsOf(moves, ({ to }) => to) : [];
}

interface VariantResult { readonly one: Extract<ProgramBoxResult, { kind: 'picture' | 'photoshop' }>; readonly of: string; readonly places: ProgramBoxVariant['places'] }
/** Of more than this a writer sees half of these by size of what differs, where the longest words are, and half spread evenly; code has checked all. */
const MOST_ON_SHEETS = 60;
function extremes(rows: readonly VariantResult[]): VariantResult[] {
  if (rows.length <= MOST_ON_SHEETS) return [...rows];
  const area = ({ places }: VariantResult): number => places!.reduce((sum, one) => sum + (one.right - one.left) * (one.bottom - one.top), 0);
  const largest = new Set([...rows].sort((a, b) => area(b) - area(a)).slice(0, MOST_ON_SHEETS / 2)), rest = rows.filter((one) => !largest.has(one)), step = rest.length / (MOST_ON_SHEETS / 2);
  for (let n = 0; n < MOST_ON_SHEETS / 2; n += 1) largest.add(rest[Math.floor(n * step)]!);
  return rows.filter((one) => largest.has(one));
}

/** Each once: the flat picture where there is one, else the layered file. `large`: these numbers of the sheets, whole. */
async function lookAtVariants(tools: LookTools, variants: readonly VariantResult[], large: readonly number[] = []): Promise<Look> {
  const seen: Look[] = [];
  for (const [of, some] of groupsOf(variants, (one) => one.of)) {
    const bare = (name: string): string => name.replace(/\.[^./]+$/u, ''), once = new Map<string, VariantResult>();
    for (const one of some) if (one.places && (!once.has(bare(one.one.name)) || one.one.kind === 'picture')) once.set(bare(one.one.name), one);
    const handed = new Map<string, () => Promise<ProgramBoxGiven | null>>([['pattern' + endingOf(of), () => tools.readFile(of)]]);
    const rows = extremes([...once.values()]).map(({ one, places }, n) => {
      const now = `now/${n.toString()}${endingOf(one.name)}`;
      handed.set(now, one.kind === 'picture' ? pixelsOf(tools, one) : async () => ({ bytes: await bytesOf(one) }));
      return { name: oneLine(bare(one.name)), now, places };
    });
    if (rows.length > 0) seen.push(await look(tools, [...handed.keys()], `await showVariants(${JSON.stringify({ name: of, now: 'pattern' + endingOf(of) })}, ${JSON.stringify(rows)}, ${JSON.stringify({ count: once.size, large })});`, (name) => handed.get(name)?.() ?? Promise.resolve(null)));
  }
  return { words: seen.map(({ words }) => words).join('\n'), pictures: seen.flatMap(({ pictures }) => pictures) };
}
/** Some of many files made from one, large, by their numbers on the sheets. */
export async function lookLarge(tools: LookTools, { results }: ProgramBoxOutcome, numbers: readonly number[]): Promise<Look> {
  return lookAtVariants(tools, results.flatMap((one) => ((one.kind === 'picture' || one.kind === 'photoshop') && one.variant ? [{ one, ...one.variant }] : [])), numbers);
}
const pixelsOf = (tools: LookTools, one: Extract<ProgramBoxResult, { kind: 'picture' | 'layer' }>) => (): Promise<ProgramBoxGiven | null> => (one.packed ? tools.unpack?.(one.packed.file) ?? Promise.resolve(null) : Promise.resolve({ width: one.width, height: one.height, data: one.bytes }));

/** `open`: how the open photo looks, small, and how wide it really is. New layers are shown on it. */
export async function lookAtOutcome(tools: LookTools, given: readonly string[], { answer, printed, results: all }: ProgramBoxOutcome, open: { readonly picture: ProgramBoxGiven; readonly width: number } | null = null): Promise<Look> {
  // Files the kit made from one layered file have a look of their own; what the program made besides is looked at as always.
  const variants = all.flatMap((one) => ((one.kind === 'picture' || one.kind === 'photoshop') && one.variant && given.includes(one.variant.of) ? [{ one, ...one.variant }] : [])), results = all.filter((one) => !variants.some((variant) => variant.one === one));
  const handed = new Map<string, () => Promise<ProgramBoxGiven | null>>(), rows: object[] = [], said: string[] = [], layers: object[] = [], layerNames: string[] = [];
  const hand = (folder: string, name: string, read: () => Promise<ProgramBoxGiven | null>): string => { const as = `${folder}/${handed.size.toString()}${endingOf(name)}`; handed.set(as, read); return as; };
  const comesFrom = sourcesOf(results, given), named = sourcesOf(results.map(({ name }) => name), given), made = results.filter(({ kind }) => kind === 'picture' || kind === 'photoshop'), isLook = !answer && made.length > 0 && made.length <= SHEETS_TO_LOOK_AT && made.every(one => one.kind === 'picture' && named(one.name) === null);
  const pixels = (one: Extract<ProgramBoxResult, { kind: 'picture' | 'layer' }>) => pixelsOf(tools, one);
  said.push(...movesInWords(results.flatMap(one => (one.kind === 'move' ? [one] : []))));
  for (const result of results) {
    if (result.kind === 'move') continue;
    if (result.kind === 'file') {
      const bytes = await bytesOf(result), text = textOf(result.name, bytes);
      said.push(`${result.name}, new:\n${text === null ? `${bytes.length.toString()} bytes, not shown here` : asData(beginningOf(text))}`);
    }
    else if (result.kind === 'layer') { layerNames.push(`“${result.name}”`); layers.push({ now: hand('now', 'layer.png', pixels(result)), left: result.left, top: result.top, width: result.width, opacity: result.opacity, blendMode: result.blendMode }); }
    else {
      const from = comesFrom(result.name), same = result.kind === 'photoshop' ? await copyOf(await bytesOf(result), from, given, tools.readFile) : result.packed?.same ?? null;
      rows.push({ name: result.name, from: from && oneLine(from), same: same && oneLine(same), now: hand('now', result.name, result.kind === 'picture' ? pixels(result) : async () => ({ bytes: await bytesOf(result) })), before: from === null ? null : hand('before', from, () => tools.readFile(from)), ...(isLook ? { isLook } : {}), ...(result.kind === 'photoshop' && result.notes.length > 0 ? { notes: result.notes } : {}) });
    }
  }
  const folders = foldersOf(results, given).map(([folder, some]) => ({ folder, photos: some.map(({ from, number }) => ({ number, now: hand('sorted', from, () => tools.readFile(from)) })) }));
  if (folders.length > 0) said.push(`Each of the folders is on a sheet of its own (${folders.map(({ folder }) => folder).join(', ')}): does each picture belong with the others of its folder?`);
  if (layers.length > 0) rows.push({ name: `The open picture with ${layerNames.join(', ')}`, from: null, now: '', layers, of: open?.width, before: open ? hand('before', 'open.png', () => Promise.resolve(open.picture)) : null });
  let seen: Look = { words: '', pictures: [] };
  for (let at = 0; at < Math.max(rows.length, folders.length > 0 ? 1 : 0); at += ROWS_AT_ONCE) {
    const some = JSON.stringify(rows.slice(at, at + ROWS_AT_ONCE)), sorted = JSON.stringify(at === 0 ? folders : []), files = [...handed.keys()].filter(name => some.includes(`"${name}"`) || sorted.includes(`"${name}"`));
    const part = await look(tools, files, `await showCameOut(${some}, ${sorted});`, name => handed.get(name)?.() ?? Promise.resolve(null));
    // The first ones are told and shown; of the others a writer needs what is wrong with them.
    seen = at === 0 ? part : { ...seen, words: [seen.words, ...signsOf(part.words)].filter(Boolean).join('\n') };
  }
  const many = variants.length > 0 ? await lookAtVariants(tools, variants) : null;
  if (many) seen = { words: [many.words, seen.words].filter(Boolean).join('\n'), pictures: [...many.pictures, ...seen.pictures] };
  const touched = new Set([...touchedBy(results, given), ...variants.map(({ of }) => of), ...(variants.length > 0 ? given.filter(isPicture) : [])]), left = given.filter(name => !touched.has(name));
  if (results.length > 0 && left.length > 0) said.push(`Nothing new was made of${left.length > MANY ? ` (${left.length.toString()})` : ''}: ${namesOf(left, 200)}.`);
  // Only a list that is there as words: names come from it or they do not.
  const names = results.flatMap(one => ((one.kind === 'move' || one.kind === 'picture') && answer?.did === 'done' ? [{ name: one.name, from: one.kind === 'move' ? one.from : comesFrom(one.name) }] : [])), ours: string[] = [];
  if (names.length > 0 && left.some(isPicture)) for (const name of given.filter(isTable).slice(0, 4)) {
    const file = await tools.readFile(name), text = file && 'bytes' in file ? textOf(name, file.bytes) : null, sign = text === null ? null : leftOverIn({ name, text }, names, left, answer?.say);
    if (sign) ours.push(`${CAREFUL}${sign}`);
  }
  ours.push(...listsAsPhotos(given, answer, results).map((sign) => `${CAREFUL}${sign}`));
  return {
    // The signs stand at the end of what the box tells, so what the app adds comes before them.
    words: [
      answer ? `It ran to its end. It answered ${JSON.stringify(answer)}.` : 'It ended without `answer`, so nothing it made is kept.',
      printed ? `It printed:\n${asData(printed)}` : '',
      all.length > 0 ? `What came out, compared by program with what was given:\n${[asData(said.join('\n')), seen.words, ...ours].filter(Boolean).join('\n')}` : ['It made no file and changed nothing.', ...ours].join('\n'),
    ].filter(Boolean).join('\n'),
    pictures: seen.pictures,
  };
}
