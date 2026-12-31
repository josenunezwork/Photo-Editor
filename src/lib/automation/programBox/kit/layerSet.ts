/**
 * One layered file changed in one line: `layers('menu.psd').set({Title: 'Tomato soup', Photo: 'soup.jpg', Badge: null})`. The commands of one
 * line are gathered, run once, saved beside the given file and said to the person, whether the program waits for them or not.
 */
import { faultsIn, lostIn, type CheckHow, type Fault } from './fileCheck';
import { HEX, inLine, keyOf, lookOver, makeOne, pathed, patternOf, type Doubt, type Kind, type Pair } from './filledPattern';
import { quoted } from './folder';
import { filling, isFrame, layBack, photosFor, PICTURE, type Caution } from './intoPlace';
import type { Doc, Layer } from './kit';
import { listedAs, listOf, type LayerPicture } from './layerList';
import { answering } from './lineNames';
import { shiftedBy } from './lineWays';
import { shapeOf } from './fit';
import type { Layers, LayersMade, LayerValue, Size } from './lineFront';
import type { ForLayers, Made } from './photoChain';
import type { Picture } from './pictures';
import { laidAnew } from './relay';
import { contentsOf } from './smartObject';

type One = string | number | boolean | null;
export interface LayerSetTools {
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
}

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
  if (exact.length === 1 || !wanted.includes('*')) return [doc.one(wanted)];
  // A star stands for a part of a name, and in a path for a part between two strokes.
  const isPath = wanted.includes('/'), like = new RegExp(`^${wanted.trim().split('*').map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/gu, '\\$&')).join(isPath ? '[^/]*' : '.*')}$`, 'iu');
  const all = doc.all().filter(({ name, path }) => like.test(isPath ? path : name.trim())), found = all.filter(({ path }) => !all.some((one) => one.inside && path.startsWith(`${one.path}/`)));
  if (!found.length) throw new Error(`No layer fits “${wanted}”. There are: ${quoted(doc.all().map(({ path }) => path))}.`);
  // A group takes it for all that is in it: hidden, it hides them, and they stay as they are.
  return asRead(found);
}

const hasClear = ({ data }: Picture): boolean => { for (let at = 3; at < data.length; at += 4) if (data[at]! < 255) return true; return false; };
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

interface Steps { readonly values: readonly (readonly [string, LayerValue])[]; readonly names: readonly string[]; readonly sizes: readonly Size[]; readonly how: CheckHow | null; readonly words: string | null }
const NO_STEPS: Steps = { values: [], names: [], sizes: [], how: null, words: null };

export class LayerSet implements Layers {
  /** Another step was put behind it: only the longest line is worked out by itself. */
  private hasMore = false;
  private made: Promise<LayersMade> | null = null;
  /** It is worked out by itself: who waits for the line hears of a fault there, and may go another way. */
  private going: Promise<unknown> | null = null;
  constructor(private readonly tools: LayerSetTools, private readonly file: string, private readonly steps: Steps = NO_STEPS) {
    if (typeof file !== 'string' || !LAYERED.test(file)) throw new Error("layers takes the name of a layered file: layers('menu.psd').set({Title: 'Tomato soup'}).");
  }

  /** Each layer as a picture of its own, top first, with its name, kind, box, words, fonts and colors (layerList.ts). */
  get all(): Promise<readonly LayerPicture[]> {
    if (this.steps !== NO_STEPS) throw new Error("all is the list of the layers in the file as it was given: await layers('menu.psd').all. A line with set, sizes or save gives its files.");
    return this.tools.begin(this.tools.openFile(this.file).then(listOf));
  }
  /** `{Title: 'Tomato soup', Photo: 'soup.jpg', Plate: '#c0392b', Badge: null, 'Price *': ['$4', '$5']}` */
  set(values: Readonly<Record<string, LayerValue>>): LayerSet {
    if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new Error("set takes {Layer: value}: set({Title: 'Tomato soup', Photo: 'soup.jpg', Badge: null}).");
    for (const one of Object.values(values).flat()) this.tools.lines.take(one);
    return this.next({ values: [...this.steps.values, ...Object.entries(values)] });
  }
  /** The same design in other formats too, laid out anew. */
  sizes(...all: readonly (Size | readonly string[])[]): LayerSet { return this.next({ sizes: [...this.steps.sizes, ...all.flatMap((one): readonly Size[] => (Array.isArray(one) && one.some((each) => typeof each === 'string') ? one as readonly string[] : [one as Size]))] }); }
  /** Other names than its own with “-new”, and only these; a .jpg or .png is the finished picture. */
  save(...names: readonly (string | readonly string[])[]): LayerSet { return this.next({ names: [...this.steps.names, ...names.flatMap((one) => one)] }); }
  /** What the file has to keep to: `{colors: ['#1b4332'], fonts: ['Inter'], smallest: 14, contrast: 4.5}`. By itself it only looks, and saves nothing. */
  check(how: CheckHow = {}): LayerSet {
    const unknown = Object.keys(how).filter((name) => !CHECKS.includes(name));
    if (unknown.length) throw new Error(`check takes {${CHECKS.join(', ')}}, and not ${unknown.join(', ')}. Like layers('menu.psd').check({smallest: 14}).`);
    return this.next({ how: { ...this.steps.how, ...how } });
  }
  /** In place of what it says was done, for a person who writes another language. What to look at is still told. */
  say(words: string): LayerSet { return this.next({ words }); }
  then<A = LayersMade, B = never>(done?: ((made: LayersMade) => A | PromiseLike<A>) | null, failed?: ((why: unknown) => B | PromiseLike<B>) | null): Promise<A | B> { void this.going?.catch(() => null); return this.tools.begin(this.run()).then(done, failed); }

