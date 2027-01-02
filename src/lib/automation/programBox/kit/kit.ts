/**
 * The few commands an agent needs to work on a Photoshop file or a picture in code; `PAGE.md` is all it is told.
 * A command does what its name says or refuses with what to do instead. Layers nobody touched keep their bytes.
 */
import { oneLine } from '@/lib/automation/programBox/fileNames';
import { APP_NAME } from '@/lib/brand';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import jpeg from 'jpeg-js';
import type { BlendMode, Layer as PsdLayer, LayerColor, LayerEffectsInfo, PlacedLayer, TextStyle } from 'ag-psd';

import { PSD_TO_EDITOR_BLEND } from '@/lib/project/photoshopMixing';
import { readPhotoshopFile } from '@/lib/project/photoshopColorModes';

import { joinPsd, LINKED_PARTS, withChannelsBehind, type Block, type LayerRecord, type PsdParts, type Resource } from './container';
import { drawLayers, whatCannotBeDrawn, type Drawable } from './draw';
import { effectsOn } from './effects';
import { colorsOf, haveSameNumbers, SAME as PLAIN, withEffectColors, type FileColors } from './fileColors';
import { storedPicture } from './finished';
import { findName, giveResult, quoted, waitable, type KitFolder } from './folder';
import { blankPicture, checkedPicture as checked, colorText, fill, inkBox, inRange, readColor, resize, type Box, type Picture } from './pictures';
import { sameTo, stretchMiddle } from './layout';
import { diffLayerTraits, traitsOfRecord } from './layerTraits';
import { markOfMade } from './madeHere';
import { boxIn } from './places';
import * as records from './records';
import { inOneLight, rememberLights } from './oneLight';
import { holds, isGround, placedIn } from './room';
import { wordsDrawnAnew, type Styled, type WordStyle } from './redraw';
import { noSlip } from './slips';
import { photoInto } from './smartObject';
import { rememberSigns } from './standing';
import { alignedAsLaid, recordOfWords } from './textLayer';
import { checkWhole, rememberDpi, rememberLaid, rememberLayer, rememberOpen, variantOf } from './whole';

const LABELS: readonly LayerColor[] = ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'gray'];
const EFFECTS: ReadonlySet<string> = new Set(['disabled', 'scale', 'dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevel', 'solidFill', 'satin', 'stroke', 'gradientOverlay', 'patternOverlay']);
const LAYER_WORDS = {
  can: 'name hidden opacity fillOpacity blendMode clipping layerColor maskOff (these can be set); kind path parent layers shown left top right bottom width height text fonts fontSize color colors effects adjustment hasMask embedded whyOld (read only); move resize sharpWords put copy copyFor remove picture setPicture draw maskPicture setMask setText setColor setEffects (commands)',
  instead: { visible: 'hidden', children: 'layers (top first)', blend: 'blendMode', mask: 'hasMask, maskPicture() and setMask()', bounds: 'left, top, right, bottom', x: 'left', y: 'top', delete: 'remove()', duplicate: 'copy()', type: 'kind', imageData: 'picture()', canvas: 'picture()', fill: 'color and setColor()', moveTo: 'move({ left, top })', moveBy: 'move({ byX, byY })', font: 'fonts', rename: 'name = …', scale: 'resize({ width })', size: 'resize({ width })', setFontSize: 'resize({ fontSize })' } as Record<string, string>,
};
const DOC_WORDS = {
  can: 'width height dpi layers noted (read only); all find one list add group crop draw saveCopy (commands)',
  instead: { children: 'layers (top first)', save: 'saveCopy(path)', resize: 'crop(box), or resize() on pictures', export: 'savePicture(doc.draw(), path)', composite: 'draw()', flatten: 'draw()' } as Record<string, string>,
};
const READ_ONLY_INSTEAD: Record<string, string> = { text: 'setText()', color: 'setColor()', colors: 'setColor()', effects: 'setEffects()', left: 'move()', top: 'move()', right: 'move()', bottom: 'move()', width: 'resize({ width })', height: 'resize({ height })', fontSize: 'resize({ fontSize })', parent: 'put()', layers: 'put()' };

/** A name nobody made up answers with what there is, instead of `undefined`. */
function guarded<T extends object>(what: T, thing: string, words: { can: string; instead: Record<string, string> }): T {
  const help = (name: string): string => `${thing} has no “${name}”. ${words.instead[name] ? `Use ${words.instead[name]}.` : `It has: ${words.can}.`}`;
  return new Proxy(what, {
    get(target, name) {
      if (typeof name === 'string' && !(name in target) && !['then', 'toJSON', 'asymmetricMatch', 'nodeType'].includes(name)) throw new Error(help(name));
      return Reflect.get(target, name) as unknown;
    },
    set(target, name, value) {
      if (typeof name === 'string') {
        if (!(name in target)) throw new Error(help(name));
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), name);
        if (setter && !setter.set) throw new Error(`${thing}'s ${name} is read only.${READ_ONLY_INSTEAD[name] ? ` Use ${READ_ONLY_INSTEAD[name]}.` : ''}`);
      }
      return Reflect.set(target, name, value);
    },
  });
}

export type LayerKind = 'group' | 'picture' | 'text' | 'shape' | 'fill' | 'smart object' | 'adjustment';
export interface Place { left?: number; top?: number; right?: number; bottom?: number; centerX?: number; centerY?: number; byX?: number; byY?: number }
export type Wanted = string | RegExp | ((layer: Layer) => unknown) | Partial<Record<'name' | 'kind' | 'path' | 'text' | 'hidden' | 'shown' | 'clipping' | 'blendMode' | 'opacity' | 'hasMask' | 'layerColor' | 'parent' | 'adjustment' | 'color', unknown>>;

const factsKept = new WeakMap<LayerRecord, PsdLayer>();
/** Layers whose picture is not what they say: the words and colors it still shows, and why it could not be drawn. */
interface Old { readonly shows: LayerRecord; readonly why: string; readonly noRoom?: true }
const old = new WeakMap<LayerRecord, Old>();
const carry = (from: LayerRecord, to: LayerRecord): LayerRecord => { const own = old.get(from); if (own) old.set(to, own); return to; };
/** The first picture of a shape and the color its fill had in it, kept with its newest pixels: a loop over many colors begins with it each time. */
const firstLooks = new WeakMap<Uint8Array, { readonly picture: Picture; readonly color: string | undefined }>();
const redOf = (record: LayerRecord): Uint8Array | undefined => record.channels.find(({ id }) => id === 0)?.data;
/** Layers of files a program has saved, with pictures that are old: whoever opens one again must know it. */
/** What a file saves into. No field of it: a program holds the file, and would reach the names and the tools behind it. */
const folders = new WeakMap<object, KitFolder>();
const states = new WeakMap<KitFolder, readonly (readonly unknown[])[]>();
/** Of each layer that was laid, whether anything of it is painted. It holds no layer: many files pass through one run. */
interface Laid { name: string; isPainted: boolean }
const laidIn = new WeakMap<KitFolder, Set<Laid>>();
/** Names of the layers that are empty at the end. One clean photo among many is none: there a layer of that name is painted in another. */
export const neverPainted = (folder: KitFolder): { readonly missing?: readonly string[] } => { const all = [...laidIn.get(folder) ?? []], missing = [...new Set(all.map(({ name }) => name))].filter((name) => !all.some((one) => one.name === name && one.isPainted)); return missing.length ? { missing } : {}; };
const savedOld = new WeakMap<KitFolder, Map<string, readonly (Old | undefined)[]>>();
const colorsIn = ({ text, vectorFill }: PsdLayer): string[] => {
  const all = vectorFill ? [vectorFill.type === 'color' ? vectorFill.color : undefined] : text ? [text.style, ...(text.styleRuns ?? []).map(({ style }) => style)].flatMap((style) => style?.fillColor ?? []) : [];
  return [...new Set(all.flatMap((color) => (color && 'r' in color ? colorText([color.r, color.g, color.b]) : [])))];
};
const paintedIn = (picture: Picture, color: string): Picture => {
  const [r, g, b] = readColor(color), data = new Uint8ClampedArray(picture.data);
  for (let at = 0; at < data.length; at += 4) { data[at] = r; data[at + 1] = g; data[at + 2] = b; }
  return { ...picture, data };
};

const grownSoft = (name: string): string => `“${name}” is larger now. Its edges look a little soft until Photoshop draws the words anew.`;

const leadingOf = ({ autoLeading, fontSize = 12, leading }: TextStyle, by: number, auto = 1.2): number => (autoLeading === false && leading ? leading : fontSize * auto) * by;

export class Layer {
  /** Bottom first, as in the file. */
  readonly inside: Layer[] | null;
  owner: Layer | null = null;

  constructor(readonly doc: Doc, public record: LayerRecord, public end: LayerRecord | null) {
    this.inside = end ? [] : null;
    return guarded(this, 'A layer', LAYER_WORDS);
  }

  private get facts(): PsdLayer {
    let facts = factsKept.get(this.record);
    if (!facts) factsKept.set(this.record, facts = records.readFacts(this.doc.file, this.end ? [this.end, this.record] : [this.record]));
    return facts;
  }
  /** `now`: what the picture shows is no longer what the layer says; null when it is again. */
  private become(record: LayerRecord, now?: Old | null): this {
    if (now) old.set(record, now); else if (now === undefined) carry(this.record, record);
    this.record = record;
    return this;
  }

