/** The names a program finds, besides those of files and layers (kit.ts). `PAGE.md` is all a writer is told of them. */
import { dimensionText } from '@/lib/shell/copyFormat';
import type { PixelKit, pixelKit } from '@/lib/automation/programBox/pixelKit/pixelKit';
import type { BoxStart, ProgramBoxFacts } from '@/lib/automation/programBox/programBox';
import { isCutsOnly } from '@/lib/automation/programBox/isCutsOnly';
import { isKeptName, KEPT, KEPT_LIST, nameOfOut, type KeptSaid } from '@/lib/automation/programBox/keptNames';
import type { CountedAs } from '@/lib/automation/programBox/seenUnit';
import { CAREFUL } from '@/lib/automation/programBox/seenWords';
import { isStandInAnswer } from '@/lib/automation/programBox/standIn';
import { noWords, textOf } from '@/lib/automation/programBox/wordFiles';

import { Doc, neverPainted } from './kit';
import { groupDoubles, smallCopyOf, type SmallCopy } from './doubles';
import { isCutShort } from './finished';
import { checkNames, findName, giveResult, movesOf, quoted, waitable, type KitFolder, type KitResult } from './folder';
import { blankPicture, checkedPicture, cut, fill, inRange, readColor, resize, type Picture } from './pictures';
import { inLight } from './placeLight';
import { turnTo } from './levelTurn';
import { layered, type LayeredHow } from './layered';
import { row } from './layout';
import { sheet } from './lettering/sheet';
import { typeset } from './lettering/type';
import { rememberWords } from './textLayer';
import { pointAt, writeAs, type Ways } from './lettering/ways';
import { widen } from './ground';
import { newGround, type GroundOptions } from './newGround';
import { fit, type FitHow, type Shape } from './fit';
import { qualityOf } from './fileWeight';
import { standSet, type StandSetOptions } from './standSet';
import { together, type TogetherOptions } from './together';
import type { Told } from './told';
import { keepFor } from './keep';
import { fileOf, known, MOST_KEEP, photoTools, refOf, seenAsIs, type AskTool, type CutThing } from './photoTools';
import { clear } from './clear';
import { printOn, type PrintOptions } from './printOn';
import { Mask, maskOf } from './maskOf';
import { SCOPE_4, type DataNames, type TrialNames } from './lineFront';
import { inWordsOf, LEFT_SCOPE_4, noCommand, retold, spoken, spokenAll } from './lineNames';
import { lineMemory } from './lineKept';
import { hasApart, photoChains, Work, type ChainCommands, type Chains } from './photoChain';
import { recolor } from './recolor';
import { Found, foundThings, laidBack, withoutThing } from './found';
import { outlinesOf } from './maskLines';
import { boxIn, isOutline } from './places';
import { reword, type RewordOptions } from './reword';
import { arrange as arrangeSet, shadow, stand, tallest, type ArrangeOptions, type Named } from './setting';
import { isTable, noSlip } from './slips';
import { standingSignsOf } from './standing';
import { straight } from './straight';
import { through } from './through';
import { flat, type FlatHow, type FlatWork } from './flat';
import { followed } from './ownWay';
import { bareGroundOf, type BareGround } from './bareGroundOf';
import { blur, type BlurHow } from './blur';
import { isOneGround } from './oneGround';
import { flatOutline, isPlace, laidOver, seenForLines } from './linePieces';
import { measuring, strictly } from './lineSeen';
import { nowOf, patient, patientPixels } from './lineLater';
import { mendedThere } from './mendedThere';
import { moved, type MoveHow } from './moved';
import { like, LIKE_WAYS, type LikeOptions } from './like';
import { checkBuilt } from './unsure';
import { traced } from './traced';
import { overview } from './overview';
import { showVariants, type VariantRow } from './variantLook';
import type { ListRow } from './filledPattern';
import { LayerSet } from './layerSet';
import { recipeNames, type RecipeNames } from './recipeNames';
import { isPlanName, planResult, TABLE_FILE, tableIn } from './setPlan';
import { partIn, PART_FILE } from './variantChunks';
import { variants, type VariantsHow } from './variants';
import { dpiOn, laidOn, openOn, rememberVariant, variantOf } from './whole';
import { showCameOut, showGiven, type CameOutRow, type FolderRow } from './looks';
import * as records from './records';
import * as own from './ownPlaces';
import { learnLook, withLook } from './exampleLook';
import { joinPsd, splitPsd } from './container';
import { keepsEnding, startsAsPhotoshopFile } from '@/lib/automation/programBox/programBox';
import { readPhotoshopFile } from '@/lib/project/photoshopColorModes';

/** What takes things takes a mask for one, in every program: at the desk, in a set and alone. */
const TAKE_THINGS = ['recolor', 'newGround', 'stand', 'shadow', 'arrange', 'together'] as const;
/** What makes something of a cut thing. */
const BUILDS = ['recolor', 'newGround', 'stand', 'clear', 'shadow', 'arrange', 'savePicture'] as const;
/** Reading takes a moment. Whoever forgets to wait for it is told so, instead of finding nothing in it. */
type Awaiting = <T>(work: Promise<T>, call: string) => Promise<T>;
/** What a program forgot to wait for must not be lost behind “Done”: the commands still at work, and the first one that failed while nobody listened. */
export interface Unfinished { readonly atWork: ReadonlySet<Promise<unknown>>; readonly mistake: () => { readonly error: unknown } | undefined }
function watched(): Unfinished & { readonly awaited: Awaiting } {
  const atWork = new Set<Promise<unknown>>(), failed: { readonly error: unknown; readonly isHeard: () => boolean }[] = [];
  const awaited: Awaiting = (work, call) => {
    let isHeard = false;
    atWork.add(work);
    work.then(() => { atWork.delete(work); }, (error: unknown) => { atWork.delete(work); failed.push({ error, isHeard: () => isHeard }); });
    return waitedFor(work, call, () => { isHeard = true; });
  };
  return { atWork, awaited, mistake: () => failed.find(({ isHeard }) => !isHeard()) };
}
function waitedFor<T>(work: Promise<T>, call: string, hear: () => void): Promise<T> {
  return new Proxy(work, {
    get(target, name) {
      if (name === 'then' || name === 'catch') hear();
      // In a sum, a comparison or a sentence it would be nothing, and nobody would be told.
      const own = name === Symbol.toPrimitive ? null : Reflect.get(target, name) as unknown;
      if ((typeof name === 'symbol' && own !== null) || typeof own === 'function') return typeof own === 'function' ? (own as (...args: unknown[]) => unknown).bind(target) : own;
      throw new Error(`Reading takes a moment: write “await ${call}(…)”.`);
    },
  });
}