  /** A line that is one step longer; this one stays as it is. All that stands in one line belongs together, so the work begins behind it. */
  private next(step: Partial<Steps>): LayerSet {
    const line = new LayerSet(this.tools, this.file, { ...this.steps, ...step });
    this.hasMore = true;
    line.going = this.tools.begin(Promise.resolve().then(() => (line.hasMore ? null : line.run())));
    return line;
  }
  private run(): Promise<LayersMade> { return this.made ??= this.work(this.steps); }

  private async work({ how, names, sizes, values, words }: Steps): Promise<LayersMade> {
    const { tools } = this, given = await tools.openFile(this.file);
    if (!values.length && !sizes.length && !names.length) {
      if (!how) throw new Error(`Say what to change: layers('${this.file}').set({Layer: 'words'}). Its layers:\n${given.list({ show: ['place', 'text'] })}`);
      const faults = faultsIn(given, given.stored() ?? given.draw(), how), said = faults.length ? `To look at in ${this.file}: ${faults.map((one) => one.say).join(' ')}` : `Nothing is wrong in ${this.file}.`;
      tools.print(said); tools.say(said);
      return { ok: !faults.length, names: [], wrong: faults.map((one) => one.say), said };
    }
    const own = new OwnPictures(tools.names), wishes = await this.wishes(given, values, own), open = given.again(), all = pathed(open), shown: Layer[] = [];
    const { depth, mode } = given.file, needs = wishes.some(({ kind, value }) => value !== '' && kind !== 'hide' && kind !== 'show');
    if ((depth !== 8 || mode !== 3) && (needs || sizes.length || names.some((name) => !LAYERED.test(name)))) throw new Error(`Nothing was saved: “${this.file}” keeps its colors as ${mode === 3 ? '' : `${MODES[mode] ?? 'something else than RGB'}, `}${depth.toString()} bits each. In such a file layers can only be hidden and shown here. Save a copy from Photoshop with Image > Mode > RGB Color and 8 Bits/Channel, and use that.`);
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
    const said = [words ?? `${made.join(', ')}: ${what.length ? `${what.slice(0, 12).join(', ')}${what.length > 12 ? ` and ${(what.length - 12).toString()} more` : ''}` : 'the same design'}.`, ...new Set([...told, ...faults.map((one) => one.say)])].join(' ');
    tools.print(said); tools.say(said);
    return { ok: !faults.length, names: made, wrong: faults.map((one) => one.say), said };
  }

  /** What a layer gets: a picture of the program's own by the name that it has here, all else as it was given. */
  private async valued(layer: Layer, given: LayerValue | undefined, number: number, own: OwnPictures): Promise<One> {
    const { lines } = this.tools, cannot = (why: string): Error => new Error(`Nothing was saved: “${layer.name}”: ${why}`);
    let value: unknown = given, was: Picture | null = null;
    if (typeof given === 'function') {
      const inside = layer.inside ? layer.doc.all().filter((one) => one.path.startsWith(`${layer.path}/`) && !one.inside) : [], photo = isPhoto(layer) ? layer : inside.length > 0 && !inside.some(({ kind }) => kind === 'text') && inside.filter(isPhoto).length === 1 ? inside.find(isPhoto)! : null;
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
    const line = lines.pictureOf(value), plain = line ? null : await value, came = line ?? lines.pictureOf(plain), made = came ? sound(await came) : plain, text = typeof made === 'string' ? made.trim() : '';
    if (typeof made === 'object' && made !== null) return own.put(layer, was && !(hasClear(was) && !hasClear(made as Picture)) ? layBack(made as Picture) : made as Picture, was ? 'is changed' : 'shows its new picture');
    if (PICTURE.test(text) && layer.kind !== 'text' && !photosFor(this.tools.names, text).length) { const saved = await (this.tools.savedAs(text) ?? lines.savedAs(text)); if (saved) return own.put(layer, sound(saved), `shows ${text}`); }
    return made as One;
  }
  /** A name counts before a star, and what is said last before what was said first. */
  private async wishes(doc: Doc, values: Steps['values'], own: OwnPictures): Promise<Wish[]> {
    const by = new Map<string, Wish>(), put = (layer: Layer, value: One): void => { const wish = wishFor(doc, [...this.tools.names, ...own.all.keys()], layer, value), key = `${keyOf(doc, wish.layer)}|${wish.kind === 'color' ? 'color' : ''}`; by.delete(key); by.set(key, wish); };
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
    try { laid = laidAnew(doc.again(), width, height, { filling, isFrame, more: new Map() }); } catch (error) { throw cannot(error instanceof Error ? error.message : String(error)); }
    const { notes, why } = lookOver(doc, laid);
    if (why) throw cannot(why);
    told.push(...notes);
    return laid;
  }
  /** The file as Photoshop will find it, against the one that was given. */
  private readBack(given: Doc, doc: Doc, changed: ReadonlySet<Layer>): void {
    const order = doc.recordsNow(), named = new Set([...changed].map(({ record }) => order.indexOf(record))), lost = lostIn({ ...given.file, records: given.recordsNow() }, this.tools.saved.last().bytes, named);
    if (!lost.length) return;
    this.tools.saved.drop();
    throw new Error(`Nothing was saved: read back, the new file has lost something that nobody named: ${lost.slice(0, 4).join('; ')}. Do this one with openFile, or in Photoshop.`);
  }
}
answering(LayerSet.prototype, (name) => new Error(`A line for a layered file has no “${name}”. It has set, sizes, check, save and say, and all for its layers as a list; what a layer holds is changed in set: layers('menu.psd').set({Title: 'Rice', Photo: (was) => was.light(0.3)}). All else is code of your own: const doc = await openFile('menu.psd').`));