  get name(): string { return this.facts.name ?? ''; }
  set name(name: string) {
    if (typeof name !== 'string' || !name) throw new Error('A layer name is a text with at least one letter.');
    this.become(records.withName(this.doc.file, this.record, name));
    const laid = this.doc.laid.get(idOf(this.record));
    if (laid) laid.name = name;
  }
  get kind(): LayerKind {
    const { adjustment, placedLayer, text, vectorFill, vectorMask } = this.facts;
    return this.inside ? 'group' : adjustment ? 'adjustment' : text ? 'text' : placedLayer ? 'smart object' : vectorFill ? (vectorMask ? 'shape' : 'fill') : 'picture';
  }
  get path(): string { return this.owner ? `${this.owner.path}/${this.name}` : this.name; }
  get parent(): Layer | null { return this.owner; }
  get layers(): Layer[] { return [...this.inside ?? []].reverse(); }
  get hidden(): boolean { return (this.record.flags & 2) !== 0; }
  set hidden(hidden: boolean) {
    if (typeof hidden !== 'boolean') throw new Error('hidden is true or false.');
    this.become({ ...this.record, flags: hidden ? this.record.flags | 2 : this.record.flags & ~2 });
  }
  get shown(): boolean { return !this.hidden && (this.owner?.shown ?? true); }
  get opacity(): number { return Math.round(this.record.opacity / 2.55) / 100; }
  set opacity(opacity: number) { this.become({ ...this.record, opacity: Math.round(share(opacity, 'opacity') * 255) }); }
  get fillOpacity(): number { return Math.round((this.facts.fillOpacity ?? 1) * 100) / 100; }
  set fillOpacity(opacity: number) { this.become(records.withFillOpacity(this.doc.file, this.record, share(opacity, 'fillOpacity'))); }
  get blendMode(): BlendMode { return this.facts.blendMode ?? 'normal'; }
  set blendMode(mode: BlendMode) {
    if (!PSD_TO_EDITOR_BLEND.has(mode) || (mode === 'pass through' && !this.inside)) throw new Error(`“${mode}” is not a blend mode for this layer. There are: ${[...PSD_TO_EDITOR_BLEND.keys()].filter((name) => name !== 'subtraction').join(', ')} (pass through for groups only).`);
    this.become(records.withBlendMode(this.doc.file, this.record, mode));
  }
  get clipping(): boolean { return this.record.clipping === 1; }
  set clipping(clipping: boolean) { this.become({ ...this.record, clipping: clipping ? 1 : 0 }); }
  get layerColor(): LayerColor { return this.facts.layerColor ?? 'none'; }
  set layerColor(color: LayerColor) {
    if (!LABELS.includes(color)) throw new Error(`layerColor, the label in the Layers panel, is one of: ${LABELS.join(', ')}. For the color of the thing itself use setColor().`);
    this.become(records.withLabel(this.doc.file, this.record, color));
  }
  get hasMask(): boolean { return this.record.mask.length >= 18; }
  get maskOff(): boolean { return this.hasMask && (this.record.mask[17]! & 2) !== 0; }
  set maskOff(isOff: boolean) {
    if (!this.hasMask) throw new Error(`“${this.name}” has no mask. Give it one with setMask(picture).`);
    this.become(records.withMaskOff(this.record, isOff));
  }

  /** Where it lies on the canvas; of a group, all that is in it. */
  private get box(): Box {
    if (!this.inside) return this.record.rect;
    const boxes = this.inside.map((layer) => layer.box).filter(({ bottom, left, right, top }) => right > left && bottom > top);
    if (!boxes.length) return { left: 0, top: 0, right: 0, bottom: 0 };
    return { left: Math.min(...boxes.map(({ left }) => left)), top: Math.min(...boxes.map(({ top }) => top)), right: Math.max(...boxes.map(({ right }) => right)), bottom: Math.max(...boxes.map(({ bottom }) => bottom)) };
  }
  get left(): number { return this.box.left; }
  get top(): number { return this.box.top; }
  get right(): number { return this.box.right; }
  get bottom(): number { return this.box.bottom; }
  get width(): number { return this.box.right - this.box.left; }
  get height(): number { return this.box.bottom - this.box.top; }