const PICTURE = /\.(?:png|jpe?g|webp|tiff?)$/iu, PHOTOSHOP = /\.ps[db]$/iu;

export interface Answer { readonly did: 'done' | 'ask' | 'refuse'; readonly say: string; readonly value: unknown; readonly missing?: readonly string[] }

/** `px` where nobody handed the deep floor in: it is there, and says so whatever is asked of it. */
const NO_PX = new Proxy(Object.freeze({}), { get(own, name, whom) { if (typeof name !== 'string' || name === 'then' || name === 'toJSON') return Reflect.get(own, name, whom) as unknown; throw new Error(`px is not loaded here, so px.${name} cannot run. Code of your own does it on the pixels: photo.own((picture, mask) => picture), or photo.change((r, g, b, a, x, y) => [r, g, b, a]) for each pixel.`); } }) as PixelKit;

/**
 * `said` is asked once, when the program has ended: it throws when the new names do not fit together. `front`: the one that the program is written in.
 * `pixelKit`: the deep floor, handed in by whoever puts a box together for a real run. Only its type is imported here, so that no bundle which reaches
 * this file carries the whole of it. `desk`: whether one program follows the other at the desk. Without a word it is, wherever there is a shelf
 * (the kept list among the files); false is a shelf and nothing else. `isRecipe`: every photo counts as it is seen at the front's full width.
 */
export interface CommandsHow extends BoxStart { readonly pixelKit?: typeof pixelKit }
const isAlike = (one: ArrayLike<number>, other: ArrayLike<number>): boolean => { if (one.length !== other.length) return false; for (let at = 0; at < one.length; at += 1) if (one[at] !== other[at]) return false; return true; };

