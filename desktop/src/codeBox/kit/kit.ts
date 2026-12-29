/**
 * The few commands an agent needs to work on a Photoshop file or a picture in code; `PAGE.md` is all it is told.
 * A command does what its name says or refuses with what to do instead. Layers nobody touched keep their bytes.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import jpeg from 'jpeg-js';
import type { BlendMode, Layer as PsdLayer, LayerColor, LayerEffectsInfo } from 'ag-psd';

import { PSD_TO_EDITOR_BLEND } from '@/lib/project/photoshopMixing';
import { readPhotoshopFile } from '@/lib/project/photoshopColorModes';

import { assertAllowedPath, loadHandImage, saveHandImage } from '../../scripts/hand/io';
import { joinPsd, splitPsd, type LayerRecord, type PsdParts, type Resource } from './container';
import { drawLayers, whatCannotBeDrawn, type Drawable } from './draw';
import { blankPicture, colorText, fill, readColor, resize, type Box, type Picture } from './pictures';
import * as records from './records';

export { change, cut, fill, measure, resize } from './pictures';

const LABELS: readonly LayerColor[] = ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'gray'];
const EFFECTS: ReadonlySet<string> = new Set(['disabled', 'scale', 'dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevel', 'solidFill', 'satin', 'stroke', 'gradientOverlay', 'patternOverlay']);
const LAYER_WORDS = {
  can: 'name hidden opacity fillOpacity blendMode clipping layerColor maskOff (these can be set); kind path parent layers shown left top right bottom width height text fonts fontSize color effects adjustment hasMask embedded (read only); move put copy remove picture setPicture draw maskPicture setMask setText setColor setEffects (commands)',
  instead: { visible: 'hidden', children: 'layers (top first)', blend: 'blendMode', mask: 'hasMask, maskPicture() and setMask()', bounds: 'left, top, right, bottom', x: 'left', y: 'top', delete: 'remove()', duplicate: 'copy()', type: 'kind', imageData: 'picture()', canvas: 'picture()', fill: 'color and setColor()', moveTo: 'move({ left, top })', moveBy: 'move({ byX, byY })', font: 'fonts', rename: 'name = …' } as Record<string, string>,
};
const DOC_WORDS = {
  can: 'width height layers (read only); all find one list add group crop draw saveCopy (commands)',
  instead: { children: 'layers (top first)', save: 'saveCopy(path)', resize: 'crop(box), or resize() on pictures', export: 'savePicture(doc.draw(), path)', composite: 'draw()', flatten: 'draw()' } as Record<string, string>,
};
const READ_ONLY_INSTEAD: Record<string, string> = { text: 'setText()', color: 'setColor()', effects: 'setEffects()', left: 'move()', top: 'move()', right: 'move()', bottom: 'move()', width: 'setPicture(resize(…))', height: 'setPicture(resize(…))', parent: 'put()', layers: 'put()' };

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
export type Wanted = string | RegExp | ((layer: Layer) => unknown) | Partial<Record<'name' | 'kind' | 'path' | 'text' | 'hidden' | 'shown' | 'clipping' | 'blendMode' | 'opacity' | 'hasMask' | 'layerColor' | 'parent' | 'adjustment', unknown>>;

const factsKept = new WeakMap<LayerRecord, PsdLayer>();
const staleRecords = new WeakSet<LayerRecord>();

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
  /** `isPictureOld`: what the picture shows is no longer what the layer says. */
  private become(record: LayerRecord, isPictureOld = staleRecords.has(this.record)): this {
    if (isPictureOld) staleRecords.add(record);
    this.record = record;
    return this;
  }

  get name(): string { return this.facts.name ?? ''; }
  set name(name: string) {
    if (typeof name !== 'string' || !name) throw new Error('A layer name is a text with at least one letter.');
    this.become(records.withName(this.doc.file, this.record, name));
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

  get text(): string | null { return this.facts.text ? records.wordsIn(this.record) : null; }
  private get styles() { const { text } = this.facts; return text ? [text.style, ...(text.styleRuns ?? []).map(({ style }) => style)].filter((style) => style !== undefined) : []; }
  get fonts(): string[] { return [...new Set(this.styles.flatMap(({ font }) => font?.name ?? []))]; }
  /** Of the largest words, in pixels on the canvas. */
  get fontSize(): number | null {
    const sizes = this.styles.flatMap(({ fontSize }) => fontSize ?? []), scale = this.facts.text?.transform;
    return sizes.length ? Math.round(Math.max(...sizes) * (scale ? Math.hypot(scale[2] ?? 0, scale[3] ?? 1) : 1) * 10) / 10 : null;
  }
  /** Of words, a fill or a shape; null when there is none or more than one. */
  get color(): string | null {
    const { vectorFill } = this.facts, colors = vectorFill ? [vectorFill.type === 'color' ? vectorFill.color : undefined] : this.styles.flatMap(({ fillColor }) => fillColor ?? []);
    const found = new Set(colors.map((color) => (color && 'r' in color ? colorText([color.r, color.g, color.b]) : null)));
    return found.size === 1 ? [...found][0]! : null;
  }
  get effects(): LayerEffectsInfo | null { return this.facts.effects ?? null; }
  get adjustment(): string | null { return this.facts.adjustment?.type ?? null; }
  /** The file inside a smart object: { name, data }. */
  get embedded(): { name: string; data: Uint8Array } | null {
    const id = this.facts.placedLayer?.id, found = id ? this.doc.linkedFiles().find((file) => file.id === id) : undefined;
    return found?.data ? { name: found.name, data: found.data } : null;
  }

  // ── Commands ──

  move(to: Place): this {
    const { bottom, left, right, top } = this.box, keys = Object.keys(to), known = ['left', 'top', 'right', 'bottom', 'centerX', 'centerY', 'byX', 'byY'];
    const wrong = keys.find((key) => !known.includes(key) || !Number.isFinite(to[key as keyof Place]));
    if (!keys.length || wrong) throw new Error(`move takes numbers for: ${known.join(', ')}${wrong ? `, not ${wrong}: ${String(to[wrong as keyof Place])}` : ''}.`);
    const one = (ways: (number | undefined)[], direction: string): number => {
      const given = ways.filter((way) => way !== undefined);
      if (given.length > 1) throw new Error(`Give move only one value for ${direction}: a layer keeps its size. For another size use setPicture(resize(layer.picture(), …)).`);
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

  put(where: 'above' | 'below' | 'inside' | 'top' | 'bottom', other?: Layer): this {
    if (['above', 'below', 'inside'].includes(where) !== (other !== undefined) || !['above', 'below', 'inside', 'top', 'bottom'].includes(where)) throw new Error("put is put('above' | 'below' | 'inside', otherLayer), or put('top' | 'bottom') for the ends of its own group.");
    if (other && other.doc.file !== this.doc.file) throw new Error('That layer is in another file. Use copy(otherDoc) first.');
    if (where === 'inside' && !other!.inside) throw new Error(`“${other!.name}” is no group. Make one with doc.group([layers], name).`);
    for (let up: Layer | null | undefined = other; up; up = up.owner) if (up.record === this.record) throw new Error(`“${this.name}” cannot be put into or beside itself.`);
    this.takeOut();
    const owner = where === 'inside' ? other! : other ? other.owner : this.owner, list = owner?.inside ?? this.doc.inside;
    const at = other && where !== 'inside' ? list.findIndex(({ record }) => record === other.record) + (where === 'above' ? 1 : 0) : where === 'bottom' ? 0 : list.length;
    list.splice(at, 0, this);
    this.owner = owner;
    return this;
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
    this.takeOut();
  }

  /** A second one right above it, or on top of another file. */
  copy(to: Doc = this.doc): Layer {
    const all = [this as Layer, ...inOrder(this.inside ?? [])];
    const isSameFile = to.file === this.doc.file;
    if (!isSameFile) {
      if (to.file.depth !== this.doc.file.depth || to.file.mode !== this.doc.file.mode || to.file.version !== this.doc.file.version) throw new Error('The two files keep their colors in different ways. Copy it as a picture: otherDoc.add(layer.draw(), { name }).');
      const smart = all.find(({ kind }) => kind === 'smart object');
      if (smart) throw new Error(`“${smart.name}” is a smart object and its file would stay behind. Copy it as a picture: otherDoc.add(layer.draw(), { name }).`);
    }
    if (all.some(({ kind }) => kind === 'text')) to.forgetTextIndex();
    const made = this.clone(to);
    if (isSameFile) {
      const list = this.owner?.inside ?? to.inside;
      list.splice(list.findIndex(({ record }) => record === this.record) + 1, 0, made);
      made.owner = this.owner;
    } else {
      to.inside.push(made);
      const shift = { x: 0, y: 0, from: this.doc.file, to: to.file };
      if (to.width !== this.doc.width || to.height !== this.doc.height) made.shift(shift);
    }
    return made;
  }
  private clone(to: Doc): Layer {
    const made = new Layer(to, records.withId(to.file, this.record, to.freshId()), this.end && { ...this.end });
    if (staleRecords.has(this.record)) staleRecords.add(made.record);
    for (const layer of this.inside ?? []) { const child = layer.clone(to); child.owner = made; made.inside!.push(child); }
    return made;
  }

  private assertPixels(command: string): void {
    if (this.inside) throw new Error(`“${this.name}” is a group and has no picture of its own: ${command === 'picture' ? 'use draw(), or picture() of the layers in it' : 'work on the layers in it'}.`);
    this.doc.assertCanWritePixels(command);
  }
  /** The stored pixels, without mask, opacity or effects; 0 by 0 when nothing is stored. */
  picture(): Picture {
    if (this.inside) this.assertPixels('picture');
    if (this.kind === 'adjustment') throw new Error(`“${this.name}” is an adjustment layer and has no picture: ask layer.kind first.`);
    return records.readPixels(this.doc.file, this.record) ?? { width: 0, height: 0, left: this.left, top: this.top, data: new Uint8ClampedArray() };
  }
  setPicture(picture: Picture, { turnIntoPicture = false }: { turnIntoPicture?: boolean } = {}): this {
    this.assertPixels('setPicture');
    const { kind } = this;
    if (kind === 'adjustment') throw new Error(`“${this.name}” is an adjustment layer and shows no picture. Use doc.add(picture, { name }).`);
    if (kind !== 'picture' && !turnIntoPicture) throw new Error(`“${this.name}” is a ${kind}: as a plain picture it can no longer be edited as one. ${kind === 'text' ? 'For other words use setText(). ' : ''}If that is wanted: setPicture(picture, { turnIntoPicture: true }).`);
    this.doc.noteColors();
    return this.become(records.withPixels(this.doc.file, this.record, checked(picture), kind !== 'picture'), false);
  }
  /** As it shows alone on a clear canvas, with mask and opacity. */
  draw(): Picture {
    const { bottom, left, right, top } = this.box;
    if (right <= left || bottom <= top) throw new Error(`“${this.name}” is empty: there is nothing to draw.`);
    return drawLayers(blankPicture(right - left, bottom - top, left, top), [{ ...this.drawable(), hidden: false, clipping: false, blendMode: 'normal' }]);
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

  setText(text: string): this {
    if (typeof text !== 'string' || !text) throw new Error('setText needs at least one letter. To take the words away use remove() or hidden = true.');
    if (!this.facts.text) throw new Error(`“${this.name}” is a ${this.kind}, not a text layer. Text layers here: ${this.doc.find({ kind: 'text' }).map(({ name }) => `“${name}”`).join(', ') || 'none'}.`);
    if (text === this.text) return this;
    this.doc.forgetTextIndex();
    const { losesStyle, record } = records.withWords(this.record, text);
    if (losesStyle) this.doc.note(`“${this.name}” had words in several styles. One style has no words any more and is gone.`);
    return this.become(record, true);
  }
  /** Of words, a fill or a shape. */
  setColor(color: string): this {
    const { kind } = this, [r, g, b] = readColor(color);
    if (kind !== 'text' && kind !== 'fill' && kind !== 'shape') throw new Error(`“${this.name}” is a ${kind} and has no color of its own. Change its pixels: layer.setPicture(change(layer.picture(), (r, g, b) => […])).`);
    this.doc.assertCanWritePixels('setColor');
    this.doc.noteColors();
    const pixels = records.readPixels(this.doc.file, this.record), only = pixels && records.onlyColor(pixels);
    let next = kind === 'text' ? records.withTextColor(this.record, color) : records.withFillColor(this.doc.file, this.record, color);
    if (kind === 'text') this.doc.forgetTextIndex();
    // The stored picture has one color with soft edges, so it can take the new one exactly.
    if (pixels && only) {
      for (let at = 0; at < pixels.data.length; at += 4) { pixels.data[at] = r; pixels.data[at + 1] = g; pixels.data[at + 2] = b; }
      next = { ...records.withPixels(this.doc.file, next, pixels, false), flags: next.flags };
    }
    return this.become(next, staleRecords.has(this.record) || (pixels !== null && !only));
  }
  /** ag-psd's effects, all of them; null takes them away. */
  setEffects(effects: LayerEffectsInfo | null): this {
    const wrong = effects && Object.keys(effects).find((key) => !EFFECTS.has(key));
    if (wrong) throw new Error(`There is no effect “${wrong}”. There are: ${[...EFFECTS].join(', ')}.`);
    for (const key of ['dropShadow', 'innerShadow', 'solidFill', 'stroke', 'gradientOverlay'] as const) if (effects?.[key] && !Array.isArray(effects[key])) throw new Error(`${key} is a list: ${key}: [{ … }].`);
    if (effects && this.effects && !records.canWriteEffects(this.doc.file, this.record, this.effects)) this.doc.note(`“${this.name}” had effects with settings this kit does not know. Its effects were written anew without them: look at them in Photoshop.`);
    return this.become(records.withEffects(this.doc.file, this.record, effects && filledIn(effects)));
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
      blendMode, clipping, facts, fillOpacity, hidden, name, opacity: record.opacity / 255, isStale: staleRecords.has(record),
      inside: inside && inside.map((layer) => layer.drawable()), coverage: () => this.coverage(),
      pixels: () => records.readPixels(this.doc.file, record) ?? this.plainFill(),
    };
  }
  private plainFill(): Picture | null {
    const { vectorFill, vectorMask } = this.facts;
    return vectorFill?.type === 'color' && !vectorMask && this.color ? fill(this.doc.width, this.doc.height, this.color) : null;
  }
}

const share = (value: number, name: string): number => {
  if (typeof value !== 'number' || !(value >= 0 && value <= 1)) throw new Error(`${name} goes from 0 to 1, not ${String(value)}. 40 % is 0.4.`);
  return value;
};
const checked = (picture: Picture): Picture => {
  if (!(picture?.data instanceof Uint8ClampedArray) || picture.data.length !== picture.width * picture.height * 4) throw new Error('This is no picture. Pictures come from readPicture, fill, cut, resize, change, layer.picture() and draw().');
  return picture;
};
/** ag-psd writes an effect only with these said; a person means them on. */
function filledIn(effects: LayerEffectsInfo): LayerEffectsInfo {
  const on = <T,>(effect: T): T => (typeof effect === 'object' && effect !== null ? { enabled: true, present: true, showInDialog: true, blendMode: 'normal', opacity: 1, ...effect } : effect);
  return Object.fromEntries(Object.entries(effects).map(([key, value]) => [key, Array.isArray(value) ? value.map(on) : on(value as unknown)])) as LayerEffectsInfo;
}
/** Each layer with all that is in it, bottom first. */
const inOrder = (layers: readonly Layer[]): Layer[] => layers.flatMap((layer) => [...inOrder(layer.inside ?? []), layer]);
const topFirst = (layers: readonly Layer[]): Layer[] => [...layers].reverse().flatMap((layer) => [layer, ...topFirst(layer.inside ?? [])]);

const SHOWN = ['place', 'text', 'fonts', 'color', 'look', 'effects'] as const;
export interface SaveReport { readonly path: string; /** What a person should know about the copy. Empty when there is nothing to say. */ readonly notes: string[] }

export class Doc {
  readonly inside: Layer[] = [];
  private readonly original: { readonly records: readonly LayerRecord[]; readonly width: number; readonly height: number };
  private readonly notes = new Set<string>();
  private linked: { id: string; name: string; data?: Uint8Array }[] | null = null;
  private nextId: number;

  constructor(public file: PsdParts, private readonly path: string | null) {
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
    return guarded(this, 'A file', DOC_WORDS);
  }

  get width(): number { return this.file.width; }
  get height(): number { return this.file.height; }
  get layers(): Layer[] { return [...this.inside].reverse(); }
  freshId(): number { this.nextId += 1; return this.nextId - 1; }
  linkedFiles(): { id: string; name: string; data?: Uint8Array }[] {
    return this.linked ??= readPhotoshopFile(joinPsd({ ...this.file, records: [], resources: [], picture: new Uint8Array(2) }), { skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true }).linkedFiles ?? [];
  }
  /** Photoshop's second list of all words. It makes a new one from the layers; an old one would bring the old words back. */
  forgetTextIndex(): void { this.file.blocks = this.file.blocks.filter(({ key }) => key !== 'Txt2'); }
  assertCanWritePixels(command: string): void {
    if (this.file.depth !== 8 || this.file.mode !== 3) throw new Error(`${command} works on files with 8-bit RGB colors; this one has ${this.file.depth.toString()} bits in color mode ${this.file.mode.toString()}. Names, order, visibility, opacity and places can be changed; for pixels, convert a copy in Photoshop first.`);
  }
  note(sentence: string): void { this.notes.add(sentence); }
  noteColors(): void {
    const profile = this.file.resources.find(({ id }) => id === 1039)?.data;
    if (profile && !/sRGB/u.test(new TextDecoder('latin1').decode(profile).replaceAll('\0', ''))) this.note('This file has a color profile that is not sRGB. New colors and pictures went in with their sRGB numbers and can look a little different.');
  }

  /** Every layer at any depth, top first, as in the Layers panel. */
  all(): Layer[] { return topFirst(this.inside); }
  find(wanted: Wanted): Layer[] {
    if (typeof wanted === 'function') return this.all().filter((layer) => wanted(layer));
    if (typeof wanted === 'string') return this.all().filter(({ name, path }) => [name, path].some((own) => own.trim().toLowerCase() === wanted.trim().toLowerCase()));
    if (wanted instanceof RegExp) return this.all().filter(({ name }) => matches(name, wanted));
    return this.all().filter((layer) => Object.entries(wanted).every(([key, value]) => { const own = layer[key as keyof Layer]; return value instanceof RegExp ? typeof own === 'string' && matches(own, value) : own === value; }));
  }
  one(wanted: Wanted): Layer {
    const found = this.find(wanted), names = (found.length ? found : this.all()).slice(0, 40).map(({ path }) => `“${path}”`).join(', ');
    if (found.length !== 1) throw new Error(`${found.length ? `${found.length.toString()} layers fit` : 'No layer fits'} ${String(typeof wanted === 'object' && !(wanted instanceof RegExp) ? JSON.stringify(wanted) : wanted)}. ${found.length ? 'They are' : 'There are'}: ${names}. Use the whole path, or find() for several.`);
    return found[0]!;
  }

  /** One line for each layer, and on it only what is asked for or out of the ordinary. */
  list({ show = [], where }: { show?: readonly (typeof SHOWN)[number][]; where?: Wanted } = {}): string {
    const wrong = show.find((item) => !SHOWN.includes(item));
    if (wrong) throw new Error(`list can show: ${SHOWN.join(', ')}; not “${String(wrong)}”.`);
    const wanted = where === undefined ? null : new Set(this.find(where).map(({ record }) => record)), has = (item: (typeof SHOWN)[number]): boolean => show.includes(item);
    const line = (layer: Layer, depth: number): string[] => {
      const { kind, name, opacity } = layer, effects = has('effects') && layer.effects ? Object.keys(layer.effects).filter((key) => key !== 'scale') : [];
      const parts = [`${wanted ? '' : '  '.repeat(depth)}${kind} "${wanted ? layer.path : name}"`];
      if (layer.hidden) parts.push('hidden');
      if (has('place')) parts.push(`${layer.left.toString()},${layer.top.toString()} ${layer.width.toString()}x${layer.height.toString()}`);
      if (has('text') && layer.text !== null) parts.push(JSON.stringify(layer.text));
      if (has('fonts') && layer.fonts.length) parts.push(`${layer.fonts.join('+')} ${String(layer.fontSize)}px`);
      if (has('color') && layer.color) parts.push(layer.color);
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
    return [`${this.width.toString()}x${this.height.toString()}`, ...this.layers.flatMap((layer) => line(layer, 0))].join('\n');
  }

  /** On top of everything. It lies where the picture says it does. */
  add(picture: Picture, { name, left = picture.left, top = picture.top }: { name: string; left?: number; top?: number }): Layer {
    this.assertCanWritePixels('add');
    this.noteColors();
    return this.lay({ ...checked(picture), left: Math.round(left), top: Math.round(top) }, name);
  }
  lay(picture: Picture, name: string): Layer {
    const [record] = records.makeRecords(this.file, { name, id: this.freshId() }, picture);
    const layer = new Layer(this, record!, null);
    this.inside.push(layer);
    return layer;
  }
  /** A new group in the place of the topmost of these layers. */
  group(layers: readonly Layer[], name: string): Layer {
    const chosen = this.all().filter(({ record }) => layers.some((layer) => layer.record === record)), [first] = chosen;
    if (!Array.isArray(layers) || !first || chosen.length !== layers.length) throw new Error('group needs a list of layers of this file, and a name: doc.group([one, two], "Name").');
    const [end, record] = records.makeRecords(this.file, { name, id: this.freshId(), opened: true, blendMode: 'pass through', children: [] });
    const group = new Layer(this, record!, end!);
    this.inside.push(group);
    group.put('above', first);
    for (const layer of [...chosen].reverse()) layer.put('inside', group);
    return group;
  }
  /** Another canvas, smaller or larger. Layers keep their pixels, also outside it. */
  crop(box: Box): this {
    const { bottom, left, right, top } = box, to = { width: Math.round(right) - Math.round(left), height: Math.round(bottom) - Math.round(top) };
    if (!(to.width > 0 && to.height > 0)) throw new Error('crop needs { left, top, right, bottom } in pixels of the canvas. Numbers outside it make it larger.');
    if (this.file.channels > 4) throw new Error('This file holds saved selections, which would no longer fit. Crop it in Photoshop.');
    const shift = { x: -Math.round(left), y: -Math.round(top), from: { width: this.width, height: this.height }, to }, all = inOrder(this.inside);
    const made = all.map((layer) => records.shifted(layer.record, shift, layer.name));
    all.forEach((layer, index) => { if (staleRecords.has(layer.record)) staleRecords.add(made[index]!); layer.record = made[index]!; });
    this.file.resources = this.file.resources.flatMap((resource) => croppedResource(resource, shift));
    Object.assign(this.file, to);
    return this;
  }
  /** The finished picture of all that is shown. */
  draw(): Picture {
    if (this.file.depth !== 8 || this.file.mode !== 3) this.assertCanWritePixels('draw');
    return drawLayers(blankPicture(this.width, this.height), this.inside.map((layer) => layer.drawable()));
  }

  saveCopy(path: string, { replace = false }: { replace?: boolean } = {}): SaveReport {
    if (!/\.ps[db]$/iu.test(path)) throw new Error('saveCopy writes a .psd. For a flat picture use savePicture(doc.draw(), path).');
    if (/\.psb$/iu.test(path) !== (this.file.version === 2)) throw new Error(`This file is a ${this.file.version === 2 ? '.psb' : '.psd'}: give the copy the same ending.`);
    if (path === this.path) throw new Error('That is the file that was opened. A copy needs another name.');
    assertFree(path, replace);
    const { file, original } = this, now = this.inside.flatMap((layer) => recordsOf(layer)), notes = [...this.notes];
    const isChanged = now.length !== original.records.length || now.some((record, index) => record !== original.records[index]) || file.width !== original.width || file.height !== original.height;
    const looks = (list: readonly LayerRecord[]): readonly unknown[] => list.flatMap((record) => [...lookOf(record), null]), before = looks(original.records), after = looks(now);
    const looksTheSame = before.length === after.length && before.every((part, index) => part === after[index]) && file.width === original.width && file.height === original.height;
    if (!isChanged) { writeFileSync(path, joinPsd({ ...file, records: original.records })); return { path, notes }; }
    for (const layer of this.all()) if (staleRecords.has(layer.record)) notes.push(`“${layer.name}”: the words are changed, but its picture still shows the old ones until Photoshop opens the file and updates the text. Other programs show the old words.`);
    const parts: PsdParts = { ...file, records: now, resources: keptResources(file.resources, original.records, now, notes) };
    writeFileSync(path, joinPsd({ ...parts, ...(looksTheSame ? {} : this.finished(parts, notes)) }));
    return { path, notes };
  }
  /** The flattened picture and the small preview, which other programs show. */
  private finished(parts: PsdParts, notes: string[]): Partial<PsdParts> {
    const reasons = parts.depth !== 8 || parts.mode !== 3 ? ['its colors are not 8-bit RGB'] : parts.channels > 4 || (parts.channels === 4 && !parts.mergedAlpha) ? ['the file holds saved selections'] : whatCannotBeDrawn(this.inside.map((layer) => layer.drawable()));
    const isResized = this.width !== this.original.width || this.height !== this.original.height;
    if (reasons.length) {
      if (isResized) throw new Error(`The canvas has a new size, so the file needs a new finished picture, and it cannot be drawn here because ${reasons.slice(0, 5).join('; ')}. Hide those layers, or crop in Photoshop.`);
      notes.push(`The flattened picture inside the file is still the old one, because ${reasons.slice(0, 5).join('; ')}. Photoshop draws it anew when it saves; programs that show only that picture show the old look.`);
      return { resources: parts.resources.filter(({ id }) => id !== 1036).map((resource) => (resource.id === 1057 && resource.data.length > 4 ? { ...resource, data: Uint8Array.from(resource.data, (value, at) => (at === 4 ? 0 : value)) } : resource)) };
    }
    const picture = this.draw(), { width, height, data } = picture, made = records.makeParts(parts, { width, height, imageData: { width, height, data } });
    return { picture: made.picture, channels: made.channels, mergedAlpha: made.channels > 3, resources: parts.resources.map((resource) => (resource.id === 1036 ? { ...resource, data: preview(picture) } : resource)) };
  }
}

const matches = (text: string, pattern: RegExp): boolean => new RegExp(pattern.source, pattern.flags.replace('g', '')).test(text);
const recordsOf = (layer: Layer): LayerRecord[] => (layer.inside ? [layer.end!, ...layer.inside.flatMap(recordsOf), layer.record] : [layer.record]);

/** All of a record but its name, label and number, which nobody sees in the picture. */
const lookOf = ({ blend, blocks, channels, clipping, flags, mask, opacity, ranges, rect }: LayerRecord): readonly unknown[] =>
  [rect.left, rect.top, rect.right, rect.bottom, blend, clipping, flags, opacity, mask, ranges, ...channels.map(({ data }) => data), ...blocks.filter(({ key }) => !['luni', 'lnsr', 'lyid', 'lclr'].includes(key)).map(({ data }) => data)];

/** Lists with one entry for each layer, and choices by number, follow the layers. */
function keptResources(resources: readonly Resource[], before: readonly LayerRecord[], now: readonly LayerRecord[], notes: string[]): Resource[] {
  const idOf = ({ blocks }: LayerRecord): number => { const data = blocks.find(({ key }) => key === 'lyid')?.data; return data ? new DataView(data.buffer, data.byteOffset).getUint32(0) : -1; };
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
function preview(picture: Picture): Uint8Array {
  const small = resize(picture, { width: 160, height: 160 }), data = new Uint8Array(small.data);
  for (let at = 0; at < data.length; at += 4) for (let channel = 0; channel < 3; channel += 1) data[at + channel] = 255 - (255 - data[at + channel]!) * data[at + 3]! / 255;
  const packed = jpeg.encode({ width: small.width, height: small.height, data }, 80).data, out = new Uint8Array(28 + packed.length), view = new DataView(out.buffer), row = Math.ceil(small.width * 24 / 32) * 4;
  [1, small.width, small.height, row, row * small.height, packed.length].forEach((value, index) => { view.setUint32(index * 4, value); });
  view.setUint16(24, 24);
  view.setUint16(26, 1);
  out.set(packed, 28);
  return out;
}

const assertFree = (path: string, replace: boolean): void => {
  assertAllowedPath(path);
  if (!replace && existsSync(path)) throw new Error(`${path} is there already. Use another name, or { replace: true }.`);
};

export function openFile(path: string): Doc {
  assertAllowedPath(path);
  if (!existsSync(path)) throw new Error(`There is no file ${path}.`);
  if (/\.ps[db]$/iu.test(path)) {
    const bytes = new Uint8Array(readFileSync(path)), doc = new Doc(splitPsd(bytes), path);
    const flat = !doc.layers.length && doc.file.depth === 8 && doc.file.mode === 3 ? readPhotoshopFile(bytes, { useImageData: true, skipThumbnail: true }).imageData : undefined;
    // A file without layers is its finished picture, which Photoshop calls Background too.
    if (flat) doc.lay({ width: flat.width, height: flat.height, left: 0, top: 0, data: new Uint8ClampedArray(flat.data) }, 'Background');
    return doc;
  }
  const picture = readPicture(path), doc = newFile({ width: picture.width, height: picture.height });
  doc.add(picture, { name: 'Background' });
  return doc;
}
/** Text or bytes as they are: a table, a list, the file of a smart object. */
export function saveFile(content: string | Uint8Array, path: string, { replace = false }: { replace?: boolean } = {}): void {
  if (typeof content !== 'string' && !(content instanceof Uint8Array)) throw new Error('saveFile writes a text or bytes. For pictures use savePicture, for layers doc.saveCopy.');
  assertFree(path, replace);
  writeFileSync(path, content);
}
export function newFile({ height, width }: { width: number; height: number }): Doc {
  const { data } = blankPicture(width, height), parts = records.makeParts({ version: 1, width, height }, { width, height, imageData: { width, height, data } });
  return new Doc({ ...parts, records: [] }, null);
}
export function readPicture(path: string): Picture {
  if (/\.ps[db]$/iu.test(path)) throw new Error('For a Photoshop file use openFile(path), then doc.draw() for its picture.');
  const { photo } = loadHandImage(path);
  return { width: photo.width, height: photo.height, left: 0, top: 0, data: new Uint8ClampedArray(photo.data) };
}
/** By the ending of the name: .png, .jpg, .webp or .tif. A .jpg gets white where the picture is clear. */
export async function savePicture(picture: Picture, path: string, { quality, replace = false }: { quality?: number; replace?: boolean } = {}): Promise<void> {
  if (!['.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff'].includes(extname(path).toLowerCase())) throw new Error('savePicture writes .png, .jpg, .webp or .tif. For layers use doc.saveCopy(path).');
  assertFree(path, replace);
  let { data } = checked(picture);
  if (!data.length) throw new Error('This picture is empty: there is nothing to save.');
  if (/\.jpe?g$/iu.test(path)) {
    data = data.slice();
    for (let at = 0; at < data.length; at += 4) { const a = data[at + 3]! / 255; for (let channel = 0; channel < 3; channel += 1) data[at + channel] = 255 - (255 - data[at + channel]!) * a; data[at + 3] = 255; }
  }
  await saveHandImage(path, picture.width, picture.height, data, quality === undefined ? {} : { quality });
}