  /** Its lines break by themselves at the side of a box. */
  get isBoxOfWords(): boolean { return this.facts.text?.shapeType === 'box'; }
  get text(): string | null { return this.facts.text ? records.wordsIn(this.record) : null; }
  private get styles() { const { text } = this.facts; return text ? [text.style, ...(text.styleRuns ?? []).map(({ style }) => style)].filter((style) => style !== undefined) : []; }
  get fonts(): string[] { return [...new Set(this.styles.flatMap(({ font }) => font?.name ?? []))]; }
  /** Of the largest words, in pixels on the canvas. */
  get fontSize(): number | null {
    const sizes = this.styles.flatMap(({ fontSize }) => fontSize ?? []), scale = this.facts.text?.transform;
    return sizes.length ? Math.round(Math.max(...sizes) * (scale ? Math.hypot(scale[2] ?? 0, scale[3] ?? 1) : 1) * 10) / 10 : null;
  }
  /** Of words, a fill or a shape; words can have several. In the numbers of the file. */
  private get ownColors(): string[] { return colorsIn(this.facts); }
  get colors(): string[] { return [...new Set(this.ownColors.map((color) => this.doc.colors.outColor(color)))]; }
  /** The one color; null when there is none or more than one. */
  get color(): string | null { return this.colors.length === 1 ? this.colors[0]! : null; }
  /** The number in the file for a color it has: the one it shows, or the one somebody gave it, which 256 steps may not hit. */
  ownColor(color: string): string | undefined {
    const { outColor, intoColor } = this.doc.colors, wanted = color.toLowerCase();
    return this.ownColors.find((own) => outColor(own) === wanted) ?? (/^#[0-9a-f]{6}$/u.test(wanted) ? this.ownColors.find((own) => own === intoColor(wanted)) : undefined);
  }
  get effects(): LayerEffectsInfo | null {
    const { colors } = this.doc, { effects } = this.facts;
    return !effects ? null : colors === PLAIN ? effects : withEffectColors(effects, colors.outColor);
  }
  get adjustment(): string | null { return this.facts.adjustment?.type ?? null; }
  get placed(): PlacedLayer | null { return this.facts.placedLayer ?? null; }
  /** Another picture inside a smart object, as large as the old one; its place, turn, warp, mask and effects stay. */
  async replaceContents(photo: Picture): Promise<this> { this.assertPixels('replaceContents'); await photoInto(this, checked(photo), `${this.name}.png`, () => undefined); return this; }
  /** What `replaceContents` has made (smartObject.ts): the number of the new file inside, and what the layer shows of it. */
  takeContents(id: string, shown: Picture, blocks: readonly Block[]): void {
    this.doc.takeBlocks(blocks);
    this.doc.noteColors();
    this.become(records.withPixels(this.doc.file, records.pointedAt(this.record, this.placed!.id, id), this.doc.colors.into(shown), false), null);
  }
  /** The file inside a smart object: { name, data }. */
  get embedded(): { name: string; data: Uint8Array } | null {
    const id = this.facts.placedLayer?.id, found = id ? this.doc.linkedFiles().find((file) => file.id === id) : undefined;
    return found?.data ? { name: found.name, data: found.data } : null;
  }

  // ── Commands ──

  move(to: Place): this {
    const { bottom, left, right, top } = this.box, keys = Object.keys(to), known = ['left', 'top', 'right', 'bottom', 'centerX', 'centerY', 'byX', 'byY'];
    const wrong = keys.find((key) => !known.includes(key) || !(Math.abs(to[key as keyof Place] ?? NaN) <= 30_000));
    if (!keys.length || wrong) throw new Error(`move takes numbers from -30000 to 30000 for: ${known.join(', ')}${wrong ? `, not ${wrong}: ${String(to[wrong as keyof Place])}` : ''}.`);
    const one = (ways: (number | undefined)[], direction: string): number => {
      const given = ways.filter((way) => way !== undefined);
      if (given.length > 1) throw new Error(`Give move only one value for ${direction}: a layer keeps its size. For another size use resize({ width }).`);
      return Math.round(given[0] ?? 0);
    };
    const less = (value: number | undefined, from: number): number | undefined => (value === undefined ? undefined : value - from);
    this.shift({
      x: one([less(to.left, left), less(to.right, right), less(to.centerX, (left + right) / 2), to.byX], 'left to right'),
      y: one([less(to.top, top), less(to.bottom, bottom), less(to.centerY, (top + bottom) / 2), to.byY], 'top to bottom'),
      from: this.doc.file, to: this.doc.file,
    });
    return this;
  }
  /** All or nothing: the new records are ready before the first one is put in. */
  shift(shift: records.Shift): void {
    if (shift.x === 0 && shift.y === 0 && shift.from === shift.to) return;
    const all = [this as Layer, ...inOrder(this.inside ?? [])], made = all.map((layer) => records.shifted(layer.record, shift, layer.name));
    all.forEach((layer, index) => { layer.become(made[index]!); });
  }

  /** Larger or smaller around its center, in its own shape. Words stay words; of a group everything in it goes along. */
  resize(to: { width?: number; height?: number; fontSize?: number }): this {
    const [side, ...more] = Object.keys(to ?? {}) as ('width' | 'height' | 'fontSize')[];
    if (!side || more.length || !['width', 'height', 'fontSize'].includes(side)) throw new Error("resize takes one of width, height or fontSize, in pixels, because a layer keeps its shape. To stretch a picture: layer.setPicture(resize(layer.picture(), { width, height, fit: 'stretch' })).");
    const was = this[side], wanted = inRange(to[side], 1, 30_000, side, 'It is in pixels, no share.');
    if (!was) throw new Error(`“${this.name}” ${side === 'fontSize' ? `is a ${this.kind} and has no fontSize: use width or height` : 'is empty: there is nothing to resize'}.`);
    if (was === wanted) return this;
    this.doc.assertCanWritePixels('resize');
    this.doc.noteColors();
    const by = wanted / was, { bottom, left, right, top } = this.box, shift = { by, x: (left + right) / 2 * (1 - by), y: (top + bottom) / 2 * (1 - by), from: this.doc.file, to: this.doc.file };
    const all = [this as Layer, ...inOrder(this.inside ?? [])], beforeTraits = all.map((layer) => traitsOfRecord(this.doc.file, layer.record, layer.end)), made = all.map((layer) => records.scaled(this.doc.file, layer.record, shift, layer.name));
    if (all.some(({ kind }) => kind === 'text')) this.doc.forgetTextIndex();
    all.forEach((layer, index) => {
      if (layer.kind === 'text' && by > 1.05) this.doc.note(grownSoft(layer.name));
      const afterTraits = traitsOfRecord(this.doc.file, made[index]!, layer.end);
      for (const loss of diffLayerTraits(layer.name, beforeTraits[index]!, afterTraits)) this.doc.note(loss);
      layer.become(made[index]!);
    });
    return this;
  }

  put(where: 'above' | 'below' | 'inside' | 'top' | 'bottom', other?: Layer): this {
    if (['above', 'below', 'inside'].includes(where) !== (other !== undefined) || !['above', 'below', 'inside', 'top', 'bottom'].includes(where)) throw new Error("put is put('above' | 'below' | 'inside', otherLayer), or put('top' | 'bottom') for the ends of its own group.");
    if (other && other.doc.file !== this.doc.file) throw new Error('That layer is in another file. Use copy(otherDoc) first.');
    if (where === 'inside' && !other!.inside) throw new Error(`“${other!.name}” is no group. Make one with doc.group([layers], name).`);
    const tied = this.tied(), moving = [this as Layer, ...tied];
    for (let up: Layer | null | undefined = other; up; up = up.owner) {
      const { name, record } = up;
      if (record === this.record) throw new Error(`“${this.name}” cannot be put into or beside itself.`);
      if (tied.some((one) => one.record === record)) throw new Error(`“${name}” is clipped to “${this.name}” and goes where it goes. To part them, set its clipping to false first.`);
    }
    const owner = where === 'inside' ? other! : other ? other.owner : this.owner, list = owner?.inside ?? this.doc.inside, stay = list.filter(({ record }) => !moving.some((one) => one.record === record));
    let at = other && where !== 'inside' ? stay.findIndex(({ record }) => record === other.record) + (where === 'above' ? 1 : 0) : where === 'bottom' ? 0 : stay.length;
    // Between a frame and what is clipped to it nothing else goes: over all of it, or under the frame.
    if (!this.clipping && other && where === 'above') while (stay[at]?.clipping) at += 1;
    if (!this.clipping && where === 'below') while (at > 0 && stay[at]?.clipping) at -= 1;
    if (!this.clipping && at === 0 && stay[0]?.clipping) throw new Error(`“${stay[0].name}” is the lowest here and clipped to nothing, so all of it shows. With “${this.name}” under it, only the part over that would. Set its clipping to false first.`);
    const before = this.frame()?.record;
    for (const one of moving) one.takeOut();
    list.splice(at, 0, ...moving);
    for (const one of moving) one.owner = owner;
    if (this.frame()?.record !== before) this.tellFrame();
    return this;
  }
  /** What it is clipped to; null when it is not, or lies lowest. */
  frame(): Layer | null {
    const list = this.owner?.inside ?? this.doc.inside, at = list.findIndex(({ record }) => record === this.record);
    return this.clipping ? list.slice(0, Math.max(0, at)).reverse().find(({ clipping }) => !clipping) ?? null : null;
  }
  /** A clipped layer on another one shows only there, or nothing of it. */
  private tellFrame(): void { const frame = this.frame(); if (frame) this.doc.note(`“${this.name}” is clipped to “${frame.name}” now and shows only inside it.`, `frame of ${String(this.facts.id)}`); }
  /** What is clipped to it, bottom first. */
  tied(): Layer[] {
    const list = this.owner?.inside ?? this.doc.inside, from = list.findIndex(({ record }) => record === this.record) + 1;
    let to = from;
    if (from > 0 && !this.clipping) while (list[to]?.clipping) to += 1;
    return list.slice(from, to);
  }
  private takeOut(): void {
    const list = this.owner?.inside ?? this.doc.inside, at = list.findIndex(({ record }) => record === this.record);
    if (at < 0) throw new Error('This layer was removed before.');
    list.splice(at, 1);
  }
  /** What was clipped to it would hang on the next layer below, so it goes only when nothing does. */
  remove(): void {
    const list = this.owner?.inside ?? this.doc.inside, next = list[list.findIndex(({ record }) => record === this.record) + 1];
    if (!this.clipping && next?.clipping) throw new Error(`“${next.name}” is clipped to “${this.name}” and would show somewhere else. Remove it first, or set its clipping to false.`);
    const made = inOrder(this.inside ?? []).find((layer) => (layer.facts.id ?? 0) >= this.doc.firstMadeId);
    if (made) throw new Error(`“${made.name}” was made by this program and lies in “${this.name}”, so it would go with it. Take it out first: layer.put('above', group).`);
    this.takeOut();
    this.doc.forgetLaid(this);
  }

  /** A second one right above it and what is clipped to it, or on top of another file. What is clipped to it is not copied. */
  copy(to: Doc = this.doc): Layer {
    const all = [this as Layer, ...inOrder(this.inside ?? [])];
    const isSameFile = to.file === this.doc.file;
    if (!isSameFile) {
      if (to.file.depth !== this.doc.file.depth || to.file.mode !== this.doc.file.mode || to.file.version !== this.doc.file.version) throw new Error('The two files keep their colors in different ways. Copy it as a picture: otherDoc.add(layer.draw(), { name }).');
      const smart = all.find(({ kind }) => kind === 'smart object');
      if (smart) throw new Error(`“${smart.name}” is a smart object and its file would stay behind. Copy it as a picture: otherDoc.add(layer.draw(), { name }).`);
      if (!haveSameNumbers(to.file.resources, this.doc.file.resources)) for (const layer of all) layer.assertCanTurnColors(to);
    }
    if (all.some(({ kind }) => kind === 'text')) to.forgetTextIndex();
    const made = this.clone(to);
    if (isSameFile) {
      const list = this.owner?.inside ?? to.inside;
      list.splice(list.findIndex(({ record }) => record === this.record) + 1 + this.tied().length, 0, made);
      made.owner = this.owner;
    } else {
      to.inside.push(made);
      made.tellFrame();
      const shift = { x: 0, y: 0, from: this.doc.file, to: to.file };
      if (to.width !== this.doc.width || to.height !== this.doc.height) made.shift(shift);
    }
    return made;
  }
  private clone(to: Doc): Layer {
    const own = old.get(this.record), made = new Layer(to, records.withId(to.file, this.recordFor(to), to.freshId()), this.end && { ...this.end });
    if (own) old.set(made.record, { ...own, shows: this.recordFor(to, own.shows) });
    for (const layer of this.inside ?? []) { const child = layer.clone(to); child.owner = made; made.inside!.push(child); }
    return made;
  }

  /** Two files with other color profiles name one color with other numbers. */
  private assertCanTurnColors(to: Doc): void {
    const { facts: { effects, vectorFill, vectorStroke }, name } = this;
    if (this.doc.file.depth !== 8 || this.doc.file.mode !== 3) throw new Error('The two files keep their colors in different ways. Copy a finished picture of it by hand, or convert one of the files in Photoshop first.');
    if ((vectorFill && vectorFill.type !== 'color') || vectorStroke?.strokeEnabled || (effects && !records.canWriteEffects(this.doc.file, this.record, effects))) throw new Error(`“${name}”: the two files have different color profiles, and the colors of its ${vectorStroke?.strokeEnabled ? 'outline' : vectorFill && vectorFill.type !== 'color' ? vectorFill.type === 'pattern' ? 'pattern' : 'gradient' : 'effects'} cannot be turned into those of the other file here. Copy it as a picture: otherDoc.add(layer.draw(), { name }).`);
    if (this.kind === 'adjustment') to.note(`“${name}” is an adjustment layer from a file with another color profile. It works on other numbers here and can look a little different.`);
    if (!colorsOf(this.doc.file.resources)) to.note(`“${name}” comes from a file with a color profile that cannot be read here. Its colors can look a little different.`);
    to.noteColors();
  }
  /** Its record as the other file would write it: the same colors, in the numbers of that file. */
  private recordFor(to: Doc, record = this.record): LayerRecord {
    const from = this.doc;
    if (from === to || haveSameNumbers(from.file.resources, to.file.resources)) return record;
    const turn = (color: string): string => to.colors.intoColor(from.colors.outColor(color)), { effects, text, vectorFill } = records.readFacts(from.file, this.end ? [this.end, record] : [record]), pixels = this.inside ? null : records.readPixels(from.file, record);
    let next = record;
    if (pixels) next = { ...records.withPixels(to.file, next, to.colors.into(from.colors.out(pixels)), false), flags: next.flags };
    if (text) next = records.withTextColors(next, turn);
    if (vectorFill) next = records.withFillColor(to.file, next, turn(colorsIn({ vectorFill })[0] ?? '#000000'));
    if (effects) next = records.withEffects(to.file, next, withEffectColors(effects, turn));
    return next;
  }

  /** A copy that lies to `other` as this layer lies to `as`: a frame, a plate, a label, a shadow. What covers `as` takes the size of `other`, its margins and corners stay. */
  copyFor(other: Layer, { as: first }: { as?: Layer } = {}): Layer {
    if (!(other instanceof Layer) || !(first instanceof Layer)) throw new Error("copyFor needs both things: frame.copyFor(doc.one('Photo 2'), { as: doc.one('Photo 1') }).");
    if ([other, first].some((one) => one.doc.file !== this.doc.file || one.width === 0)) throw new Error('copyFor works with layers of this file that show something.');
    const order = this.doc.all(), place = (layer: Layer): number => order.findIndex(({ record }) => record === layer.record), isAbove = place(this) < place(first), made = this.copy();
    try {
      for (const layer of made.inside ? inOrder(made.inside).filter((one) => !one.inside && one.width > 0) : [made]) {
        const { bottom, left, right, top } = layer.box, to = sameTo({ bottom, left, right, top }, first.box, other.box), width = to.right - to.left, height = to.bottom - to.top;
        if (width !== right - left || height !== bottom - top) {
          if (width < 1 || height < 1) throw new Error(`“${other.name}” is too small for a copy of “${this.name}”.`);
          if (layer.hasMask) throw new Error(`“${layer.name}” has a mask, which would no longer fit. Make a picture of it first: doc.add(layer.draw(), { name }).`);
          if (layer.kind !== 'picture' && layer.kind !== 'shape') throw new Error(`“${layer.name}” is a ${layer.kind} and cannot take another size here. Copy it and use move and resize.`);
          if (layer.kind === 'shape') this.doc.note(`“${layer.name}” for “${other.name}” is a plain picture now, not a shape.`);
          // In the numbers of the file: on the way through sRGB strong colors would get duller.
          layer.assertPixels('copyFor');
          const shown = records.readPixels(this.doc.file, layer.record), wide = shown && stretchMiddle(shown, width, height);
          if (wide) layer.become(records.withPixels(this.doc.file, rememberLayer(layer, wide).record, wide, layer.kind !== 'picture'), null);
        }
        layer.move({ left: to.left, top: to.top });
      }
      return made.put(isAbove ? 'above' : 'below', other);
    } catch (error) { made.takeOut(); throw error; }
  }

  private assertPixels(command: string): void {
    if (this.inside) throw new Error(`“${this.name}” is a group and has no picture of its own: ${command === 'picture' ? 'use draw(), or picture() of the layers in it' : 'work on the layers in it'}.`);
    this.doc.assertCanWritePixels(command);
  }
  /** The stored pixels, without mask, opacity or effects; 0 by 0 when nothing is stored. */
  picture(): Picture {
    if (this.inside) this.assertPixels('picture');
    if (this.kind === 'adjustment') throw new Error(`“${this.name}” is an adjustment layer and has no picture: ask layer.kind first.`);
    const stored = records.readPixels(this.doc.file, this.record);
    return stored ? this.doc.colors.out(stored) : { width: 0, height: 0, left: this.left, top: this.top, data: new Uint8ClampedArray() };
  }
  setPicture(picture: Picture, { turnIntoPicture = false }: { turnIntoPicture?: boolean } = {}): this {
    this.assertPixels('setPicture');
    const { kind } = this;
    if (kind === 'adjustment') throw new Error(`“${this.name}” is an adjustment layer and shows no picture. Use doc.add(picture, { name }).`);
    if (kind !== 'picture' && !turnIntoPicture) throw new Error(`“${this.name}” is a ${kind}: as a plain picture it can no longer be edited as one. ${kind === 'text' ? 'For other words use setText(), for another size resize({ width }). ' : kind === 'smart object' ? 'To put it inside the smart object: await layer.replaceContents(picture). ' : ''}If that is wanted: setPicture(picture, { turnIntoPicture: true }).`);
    this.doc.noteColors();
    rememberLayer(this, picture);
    if (inkBox(checked(picture))) this.doc.noteLaid(this, true);
    return this.become(records.withPixels(this.doc.file, this.record, this.ownNumbers(checked(picture)), kind !== 'picture'), null);
  }
  /** What was taken out of this layer and is still the same gets back the numbers it had: sRGB has none for strong colors. */
  private ownNumbers(picture: Picture): Picture {
    const { colors, file } = this.doc, next = colors.into(picture), was = colors === PLAIN ? null : records.readPixels(file, this.record);
    if (!was?.data.length) return next;
    const seen = colors.out(was), x = picture.left - was.left, y = picture.top - was.top;
    for (let row = Math.max(0, -y); row < Math.min(picture.height, was.height - y); row += 1) for (let column = Math.max(0, -x); column < Math.min(picture.width, was.width - x); column += 1) {
      const at = (row * picture.width + column) * 4, from = ((row + y) * was.width + column + x) * 4;
      if ([0, 1, 2].every((channel) => picture.data[at + channel] === seen.data[from + channel])) for (let channel = 0; channel < 3; channel += 1) next.data[at + channel] = was.data[from + channel]!;
    }
    return next;
  }
  /** As it shows alone on a clear canvas, with mask and opacity. */
  draw(): Picture {
    const { bottom, left, right, top } = this.box;
    if (right <= left || bottom <= top) throw new Error(`“${this.name}” is empty: there is nothing to draw.`);
    return this.doc.colors.out(drawLayers(blankPicture(right - left, bottom - top, left, top), [{ ...this.drawable(), hidden: false, clipping: false, blendMode: 'normal' }]));
  }

  /** Its picture with mask and Fill in it, without opacity and blend mode: those go beside it. */
  alone(): Picture {
    if (effectsOn(this.effects ?? undefined).length) throw new Error(`“${this.name}”: it has layer effects, and the open picture takes new layers only as pictures with an opacity and a blend mode. Paint that as a picture of its own: doc.add(picture, { name }).`);
    const { bottom, left, right, top } = this.box, plain: Drawable = { ...this.drawable(), hidden: false, clipping: false, blendMode: 'normal', opacity: 1 }, [why] = whatCannotBeDrawn([plain]);
    if (why) throw new Error(`${why}, and the open picture takes new layers only as pictures with an opacity and a blend mode. Paint that as a picture of its own: doc.add(picture, { name }).`);
    return !this.hasMask && plain.fillOpacity === 1 ? this.picture() : this.doc.colors.out(drawLayers(blankPicture(right - left, bottom - top, left, top), [plain]));
  }

  /** The mask over the whole canvas: white shows, black hides. */
  maskPicture(): Picture | null {
    const coverage = this.coverage(true);
    if (!coverage) return null;
    const out = blankPicture(this.doc.width, this.doc.height);
    for (let y = 0, at = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1, at += 4) { out.data[at] = out.data[at + 1] = out.data[at + 2] = coverage(x, y); out.data[at + 3] = 255; }
    return out;
  }
  /** Light and solid shows, dark or clear hides; so does everything outside the picture. */
  setMask(mask: Picture | null): this {
    this.doc.assertCanWritePixels('setMask');
    const { data } = mask ? checked(mask) : { data: new Uint8ClampedArray() }, gray = mask && { ...mask, data: new Uint8ClampedArray(data.length) };
    if (gray) for (let at = 0; at < data.length; at += 4) { gray.data[at] = gray.data[at + 1] = gray.data[at + 2] = (data[at]! * 0.2126 + data[at + 1]! * 0.7152 + data[at + 2]! * 0.0722) * data[at + 3]! / 255; gray.data[at + 3] = 255; }
    return this.become(records.withMask(this.doc.file, this.record, gray));
  }

  /** `inside`: smaller letters, or two lines, until the words fit in there. */
  setText(text: string, { inside: place, lines = 2 }: { inside?: Box | readonly number[]; lines?: number } = {}): this {
    const sides = place === undefined ? null : boxIn(place);
    if (place !== undefined && (!sides || sides[2]! <= sides[0]! || sides[3]! <= sides[1]!)) throw new Error('setText: inside is a box, { inside: { left, top, right, bottom } }.');
    const inside = sides ? { left: sides[0]!, top: sides[1]!, right: sides[2]!, bottom: sides[3]! } : undefined;
    if (typeof text !== 'string' || !text) throw new Error('setText needs at least one letter. To take the words away use remove() or hidden = true.');
    noSlip(text, this.text ?? '', `the words of “${this.name}”`);
    if (!this.facts.text) throw new Error(`“${this.name}” is a ${this.kind}, not a text layer. Text layers here: ${this.doc.find({ kind: 'text' }).map(({ name }) => `“${name}”`).join(', ') || 'none'}.`);
    if (text === this.text) return this;
    this.doc.forgetTextIndex();
    const { losesStyle, record } = records.withWords(this.record, text);
    if (losesStyle) this.doc.note(`“${this.name}” had words in several styles. One style has no words any more and is gone.`);
    return this.follow(record, { ...(inside ? { fit: { inside, lines } } : {}) });
  }
  /** Words that became larger, drawn anew in their new size. Where that cannot be, the enlarged picture stays. */
  sharpWords(): this {
    if (this.kind !== 'text' || old.has(this.record)) return this;
    const drawn = this.drawnAnew(this.record, this.text!, undefined, false);
    if ('why' in drawn) return this;
    this.doc.forget(grownSoft(this.name));
    return this.become({ ...records.withPixels(this.doc.file, this.record, drawn.picture, false), flags: this.record.flags }, null);
  }
  /** Why its new words could not be drawn here; null when its picture shows what it says. */
  get whyOld(): string | null { return old.get(this.record)?.why ?? null; }
  /** They are too long for their place, so that Photoshop would not show them well, either. */
  get hasNoRoom(): boolean { return old.get(this.record)?.noRoom === true; }
  /**
   * The words or their colors are changed, and the picture follows: it is right already, or takes its one new color, or is drawn anew in the
   * font of the old ones. Where that cannot be, only Photoshop can, and the notes say so. `isColor`: old words are not tried again for it.
   */
  private follow(changed: LayerRecord, { fit, isColor = false }: { fit?: { inside: Box; lines: number }; isColor?: boolean } = {}): this {
    const { file } = this.doc, before = old.get(this.record), shows = before?.shows ?? this.record, lacks = `letters of ${String(this.facts.id)}`;
    if (records.wordsIn(changed) !== this.text) this.doc.forget(lacks);
    if (this.saysSame(shows, changed)) return this.become(changed, null);
    let now: { record: LayerRecord; shows: LayerRecord } = { record: changed, shows };
    const [color, ...more] = this.inkColors(changed), was = this.inkColors(shows);
    if (color && !more.length && (was.length !== 1 || was[0] !== color)) {
      const pixels = records.readPixels(file, this.record);
      // One color with soft edges takes another one exactly.
      if (pixels && records.onlyColor(pixels) !== null) now = { record: { ...records.withPixels(file, changed, paintedIn(pixels, color), false), flags: changed.flags }, shows: records.withTextColor(shows, color, null) };
      if (this.saysSame(now.shows, now.record)) return this.become(now.record, null);
    }
    if (isColor && before && records.wordsIn(before.shows) !== this.text) return this.become(now.record, { ...before, shows: now.shows });
    const words = records.wordsIn(changed), drawn = this.drawnAnew(changed, words, fit, true);
    if ('why' in drawn) return this.become(now.record, { shows: now.shows, why: drawn.why, ...(drawn.noRoom ? { noRoom: true } : {}) });
    const [lacking] = drawn.lacking;
    if (lacking) this.doc.note(`“${this.name}”: the font ${lacking.font} has no letters for “${oneLine(lacking.letters.slice(0, 60))}”. They are drawn in another font here, and Photoshop may take yet another.`, lacks);
    for (const { missing, used } of drawn.stoodIn ?? []) {
      this.doc.note(`“${this.name}”: the font ${missing} is not on this Mac; ${used} stood in for its picture, and the live text still asks for ${missing}.`, `font of ${String(this.facts.id)} ${missing}`);
    }
    let record = changed;
    if (drawn.text !== words) ({ record } = records.withWords(record, drawn.text));
    if (drawn.scale < 1) record = records.withLetterSize(record, drawn.scale, this.runsOf(record).map(({ style }) => ({ fontSize: style.fontSize ?? 12, leading: style.autoLeading === false ? style.leading ?? null : null })));
    return this.become({ ...records.withPixels(file, record, drawn.picture, false), flags: record.flags }, null);
  }
  /** Of each letter all that holds for it; a style without a color is black. */
  private lettersOf(record: LayerRecord): { letter: string; color: string; style: string }[] {
    const words = records.wordsIn(record), all = this.runsOf(record).flatMap(({ length, style: { fillColor, ...style } }) => {
      const color = !fillColor ? '#000000' : 'r' in fillColor ? colorText([fillColor.r, fillColor.g, fillColor.b]) : JSON.stringify(fillColor);
      return Array<{ color: string; style: string }>(length).fill({ color, style: JSON.stringify(Object.entries(style).sort(([a], [b]) => (a < b ? -1 : 1))) });
    });
    return words.split('').map((letter, at) => ({ letter, ...(all[at] ?? all.at(-1)!) }));
  }
  private saysSame(one: LayerRecord, other: LayerRecord): boolean { return JSON.stringify(this.lettersOf(one)) === JSON.stringify(this.lettersOf(other)); }
  private inkColors(record: LayerRecord): string[] { return [...new Set(this.lettersOf(record).flatMap(({ color, letter }) => (letter.trim() ? [color] : [])))]; }
  /** Each style of the words with all that holds for it, and how many letters have it. */
  private runsOf(record: LayerRecord): { length: number; style: TextStyle }[] {
    const { style, styleRuns = [], text } = records.readFacts(this.doc.file, [record]).text!;
    return styleRuns.length ? styleRuns.map((run) => ({ length: run.length, style: { ...style, ...run.style } })) : [{ length: text.length, style: style ?? {} }];
  }
  /** Pixels from one line of its words to the next; 0 without words. */
  get lineStep(): number {
    const { paragraphStyle, transform } = this.facts.text ?? {};
    return this.facts.text ? Math.max(...this.runsOf(this.record).map(({ style }) => leadingOf(style, transform?.[3] ?? 1, paragraphStyle?.autoLeading))) : 0;
  }
  private drawnAnew(record: LayerRecord, now: string, fit?: { inside: Box; lines: number }, allowSubstitute = false): ReturnType<typeof wordsDrawnAnew> {
    const shows = old.get(this.record)?.shows ?? this.record, was = this.facts.text ? records.wordsIn(shows) : null, { boxBounds, paragraphStyle, paragraphStyleRuns, shapeType, transform = [1, 0, 0, 1, 0, 0], warp } = this.facts.text!, stored = records.readPixels(this.doc.file, this.record);
    if (was === null || !stored?.data.length) return { why: 'the file holds no picture of its old words' };
    if (this.doc.file.depth !== 8 || this.doc.file.mode !== 3) return { why: 'the colors of the file are not 8-bit RGB' };
    if (Math.abs(transform[1]!) + Math.abs(transform[2]!) > 0.001 || Math.abs(transform[0]! - transform[3]!) > 0.01 * Math.abs(transform[3]!)) return { why: 'its words are turned or stretched' };
    if (warp?.style && warp.style !== 'none') return { why: 'its words are bent' };
    const aligns = new Set((paragraphStyleRuns?.length ? paragraphStyleRuns : [{ style: {} }]).map(({ style }) => ({ ...paragraphStyle, ...style }).justification ?? 'left')), [align] = aligns, by = transform[3]!;
    if (aligns.size !== 1 || (align !== 'left' && align !== 'center' && align !== 'right')) return { why: 'its lines are set in several ways, or to both edges' };
    const styles: WordStyle[] = [], styledAs = (from: LayerRecord, text: string): Styled | null => {
      const of: number[] = [];
      for (const { length, style } of this.runsOf(from)) {
        const color = style.fillColor, size = (style.fontSize ?? 12) * by;
        if (!style.font?.name || !color || !('r' in color) || style.fontCaps === 1 || (style.horizontalScale ?? 1) !== 1 || (style.verticalScale ?? 1) !== 1) return null;
        const one: WordStyle = { font: style.font.name, size, color: colorText([color.r, color.g, color.b]), leading: leadingOf(style, by, paragraphStyle?.autoLeading), tracking: style.tracking ?? 0, isCaps: style.fontCaps === 2, isStruck: style.strikethrough === true, isUnderlined: style.underline === true, bold: style.fauxBold === true, italic: style.fauxItalic === true, raised: (style.baselineShift ?? 0) * by };
        for (let n = 0; n < length; n += 1) of.push(styles.length);
        styles.push(one);
      }
      while (of.length < text.length) of.push(of.at(-1) ?? 0);
      return { text, of };
    };
    const before = styledAs(shows, was), after = styledAs(record, now);
    if (!before || !after) return { why: 'its letters are small capitals, stretched, or of a kind this kit does not read' };
    return wordsDrawnAnew(this.doc.lettering, stored, { styles, old: before, now: after, align, allowSubstitute, ...(shapeType === 'box' && boxBounds ? { boxWidth: (boxBounds[2]! - boxBounds[0]!) * by, boxBottom: transform[5]! + boxBounds[3]! * by } : { boxWidth: null }), ...(fit ? { room: fit.inside, mostLines: fit.lines } : {}) });
  }
  /** Of words, a fill or a shape. Words in several colors need `from`: which of them, or 'all'. */
  setColor(color: string, { from, on }: { from?: string; /** Only these words of a text. */ on?: string | readonly string[] } = {}): this {
    const { colors, kind } = this, own = this.doc.colors.intoColor(colorText(readColor(color)));
    if (on !== undefined) {
      if (typeof on !== 'string') { for (const part of on) this.setColor(color, { on: part }); return this; }
      const words = this.text, start = words?.indexOf(on) ?? -1;
      if (words === null || !on || start < 0 || words.includes(on, start + 1)) throw new Error(`on is a part of the words of a text layer that stands there once, in the same capitals. “${this.name}” ${words === null ? `is a ${kind}` : `says ${JSON.stringify(words)}`}.`);
      this.doc.forgetTextIndex();
      return this.follow(records.withColorOn(this.record, own, start, on.length), { isColor: true });
    }
    if (kind !== 'text' && kind !== 'fill' && kind !== 'shape') throw new Error(`“${this.name}” is a ${kind} and has no color of its own. Change its pixels: layer.setPicture(change(layer.picture(), (r, g, b) => […])).`);
    const one = from === undefined || from === 'all' ? null : this.ownColor(from);
    if (from === undefined ? colors.length > 1 : one === undefined) throw new Error(`“${this.name}” has ${colors.length > 1 ? 'words in several colors' : 'the color'}: ${colors.join(', ')}. Say which one to change: setColor('${color}', { from: '${colors[0] ?? 'all'}' })${colors.length > 1 ? ", or from: 'all'" : ''}${kind === 'text' ? ", or on: 'only these words'" : ''}.`);
    this.doc.assertCanWritePixels('setColor');
    this.doc.noteColors();
    if (kind !== 'text') return this.fillWith(own);
    this.doc.forgetTextIndex();
    return this.follow(records.withTextColor(this.record, own, one ?? null), { isColor: true });
  }
  /** A fill or a shape. A button and its border: the border keeps its color. */
  private fillWith(own: string): this {
    const { doc: { file }, record } = this, stored = records.readPixels(file, record), next = records.withFillColor(file, record, own);
    if (!stored) return this.become(next, null);
    const shows = old.get(record)?.shows ?? record, key = redOf(record), first = (key && firstLooks.get(key)) ?? { picture: stored, color: colorsIn(records.readFacts(file, [shows]))[0] };
    const { picture } = first, painted = own === first.color ? picture : records.onlyColor(picture) !== null ? paintedIn(picture, own) : { ...picture, data: new Uint8ClampedArray(picture.data) };
    const takesIt = own === first.color || records.onlyColor(picture) !== null || (first.color !== undefined && records.oneOfTwo(painted, first.color, own));
    const made = takesIt ? { ...records.withPixels(file, next, { ...painted, left: stored.left, top: stored.top }, false), flags: next.flags } : next, red = redOf(made);
    if (red) firstLooks.set(red, first);
    return this.become(made, takesIt ? null : { shows, why: 'its picture has several colors, and which of them is its fill cannot be told here' });
  }
  /** ag-psd's effects, all of them; null takes them away. */
  setEffects(effects: LayerEffectsInfo | null): this {
    const wrong = effects && Object.keys(effects).find((key) => !EFFECTS.has(key));
    if (wrong) throw new Error(`There is no effect “${wrong}”. There are: ${[...EFFECTS].join(', ')}.`);
    for (const key of ['dropShadow', 'innerShadow', 'solidFill', 'stroke', 'gradientOverlay'] as const) if (effects?.[key] && !Array.isArray(effects[key])) throw new Error(`${key} is a list: ${key}: [{ … }].`);
    const { colors } = this.doc, was = this.facts.effects, known = new Map<string, string>();
    if (effects && was && !records.canWriteEffects(this.doc.file, this.record, was)) this.doc.note(`“${this.name}” had effects with settings this kit does not know. Its effects were written anew without them: look at them in Photoshop.`);
    // Colors that came out of this layer go back as the numbers they were.
    if (was && colors !== PLAIN) withEffectColors(was, (own) => { known.set(colors.outColor(own), own); return own; });
    const filled = effects && filledIn(effects);
    return this.become(records.withEffects(this.doc.file, this.record, filled && colors !== PLAIN ? withEffectColors(filled, (color) => known.get(color) ?? colors.intoColor(color)) : filled));
  }

  // ── For drawing ──

  private coverage(evenOff = false): ((x: number, y: number) => number) | null {
    if (!this.hasMask || (this.maskOff && !evenOff)) return null;
    const mask = records.readMask(this.doc.file, this.end ? [this.end, this.record] : [this.record]);
    if (!mask) return null;
    const { outside, picture } = mask;
    if (!picture) return () => outside;
    const { data, height, left, top, width } = picture;
    return (x, y) => (x < left || y < top || x >= left + width || y >= top + height ? outside : data[((y - top) * width + x - left) * 4]!);
  }
  drawable(): Drawable {
    const { blendMode, clipping, facts, fillOpacity, hidden, inside, name, record } = this;
    return {
      blendMode, clipping, facts, fillOpacity, hidden, name, opacity: record.opacity / 255, isStale: old.has(record), whyStale: this.whyOld,
      inside: inside && inside.map((layer) => layer.drawable()), coverage: () => this.coverage(),
      pixels: () => records.readPixels(this.doc.file, record, true) ?? this.plainFill(),
    };
  }
  private plainFill(): Picture | null {
    const { vectorFill, vectorMask } = this.facts;
    return vectorFill?.type === 'color' && !vectorMask && this.ownColors[0] ? fill(this.doc.width, this.doc.height, this.ownColors[0]) : null;
  }
}

/** A loop that numbers its layers gives a number. */
function nameGiven(name: unknown): string {
  if (typeof name !== 'string' && typeof name !== 'number') throw new Error(`The name of a layer is a text, like {name: 'Title'}, and not ${String(name)}.`);
  return String(name);
}
const share = (value: number, name: string): number => inRange(value, 0, 1, name, '40 % is 0.4.');
/** What ag-psd wants as `{ units, value }`, with the most Photoshop takes. A plain number means pixels. */
const EFFECT_SIZES: Readonly<Record<string, number>> = { size: 250, distance: 30_000, choke: 250, soften: 16 };
/** ag-psd writes an effect only with these said; a person means them on. Plain numbers and '#rrggbb' are taken, and every number is looked at. */
function filledIn(effects: LayerEffectsInfo): LayerEffectsInfo {
  const plain = (effect: Record<string, unknown>, name: string): Record<string, unknown> => Object.fromEntries(Object.entries(effect).map(([key, value]) => {
    if (typeof value === 'string' && /color/iu.test(key)) { const [r, g, b] = readColor(value); return [key, { r, g, b }]; }
    if (key === 'opacity' || key === 'highlightOpacity' || key === 'shadowOpacity') return [key, inRange(value, 0, 1, `${name}'s ${key}`, '40 % is 0.4.')];
    if (key === 'angle') return [key, inRange(value, -360, 360, `${name}'s angle`, 'It is in degrees: 90 is light from above.')];
    const most = EFFECT_SIZES[key], units = typeof value === 'object' && value !== null && 'value' in value ? value as { units?: string; value: number } : null;
    if (most === undefined || (typeof value !== 'number' && !units)) return [key, value];
    return [key, { units: units?.units ?? 'Pixels', value: inRange(units ? units.value : value, 0, most, `${name}'s ${key}`, 'It is in pixels.') }];
  }));
  const on = (effect: unknown, name: string): unknown => (typeof effect === 'object' && effect !== null ? { enabled: true, present: true, showInDialog: true, blendMode: 'normal', opacity: 1, ...plain(effect as Record<string, unknown>, name) } : effect);
  return Object.fromEntries(Object.entries(effects).map(([key, value]) => [key, Array.isArray(value) ? value.map((one) => on(one, key)) : on(value, key)])) as LayerEffectsInfo;
}
/** Each layer with all that is in it, bottom first. */
const inOrder = (layers: readonly Layer[]): Layer[] => layers.flatMap((layer) => [...inOrder(layer.inside ?? []), layer]);
const topFirst = (layers: readonly Layer[]): Layer[] => [...layers].reverse().flatMap((layer) => [layer, ...topFirst(layer.inside ?? [])]);

const SHOWN = ['place', 'text', 'fonts', 'color', 'look', 'effects'] as const;
/** How the note of a layer ends whose new words only Photoshop can draw. */
export const OLD_WORDS = ': the words are changed, but the file still shows the old ones until Photoshop opens it and updates the text.';
const OLD_COLOR = ': its new color is in the file, but the picture still shows the old one until Photoshop draws it anew.';
/** What a person should know about the copy. The box tells them, too, whatever the program does with it. */
export interface SaveReport { readonly notes: string[] }

export class Doc {
  readonly inside: Layer[] = [];
  private original: { readonly records: readonly LayerRecord[]; readonly width: number; readonly height: number };
  private readonly notes = new Map<string, string>();
  /** Layers that `add` made of words, until they are saved. */
  private readonly written = new Set<Layer>();
  /** By the number of the layer: a program holds a layer in a wrapper of its own. */
  readonly laid = new Map<number, Laid>();
  /** Numbers of layers that were asked for without a picture. */
  private readonly mayBeEmpty = new Set<number>();
  private linked: { id: string; name: string; data?: Uint8Array }[] | null = null;
  private nextId: number;
  /** Layers with this number or a higher one were made by the program. */
  readonly firstMadeId: number;