export function makeCommands(its: KitFolder, { desk: isDesk = true, front = 3, isRecipe = false, leftOpen, pixelKit: deep, usual }: CommandsHow = {}): { readonly names: Record<string, unknown>; readonly said: () => Answer | null; readonly unfinished: Unfinished; /** Runs the lines that begin with `photo`: when the program has been read to its end. `back`: what it returned, null for nothing; at the desk under front 4 that is kept as `result`, behind the lines, for what they saved is not kept a second time. */ readonly runLines: (back?: unknown) => Promise<void>; /** Names that only this program is given. */ readonly namesFor: (program: string) => Promise<Record<string, unknown>> } {
  const { awaited: watching, ...unfinished } = watched();
  // Under front 4 whatever is refused or printed is said in the words of that front, wherever in the kit it was written.
  const awaited: Awaiting = front === 4 ? (work, call) => watching(work.catch((error: unknown) => { throw retold(error); }), call) : watching;
  const folder = front === 4 ? new Proxy(its, { get: (whole, name) => (name === 'print' ? (line: string) => { its.print(inWordsOf(4, line)); } : Reflect.get(whole, name) as unknown) }) : its;
  let said: Answer | null = null;
  /** The new ground is all there is to do. A program that goes on with it reckons its places from the photo. */
  let isGroundAll = false;
  /** Saved with nothing in them. Any other result that holds nothing has left the box. */
  const empty = new Set<string>();
  const nameOf = (path: unknown): string => {
    const found = typeof path === 'string' ? findName(folder.names, path) : undefined;
    if (found === undefined && typeof path === 'string') {
      const move = movesOf(folder).find(({ name }) => findName([name], path)), inside = folder.names.filter((name) => name.toLowerCase().startsWith(`${path.replace(/\/$/u, '').toLowerCase()}/`));
      if (move) throw new Error(`“${path}” is a new name, and new names count when the program has ended. Until then this file is “${move.from}”.`);
      if (inside.length) throw new Error(`“${path}” is a folder. Name the files in it one by one: ${quoted(inside)}.`);
    }
    if (found === undefined) throw new Error(`There is no file ${typeof path === 'string' ? `“${path}”` : 'without a name'}. There are: ${quoted(folder.names.filter((name) => !isPlanName(name) && (front === 3 || !isKeptName(name))))}.`);
    return found;
  };
  const read = async (path: string): Promise<Picture | Uint8Array<ArrayBuffer>> => {
    const own = typeof path === 'string' ? folder.results.find((one) => one.kind !== 'layer' && one.kind !== 'move' && findName([one.name], path)) : undefined;
    if (own && own.bytes.length === 0 && !empty.has(own.name)) throw new Error(`“${path}” has left the box already, to make room for more. Keep what you need again in a name of your own, a picture small if you can.`);
    if (own?.kind === 'picture') return { width: own.width, height: own.height, left: 0, top: 0, data: new Uint8ClampedArray(own.bytes) };
    if (own) return new Uint8Array(own.bytes);
    const name = nameOf(path), given = await folder.read(name);
    if (!given) throw new Error(`“${name}” cannot be read: it is damaged, larger than 480 MB (a photo: 120 million pixels), or of a kind this Mac does not open.`);
    return given;
  };

  const readPicture = async (path: string): Promise<Picture> => {
    if (PHOTOSHOP.test(path)) throw new Error('For a Photoshop file use await openFile(path), then doc.draw() for its picture.');
    const given = await read(path);
    if (given instanceof Uint8Array) throw new Error(`“${path}” is no picture. Read words with await readText(path).`);
    // Only a file that was handed in goes to a photo tool by its name; a program's own result goes by its pixels.
    const name = folder.ask && findName(folder.names, path);
    return name === undefined ? given : known(given, { file: name });
  };
  const newFile = (size: { width: number; height: number }): Doc => {
    const { data, height, width } = blankPicture(size?.width, size?.height), parts = records.makeParts({ version: 1, width, height }, { width, height, imageData: { width, height, data } });
    return new Doc({ ...parts, records: [] }, null, folder, true);
  };
  const openPicture = async (): Promise<Doc> => {
    if (!folder.open) throw new Error(`No picture is open here. Say which file: ${quoted(folder.names)}.`);
    const { height, layers, width } = folder.open, doc = newFile({ width, height });
    const laid = [];
    for (const { blendMode, groups, height: h, id, left, name, opacity, top, visible, width: w } of layers) {
      const layer = doc.lay({ width: w, height: h, left, top, data: new Uint8ClampedArray((await folder.readLayer(id)).buffer) }, name || 'Layer');
      if (!visible) layer.hidden = true;
      if (opacity < 1) layer.opacity = opacity;
      if (blendMode !== undefined && blendMode !== 'normal') layer.blendMode = blendMode as typeof layer.blendMode;
      laid.push({ groups, layer });
    }
    for (let depth = 0; laid.some(({ groups }) => groups.length > depth); depth += 1) for (const path of new Set(laid.filter(({ groups }) => groups.length > depth).map(({ groups }) => JSON.stringify(groups.slice(0, depth + 1))))) {
      doc.group(laid.filter(({ groups }) => groups.length > depth && JSON.stringify(groups.slice(0, depth + 1)) === path).map(({ layer }) => layer), (JSON.parse(path) as string[]).at(-1)!);
    }
    return doc.startHere(() => hadStandIn);
  };
  const openFile = async (path?: string): Promise<Doc> => {
    if (path === undefined) return openPicture();
    const given = await read(path);
    if (!(given instanceof Uint8Array)) { const doc = newFile(given); doc.add(given, { name: 'Background', empty: true }); return doc; }
    if (!PHOTOSHOP.test(path)) throw new Error(`“${path}” is no picture. Read words with await readText(path).`);
    if (!startsAsPhotoshopFile(given)) throw new Error(`“${path}” is no Photoshop file, whatever its name says.`);
    const doc = new Doc(splitPsd(given), path, folder).knowOld();
    if (isCutShort(doc.file)) doc.note(`“${path}” was cut short: it ends in the middle of its finished picture. Its layers could still be read. If something is missing, get the file again.`);
    const flat = !doc.layers.length && doc.file.depth === 8 && doc.file.mode === 3 ? readPhotoshopFile(joinPsd({ ...doc.file, blocks: [], resources: [] }), { useImageData: true, skipThumbnail: true }).imageData : undefined;
    // A file without layers is its finished picture, which Photoshop calls Background too.
    if (flat) doc.lay({ width: flat.width, height: flat.height, left: 0, top: 0, data: new Uint8ClampedArray(flat.data) }, 'Background');
    return doc;
  };
  /** The names and texts as given: words in them are no slip. */
  const texts: string[] = [folder.names.join('\n')], sound = (words: string, where: string): void => { noSlip(words, texts.join('\n'), where); };
  const readText = async (path: string): Promise<string> => {
    const given = await read(path);
    if (!(given instanceof Uint8Array)) throw new Error(`“${path}” is a picture: await readPicture(path). Words in it can only be seen, not read by a command.`);
    if (PHOTOSHOP.test(path)) throw new Error('For the words in a Photoshop file use await openFile(path), then layer.text.');
    const text = textOf(path, given);
    if (text === null) throw new Error(noWords(path));
    texts.push(text);
    return text;
  };

  const fileFacts = async (path: string): Promise<ProgramBoxFacts> => {
    if (typeof path === 'string' && findName(folder.results.flatMap((one) => (one.kind === 'layer' || one.kind === 'move' ? [] : [one.name])), path)) throw new Error(`“${path}” is written when the program has ended: how many bytes it takes is not known before. fileFacts is for the given files.`);
    const name = nameOf(path), facts = await folder.facts?.(name);
    if (!facts) throw new Error(`“${name}” cannot be read.`);
    // Programs that were kept as a button sort by it.
    return Object.defineProperty({ ...facts }, 'taken', { enumerable: false, get: () => { throw new Error('When a photo was taken is told to no program any more: it stays on the Mac. Sort by the names of the files, or ask for the order.'); } });
  };

  /** By the ending of the name. A .jpg gets white where the picture is clear. */
  const savePicture = (picture: Picture, path: string, { quality = qualityOf(picture) }: { quality?: number } = {}): unknown => {
    const { data, height, width } = checkedPicture(picture), bytes = new Uint8Array(data);
    if (!data.length) throw new Error('This picture is empty: there is nothing to save.');
    if (quality !== undefined) inRange(quality, 1, 100, 'quality', '90 is good, 60 is small.');
    if (/\.jpe?g$/iu.test(path)) for (let at = 0; at < bytes.length; at += 4) { if (bytes[at + 3] === 255) continue; const a = bytes[at + 3]! / 255; for (let channel = 0; channel < 3; channel += 1) bytes[at + channel] = 255 - (255 - bytes[at + channel]!) * a; bytes[at + 3] = 255; }
    giveResult(folder, { kind: 'picture', name: path, width, height, quality: quality === undefined ? null : Math.round(quality), ...laidOn(picture), ...dpiOn(picture), ...openOn(picture), ...variantOf(picture), bytes }, PICTURE, 'savePicture writes .png, .jpg, .webp or .tif. For layers use doc.saveCopy(path).');
    for (const sign of standingSignsOf(picture)) folder.print(`${CAREFUL}in ${path} ${sign}`);
    return waitable(folder, undefined);
  };
  /** Text or bytes as they are: a table, a list, the file of a smart object. */
  const saveFile = (content: string | Uint8Array, path: string): unknown => {
    if (typeof content !== 'string' && !(content instanceof Uint8Array)) throw new Error('saveFile writes a text or bytes. For pictures use savePicture, for layers doc.saveCopy.');
    if (typeof content === 'string') sound(content, `the file ${path}`);
    giveResult(folder, { kind: 'file', name: path, bytes: typeof content === 'string' ? new TextEncoder().encode(content) : new Uint8Array(content) }, /\.(?:csv|txt|json|md|png|jpe?g|webp|tiff?|ps[db]|pdf)$/iu, 'saveFile writes .csv, .txt, .json or .md, and pictures or .pdf that lay in a smart object.');
    return waitable(folder, undefined);
  };
  const rename = (path: string, to: string): void => {
    // A name in between, 'a' to 'x' and then 'x' to 'b', is one rename.
    const between = typeof path === 'string' && !findName(folder.names, path) ? movesOf(folder).find(({ name }) => findName([name], path)) : undefined;
    const from = between?.from ?? nameOf(path), ending = /\.[^./]+$/u.exec(from)?.[0] ?? '';
    if (from === to && !between) return;
    if (!between && movesOf(folder).some((one) => one.from === from)) throw new Error(`“${from}” has a new name from this program already. All renames count together when it has ended: name each file once, its old name and its last one.`);
    if (typeof to !== 'string' || !keepsEnding(from, to)) throw new Error(ending ? `The new name must keep the ending “${ending}”.` : `“${from}” has no ending, so its new name has none, either.`);
    sound(to, 'a new name');
    if (between) folder.results.splice(folder.results.indexOf(between), 1);
    if (from === to) return;
    try { giveResult(folder, { kind: 'move', from, name: to, bytes: new Uint8Array() }, /./u, ''); }
    catch (error) { if (between) folder.results.push(between); throw error; }
  };

  const words = (text: string, { bold = false, color = '#000000', font = 'Helvetica', size }: { size?: number; color?: string; font?: string; bold?: boolean } = {}): Picture => {
    if (typeof text !== 'string' || !text.trim()) throw new Error('words needs at least one letter.');
    inRange(size, 4, 4000, 'size', 'It is the height of the letters in pixels: words(text, { size: 48 }).');
    readColor(color);
    const said = /courier|mono/iu.test(font) ? text : typeset(text), made = folder.letters(said, { size: size!, color, font, bold });
    if (!made) throw new Error(`The font “${font}” is not on this Mac. Helvetica, Arial, Georgia, Times New Roman and Courier New are.`);
    return rememberWords(cut(made), { text: said, size: size!, color, font, bold });
  };
  const { letters } = folder, lettered = {
    write: (photo: Picture, text: Parameters<typeof writeAs>[2], how?: Ways) => writeAs(letters, photo, text, how),
    point: (photo: Picture, list: Parameters<typeof pointAt>[2], how?: Parameters<typeof pointAt>[3]) => pointAt(letters, photo, list, how),
    sheet: (photos: readonly Picture[], how?: Parameters<typeof sheet>[2]) => sheet(letters, photos, how),
  };
  const answer = (input: Partial<Answer>): void => {
    const { did = 'done', say, value = null } = input ?? {}, wrong = Object.keys(input ?? {}).find((name) => !['did', 'say', 'value'].includes(name));
    if (said) throw new Error('This program has answered already. Give one answer, at the end.');
    if (wrong) throw new Error(`answer takes { say, value, did }, not ${wrong}.`);
    if (did !== 'done' && did !== 'ask' && did !== 'refuse') throw new Error(`did is 'done', 'ask' or 'refuse', not ${String(did)}.`);
    if (typeof say !== 'string' || !say.trim()) throw new Error('answer needs say: one or two sentences to the person.');
    if (say.length > 2000) throw new Error('say is one or two sentences, 2000 letters at most. Longer lists go into a file: saveFile(text, name).');
    const plain = JSON.stringify(value) ?? 'null';
    if (plain.length > 100_000) throw new Error('value is too large. Put it into a file: saveFile(text, name).');
    // The person reads what is said and gets files; a table in `value` would reach nobody.
    if (did === 'done' && folder.results.length === 0 && typeof value === 'string' && isTable(value)) throw new Error('value holds a table, and no file was saved: nobody would get it. Save it with saveFile(text, "name.csv") and say what it is.');
    sound(say, 'say');
    sound(plain, 'value');
    said = { did, say, value: JSON.parse(plain) as unknown };
  };

  /** Words to the person without a line: each is `to`, the `answer` of this door, with its `did`. */
  const worded = (to: (input: Partial<Answer>) => void): Pick<TrialNames<never>, 'say' | 'ask' | 'refuse'> => ({ say: (words) => { to({ say: words }); }, ask: (words) => { to({ say: words, did: 'ask' }); }, refuse: (words) => { to({ say: words, did: 'refuse' }); } });

  const shown = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return `${value.name}: ${value.message}`;
    try {
      return JSON.stringify(value, (_key, own: unknown) => (own instanceof Doc ? own.list() : own !== null && typeof own === 'object' && 'data' in own && 'width' in own ? `picture ${dimensionText((own as Picture).width, (own as Picture).height, '')}`
        : own !== null && typeof own === 'object' && 'record' in own && 'path' in own ? own.path : own instanceof Map || own instanceof Set ? [...own] as unknown : own)) ?? String(value);
    } catch { return String(value); }
  };
  const print = (...values: unknown[]): void => { folder.print(values.map(shown).join(' ')); };
  const tools = { names: folder.names, openFile, print: folder.print, readPicture, readText, savePicture, saveFile };
  const doubles = async (paths: readonly string[] = folder.names): Promise<string[][]> => {
    if (!Array.isArray(paths)) throw new Error('doubles takes a list of names, like files.');
    const all: SmallCopy[] = [];
    for (const path of paths as readonly string[]) if (PICTURE.test(path)) all.push(smallCopyOf(path, await readPicture(path)));
    return groupDoubles(all);
  };
  /** The files, and one sheet with all of them for the person. `wrong` is empty text when nothing is: programs ask `if (made.wrong)`, and an empty list would say yes. */
  const manyFrom = async (pattern: string, list: string | readonly ListRow[], how: VariantsHow = {}): Promise<{ made: number; names: string[]; wrong: string[] | ''; put: string; said: string }> => {
    // The host's, where a long list is made in several boxes: then the one sheet of all of them is the host's, too.
    const partSaid = folder.names.includes(PART_FILE) ? await folder.read(PART_FILE) : null, part = partSaid instanceof Uint8Array ? partIn(partSaid) : null;
    const { put, said: toSay, variants: all, wrong } = await variants({ names: given, openFile, readPicture, readText, savePicture, ...(folder.makeRoom ? { makeRoom: folder.makeRoom } : {}) }, pattern, list, how, part), good = all.filter(({ faults }) => !faults.length);
    if (good.length > 1 && !part) savePicture(rememberVariant(overview(letters, good), findName(given, pattern) ?? pattern, null), `${how.folder === '' ? '' : `${how.folder ?? 'variants'}/`}overview.jpg`);
    print(`${put}\n${toSay}`);
    texts.push(toSay, put);
    return { made: good.length, names: good.map(({ name }) => name), wrong: wrong.length ? wrong.map((one) => `${one.name} (${one.why})`) : '', put, said: toSay };
  };
  /** What one-line commands have to tell, for a program that does not answer itself. */
  const isDesk4 = isDesk && front === 4 && folder.names.includes(KEPT_LIST);
  /** At the desk under front 4 only words that the program wrote are an answer: what a line says of itself hands nothing in. */
  const toSay: string[] = [], sayFor = (sentence: string, isOwn = false): void => { if (!isDesk4 || isOwn) toSay.push(sentence); texts.push(sentence); };
  /** A function in them may take up a line of the program, so they come before the lines that count by themselves. */
  const layering: Promise<unknown>[] = [];
  /** A layered file that this program has saved, as `openFile` opens it. */
  const savedHere = (path: string): string | undefined => folder.results.find((one) => one.kind === 'photoshop' && findName([one.name], path))?.name;
  const layers = (name: string): LayerSet => new LayerSet({
    front, names: given, openFile, readPicture, readText, savePicture, ...(folder.makeRoom ? { makeRoom: folder.makeRoom } : {}), print, say: sayFor, begin: (work) => { const own = awaited(work, 'layers'); layering.push(work); return own; }, lines: lines.forLayers,
    savedAs: (path) => { const own = folder.results.find((one) => one.kind === 'picture' && findName([one.name], path)); return own ? readPicture(path).then((photo) => ({ photo, parts: {} })) : null; },
    saved: { last: () => { const last = folder.results.at(-1)!; return { name: last.name, bytes: last.bytes }; }, drop: () => { folder.results.pop(); } },
  }, typeof name === 'string' ? (front === 4 ? savedHere(name) : undefined) ?? nameOf(name) : name);
  const given = folder.names.filter((name) => !isKeptName(name) && !isPlanName(name)), shelf = folder.names.includes(KEPT_LIST) ? keepFor(folder, () => hadStandIn) : null, desk = isDesk ? shelf : null, ask = folder.ask?.bind(folder);
  /** From here on what this program makes may hold something that is not made yet. */
  let hadStandIn = false;
  const asked: AskTool | undefined = ask && (async (...question) => { const came = await ask(...question); if (isStandInAnswer(came)) hadStandIn = true; return came; });
  /** A mask is as good as the thing cut out along it, wherever one is asked for. */
  const cutFirst = (value: unknown): unknown => (value instanceof Mask ? value.cut() : Array.isArray(value) ? value.map(cutFirst) : typeof value === 'object' && value !== null && 'keep' in value && !('data' in value) ? { ...value, keep: cutFirst(value.keep) } : value);
  const withMasks = (all: Record<string, unknown>): Record<string, unknown> => ({ ...all, ...Object.fromEntries(TAKE_THINGS.map((name) => [name, (...given: unknown[]): unknown => (all[name] as (...now: unknown[]) => unknown)(...given.map(cutFirst))])) });
  /** What is found already fits wherever a command takes a thing, and so does what another command is still making; it is waited for first, so the command then has to be waited for, too. */
  const holds = (value: unknown): boolean => value instanceof Found || value instanceof Work || value instanceof Promise || (Array.isArray(value) ? value.some(holds) : typeof value === 'object' && value !== null && 'keep' in value && !('data' in value) && holds(value.keep));
  const ready = async (value: unknown): Promise<unknown> => (value instanceof Found ? value.cut() : value instanceof Work ? value.handed() : value instanceof Promise ? value : Array.isArray(value) ? Promise.all(value.map(ready)) : holds(value) ? { ...value as object, keep: await ready((value as { keep: unknown }).keep) } : value);
  const take = (value: unknown): void => { if (value instanceof Work) value.taken(); else if (Array.isArray(value)) value.forEach(take); else if (holds(value) && !(value instanceof Found) && !(value instanceof Promise)) take((value as { keep: unknown }).keep); };
  let isWaitTold = false;
  const isMaking = (value: unknown): boolean => value instanceof Promise || (Array.isArray(value) && value.some(isMaking));
  const tellWait = (name: string, given: readonly unknown[]): void => { if (front !== 3 || isWaitTold || !given.some(isMaking)) return; isWaitTold = true; folder.print(`${name} was given a picture that was still being made, so it waited for it. What takes a moment wants “await” before it.`); };
  const withFound = (all: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(all).map(([name, command]) => [name, typeof command !== 'function' ? command : (...given: unknown[]): unknown => (given.some(holds) ? (tellWait(name, given), given.forEach(take), awaited)(Promise.all(given.map(ready)).then((now) => (command as (...now: unknown[]) => unknown)(...now)), name) : (command as (...now: unknown[]) => unknown)(...given))]));
  /** What would build on a cut asks first how sure it is (unsure.ts). */
  const withSure = (all: Record<string, unknown>): Record<string, unknown> => ({ ...all, ...Object.fromEntries(BUILDS.flatMap((name) => { const command = all[name]; return typeof command === 'function' ? [[name, (...now: unknown[]): unknown => { checkBuilt(name, now); return (command as (...now: unknown[]) => unknown)(...now); }]] : []; })) });
  /** What the app makes for a program: cut-outs, places cleared, pictures drawn. */
  const made = asked ? photoTools(asked, awaited, (line) => { folder.print(`${CAREFUL}${line}`); }, front === 4) : {}, app = 'clear' in made ? made.clear as (photo: Picture, what: unknown, how?: { readonly keep?: unknown }) => Picture | Promise<Picture> : null;
  // Without its words on what an eye may still see: beside a thing that stays they are about that one, and the end is looked at anyway.
  const filled = asked ? photoTools(asked, awaited).clear as NonNullable<typeof app> : null;
  const marksIn = (value: unknown): readonly unknown[] => (Array.isArray(value) && !boxIn(value) && !isOutline(value) ? value : [value]);
  /** What only this side of the box knows: a mask, or a thing cut by hand. */
  const isOwn = (one: unknown): boolean => one instanceof Mask || (typeof one === 'object' && one !== null && 'data' in one && !refOf(one as Picture));
  /** A whole thing goes the way of `found[2].away()`, however it is written: by its mask, as it was cut out by hand, with an outline round its shadow beside it, or with such a one to stay. */
  const clearHere = (photo: Picture, what: unknown, how: { readonly keep?: unknown } = {}): Picture | Promise<Picture> => {
    const named = how.keep === undefined || how.keep === null ? [] : marksIn(how.keep), goes = [what, ...marksIn(what), ...named].some(isOwn) ? maskOf(photo, what) : null, thing = goes && (outlinesOf(goes) || !(what instanceof Mask)) ? goes : null;
    const asAsked = (): Picture | Promise<Picture> => (app ? app(photo, what, how) : clear(photo, what as readonly number[]));
    if (!numbered.found.length) return thing ? awaited(withoutThing(filled, photo, thing, named.map((one) => maskOf(photo, one))), 'clear') : asAsked();
    // What else has a number stays by itself, whether the program names it or not.
    return awaited((async () => {
      if (thing) return withoutThing(filled, photo, thing, [...named.map((one) => maskOf(photo, one)), ...await numbered.beside(photo, thing)]);
      let mark: Mask;
      try { mark = maskOf(photo, what); } catch { return asAsked(); /* It says what is wrong with that place. */ }
      const beside = await numbered.beside(photo, mark), lines = beside.flatMap((one) => outlinesOf(one.fillHoles(Infinity)) ?? []).slice(0, MOST_KEEP - named.length);
      let made: Picture | null = null;
      if (app && lines.length) try { made = await app(photo, what, { keep: [...named, ...lines] }); } catch { /* With too little ground beside it, as it was asked; what stays is laid back in either case. */ }
      return laidBack(photo, made ?? await asAsked(), beside);
    })(), 'clear');
  };
  /** What lies behind a thing: told by the light of an even ground, else filled as when the thing goes. */
  const behind = async (photo: Picture, thing: CutThing, keep: unknown, isCovered: boolean): Promise<BareGround> => {
    const stays = keep === undefined || keep === null ? [] : marksIn(keep).map((one) => maskOf(photo, one)), even = bareGroundOf(photo, thing);
    if (even) return stays.length ? { ...laidOver(even, photo, stays.reduce((all, one) => all.join(one)).data), isEven: true } : even;
    // What lies behind it nobody knows there, and a filling would show; larger it covers the place itself, and the quick way is enough.
    const isOne = isOneGround(photo, thing);
    if (!isOne && !isCovered) throw new Error(`Around “${thing.name ?? 'it'}” there is more than one kind of ground, so what it hides cannot be told, and smaller or moved it would leave a patch. Larger works on the spot: .scale(1.2). Else \`imagine\`, or a ground of its own: .ground('#f2f2f0').`);
    let isSoft = true;
    // A handle has a hole and so no outline, by which the app fills: what shows through it is filled as well.
    const made = await withoutThing(isOne && filled ? async (...all) => { const done = await filled(...all); isSoft = false; return done; } : null, photo, maskOf(photo, thing).fillHoles(Infinity), stays);
    return { ...made, isSoft };
  };
  /** The photo whose line calls a command right now: of several photos, a sign without a name could be about any. */
  let lineOf: string | null = null;
  const doubted = (words: string, of = lineOf): void => { folder.print(`${CAREFUL}${words}${of === null ? '' : `${/[.!?]$/u.test(words) ? '' : '.'} That is about ${of}.`}`); };
  const about = <T,>(name: string, work: () => T): T => { const was = lineOf; lineOf = name; try { return work(); } finally { lineOf = was; } };
  /** In code of one's own no line says whose it is, and the picture itself does, as long as nobody changed it. */
  const byPhoto = <A extends readonly unknown[], R>(work: (photo: Picture, ...more: A) => R) => (photo: Picture, ...more: A): R => { const name = lineOf === null && given.length > 1 ? fileOf(photo) : null; return name !== null && given.includes(name) ? about(name, () => work(photo, ...more)) : work(photo, ...more); };
  const movedHere = async (photo: Picture, thing: CutThing, { isQuiet = false, keep, ...how }: MoveHow & { readonly keep?: unknown; /** Whoever calls it takes only the ground behind. */ readonly isQuiet?: boolean } = {}): ReturnType<typeof moved> => { const of = lineOf, made = await moved(photo, thing, how, (first, was, isCovered) => behind(first, was, keep, isCovered)); if (!isQuiet) for (const one of made.misfits) doubted(`moved: ${one}.`, of); return made; };
  /** One program of several on one desk (askDesk/desk.ts): what it saves is kept for the next one, places are the picture's own pixels, and the end is not a program's to say. */
  const foundNames = folder.names.filter((name) => name.startsWith(KEPT) && name.endsWith('.json') && name !== KEPT_LIST).map((name) => name.slice(KEPT.length, -5)), stands = (kept: (name: string) => Promise<unknown>): ReturnType<typeof foundThings> => foundThings({ given, keptNames: foundNames, kept, readPicture, print: folder.print, newGround: (photo, thing, color, how) => newGround(newFile, photo, thing, color, how, undefined, leftOpen), clear: filled, ...(desk ? { lineFrom: (one: Found) => lines.desk.lineFrom(one), goesOn: (...all: Parameters<Chains['desk']['goesOn']>) => lines.desk.goesOn(...all) } : {}) });
  const numbered = stands((shelf ?? keepFor(folder)).kept);
  /** What a program at the desk gave back is what came out, unless it kept that itself. `step`: what the last step of a find made; what was only kept on the side leaves an earlier `result` as it is. */
  const isPlain = (one: unknown): one is Picture => typeof one === 'object' && one !== null && 'data' in one && !(one instanceof Mask), hasResult = (): boolean => folder.results.some((one) => one.kind === 'picture' && /^result/iu.test(nameOfOut(one.name) ?? ''));
  const handedBack = async (back: unknown, step: PromiseLike<unknown> | null = null): Promise<void> => {
    const isAside = (one: unknown): boolean => lines.desk.hasName(one) && folder.names.includes(`${KEPT}result.png`), made = back ?? (isAside(step) ? null : await step);
    if (back === undefined && isAside(made)) return;
    if (!hasResult() && isPlain(made)) lines.desk.keep('result', made);
  };
  /** What was saved for the owner at the desk. A line that is asked again gives the same pixels anew, so these are what is compared. */
  const saved = new Set<KitResult>(), isSaved = ({ data, height, width }: Picture): boolean => [...saved].some((one) => one.kind === 'picture' && one.width === width && one.height === height && isAlike(one.bytes, data));
  /** What a number on a line counts, where it is not the front's own word for its door. */
  const counted: CountedAs | undefined = isRecipe ? `recipe ${front}` : front === 4 ? 4 : undefined;
  const onDesk = desk && {
    // Things that are found already, and `handedBack` for a program that only hands back what it made (askDesk/desk.ts). Under front 4 these are the lines' own, and the box calls it.
    ...(front === 4 ? {} : (({ find, found, last }) => ({ find: (...all: unknown[]) => ((typeof all[0] === 'string' && !findName(given, all[0])) || hasApart(all[1]) ? lines.names.find(all[0] as never, all[1] as never) : find(...all)), found, handedBack: (back: unknown) => handedBack(back, last()) }))(numbered)),
    // Only the desk itself writes it, for a small fault that was seen (askDesk/mendHere.ts).
    mendedThere,
    seen: seenAsIs, savePicture: (picture: Picture, path: string) => { const before = folder.results.length; lines.desk.keep(path, picture, front === 4 ? path : undefined); for (const one of folder.results.slice(before)) saved.add(one); },
    readPicture: (path: string) => awaited(typeof path === 'string' && !findName(given, path) ? desk.kept(path) as Promise<Picture> : readPicture(path), 'readPicture'),
    answer: ({ say }: Partial<Answer> = {}) => { folder.print(`answer does nothing here${say ? '' : ', and needs none'}: \`finish\` hands over what is kept.`); },
    rename: () => { throw new Error('Files get their names with `finish`, not here.'); },
    layers: () => { throw new Error('`layers` writes a layered file, and here pictures are only kept, so it would be lost. Say with `finish` that this wish needs the layered file by itself.'); },
    variants: () => { throw new Error('`variants` makes many files at once, and here pictures are only kept, so they would be lost. Say with `finish` that this wish needs the layered file and its list by themselves.'); },
  };
  /** What may be wrong with a result is printed for whoever wrote the program. */
  const careful = <T extends Picture & Told>(made: T): T => { for (const one of made.wrong) doubted(one); return made; };
  const fitted = (photo: Picture, shape: Shape | number, ...rest: unknown[]): Picture => { const [second, how] = typeof rest[0] === 'number' ? rest : [undefined, rest[0]]; return careful(fit(photo, typeof shape === 'number' ? [shape, second as number ?? shape] : shape, how as FitHow | undefined)); };
  /** A list, or a size of the whole picture, asks for finished pictures of one kind; else one thing is set down. */
  const standing = (thing: Named | readonly Named[], how: Parameters<typeof stand>[1] & StandSetOptions = {}): unknown => (Array.isArray(thing) ? standSet(newFile, thing as readonly Named[], how).map(careful) : how.size ? careful(standSet(newFile, [thing as Named], how)[0]!) : stand(thing as Named, how, doubted));
  const withSeen = (all: Record<string, unknown>): Record<string, unknown> => ({ ...all, seen: seenForLines(all.seen as (photo: unknown, place: unknown) => unknown) });
  const names = withSeen(withFound(followed(withSure(withMasks({
      showGiven: (how?: { each?: boolean }) => showGiven(tools, how), showVariants: (pattern: { readonly name: string; readonly now: string }, rows: readonly VariantRow[], how?: Parameters<typeof showVariants>[3]) => showVariants({ ...tools, letters }, pattern, rows, how), showCameOut: (rows: readonly CameOutRow[], folders?: readonly FolderRow[]) => showCameOut(tools, rows, folders),
      files: Object.freeze(Object.assign([...given], { photos: Object.freeze(given.filter((name) => PICTURE.test(name))) })), console: Object.freeze({ log: print, info: print, warn: print, error: print, debug: print }),
      fileFacts: (path: string) => awaited(fileFacts(path), 'fileFacts'),
      layers, openFile: (path?: string) => awaited(openFile(path), 'openFile'), readPicture: (path: string) => awaited(readPicture(path), 'readPicture'), readText: (path: string) => awaited(readText(path), 'readText'),
      variants: (pattern: string, list: string | readonly ListRow[], how?: VariantsHow) => awaited(manyFrom(pattern, list, how), 'variants'), layered: (photo: Picture, how?: LayeredHow) => awaited(layered(photo, how, { letters: folder.letters, ...(folder.advance ? { advance: folder.advance } : {}), print: folder.print, newFile }), 'layered'),
      px: deep ? deep(folder, { inpaint: (picture: Picture, mask: unknown) => clearHere(picture, mask) }) : NO_PX,
      newFile, savePicture, saveFile, rename, answer, ...worded(isDesk4 ? answer : onDesk?.answer ?? answer), words, fill, resize, turn: turnTo, row, widen, doubles: (paths?: readonly string[]) => awaited(doubles(paths), 'doubles'), shadow, stand: standing, fit: byPhoto(fitted), together: (things: readonly Named[], how?: TogetherOptions) => careful(together(letters, newFile, things, how)), tallest, newGround: byPhoto((photo: Picture, things: Named | readonly Named[], color: string, how?: GroundOptions) => newGround(newFile, photo, things, color, how, (words, isGood) => { if (isGood) folder.print(words); else doubted(words); }, isGroundAll ? leftOpen : undefined)), traced, maskOf, straight, printOn: byPhoto((photo: Picture, logo: Picture, corners: readonly (readonly [number, number])[], how: PrintOptions) => printOn(photo, logo, corners, how, doubted, counted ?? (desk ? 'own' : 3))), reword: byPhoto((photo: Picture, place: Parameters<typeof reword>[1], old: string, text: string, how: RewordOptions = {}) => reword(photo, place, old, text, how, (line, look) => folder.letters(line, look), doubted)), through: (...given: Parameters<typeof through>) => awaited(through(...given), 'through'), laidFlat: (photo: Picture, place: unknown, work?: FlatWork, how?: FlatHow) => awaited(flat(photo, place, work, how), 'laidFlat'),
      like: byPhoto((photo: Picture, ...given: [Picture, (Picture | LikeOptions)?, LikeOptions?]) => { const made = like(photo, ...given as [Picture]); if (made.misfits.length) doubted(`like: ${made.misfits.join('. ')}. ${LIKE_WAYS}`); return made; }), blur: byPhoto((photo: Picture, much: number, how?: BlurHow) => { const made = blur(photo, much, how); for (const one of made.misfits) doubted(`blur: ${one}.`); return made; }), moved: byPhoto((photo: Picture, thing: CutThing, how?: MoveHow & { readonly keep?: unknown }) => awaited(movedHere(photo, thing, how), 'moved')), recolor, inLight, ...lettered, learnLook, withLook, ...made, clear: clearHere, ...own, fixLight: byPhoto((photo: Picture, how?: Parameters<typeof own.fixLight>[1]) => own.fixLight(photo, how, doubted)),
      arrange: (first: unknown, second: unknown) => (Array.isArray(first) ? arrangeSet(first as readonly Named[], second as ArrangeOptions) : own.arrange(first as Picture, second as Parameters<typeof own.arrange>[1])),
      ...(onDesk ?? {}),
  } satisfies DataNames & Record<string, unknown>)))));
  const firstFound = foundNames.find((name) => /^found\d+$/u.test(name));
  /** Front 4 alone: what a wish leaves for the next one, and what the host knows of the photos. */
  let kept: RecipeNames | null = null;
  const setTools = {
    table: async () => { const bytes = folder.names.includes(TABLE_FILE) ? await folder.read(TABLE_FILE) : null; return bytes instanceof Uint8Array ? tableIn(bytes) : null; },
    read: readPicture, sheet: (photos: readonly Picture[], how: { readonly labels?: readonly (string | number)[]; readonly columns?: number }) => sheet(letters, photos, how), recipe: (name: string) => { const call = kept!.recipes[name]!; return (one: unknown): unknown => call(one); },
  };
  const lines: Chains = photoChains({ ...names, set: setTools, ...(isRecipe ? {} : { note: folder.print }), doubt: doubted, about, ...(usual ? { usual } : {}), ...(leftOpen ? { leftOpen } : {}), ...(shelf ? { shelf: { ...shelf, memory: lineMemory(folder, () => hadStandIn), leavesRefused: !desk || front === 4 } } : {}), ...(desk ? { desk: { findAt: numbered.findAt } } : {}), ...((desk && front === 4) || (!desk && firstFound !== undefined) ? { found: numbered.found, foundIn: async () => { if (firstFound === undefined) return null; const facts = await folder.read(`${KEPT}${firstFound}.json`), said = facts instanceof Uint8Array ? JSON.parse(new TextDecoder().decode(facts)) as KeptSaid : null; return said?.is === 'picture' ? said.facts.of ?? null : null; } } : {}) } as unknown as ChainCommands, sayFor, onDesk ? 'result' : null, front, counted);
  const all: Record<string, unknown> = { ...lines.names, ...names, together: lines.names['together'], readPicture: lines.names['readPicture'], ...(shelf ? { keep: lines.desk.keep, kept: lines.desk.kept } : {}) };
  /** Boxes that these give are known on a line as what they are (lineSeen.ts). */
  const MEASURES: Readonly<Partial<Record<string, (one: unknown) => unknown>>> = { cut: (one) => measuring(one as (...given: unknown[]) => unknown), px: (one) => patientPixels(one as PixelKit, awaited), measure: (one) => measuring(one as (...given: unknown[]) => unknown), areas: (one) => measuring(one as (...given: unknown[]) => unknown) };
  /** What code of the program's own calls with a picture, a place or a color: it waits for what it is handed. */
  const WAITS: ReadonlySet<string> = new Set(['cut', 'measure', 'areas', 'change', 'resize', 'fill', 'words', 'mix', 'imagine']);
  /** A new file under front 4: a picture that is there already goes in as it is, and a place is two numbers. */
  const newFile4 = (size: { width: number; height: number }): Doc => {
    const doc = newFile(size), add = doc.add.bind(doc);
    Object.defineProperty(doc, 'add', { configurable: true, value: (picture: Picture, how: Parameters<Doc['add']>[1] = {}) => { for (const side of ['left', 'top'] as const) if (how[side] !== undefined && !Number.isFinite(how[side])) throw new Error(`doc.add: ${side} is ${String(how[side])} and no number, so nobody knows where the picture goes. {left: 40, top: 60} is the corner of it in pixels of the file, and without them it lies where it was cut out.`); return add(checkedPicture(nowOf(picture, 'picture') as Picture), how); } });
    return spokenAll(doc);
  };
  /** Under front 4 a place that is typed for `imagine` counts the photo as it was seen, like every other one, and a single place is no list. What was measured goes in as it is. */
  const imagine4 = (photo: Picture, words: string, how: { readonly at?: unknown; readonly keep?: unknown } = {}): unknown => {
    const read = (one: unknown): unknown => (isPlace(one) ? strictly(counted ?? 4)(photo, flatOutline(one)) : one), isBoxed = how.at instanceof Mask, stays = how.keep === undefined || how.keep === null ? undefined : (isPlace(how.keep) || boxIn(how.keep) || !Array.isArray(how.keep) ? [how.keep] : how.keep as readonly unknown[]).map((one) => (isPlace(one) || boxIn(one) ? maskOf(photo, read(one)) : one));
    return (names.imagine as (photo: Picture, words: string, how: object) => unknown)(photo, words, { ...how, ...(how.at === undefined ? {} : { at: isBoxed ? (how.at as Mask).box : read(how.at) }), ...(stays ? { keep: stays } : {}) });
  };
  const aloud = (one: unknown): unknown => (typeof one === 'function' ? (...given: unknown[]): unknown => { try { return (one as (...given: unknown[]) => unknown)(...given); } catch (error) { throw retold(error); } } : one);
  /** Under front 4 a program finds the one list of that front, and an older name only says how it is spelled now. What lines call inside stays whole. */
  const inScope = (): Record<string, unknown> => ({ ...Object.fromEntries(Object.entries(LEFT_SCOPE_4).map(([name, now]) => [name, () => { throw noCommand(name, now); }])), ...Object.fromEntries(SCOPE_4.flatMap((name) => { if (!(name in all)) return []; const one = name === 'newFile' ? newFile4 : name === 'imagine' ? imagine4 : MEASURES[name]?.(all[name]) ?? all[name]; return [[name, aloud(WAITS.has(name) ? patient(one as (...given: unknown[]) => unknown, name, awaited) : one)]]; })) });
  const namesFor = async (program: string): Promise<Record<string, unknown>> => {
    isGroundAll = isCutsOnly(program);
    if (front === 4) kept = await recipeNames(folder, (its) => { if (its !== front) throw new Error(`This recipe was written for front ${its.toString()} of the lines and this program for front ${front.toString()}, so its places would mean others here: it runs by itself, by its name.`); return { ...scope, ...kept }; }, { front, mayStandIn: () => hadStandIn });
    // A project and a brand are there where whoever runs the box handed one in.
    return { ...await lines.before(program), ...Object.fromEntries(Object.entries(kept ?? {}).flatMap(([name, one]) => (one === undefined ? [] : [[name, front === 4 ? aloud(one) : one]]))) };
  };
  const scope = front === 3 ? all : inScope();
  return {
    said: () => { checkNames(folder); const end: Answer | null = said ?? (toSay.length && (!onDesk || isDesk4) ? { did: 'done', say: [...new Set(toSay)].join(' ').slice(0, 2000), value: null } : null); return end && { ...end, ...neverPainted(folder) }; },
    unfinished, runLines: (back) => spoken(front, async () => {
      for (let n = 0; n < layering.length; n += 1) await Promise.allSettled([layering[n]]);
      const its = isDesk4 && !hasResult() ? back : undefined, isLine = await lines.end(() => folder.results.length > 0, its);
      if (!isLine && isPlain(its) && !isSaved(its)) lines.desk.keep(hasResult() ? 'result 2' : 'result', its);
      const plan = await lines.noted(); if (plan) folder.results.push(planResult(plan));
    }), namesFor, names: scope,
  };
}
