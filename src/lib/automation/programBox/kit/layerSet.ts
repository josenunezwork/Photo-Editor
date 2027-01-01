/**
 * One layered file changed in one line: `layers('menu.psd').set({Title: 'Tomato soup', Photo: 'soup.jpg', Badge: null})`. The commands of one
 * line are gathered, run once, saved beside the given file and said to the person, whether the program waits for them or not.
 */
import { nameKey } from '@/lib/automation/programBox/fileNames';
import type { Front } from '@/lib/automation/programBox/programBox';

import { faultsIn, lostIn, type CheckHow, type Fault } from './fileCheck';
import { HEX, inLine, keyOf, lookOver, makeOne, pathed, patternOf, shareOf, type Doubt, type Kind, type ListRow, type Pair, type Pattern } from './filledPattern';
import { quoted } from './folder';
import { filling, isFrame, layBack, photosFor, PICTURE, type Caution } from './intoPlace';
import type { Doc, Layer } from './kit';
import { listedAs, listOf, namesIn, type LayerPicture } from './layerList';
import { isMadeHere } from './madeHere';
import { answering, inWordsOf } from './lineNames';
import { shiftedBy } from './lineWays';
import { shapeOf } from './fit';
import type { Layers, LayersMade, LayerValue, Size } from './lineFront';
import type { ForLayers, Made } from './photoChain';
import { readColor, type Picture } from './pictures';
import { laidAnew, widestOf, type Widest } from './relay';
import { placedIn, roomOf } from './room';
import { checkApart, checkCount, rowFault, rowNames, type RowName } from './rowNames';
import { contentsOf } from './smartObject';
import { nameColumn, pairsFor, readRows, saidJoined } from './variants';
import { rememberVariant } from './whole';

type One = string | number | boolean | null;
export interface LayerSetTools {
  /** The front that the program is written in; 3 without a word. */
  readonly front?: Front;
  readonly names: readonly string[];
  openFile(name: string): Promise<Doc>;
  readPicture(name: string): Promise<Picture>;
  savePicture(picture: Picture, name: string, how?: { quality?: number }): void;
  print(line: string): void;
  /** The name a result got, and its bytes; `drop` takes it back. */
  readonly saved: { last(): { readonly name: string; readonly bytes: Uint8Array }; drop(): void };
  /** What the person hears when the program itself says nothing. */
  say(words: string): void;
  begin<T>(work: Promise<T>): Promise<T>;
  /** Pictures and lines of the program, and an old layer as a line. */
  readonly lines: ForLayers;
  /** What the program itself has saved under this name; null for nothing. */
  savedAs(name: string): Promise<Made> | null;
  /** A list by its name, for `each`. */
  readText?(name: string): Promise<string>;
  /** Lets finished files out, so that many have room. */
  makeRoom?(): Promise<void>;
}
/** What a row gives its layers in `each`: a `set` for that row. */
export type RowValues = (row: ListRow, number: number) => Readonly<Record<string, LayerValue>> | Promise<Readonly<Record<string, LayerValue>>>;

const inPhoto = ({ layer, photo }: Doubt): string => `“${layer}”${photo ? `, ${photo}` : ''}`;
const LOOK: Readonly<Record<Caution, (doubt: Doubt) => string>> = {
  cut: (one) => `${inPhoto(one)}: its place cuts a part of the thing off, so take a photo with more room around it.`, busy: (one) => `${inPhoto(one)}: on its busy ground it cannot be told here whether something is cut off, so look at it.`, small: (one) => `${inPhoto(one)}: the photo is much smaller than its place and looks soft.`,
  pale: (one) => `“${one.layer}” can hardly be told from what lies under it.`, restless: (one) => `“${one.layer}” lies on a restless part of the photo now: look whether it can be read.`, loose: (one) => `${inPhoto(one)}: the thing was cut out of its photo here, so look at its edge.`,
};
const LAYERED = /\.ps[db]$/iu, CHECKS: readonly string[] = ['colors', 'fonts', 'smallest', 'contrast'];
/** As Photoshop names them, by their number in the file. */
const MODES: Readonly<Record<number, string>> = { 0: 'black and white', 1: 'grayscale', 2: 'indexed colors', 4: 'CMYK', 7: 'separate inks', 8: 'duotone', 9: 'Lab' };

/** As a person reads: line by line, from left to right. */
const asRead = (all: readonly Layer[]): Layer[] => [...all].sort((a, b) => (Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) > Math.min(a.height, b.height) / 2 ? a.top - b.top : a.left - b.left));
/** Layers of a name, of a path, or with a star in it all of a kind. */
function layersFor(doc: Doc, wanted: string): Layer[] {
  const exact = doc.find(wanted), listed = exact.length === 1 ? undefined : listedAs(doc, wanted);
  if (listed) return [listed];
  if (exact.length > 1) {
    const spelled = exact.filter(({ name }) => name === wanted), whole = exact.filter(({ path }) => path.trim().toLowerCase() === wanted.trim().toLowerCase()), [one] = [whole, spelled].find((all) => all.length === 1) ?? [];
    const isOfThese = (layer: Layer | null): boolean => layer !== null && (exact.some(({ record }) => record === layer.record) || isOfThese(layer.parent));
    if (!one) throw new Error(`“${wanted}” is ${exact.length.toString()} layers. Write which: ${quoted([...namesIn(doc)].filter(([layer]) => isOfThese(layer)).map(([, name]) => name))}.`);
    return [one];
  }
  if (exact.length === 1 || !wanted.includes('*')) return [doc.one(wanted)];
  // A star stands for a part of a name, and in a path for a part between two strokes.
  const isPath = wanted.includes('/'), like = new RegExp(`^${wanted.trim().split('*').map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/gu, '\\$&')).join(isPath ? '[^/]*' : '.*')}$`, 'iu');
  const all = doc.all().filter(({ name, path }) => like.test(isPath ? path : name.trim())), found = all.filter(({ path }) => !all.some((one) => one.inside && path.startsWith(`${one.path}/`)));
  if (!found.length) throw new Error(`No layer fits “${wanted}”. There are: ${quoted(doc.all().map(({ path }) => path))}.`);
  // A group takes it for all that is in it: hidden, it hides them, and they stay as they are.
  return asRead(found);
}