  /** The layers of the picture that is open in the app, as they were at the start: new ones go back as layers. Null for a file. */
  private atStart: readonly Drawable[] | null = null;
  /** True once a photo tool handed back a stand-in, so an empty layer made of it may fill in on the next pass. */
  private mayStandIn: () => boolean = () => false;

  /** `isNew`: a program here makes it from nothing. */
  constructor(public file: PsdParts, private readonly path: string | null, folder: KitFolder, private readonly isNew = false) {
    folders.set(this, folder);
    this.original = { records: file.records, width: file.width, height: file.height };
    const open: Layer[] = [];
    for (const record of file.records) {
      const mark = record.blocks.find(({ key }) => key === 'lsct' || key === 'lsdk'), type = mark ? new DataView(mark.data.buffer, mark.data.byteOffset).getUint32(0) : 0;
      if (type === 3) { open.push(new Layer(this, record, record)); continue; }
      const group = type === 1 || type === 2 ? open.pop() : undefined;
      if (type && !group) throw new Error('The groups of this file are damaged.');
      const layer = group ?? new Layer(this, record, null), owner = open.at(-1) ?? null;
      layer.record = record;
      layer.owner = owner;
      (owner?.inside ?? this.inside).push(layer);
    }
    if (open.length) throw new Error('The groups of this file are damaged.');
    this.nextId = 1 + Math.max(0, ...file.records.map(({ blocks }) => { const data = blocks.find(({ key }) => key === 'lyid')?.data; return data ? new DataView(data.buffer, data.byteOffset).getUint32(0) : 0; }));
    this.firstMadeId = this.nextId;
    const closed = guarded(this, 'A file', DOC_WORDS);
    folders.set(closed, folder);
    return closed;
  }

  get width(): number { return this.file.width; }
  get height(): number { return this.file.height; }
  /** Pixels for each inch of paper; null when the file does not say. */
  get dpi(): number | null {
    const data = this.file.resources.find(({ id }) => id === 1005)?.data;
    return data && data.length >= 4 ? Math.round(new DataView(data.buffer, data.byteOffset).getUint32(0) / 655.36) / 100 : null;
  }
  get layers(): Layer[] { return [...this.inside].reverse(); }
  /** What is in it now is what the app has: only what comes later is new. */
  startHere(mayStandIn: () => boolean = () => false): this {
    this.atStart = this.inside.map((layer) => layer.drawable());
    this.mayStandIn = mayStandIn;
    this.original = { records: this.inside.flatMap((layer) => recordsOf(layer)), width: this.width, height: this.height };
    return this;
  }
  get lettering(): Pick<KitFolder, 'letters' | 'advance' | 'lacking'> { const { advance, lacking, letters } = folders.get(this)!; return { advance, letters, ...(lacking && { lacking }) }; }
  freshId(): number { this.nextId += 1; return this.nextId - 1; }
  linkedFiles(): { id: string; name: string; data?: Uint8Array }[] {
    return this.linked ??= readPhotoshopFile(joinPsd({ ...this.file, records: [], resources: [], blocks: this.file.blocks.filter(({ key }) => LINKED_PARTS.has(key)), picture: new Uint8Array(2) }), { skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true }).linkedFiles ?? [];
  }
  takeBlocks(blocks: readonly Block[]): void { this.file.blocks = blocks; this.linked = null; }
  /** Photoshop's second list of all words. It makes a new one from the layers; an old one would bring the old words back. */
  forgetTextIndex(): void { this.file.blocks = this.file.blocks.filter(({ key }) => key !== 'Txt2'); }
  assertCanWritePixels(command: string): void {
    if (this.file.depth !== 8 || this.file.mode !== 3) throw new Error(`${command} works on files with 8-bit RGB colors; this one has ${this.file.depth.toString()} bits in color mode ${this.file.mode.toString()}. Names, order, visibility, opacity and places can be changed; for pixels, convert a copy in Photoshop first.`);
  }
  /** `about`: a later sentence about the same takes the place of the first one. */
  note(sentence: string, about = sentence): void { this.notes.set(about, sentence); }
  forget(about: string): void { this.notes.delete(about); }
  /** What a person should know so far. */
  get noted(): string[] { return [...this.notes.values()]; }
  /** Between the numbers of this file and sRGB, which is all that a program sees. */
  get colors(): FileColors { return colorsOf(this.file.resources) ?? PLAIN; }
  noteColors(): void {
    if (!colorsOf(this.file.resources)) this.note('This file has a color profile that is not sRGB. New colors and pictures went in with their sRGB numbers and can look a little different.');
  }