const hasClear = ({ data }: Picture): boolean => { for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return true; return false; };
const isPixels = (value: object): value is Picture => 'data' in value && 'width' in value && 'height' in value;
const isPhoto = ({ kind }: Layer): boolean => kind === 'picture' || kind === 'smart object';
/** Pictures that the program made for layers, each by a name of its own. */
class OwnPictures {
  readonly all = new Map<string, { readonly picture: Picture; readonly says: string }>();
  constructor(private readonly given: readonly string[]) {}
  put(layer: Layer, picture: Picture, says: string): string {
    const plain = layer.name.replaceAll(/[\\/:*?"<>|#]+/gu, '-').trim() || 'Photo';
    let name = `${plain}.png`;
    for (let n = 2; photosFor([...this.given, ...this.all.keys()], name).length; n += 1) name = `${plain} ${n.toString()}.png`;
    this.all.set(name, { picture, says });
    return name;
  }
}
interface Wish { readonly layer: Layer; readonly kind: Kind; readonly value: string }
function wishFor(doc: Doc, names: readonly string[], given: Layer, value: One): Wish {
  if (value === null || value === false) return given.kind === 'text' && given.shown ? { layer: given, kind: 'words', value: '' } : { layer: given, kind: 'hide', value: 'hide' };
  if (value === true) return { layer: given, kind: 'show', value: 'show' };
  const said = String(value), text = said.trim(), isColor = HEX.test(text) && text.startsWith('#'), isPicture = PICTURE.test(text), fits = ({ kind }: Layer): boolean => (isPicture ? kind === 'picture' || kind === 'smart object' : isColor ? kind === 'shape' || kind === 'fill' : kind === 'text');
  if (!text) return wishFor(doc, names, given, null);
  // A badge is often a group: what is meant is the one layer in it that can take this.
  const inner = given.inside ? doc.all().filter((one) => one.path.startsWith(`${given.path}/`) && fits(one)) : [], layer = inner.length === 1 ? inner[0]! : given, called = `“${given.name}”`;
  if (layer.inside) throw new Error(`${called} is a group${inner.length ? `, and ${inner.length.toString()} layers in it could take “${text}”: ${quoted(inner.map(({ path }) => path))}` : ' without a layer that could take this'}. Name the layer itself.`);
  if (layer.kind === 'adjustment') throw new Error(`${called} is an adjustment layer: it can only be hidden (null) or shown (true).`);
  if (isColor) return { layer, kind: 'color', value: text };
  if (layer.kind === 'text') { if (isPicture && photosFor(names, text).length) throw new Error(`${called} holds words and cannot take the picture “${text}”.`); return { layer, kind: 'words', value: said }; }
  if (layer.kind === 'picture' || layer.kind === 'smart object') {
    if (!photosFor(names, text).length) throw new Error(`${called} is a ${layer.kind} and takes the name of a picture or a color like #2f6b46. There is no picture “${text}”. There are: ${quoted(names.filter((name) => PICTURE.test(name)))}.`);
    return { layer, kind: 'photo', value: text };
  }
  throw new Error(`${called} is a ${layer.kind} and takes a color like #2f6b46, not “${text}”.`);
}

/** A shape alone keeps the shorter side of the file. */
function sizeFor(doc: Doc, wanted: Size): { readonly width: number; readonly height: number } {
  const { ratio, size } = shapeOf(wanted, undefined, 'sizes'), side = Math.min(doc.width, doc.height);
  return size ?? { width: Math.round(side * Math.max(1, ratio)), height: Math.round(side * Math.max(1, 1 / ratio)) };
}

const deepColors = (file: string, mode: number, depth: number): Error => new Error(`Nothing was saved: “${file}” keeps its colors as ${mode === 3 ? '' : `${MODES[mode] ?? 'something else than RGB'}, `}${depth.toString()} bits each. In such a file layers can only be hidden and shown here. Save a copy from Photoshop with Image > Mode > RGB Color and 8 Bits/Channel, and use that.`);
const EACH_TAKES = "each takes a list and, for values of your own, a function of a row: layers('card.psd').each('products.csv'), or .each([{name: 'Mug', price: '$16'}], (row) => ({Title: row.name, Price: row.price})).";
/** Photos of the rows that are kept to be read once, as plain pixels: of ten that come in turn each is there for the next round. */
const MOST_PHOTOS = 256 * 1024 * 1024;
/** Why a row was left out, as a part of a sentence. */
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/^Nothing was saved: /u, '').replace(/\.$/u, '');
/** The one photo that a function of the old picture gets: the layer itself, or the only one in a group without words. */
function photoIn(layer: Layer): Layer | null {
  const inside = layer.inside ? layer.doc.all().filter((one) => one.path.startsWith(`${layer.path}/`) && !one.inside) : [];
  return isPhoto(layer) ? layer : inside.length > 0 && !inside.some(({ kind }) => kind === 'text') && inside.filter(isPhoto).length === 1 ? inside.find(isPhoto)! : null;
}

interface Steps { readonly values: readonly (readonly [string, LayerValue])[]; readonly names: readonly RowName[]; readonly sizes: readonly Size[]; readonly how: CheckHow | null; readonly hasLogo: boolean; readonly words: string | null; readonly rows: { readonly list: string | readonly ListRow[]; readonly values: RowValues | null } | null }
const NO_STEPS: Steps = { values: [], names: [], sizes: [], how: null, hasLogo: false, words: null, rows: null };

const NO_LOGO = 'Whether the logo is in it was not checked: look at that yourself.';
/** What a file is held against. A list with nothing in it is a brand that says nothing of that. */
function rulesIn(how: unknown): CheckHow {
  const wrong = (why: string): Error => new Error(`${why}. Like layers('menu.psd').check({smallest: 14}).`);
  if (typeof how !== 'object' || how === null || Array.isArray(how)) throw wrong(`check takes {${CHECKS.join(', ')}}`);
  const unknown = Object.keys(how).filter((name) => ![...CHECKS, 'logo'].includes(name)), given = Object.entries(how).filter(([name, value]) => name !== 'logo' && value !== undefined && value !== null && !(Array.isArray(value) && !value.length));
  if (unknown.length) throw wrong(`check takes {${CHECKS.join(', ')}}, and not ${unknown.join(', ')}`);
  return Object.fromEntries(given.map(([name, value]) => {
    const list: readonly unknown[] = [value].flat();
    if (name === 'colors' || name === 'fonts' ? list.some((one) => typeof one !== 'string') : typeof value !== 'number' || !(value > 0)) throw wrong(`check: ${name} is ${name === 'colors' || name === 'fonts' ? 'a list of texts' : 'a number above 0'}, not ${JSON.stringify(value)}`);
    if (name === 'colors') for (const one of list) readColor(one as string);
    return [name, name === 'colors' || name === 'fonts' ? list : value];
  }));
}

export class LayerSet implements Layers {
  /** Another step was put behind it: only the longest line is worked out by itself. */
  private hasMore = false;
  private made: Promise<LayersMade> | null = null;
  /** It is worked out by itself: who waits for the line hears of a fault there, and may go another way. */
  private going: Promise<unknown> | null = null;
  readonly #tools: LayerSetTools;
  static frontOf(one: unknown): Front { return one instanceof LayerSet ? one.#tools.front ?? 3 : 3; }
  constructor(tools: LayerSetTools, private readonly file: string, private readonly steps: Steps = NO_STEPS) {
    this.#tools = tools;
    if (typeof file !== 'string' || !LAYERED.test(file)) throw new Error("layers takes the name of a layered file: layers('menu.psd').set({Title: 'Tomato soup'}).");
  }

  /** Each layer as a picture of its own, top first, with its name, kind, box, words, fonts and colors (layerList.ts). */
  get all(): Promise<readonly LayerPicture[]> {
    if (this.steps !== NO_STEPS) throw new Error("all is the list of the layers in the file as it was given: await layers('menu.psd').all. A line with set, sizes or save gives its files.");
    return this.#tools.begin(this.#tools.openFile(this.file).then(listOf));
  }
  /** `{Title: 'Tomato soup', Photo: 'soup.jpg', Plate: '#c0392b', Badge: null, 'Price *': ['$4', '$5']}` */
  set(values: Readonly<Record<string, LayerValue>>): LayerSet {
    if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new Error("set takes {Layer: value}: set({Title: 'Tomato soup', Photo: 'soup.jpg', Badge: null}).");
    for (const one of Object.values(values).flat()) this.#tools.lines.take(one);
    return this.next({ values: [...this.steps.values, ...Object.entries(values)] });
  }
  /** The same design in other formats too, laid out anew. */
  sizes(...all: readonly (Size | readonly string[])[]): LayerSet { return this.next({ sizes: [...this.steps.sizes, ...all.flatMap((one): readonly Size[] => (Array.isArray(one) && one.some((each) => typeof each === 'string') ? one as readonly string[] : [one as Size]))] }); }
  /**
   * A file for each row of a list, `'products.csv'` or `[{name: 'Mug', price: '$16'}, …]`. With a function of the row it is a `set` for that row,
   * `(row) => ({Title: row.name, Photo: row.photo, Badge: row.sale ? 'Sale' : null})`; without one each column finds its layer, as in `variants`.
   * A row that cannot be made is left out and named, and the others are made. Pictures by themselves; a layered file where a .psd name asks for one.
   */
  each(list: string | readonly ListRow[], values?: RowValues): LayerSet {
    if (this.steps.rows) throw new Error('A line has one each: one list, and a file for each of its rows.');
    if ((typeof list !== 'string' && !Array.isArray(list)) || (values !== undefined && typeof values !== 'function')) throw new Error(EACH_TAKES);
    return this.next({ rows: { list, values: values ?? null } });
  }
  /** Other names than its own with “-new”, and only these; a .jpg or .png is the finished picture. Behind `each`: `'{sku}.psd'` with a column in braces, or a function of the row. */
  save(...names: readonly (RowName | readonly string[])[]): LayerSet { return this.next({ names: [...this.steps.names, ...names.flatMap((one) => one)] }); }
  /** What the file has to keep to: `{colors: ['#1b4332'], fonts: ['Inter'], smallest: 14, contrast: 4.5}`. By itself it only looks, and saves nothing. */
  check(how: CheckHow & { readonly logo?: unknown } = {}): LayerSet { return this.next({ how: { ...this.steps.how, ...rulesIn(how) }, hasLogo: this.steps.hasLogo || (how as { readonly logo?: unknown } | null)?.logo !== undefined }); }
  /** In place of what it says was done, for a person who writes another language. What to look at is still told. */
  say(words: string): LayerSet { return this.next({ words }); }
  then<A = LayersMade, B = never>(done?: ((made: LayersMade) => A | PromiseLike<A>) | null, failed?: ((why: unknown) => B | PromiseLike<B>) | null): Promise<A | B> { void this.going?.catch(() => null); return this.#tools.begin(this.run()).then(done, failed); }

  /** A line that is one step longer; this one stays as it is. All that stands in one line belongs together, so the work begins behind it. */
  private next(step: Partial<Steps>): LayerSet {
    const line = new LayerSet(this.#tools, this.file, { ...this.steps, ...step });
    this.hasMore = true;
    line.going = this.#tools.begin(Promise.resolve().then(() => (line.hasMore ? null : line.run())));
    return line;
  }
  private run(): Promise<LayersMade> { return this.made ??= this.work(this.steps); }

  private async work(steps: Steps): Promise<LayersMade> {
    if (steps.rows) return this.forRows(steps, steps.rows);
    const { hasLogo, how, sizes, values, words } = steps, names = steps.names.map((name) => { if (typeof name !== 'string' && typeof name !== 'function') throw new Error(`“${String(name)}” is no name for a file: .save('menu-red.psd', 'menu-red.jpg').`); if (typeof name === 'function') throw new Error("A name as a function of a row is for each: layers('card.psd').each(rows).save((row) => row.sku + '.jpg')."); if (this.#tools.front === 4 && /\{[^{}]+\}/u.test(name)) throw new Error(`“${name}”: braces take a column of a list, a file for each of its rows, and this line has no list. With one: layers('${this.file}').each('list.csv', (row) => ({Title: row.name})).save('${name}'). One file has its name written out: .save('menu-red.psd', 'menu-red.jpg').`); return name; });
    const tools = this.#tools, given = await tools.openFile(this.file);
    if (!values.length && !sizes.length && !names.length) {
      if (!how) throw new Error(`Say what to change: layers('${this.file}').set({Layer: 'words'}). Its layers:\n${given.list({ show: ['place', 'text'] })}`);
      const faults = faultsIn(given, given.stored() ?? given.draw(), how), said = `${faults.length ? `To look at in ${this.file}: ${faults.map((one) => one.say).join(' ')}` : `Nothing is wrong in ${this.file}.`}${hasLogo ? ` ${NO_LOGO}` : ''}`;
      tools.print(said); tools.say(said);
      return { ok: !faults.length, names: [], wrong: faults.map((one) => one.say), said };
    }
    const own = new OwnPictures(tools.names), wishes = await this.wishes(given, values, own), open = given.again(), all = pathed(open), shown: Layer[] = [];
    const { depth, mode } = given.file, needs = wishes.some(({ kind, value }) => value !== '' && kind !== 'hide' && kind !== 'show');
    if ((depth !== 8 || mode !== 3) && (needs || sizes.length || names.some((name) => !LAYERED.test(name)))) throw deepColors(this.file, mode, depth);
    // Who gives a hidden layer something wants to see it.
    for (const { kind, layer } of wishes) if (kind !== 'hide' && !layer.shown) for (let up = all.get(keyOf(given, layer)) ?? null; up; up = up.parent) if (up.hidden) { up.hidden = false; shown.push(up); }
    const pairs = wishes.map(({ kind, layer, value }): Pair => { const key = keyOf(given, layer); return { layer: all.get(key)!, key, take: () => value, kind }; }), same = { width: given.width, height: given.height };
    // What was changed is wanted in its own size, too; without a change that file is there already.
    const formats = [...(values.length || !sizes.length ? [same] : []), ...sizes.map((size) => sizeFor(given, size))].filter(({ height, width }, at, all) => all.findIndex((one) => one.width === width && one.height === height) === at);
    /** Without a name of its own: the layered file, and beside it the finished picture wherever it can be drawn. */
    const AS_PICTURE = '.jpg', wanted = names.length ? names : [this.file, AS_PICTURE], isLayered = (name: string): boolean => LAYERED.test(name) || name === AS_PICTURE, isOldFine = !sizes.length && wanted.every(isLayered), photos = new Map<string, Promise<Picture>>(), photoNamed = (name: string): Promise<Picture> => (own.all.has(name) ? Promise.resolve(own.all.get(name)!.picture) : photos.get(name)) ?? photos.set(name, tools.readPicture(name)).get(name)!;
    const pattern = patternOf(open, 'own', false, pairs, { isOldFine, lookedLike: given }), { doc, doubts, faults: wrong, picture, touched } = await makeOne([...tools.names, ...own.all.keys()], pattern, pairs, {}, photoNamed, { isOldFine });
    if (wrong.length) throw new Error(`Nothing was saved: ${wrong.join('; ')}.`);
    const made: string[] = [], faults: Fault[] = [], told = [...pattern.notes, ...(wanted.some((name) => LAYERED.test(name)) ? [] : doc.noted)], now = pathed(doc), changed = new Set([...touched, ...shown.map((layer) => keyOf(open, layer))]);
    // Another format is laid out with the new words and photos in it: a wide shoe takes another place than the tall bag before it.
    const laid = formats.map(({ height, width }) => ({ size: `${width.toString()}x${height.toString()}`, ...(width === given.width && height === given.height ? { isSame: true, made: doc } : { isSame: false, made: this.inSize(doc, width, height, told) }) }));
    for (const { isSame, made: one, size } of laid) {
      const whole = isSame && picture ? doc.outside(picture) : wanted.every(isLayered) && isSame ? null : one.draw(), look = faultsIn(one, whole, how ?? {}, how ? undefined : (layer) => changed.has(keyOf(one, layer)));
      for (const name of wanted) {
        if (name === AS_PICTURE) { if (whole) { tools.savePicture(whole, made.at(-1)!.replace(LAYERED, AS_PICTURE), { quality: 92 }); made.push(tools.saved.last().name); } continue; }
        const dot = name.lastIndexOf('.'), called = isSame && (values.length || !sizes.length) ? name : `${name.slice(0, dot)}-${size}${name.slice(dot)}`;
        if (LAYERED.test(name)) {
          one.saveCopy(called, isSame ? picture ?? undefined : undefined);
          if (isSame) this.readBack(given, doc, new Set([...changed].map((key) => now.get(key)!)));
        } else tools.savePicture(whole!, called, /\.jpe?g$/iu.test(name) ? { quality: 92 } : undefined);
        made.push(tools.saved.last().name);
      }
      faults.push(...look.filter((fault) => !faults.some((other) => other.say === fault.say)));
    }
    told.push(...doubts.filter(({ caution, layer }) => !(caution === 'busy' && doubts.some((one) => one.caution === 'cut' && one.layer === layer)) && !(caution === 'pale' && faults.some(({ what }) => what === 'contrast'))).map((one) => LOOK[one.caution](one)));
    const what = wishes.map(({ kind, layer, value }) => `“${given.find(layer.name).length > 1 ? layer.path : layer.name}” ${kind === 'words' && value ? `says “${inLine(value)}”` : kind === 'photo' ? own.all.get(value)?.says ?? `shows ${value}` : kind === 'color' ? `is ${value}` : kind === 'show' ? 'is shown' : 'is hidden'}`);
    // What held only those words goes with them, a button or a plate.
    const wished = new Set(pairs.map(({ key }) => key)), first = pathed(given), along = tools.front === 4 ? [...touched].flatMap((key) => (!wished.has(key) && first.get(key)?.shown && now.get(key)?.hidden ? [first.get(key)!.name] : [])) : [];
    if (along.length) told.push(`${quoted(along)} ${along.length > 1 ? 'are' : 'is'} hidden, too: ${along.length > 1 ? 'they' : 'it'} held only what is gone.`);
    const said = [words ?? `${made.join(', ')}: ${what.length ? `${what.slice(0, 12).join(', ')}${what.length > 12 ? ` and ${(what.length - 12).toString()} more` : ''}` : 'the same design'}.`, ...new Set([...told, ...faults.map((one) => one.say), ...(hasLogo ? [NO_LOGO] : [])])].join(' ');
    tools.print(said); tools.say(said);
    return { ok: !faults.length, names: made, wrong: faults.map((one) => one.say), said };
  }

  /** `each`: the file is opened and looked at once, laid out once for each size, and filled in for each row; what one row cannot have leaves the others alone. */
  private async forRows({ hasLogo, how, names, sizes, values, words }: Steps, { list, values: valuesOf }: NonNullable<Steps['rows']>): Promise<LayersMade> {
    const { file } = this, tools = this.#tools, readText = (name: string): Promise<string> => { if (!tools.readText) throw new Error(`each cannot read the list “${name}” here. Give it the rows themselves: .each([{name: 'Mug', price: '$16'}]).`); return tools.readText(name); };
    if (typeof list !== 'string' && !list.length) throw new Error(EACH_TAKES);
    const given = await tools.openFile(file), { columns, joined, rows, unread } = await readRows({ readText }, list, 'each'), isFour = tools.front === 4, naming = rowNames(names, file, columns, rows, nameColumn(tools.names, columns, rows), isFour), layered = /\.psb$/iu.test(file) ? 'psb' : 'psd';
    const formats = [{ width: given.width, height: given.height }, ...sizes.map((size) => sizeFor(given, size))].filter(({ height, width }, at, every) => every.findIndex((one) => one.width === width && one.height === height) === at), sized = ({ height, width }: { readonly width: number; readonly height: number }): string => `${width.toString()}x${height.toString()}`;
    if (given.file.depth !== 8 || given.file.mode !== 3) throw deepColors(file, given.file.mode, given.file.depth);
    checkCount(rows.length, formats.length, naming.endings.length);
    if (isFour && names.length) checkApart(naming, rows);
    // Without a function each column finds its layer as `variants` finds it: by what the layer can hold, by its name and by its words.
    const found = valuesOf ? null : pairsFor(given, tools.names, columns, rows);
    if (found && values.length) throw new Error('each with a list alone takes no set beside it. Say both in a function of the row: .each(rows, (row) => ({Title: row.name, Badge: null})).');
    if (found && !found.pairs.length) throw new Error(`No column of the list belongs to a layer by its name or its words. Say which in a function of the row: .each(list, (row) => ({Layer: row.column})). Columns: ${quoted(columns)}. Layers: ${quoted(placedIn(given.all()).map(({ layer }) => layer.path))}.`);
    const original: readonly ListRow[] = typeof list === 'string' ? rows : list, open = given.again(), all = pathed(open), keyIn = new Map([...all].map(([key, layer]) => [layer, key])), flipped = new Set<string>(), changing = new Set<string>(found?.pairs.map(({ key }) => key)), longest = new Map<string, string[]>(), called = new Set<string>();
    const tell = (said: string, saved: readonly string[], wrong: readonly string[]): LayersMade => { tools.print(said); tools.say(said); return { ok: !wrong.length, names: saved, wrong, said }; };
    for (const { key, kind, take } of found?.pairs ?? []) if (kind === 'words') longest.set(key, rows.flatMap((row) => shareOf(row, take) || []));
    /** A layer and the groups it lies in, by their keys. */
    const upFrom = (key: string): string[] => { const keys: string[] = []; for (let up = all.get(key) ?? null; up; up = up.parent) keys.push(keyIn.get(up)!); return keys; };
    // What each row names, before any is made: the room for words is reckoned once, for all layers that any row changes, and a hidden layer that one of them fills is shown in the pattern.
    const asked: ({ readonly entries: Steps['values']; /** Layers that it gives nothing for, and those whose cell is empty. */ readonly silent: readonly string[]; readonly blank: readonly string[] } | { readonly why: string } | null)[] = [];
    for (const [n, row] of (valuesOf ? original : []).entries()) {
      try {
        const own = await Promise.resolve().then(() => valuesOf!(row, n + 1)).catch((error: unknown) => { throw rowFault(rows[n]!, error); });
        if (typeof own !== 'object' || own === null || Array.isArray(own)) throw new Error('its function gives {Layer: value} for a row, like (row) => ({Title: row.name, Photo: row.photo})');
        // A row without a cell for a layer says nothing of it; null hides it.
        const entries = [...values, ...Object.entries(own).filter(([, value]) => (value as unknown) !== undefined)];
        for (const [name, value] of entries) {
          for (const one of [value].flat()) tools.lines.take(one);
          called.add(name);
          for (const [at, layer] of layersFor(given, name).entries()) {
            const one: unknown = Array.isArray(value) ? value[at] : value;
            let wish: Wish | null = null;
            try { wish = one === null || ['string', 'number', 'boolean'].includes(typeof one) ? wishFor(given, tools.names, layer, one as One) : null; } catch { /* Said when its row is made, with all that is known by then. */ }
            const key = keyOf(given, wish?.layer ?? (typeof one === 'function' ? photoIn(layer) : null) ?? layer);
            changing.add(key);
            if (wish?.kind === 'words' && wish.value) longest.set(key, [...longest.get(key) ?? [], wish.value]);
            if (wish?.kind !== 'hide') for (const up of upFrom(key)) if (all.get(up)!.hidden) { all.get(up)!.hidden = false; flipped.add(up); }
          }
        }
        asked.push({ entries, silent: Object.entries(own).filter(([, value]) => (value as unknown) === undefined).map(([name]) => name), blank: entries.filter(([, value]) => typeof value === 'string' && !value.trim()).map(([name]) => name) });
      } catch (error) { asked.push({ why: reasonOf(error) }); }
    }
    const isOldFine = formats.length === 1 && naming.endings.every((ending) => ending === 'psd'), patternPairs = found?.pairs ?? [...changing].map((key): Pair => ({ layer: all.get(key)!, key, take: () => null, kind: 'show' })), more = new Map<string, number>(), widest = new Map<string, Widest>(), placed = placedIn(open.all());
    // A second line needs its room when the design is laid out: how long each text gets is seen before.
    if (formats.length > 1) for (const [key, texts] of longest) {
      const layer = all.get(key)!, own = placed.find((one) => one.layer === layer), trial = pathed(open.again()).get(key)!, long = [...new Set(texts)].filter((text) => !text.includes('\n')).sort((a, b) => b.length - a.length).slice(0, 3);
      try { if (own && layer.kind === 'text' && !layer.isBoxOfWords && Math.max(0, ...long.map((text) => trial.setText(text).width)) > layer.width * 1.16 && !roomOf(own, placed, open.width, open.height).plate) more.set(layer.path, layer.fontSize! * 1.2); if (own && layer.kind === 'text' && !layer.isBoxOfWords) widest.set(layer.path, widestOf(texts, (text) => trial.setText(text).width)); } catch { /* Words that cannot be set are named with their row. */ }
    }
    const patterns = formats.map((format): { readonly size: string; readonly isSame: boolean; readonly why: string | null; readonly made: Pattern | null; readonly notes: readonly string[] } => {
      const size = sized(format);
      if (format.width === given.width && format.height === given.height) return { size, isSame: true, why: null, made: patternOf(open, size, false, patternPairs, { isOldFine, lookedLike: given }), notes: [] };
      try { const laid = laidAnew(open.again(), format.width, format.height, { filling, isFrame, isOurs: isMadeHere(given.file), more, widest }), { notes, why } = lookOver(open, laid); return { size, isSame: false, why, made: why ? null : patternOf(laid, size, true, patternPairs), notes }; }
      catch (error) { return { size, isSame: false, why: reasonOf(error), made: null, notes: [] }; }
    });
    let done = 0;
    const saved: string[] = [], wrong: string[] = [], notes = new Set([...(joined.length ? [saidJoined(joined)] : []), ...patterns.flatMap(({ made, notes: own }) => [...own, ...made?.notes ?? []])]), looks: string[] = [], taken = new Set<string>(), silent = new Map<string, string[]>(), blank = new Map<string, string[]>(), checked = new Map<string, string[]>(), note = (all: Map<string, string[]>, key: string, name: string): void => { all.set(key, [...all.get(key) ?? [], name]); }, photos = new Map<string, { readonly picture: Promise<Picture>; bytes: number }>();
    const photoRead = (name: string): Promise<Picture> => {
      const known = photos.get(name), fresh = known ?? { picture: tools.readPicture(name), bytes: 0 };
      photos.delete(name); photos.set(name, fresh);
      if (!known) fresh.picture.then(({ data }) => { fresh.bytes = data.length; let held = 0; for (const one of photos.values()) held += one.bytes; for (const [old, one] of photos) { if (held <= MOST_PHOTOS || one === fresh) break; photos.delete(old); held -= one.bytes; } }, () => { photos.delete(name); });
      return fresh.picture;
    };
    for (const [n, row] of rows.entries()) {
      const ask = asked[n] ?? { entries: [], silent: [], blank: [] }, own = new OwnPictures(tools.names);
      let wishes: Wish[] | null = null, rowWhy = 'why' in ask ? ask.why : unread.get(n) ?? null;
      // What a row was given goes with it: a hundred rows may each bring a picture.
      asked[n] = null;
      for (const { isSame, made: pattern, size } of patterns) {
        const before = saved.length;
        let name = `row ${(n + 1).toString()}`;
        try {
          const { folder, stem } = naming.place(row, n + 1), plain = `${stem}${patterns.length > 1 ? `-${size}` : ''}`;
          name = plain;
          for (let twice = 2; taken.has(nameKey(folder + name)); twice += 1) name = `${plain}-${twice.toString()}`;
          taken.add(nameKey(folder + name));
          if (!pattern) continue;
          if (rowWhy !== null) throw new Error(rowWhy);
          if (!wishes) try { wishes = await this.wishes(given, 'entries' in ask ? ask.entries : [], own); } catch (error) { rowWhy = reasonOf(error); throw error; }
          const shows = new Set(wishes.flatMap(({ kind, layer }) => (kind === 'hide' ? [] : upFrom(keyOf(given, layer))))), unseen = wishes.find(({ kind, layer }) => kind !== 'hide' && !all.get(keyOf(given, layer))!.shown);
          if (unseen) throw new Error(`“${unseen.layer.path}” is hidden in the file, and that a row fills it was not seen before the rows were made: name it by its whole path`);
          const pairs = [...wishes.map(({ kind, layer, value }): Pair => { const key = keyOf(given, layer); return { layer: all.get(key)!, key, take: () => value, kind }; }), ...[...flipped].filter((key) => !shows.has(key)).map((key): Pair => ({ layer: all.get(key)!, key, take: () => 'hide', kind: 'hide' }))];
          const { doc, doubts, empty, faults, picture, places, touched } = await makeOne([...tools.names, ...own.all.keys()], pattern, found?.pairs ?? pairs, found ? row : {}, (photo) => (own.all.has(photo) ? Promise.resolve(own.all.get(photo)!.picture) : photoRead(photo)), { isOldFine });
          if (faults.length) throw new Error(faults.join('; '));
          // Among other sizes a cut-out of one looks like a picture that lacks something.
          const differs = patterns.length === 1 ? places : [{ left: 0, top: 0, right: doc.width, bottom: doc.height }], finished = picture ? rememberVariant({ ...picture }, file, differs) : undefined, shown = finished && rememberVariant(doc.outside(finished), file, differs), now = pathed(doc);
          // The layered file first: read back, it may be taken away again, and then nothing of this row stays.
          for (const ending of [...naming.endings].sort((a, b) => Number(b === 'psd') - Number(a === 'psd'))) {
            if (ending === 'psd') { doc.saveCopy(`${folder}${name}.${layered}`, finished); if (isSame) this.readBack(given, doc, new Set([...touched, ...flipped].map((key) => now.get(key)!))); }
            else tools.savePicture(shown!, `${folder}${name}.${ending}`, ending === 'jpg' ? { quality: 92 } : undefined);
            saved.push(tools.saved.last().name);
          }
          if (!naming.endings.includes('psd')) for (const sentence of doc.noted) notes.add(sentence);
          looks.push(...doubts.filter(({ caution, layer }) => !(caution === 'busy' && doubts.some((one) => one.caution === 'cut' && one.layer === layer))).map((one) => `${name}: ${LOOK[one.caution](one)}`));
          if ('entries' in ask) for (const layer of ask.silent) note(silent, layer, name);
          for (const layer of found ? empty : 'entries' in ask ? ask.blank : []) note(blank, layer, name);
          if (how) for (const { say } of faultsIn(doc, finished ?? null, how)) note(checked, say, name);
          done += 1;
        } catch (error) {
          // Nothing of a row that is left out stays behind.
          while (saved.length > before) { saved.pop(); tools.saved.drop(); }
          wrong.push(`${name} (${reasonOf(error)})`);
        }
      }
      await tools.makeRoom?.();
    }
    const some = (names: readonly string[]): string => `${names.slice(0, 12).join(', ')}${names.length > 12 ? ` and ${(names.length - 12).toString()} more` : ''}`, toCheck = [...checked].map(([say, names]) => (names.length === done && done > 1 ? `In all of them: ${say}` : `${some(names)}: ${say}`));
    const not = patterns.filter(({ why }) => why !== null), count = rows.length * patterns.length;
    // A layer that was named and that no row fills: every file shows what the pattern has, or nothing there.
    const nowhere = isFour && done ? [...new Set([...silent.keys(), ...blank.keys()])].filter((layer) => new Set([...silent.get(layer) ?? [], ...blank.get(layer) ?? []]).size === done).map((layer) => `No row gives anything for “${layer}”: ${silent.has(layer) ? 'every file shows there what the pattern has' : 'it is left out in every file'}. Look at the name of its column. The list has: ${quoted(columns)}.`) : [], isTold = (layer: string): boolean => nowhere.some((one) => one.startsWith(`No row gives anything for “${layer}”:`));
    const went = found ? `${found.pairs.map(({ kind, layer, take }) => `“${layer.name}” ← “${String(take)}”${kind === 'words' ? '' : ` (${kind})`}`).join(', ')}${found.unused.length ? `. Not used: ${quoted(found.unused)}` : ''}.` : `Changed in each: ${quoted([...called])}.`;
    return tell([
      found?.lost.length ? `Careful: ${quoted(found.lost)} of the list went to no layer, so every file shows what the pattern has. Say where it belongs in a function of the row: .each(list, (row) => ({Layer: row.column})).` : '',
      words ?? `${done.toString()} of ${count.toString()} are made${patterns.length > 1 ? ` (${rows.length.toString()} rows in ${patterns.length.toString()} sizes)` : ''}. ${went}`,
      ...nowhere, ...[...silent].filter(([layer]) => !isTold(layer)).map(([layer, names]) => (names.length === done ? `Careful: no row gives anything for “${layer}”, so every file shows what the pattern has. Look at the name of its column. The list has: ${quoted(columns)}.` : `“${layer}” stays as in the pattern where its row gives nothing for it: ${some(names)}.`)),
      ...[...blank].filter(([layer]) => !isTold(layer)).map(([layer, names]) => `“${layer}” is left out where its cell is empty: ${some(names)}.`),
      ...not.map(({ size, why }) => `Not made in ${size}: ${why!}.`), wrong.length ? `Left out: ${wrong.slice(0, 20).join('; ')}${wrong.length > 20 ? `; and ${(wrong.length - 20).toString()} more` : ''}.` : '',
      looks.length ? `To look at: ${looks.slice(0, 12).join(' ')}${looks.length > 12 ? ` And ${(looks.length - 12).toString()} more.` : ''}` : '', how && done ? (toCheck.length ? `Checked: ${toCheck.slice(0, 12).join(' ')}${toCheck.length > 12 ? ` And ${(toCheck.length - 12).toString()} more.` : ''}` : 'Checked: nothing is wrong in them.') : '', hasLogo ? NO_LOGO : '', ...[...notes].slice(0, 6),
    ].filter(Boolean).join(' '), saved, [...not.map(({ size, why }) => `${size} (${why!})`), ...wrong, ...nowhere, ...toCheck]);
  }

  /** What a layer gets: a picture of the program's own by the name that it has here, all else as it was given. */
  private async valued(layer: Layer, given: LayerValue | undefined, number: number, own: OwnPictures): Promise<One> {
    const { lines } = this.#tools, cannot = (why: string): Error => new Error(`Nothing was saved: “${layer.name}”: ${why}`);
    let value: unknown = given, was: Picture | null = null;
    if (typeof given === 'function') {
      const photo = photoIn(layer);
      if (photo) {
        const old = photo.kind === 'smart object' ? contentsOf(photo) : { picture: photo.picture(), way: shiftedBy(-photo.left, -photo.top) };
        if (!old?.picture.data.length) throw cannot('its old picture cannot be opened here, so a function has nothing to change. Give it a new picture, or the name of one.');
        was = old.picture;
        value = given(lines.lineOf({ picture: old.picture, name: photo.name, way: old.way, file: { width: layer.doc.width, height: layer.doc.height } }) as never, number);
      } else {
        // Steps like .light() are of an old picture, and only a photo hands one over.
        const worded = (error: unknown): never => { throw error instanceof TypeError && /is not a function$/u.test(error.message) ? cannot(`it is a ${layer.kind}, so its function gets ${layer.text === null ? 'an empty text' : 'its old words'} and no old picture to work on (${error.message}). Only a picture or a smart object hands its old picture to a function.`) : error; };
        try { value = given((layer.text ?? '') as never, number); } catch (error) { worded(error); }
        if (value instanceof Promise) value = value.catch(worded);
      }
      lines.take(value);
    }
    const sound = ({ photo, wrong = [] }: Made): Picture => { if (wrong.length) throw cannot(wrong.join(' ')); return photo; };
    // A line is taken with all that it knows, before it is waited for.
    const line = lines.pictureOf(value), had = line ? null : await value as unknown, /* The color of an edge is its text. */ plain = (had instanceof String ? had.valueOf() : had) as Awaited<typeof value> | null, came = line ?? lines.pictureOf(plain), made = came ? sound(await came) : plain, text = typeof made === 'string' ? made.trim() : '';
    if (typeof made === 'object' && made !== null && (!isPixels(made) || layer.kind === 'text')) throw cannot(`it takes ${layer.kind === 'text' ? "words, like 'Tomato soup'" : isPhoto(layer) ? "the name of a picture, a line, or a color like '#2f6b46'" : layer.kind === 'group' ? 'words, the name of a picture or a color' : "a color like '#2f6b46'"}, and not ${isPixels(made) ? 'a picture' : (JSON.stringify(made) ?? String(made)).slice(0, 80)}. null hides it.`);
    if (typeof made === 'object' && made !== null) return own.put(layer, was && !(hasClear(was) && !hasClear(made as Picture)) ? layBack(made as Picture) : made as Picture, was ? 'is changed' : 'shows its new picture');
    if (PICTURE.test(text) && layer.kind !== 'text' && !photosFor(this.#tools.names, text).length) { const saved = await (this.#tools.savedAs(text) ?? lines.savedAs(text)); if (saved) return own.put(layer, sound(saved), `shows ${text}`); }
    return made as One;
  }
  /** A name counts before a star, and what is said last before what was said first. */
  private async wishes(doc: Doc, values: Steps['values'], own: OwnPictures): Promise<Wish[]> {
    const by = new Map<string, Wish>(), put = (layer: Layer, value: One): void => { const wish = wishFor(doc, [...this.#tools.names, ...own.all.keys()], layer, value), key = `${keyOf(doc, wish.layer)}|${wish.kind === 'color' ? 'color' : ''}`; by.delete(key); by.set(key, wish); };
    const parted = values.map(([name, value]) => ({ name, value, found: layersFor(doc, name) })), named = new Set(parted.flatMap(({ found, name }) => (name.includes('*') ? [] : found.map(({ record }) => record))));
    for (const { found, name, value } of parted) {
      const all = name.includes('*') ? found.filter(({ record }) => !named.has(record)) : found;
      if (Array.isArray(value) && value.length !== all.length) throw new Error(`“${name}” is ${all.length.toString()} layers and the list has ${value.length.toString()} values. As they are read, line by line: ${quoted(all.map(({ path }) => path))}.`);
      for (const [n, layer] of all.entries()) put(layer, await this.valued(layer, Array.isArray(value) ? (value as readonly LayerValue[])[n] : value, n + 1, own));
    }
    return [...by.values()];
  }
  private inSize(doc: Doc, width: number, height: number, told: string[]): Doc {
    const cannot = (why: string): Error => new Error(`Nothing was saved, for ${width.toString()}x${height.toString()} cannot be made: ${why.replace(/\.$/u, '')}. Leave this size out, or lay it out by hand.`);
    let laid: Doc;
    try { laid = laidAnew(doc.again(), width, height, { filling, isFrame, isOurs: isMadeHere(doc.file), more: new Map() }); } catch (error) { throw cannot(error instanceof Error ? error.message : String(error)); }
    const { notes, why } = lookOver(doc, laid);
    if (why) throw cannot(why);
    told.push(...notes);
    return laid;
  }
  /** The file as Photoshop will find it, against the one that was given. */
  private readBack(given: Doc, doc: Doc, changed: ReadonlySet<Layer>): void {
    const order = doc.recordsNow(), named = new Set([...changed].map(({ record }) => order.indexOf(record))), lost = lostIn({ ...given.file, records: given.recordsNow() }, this.#tools.saved.last().bytes, named);
    if (!lost.length) return;
    this.#tools.saved.drop();
    throw new Error(`Nothing was saved: read back, the new file has lost something that nobody named: ${lost.slice(0, 4).join('; ')}. Do this one with openFile, or in Photoshop.`);
  }
}
answering(LayerSet.prototype, (name, whom) => new Error(inWordsOf(LayerSet.frontOf(whom), `A line for a layered file has no “${name}”. It has set, each, sizes, check, save and say, and all for its layers as a list; what a layer holds is changed in set: layers('menu.psd').set({Title: 'Rice', Photo: (was) => was.light(0.3)}). All else is code of your own: const doc = await openFile('menu.psd').`)));