  /** Every layer at any depth, top first, as in the Layers panel. */
  all(): Layer[] { return topFirst(this.inside); }
  find(wanted: Wanted): Layer[] {
    if (typeof wanted === 'function') return this.all().filter((layer) => wanted(layer));
    if (typeof wanted === 'string') return this.all().filter(({ name, path }) => [name, path].some((own) => own.trim().toLowerCase() === wanted.trim().toLowerCase()));
    if (wanted instanceof RegExp) return this.all().filter(({ name }) => matches(name, wanted));
    return this.all().filter((layer) => Object.entries(wanted).every(([key, value]) => { if (key === 'color' && typeof value === 'string') return layer.ownColor(value) !== undefined; const own = layer[key as keyof Layer]; return value instanceof RegExp ? typeof own === 'string' && matches(own, value) : own === value; }));
  }
  one(wanted: Wanted): Layer {
    // “Label” is the whole path of the group with that name, also when a layer in it has the name, too.
    const all = this.find(wanted), whole = typeof wanted === 'string' ? all.filter(({ path }) => path.trim().toLowerCase() === wanted.trim().toLowerCase()) : [], found = all.length > 1 && whole.length === 1 ? whole : all, names = (found.length ? found : this.all()).map(({ path }) => path);
    if (found.length !== 1) throw new Error(`${found.length ? `${countNoun(found.length, 'layer')} fit` : 'No layer fits'} ${String(typeof wanted === 'object' && !(wanted instanceof RegExp) ? JSON.stringify(wanted) : wanted)}. Use the whole path, or find() for several. ${found.length ? 'They are' : 'There are'}: ${quoted(names)}.`);
    return found[0]!;
  }

  /** One line for each layer, and on it only what is asked for or out of the ordinary. */
  list({ show = [], where }: { show?: readonly (typeof SHOWN)[number][]; where?: Wanted } = {}): string {
    const wrong = show.find((item) => !SHOWN.includes(item));
    if (wrong) throw new Error(`list can show: ${SHOWN.join(', ')}; not “${String(wrong)}”.`);
    const wanted = where === undefined ? null : new Set(this.find(where).map(({ record }) => record)), has = (item: (typeof SHOWN)[number]): boolean => show.includes(item);
    const line = (layer: Layer, depth: number): string[] => {
      const { kind, name, opacity } = layer, effects = has('effects') ? effectsOn(layer.effects ?? undefined) : [];
      const parts = [`${wanted ? '' : '  '.repeat(depth)}${kind} "${oneLine(wanted ? layer.path : name)}"`];
      if (layer.hidden) parts.push('hidden');
      if (has('place')) parts.push(`${layer.left.toString()},${layer.top.toString()} ${dimensionText(layer.width, layer.height, '')}`);
      if (has('text') && layer.text !== null) parts.push(JSON.stringify(layer.text));
      if (has('fonts') && layer.fonts.length) parts.push(`${layer.fonts.join('+')} ${String(layer.fontSize)}px`);
      if (has('color') && layer.colors.length) parts.push(layer.colors.join('+'));
      if (has('look')) {
        if (opacity < 1) parts.push(`opacity ${opacity.toString()}`);
        if (layer.blendMode !== (layer.inside ? 'pass through' : 'normal')) parts.push(layer.blendMode);
        if (layer.clipping) parts.push('clipping');
        if (layer.hasMask) parts.push(layer.maskOff ? 'mask off' : 'mask');
        if (layer.adjustment) parts.push(layer.adjustment);
      }
      if (effects.length) parts.push(effects.join('+'));
      return [...(!wanted || wanted.has(layer.record) ? [parts.join(' ')] : []), ...layer.layers.flatMap((child) => line(child, depth + 1))];
    };
    return [`${dimensionText(this.width, this.height, '')}${this.dpi && has('place') ? ` ${this.dpi.toString()} dpi` : ''}`, ...this.layers.flatMap((layer) => line(layer, 0))].join('\n');
  }

  /** On top of everything. It lies where the picture says it does. What `words` made is a text layer, every other picture a picture. `empty`: it may be wholly clear. */
  add(given: Picture, { empty = false, name: called = 'Picture', left: x, top: y }: { name?: string; left?: number; top?: number; empty?: boolean } = {}): Layer {
    this.assertCanWritePixels('add');
    const picture = inOneLight(this.inside, given, () => this.layers), left = x === undefined ? picture.left : x + picture.left - given.left, top = y === undefined ? picture.top : y + picture.top - given.top;
    const name = nameGiven(called);
    this.noteColors();
    const laid = { ...this.colors.into(checked(picture)), left: Math.round(left), top: Math.round(top) }, words = recordOfWords(this.file, () => ({ name, id: this.freshId() }), picture, laid, this.colors.intoColor);
    if (words && 'why' in words) this.note(`“${name}” is a picture and no text layer: ${words.why}.`);
    const isText = words && !('why' in words), layer = isText ? this.onTop(words) : this.lay(laid, name);
    if (isText) this.written.add(layer);
    if (empty) this.mayBeEmpty.add(idOf(layer.record)); else this.noteLaid(layer, inkBox(laid) !== null);
    return rememberLayer(layer, picture);
  }
  noteLaid(layer: Layer, isPainted: boolean): void {
    const folder = folders.get(this)!, id = idOf(layer.record), one = this.laid.get(id) ?? { name: layer.name, isPainted };
    one.isPainted = isPainted;
    this.laid.set(id, one); laidIn.set(folder, (laidIn.get(folder) ?? new Set()).add(one));
    if (!isPainted) folder.print(`The layer “${one.name}” is empty or lies outside the picture: nobody would see it.`);
  }
  forgetLaid(layer: Layer): void { const one = this.laid.get(idOf(layer.record)); if (one) laidIn.get(folders.get(this)!)?.delete(one); }
  private isSeen(picture: Picture): boolean { const box = inkBox(picture); return box !== null && box.right > 0 && box.bottom > 0 && box.left < this.width && box.top < this.height; }
  /** The number of how the open picture is now: the same number, the same look. */
  private state(): number {
    const now = [this.width, this.height, ...this.inside.flatMap((layer) => recordsOf(layer))], folder = folders.get(this)!, all = states.get(folder) ?? [], at = all.findIndex((one) => one.length === now.length && one.every((part, n) => part === now[n]));
    if (at >= 0) return at;
    states.set(folder, [...all, now]);
    return all.length;
  }
  lay(picture: Picture, name: string): Layer { return this.onTop(records.makeRecords(this.file, { name, id: this.freshId() }, picture)[0]!); }
  private onTop(record: LayerRecord): Layer {
    const layer = new Layer(this, record, null);
    this.inside.push(layer);
    return layer;
  }
  /** A new group in the place of the topmost of these layers. */
  group(layers: readonly Layer[], called: string): Layer {
    const name = nameGiven(called), chosen = this.all().filter(({ record }) => layers.some((layer) => layer.record === record)), isNone = chosen.length === 0;
    if (!Array.isArray(layers) || isNone || chosen.length !== layers.length) throw new Error('group needs a list of layers of this file, and a name: doc.group([one, two], "Name").');
    // What lies in one of them, or is clipped to it, comes along by itself.
    const along = new Set(chosen.flatMap((layer) => [...inOrder(layer.inside ?? []), ...inOrder(layer.tied())]).map(({ record }) => record)), going = chosen.filter(({ record }) => !along.has(record)), loose = going.find((layer) => layer.frame());
    if (loose) throw new Error(`“${loose.name}” is clipped to “${loose.frame()!.name}”, and in a group without it all of it would show. Take “${loose.frame()!.name}” into the list, too, or set the clipping of “${loose.name}” to false first.`);
    const [end, record] = records.makeRecords(this.file, { name, id: this.freshId(), opened: true, blendMode: 'pass through', children: [] });
    const group = new Layer(this, record!, end!);
    this.inside.push(group);
    group.put('above', going[0]!);
    for (const layer of [...going].reverse()) layer.put('inside', group);
    return group;
  }
  /** Another canvas, smaller or larger. Layers keep their pixels, also outside it. */
  crop(box: Box): this {
    const { bottom, left, right, top } = box, to = { width: Math.round(right) - Math.round(left), height: Math.round(bottom) - Math.round(top) };
    if (!(to.width > 0 && to.height > 0)) throw new Error('crop needs { left, top, right, bottom } in pixels of the canvas. Numbers outside it make it larger.');
    for (const [name, value] of Object.entries(to)) inRange(value, 1, 30_000, name, 'It is in pixels.');
    if (this.file.channels > 4) throw new Error('This file holds saved selections, which would no longer fit. Crop it in Photoshop.');
    const shift = { x: -Math.round(left), y: -Math.round(top), from: { width: this.width, height: this.height }, to }, all = inOrder(this.inside);
    const made = all.map((layer) => records.shifted(layer.record, shift, layer.name));
    all.forEach((layer, index) => { layer.record = carry(layer.record, made[index]!); });
    const slices = this.file.resources.find(({ id }) => id === 1050), drawn = slices ? new TextDecoder('latin1').decode(slices.data).match(/autoGenerated|userGenerated|layerGenerated/gu) : null, own = drawn?.filter((origin) => origin !== 'autoGenerated').length;
    // The one slice that Photoshop lays over every picture by itself is made anew there; one that somebody drew is not.
    if (slices && own !== 0) this.note(`The slices of this file${own ? ` (${own.toString()} that somebody drew)` : ''} are gone with the old size of its canvas: draw them anew in Photoshop.`);
    this.file.resources = this.file.resources.flatMap((resource) => croppedResource(resource, shift));
    Object.assign(this.file, to);
    return this;
  }
  /** The finished picture of all that is shown. */
  draw(): Picture {
    if (this.file.depth !== 8 || this.file.mode !== 3) this.assertCanWritePixels('draw');
    checkWhole(this.width, this.height, inOrder(this.inside));
    if (!colorsOf(this.file.resources)) folders.get(this)!.print('This file has a color profile that cannot be read here: in pictures of it colors can look a little different than in Photoshop.');
    const drawn = rememberLights(this.inside, rememberSigns(rememberLaid(this.outside(this.drawnHere()), inOrder(this.inside)), inOrder(this.inside)));
    return this.atStart ? rememberOpen(drawn, this.state()) : drawn;
  }
  private drawnHere(): Picture { return drawLayers(blankPicture(this.width, this.height), this.inside.map((layer) => layer.drawable())); }
  /** A finished picture of this file, for whoever gets it without the file: in sRGB, and as large on paper. */
  outside(picture: Picture): Picture { return rememberDpi({ ...this.colors.out(picture) }, this.dpi); }

  /** The finished picture that lies in the file, Photoshop's own; null when it holds none. */
  stored(): Picture | null { return this.path === null ? null : storedPicture(this.file); }
  /** A second one just like it, to be changed apart from it. */
  again(): Doc {
    const next = new Doc({ ...this.file, records: this.inside.flatMap((layer) => recordsOf(layer)) }, this.path, folders.get(this)!);
    next.original = this.original; next.atStart = this.atStart; next.mayStandIn = this.mayStandIn; for (const id of this.mayBeEmpty) next.mayBeEmpty.add(id);
    for (const [about, sentence] of this.notes) next.note(sentence, about);
    return next;
  }
  /** Opened again after this program saved it: which of its pictures are old is not written in a file. */
  knowOld(): this {
    const saved = savedOld.get(folders.get(this)!), name = saved && this.path !== null ? findName([...saved.keys()], this.path) : undefined;
    if (name !== undefined) saved!.get(name)!.forEach((own, index) => { if (own) old.set(this.file.records[index]!, own); });
    return this;
  }
  /** As they would be written now, bottom first. */
  recordsNow(): LayerRecord[] { return this.inside.flatMap((layer) => recordsOf(layer)); }
  /** What the layers in it are for drawing, bottom first. */
  drawables(): Drawable[] { return this.inside.map((layer) => layer.drawable()); }

  /** A copy under a new name. Without a name, for the picture that is open: its new and changed layers, as new layers on top. */
  /** `picture`: the finished picture, when it is drawn already. */
  saveCopy(path?: string, picture?: Picture): SaveReport {
    checkWhole(this.width, this.height, inOrder(this.inside));
    return waitable(folders.get(this)!, path === undefined ? this.giveLayers() : this.giveCopy(path, picture));
  }
  /** Words that `add` made layers of, set as they lie now. */
  private setAsLaid(): void {
    const placed = placedIn(this.all());
    for (const own of placed) if (this.written.has(own.layer) && own.layer.kind === 'text') {
      const plate = placed.slice(placed.indexOf(own) + 1).filter((one) => holds(one.box, own.box, 2) && !isGround(one, this.width, this.height)).sort((a, b) => a.layer.width * a.layer.height - b.layer.width * b.layer.height)[0], { layer } = own;
      layer.record = carry(layer.record, alignedAsLaid(this.file, layer.record, records.readFacts(this.file, [layer.record]).text!, plate?.box ?? { left: 0, right: this.width }, !plate));
      this.written.delete(layer);
    }
  }
  private giveCopy(path: string, picture?: Picture): SaveReport {
    this.setAsLaid();
    const { file, original } = this, now = this.inside.flatMap((layer) => recordsOf(layer)), notes = this.noted;
    for (const layer of this.all()) { const own = old.get(layer.record); if (own) notes.push(`“${layer.name}”${layer.text !== null && records.wordsIn(own.shows) !== layer.text ? OLD_WORDS : OLD_COLOR}`); }
    const save = (parts: PsdParts): SaveReport => {
      giveResult(folders.get(this)!, { kind: 'photoshop', name: path, notes, ...variantOf(picture), bytes: joinPsd(parts) }, file.version === 2 ? /\.psb$/iu : /\.psd$/iu, `saveCopy writes a .${file.version === 2 ? 'psb' : 'psd'} here. For a flat picture use savePicture(doc.draw(), path).`);
      const saved = savedOld.get(folders.get(this)!) ?? new Map<string, readonly (Old | undefined)[]>(), last = folders.get(this)!.results.at(-1)!;
      savedOld.set(folders.get(this)!, saved.set(last.kind === 'photoshop' ? last.name : path, parts.records.map((record) => old.get(record))));
      return { notes };
    };
    const isChanged = now.length !== original.records.length || now.some((record, index) => record !== original.records[index]) || file.width !== original.width || file.height !== original.height;
    const looks = (list: readonly LayerRecord[]): readonly unknown[] => list.flatMap((record) => [...lookOf(record), null]), before = looks(original.records), after = looks(now);
    const looksTheSame = before.length === after.length && before.every((part, index) => part === after[index]) && file.width === original.width && file.height === original.height;
    if (!isChanged) return save({ ...file, records: original.records });
    const parts: PsdParts = { ...file, records: now, resources: [...keptResources(file.resources, original.records, now, notes), ...(this.isNew ? [markOfMade(file, now)] : [])] };
    return save({ ...parts, ...(looksTheSame && !picture ? {} : this.finished(parts, notes, picture)) });
  }
  private giveLayers(): SaveReport {
    if (!this.atStart) throw new Error(`saveCopy needs a name for the copy, like 'name-new.psd'.`);
    const fresh = [...this.all()].reverse().filter(({ inside, record, shown }) => !inside && shown && !this.original.records.includes(record) && record.rect.right > record.rect.left && record.rect.bottom > record.rect.top);
    const all = fresh.map((layer) => ({ name: layer.name, opacity: layer.opacity, blendMode: layer.blendMode, picture: layer.alone(), mayBeEmpty: this.mayBeEmpty.has(idOf(layer.record)) })), given = all.filter(({ mayBeEmpty, picture }) => mayBeEmpty || this.isSeen(picture));
    // A layer of the person's own file that was empty before is nothing that is missing now.
    const own = new Set(this.original.records.map(idOf));
    for (const [at, layer] of fresh.entries()) if (!own.has(idOf(layer.record))) this.noteLaid(layer, given.includes(all[at]!));
    const standsIn = all.length > 0 && !given.length && this.mayStandIn();
    if (all.length && !given.length && !standsIn) throw new Error(`${emptyLayer(all[0]!.name)} Did the person ask for an empty layer: doc.add(picture, { name, empty: true }).`);
    const ofOpen = this.state();
    this.checkLaidOn(this.atStart, given.map(({ blendMode, name, opacity, picture }): Drawable => ({ name, opacity, blendMode, hidden: false, fillOpacity: 1, clipping: false, inside: null, facts: {}, isStale: false, pixels: () => picture, coverage: () => null })));
    if (!given.length && !standsIn) throw new Error('There is no new or changed layer to give back. Add one with doc.add(picture, { name }).');
    for (const { blendMode, name, opacity, picture: { data, height, left, top, width } } of given) giveResult(folders.get(this)!, { kind: 'layer', name, left, top, width, height, opacity, blendMode, ofOpen, bytes: new Uint8Array(data) }, /./u, '');
    return { notes: this.noted };
  }
  /** Nothing of the open picture itself changes: the new layers laid on top of it must look like this doc does. Whatever else was done to it would be lost without a word. */
  private checkLaidOn(under: readonly Drawable[], given: readonly Drawable[]): void {
    const now = this.inside.map((layer) => layer.drawable()), laid = [...under, ...given], records = new Set(this.inside.flatMap((layer) => recordsOf(layer)));
    let differ = 0, painted = 0, solid = 0;
    const isSameSize = this.width === this.original.width && this.height === this.original.height, canDraw = isSameSize && whatCannotBeDrawn([...now, ...laid]).length === 0;
    if (canDraw) {
      const wanted = this.drawnHere().data, gets = drawLayers(blankPicture(this.width, this.height), laid).data, rows = new Uint8Array(this.width);
      for (let at = 0, x = 0, run = 0; at < wanted.length; at += 4, x = (x + 1) % this.width) {
        const a = wanted[at + 3]!, b = gets[at + 3]!, isOther = Math.abs(a - b) > 12 || [0, 1, 2].some((channel) => Math.abs(wanted[at + channel]! * a - gets[at + channel]! * b) > 12 * 255);
        if (isOther) differ += 1;
        run = isOther ? (x === 0 ? 1 : run + 1) : 0;
        // Three by three pixels that all differ: wider than any soft edge.
        rows[x] = run >= 3 ? Math.min(3, rows[x]! + 1) : 0;
        if (rows[x] === 3) solid += 1;
      }
      for (const { pixels } of given) { const { data } = pixels()!; for (let at = 3; at < data.length; at += 4) if (data[at]! >= 8) painted += 1; }
    }
    // The soft edge of a layer that got another color shows a little of the old one, a pixel or two wide: that is no other picture.
    if (canDraw ? solid > 16 || differ > Math.max(16, painted * 0.05) : !isSameSize || this.original.records.some((record) => !records.has(record))) throw new Error('Nothing was handed back: on the open picture new layers can only be laid on top, and what is there stays as it is. So it would not look like doc.draw(): something there was moved, hidden, taken away or made clearer, the size is another, or a new layer lies below what is there. Paint what should be seen into one new layer that covers it, for example a part cut out of doc.draw(), or save doc.draw() as a new file with savePicture. If neither is what the person wants, answer with did: \'refuse\' and say what they can do by hand.');
  }
  /** The flattened picture and the small preview, which other programs show. */
  private finished(parts: PsdParts, notes: string[], given?: Picture): Partial<PsdParts> {
    const causes = parts.depth !== 8 || parts.mode !== 3 ? ['its colors are not 8-bit RGB'] : given ? [] : whatCannotBeDrawn(this.inside.map((layer) => layer.drawable())), hasMore = parts.channels > (parts.mergedAlpha ? 4 : 3);
    const picture = causes.length ? null : given ?? this.drawnHere(), made = picture && records.makeParts(parts, { width: picture.width, height: picture.height, imageData: { width: picture.width, height: picture.height, data: picture.data } }), isResized = this.width !== this.original.width || this.height !== this.original.height, packed = made && (!hasMore ? made.picture : isResized ? null : withChannelsBehind(parts, made));
    if (made && !packed) causes.push('the file holds saved selections, which have no place behind this new one');
    const reasons = causes.length > 5 ? [...causes.slice(0, 5), `and ${(causes.length - 5).toString()} more reasons`] : causes;
    // The fifth byte of resource 1057 says whether the finished picture shows the layers: whoever opens the file goes by it (finished.ts).
    const marked = (isReal: boolean): Resource[] => parts.resources.map((resource) => (resource.id === 1057 && resource.data.length > 4 ? { ...resource, data: Uint8Array.from(resource.data, (value, at) => (at === 4 ? Number(isReal) : value)) } : resource));
    if (!picture || !made || !packed) {
      if (isResized) throw new Error(`The canvas has a new size, so the file needs a new finished picture, and it cannot be drawn here because ${reasons.join('; ')}. Hide those layers, or crop in Photoshop.`);
      notes.push(`The finished picture inside the file is the old one, because ${reasons.join('; ')}. Previews show it until Photoshop saves the file again.`);
      const hasMark = parts.resources.some(({ id, data }) => id === 1057 && data.length > 4), mark = hasMark ? [] : records.makeParts(parts, { imageResources: { versionInfo: { hasRealMergedData: false, writerName: APP_NAME, readerName: 'Adobe Photoshop', fileVersion: 1 } } }).resources.filter(({ id }) => id === 1057);
      return { resources: [...marked(false).filter(({ id }) => id !== 1036), ...mark] };
    }
    return { picture: packed, channels: hasMore ? parts.channels : made.channels, mergedAlpha: hasMore ? parts.mergedAlpha : made.channels > 3, resources: marked(true).map((resource) => (resource.id === 1036 ? { ...resource, data: preview(picture) } : resource)) };
  }
}

/** The number of a layer in its file. */
const idOf = ({ blocks }: LayerRecord): number => { const data = blocks.find(({ key }) => key === 'lyid')?.data; return data ? new DataView(data.buffer, data.byteOffset).getUint32(0) : -1; };
/** The usual reasons: nothing was painted on a clear picture, or a mask hides all of it. */
const emptyLayer = (name: string): string => `The layer “${name}” is empty: every pixel of it is clear, so nobody would see it. Paint it first, like change(fill(width, height, 'transparent'), (r, g, b, a, x, y) => [60, 45, 30, 90]), or leave it out and do not speak of it.`;
const matches = (text: string, pattern: RegExp): boolean => new RegExp(pattern.source, pattern.flags.replace('g', '')).test(text);
const recordsOf = (layer: Layer): LayerRecord[] => (layer.inside ? [layer.end!, ...layer.inside.flatMap(recordsOf), layer.record] : [layer.record]);

/** All of a record but its name, label and number, which nobody sees in the picture. */
const lookOf = ({ blend, blocks, channels, clipping, flags, mask, opacity, ranges, rect }: LayerRecord): readonly unknown[] =>
  [rect.left, rect.top, rect.right, rect.bottom, blend, clipping, flags, opacity, mask, ranges, ...channels.map(({ data }) => data), ...blocks.filter(({ key }) => !['luni', 'lnsr', 'lyid', 'lclr'].includes(key)).map(({ data }) => data)];

/** Lists with one entry for each layer, and choices by number, follow the layers. */
function keptResources(resources: readonly Resource[], before: readonly LayerRecord[], now: readonly LayerRecord[], notes: string[]): Resource[] {
  const old = now.map((record) => before.findIndex((own) => own === record || (idOf(own) > 0 && idOf(own) === idOf(record) && own.blocks.some(({ key }) => key === 'lsct') === record.blocks.some(({ key }) => key === 'lsct'))));
  const isGone = before.some((_, index) => !old.includes(index));
  if (isGone && resources.some(({ id }) => id === 1065)) notes.push('The file has layer comps, and some of them name a layer that is no longer there.');
  return resources.flatMap((resource) => {
    const { data, id } = resource, size = id === 1026 ? 2 : 1;
    if (id === 1069 || (id === 1024 && now.length !== before.length)) return [];
    if ((id !== 1026 && id !== 1072) || data.length !== before.length * size) return [resource];
    const next = new Uint8Array(now.length * size);
    old.forEach((from, to) => { if (from >= 0) next.set(data.subarray(from * size, (from + 1) * size), to * size); else if (id === 1072) next[to] = 1; });
    return [{ ...resource, data: next }];
  });
}
function croppedResource(resource: Resource, shift: records.Shift): Resource[] {
  const { data, id } = resource;
  if (id === 1050) return [];
  if (id >= 2000 && id <= 2997) return [{ ...resource, data: records.shiftPath(data, 0, shift) }];
  if (id !== 1032 || data.length < 16) return [resource];
  const next = data.slice(), view = new DataView(next.buffer);
  for (let at = 16; at + 5 <= next.length; at += 5) view.setInt32(at, view.getInt32(at) + (next[at + 4] === 0 ? shift.x : shift.y) * 32);
  return [{ ...resource, data: next }];
}
const smallCopies = new WeakMap<Uint8ClampedArray, Picture>();
/** A copy that fits into a square of `edge` pixels, kept with the pixels it was made of: whoever asks for one of the same picture again, or for a smaller one, gets it of that work. Nobody writes into it. */
export function smallOf(picture: Picture, edge: number): Picture {
  const known = smallCopies.get(picture.data), from = known && Math.max(known.width, known.height) >= edge ? known : picture;
  if (Math.max(from.width, from.height) <= edge) return from;
  const small = resize(from, { width: edge, height: edge, fit: 'inside' });
  if (!known || small.width > known.width) smallCopies.set(picture.data, small);
  return small;
}
function preview(picture: Picture): Uint8Array {
  const small = Math.max(picture.width, picture.height) > 160 ? smallOf(picture, 160) : resize(picture, { width: 160, height: 160 }), data = new Uint8Array(small.data);
  // The file is the last to need a small copy of its picture: a program may paint on in it and save again.
  smallCopies.delete(picture.data);
  for (let at = 0; at < data.length; at += 4) for (let channel = 0; channel < 3; channel += 1) data[at + channel] = 255 - (255 - data[at + channel]!) * data[at + 3]! / 255;
  const packed = jpeg.encode({ width: small.width, height: small.height, data }, 80).data, out = new Uint8Array(28 + packed.length), view = new DataView(out.buffer), row = Math.ceil(small.width * 24 / 32) * 4;
  [1, small.width, small.height, row, row * small.height, packed.length].forEach((value, index) => { view.setUint32(index * 4, value); });
  view.setUint16(24, 24);
  view.setUint16(26, 1);
  out.set(packed, 28);
  return out;
}
