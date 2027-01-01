import type { Compositor } from '@/engine/Compositor';
import { placeAsOnPhotoV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { readsAsPrice } from '@/lib/badge/priceWords';
import { layerContentBounds, unionBox } from '@/lib/layer/layerContentBounds';
import { mapPoint, mappedLayer, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { fragmentFontShorthand } from '@/lib/text/text';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, layerSourceSize, resolveRunStyle, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import type { PutOnPhoto } from '@/state/adjustmentClipboardStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { cloneLayerForest, expandedLayerTreeIds } from '@/state/layerStateHelpers';
import { shapeLayerAtScale } from '@/state/sharpLayerScale';
import { createSourceLayerPixels } from '@/state/sourceLayerPixels';
import { planUniformTextScale } from '@/state/textUniformScale';

type Box = PutOnPhoto['box'];
/** One of the things on a photo, as it lies there. */
type Thing = Pick<PutOnPhoto, 'kind' | 'layers' | 'box'>;

const isPicture = ({ text, type, vector }: Layer): boolean => type === 'raster' && !text && !vector;

/** The place in the stack of the photo itself: a shadow or a backdrop under it belongs to it. */
function photoIndex({ height, layers, width }: Document): number {
  const first = layers.findIndex(isPicture);
  return layers.reduce((found, layer, at) => (isPicture(layer) && layer.sourceProvenance && layer.size.w * layer.size.h >= (width * height) / 2 ? at : found), first);
}

const rootOf = ({ layers }: Pick<Thing, 'layers'>): Layer => layers.find(({ parentId }) => parentId === null)!;

/** What cannot come along whole, such as a mask cut for one photo, stays with its photo. */
function kindOf(document: Document, layers: readonly Layer[]): PutOnPhoto['kind'] | null {
  const drawn = layers.filter(({ type }) => type === 'raster');
  if (drawn.length === 0 || layers.some(({ addedLight, clipToBelow, effects, hasMask, id, type }) => type === 'adjustment' || hasMask || clipToBelow || addedLight
    || effects.some((node) => node.area || node.type === '3d-lut') || document.layers.some((other) => other.clipToBelow && clippingBaseForLayer(document.layers, other.id)?.id === id))) return null;
  // Paint and mending lie on a layer as large as the photo that came from no file.
  if (drawn.some((layer) => isPicture(layer) && !layer.sourceProvenance && layer.size.w >= document.width && layer.size.h >= document.height)) return null;
  if (drawn.some(isPicture)) return 'picture';
  return !drawn.some(({ vector }) => vector) ? 'words' : drawn.some(({ text }) => text) ? 'badge' : 'shape';
}

function thingsOn(document: Document): Thing[] {
  return document.layers.slice(photoIndex(document) + 1).filter(({ parentId, visible }) => parentId === null && visible).flatMap((root) => {
    const ids = expandedLayerTreeIds(document, [root.id]), layers = document.layers.filter(({ id }) => ids.has(id));
    const kind = kindOf(document, layers), box = kind && unionBox(layers.filter(({ type }) => type === 'raster').map(layerContentBounds));
    return kind && box ? [{ kind, layers, box: { x: box.x, y: box.y, width: box.w, height: box.h } }] : [];
  });
}

/** What a person reads on it. */
const wordsOf = ({ layers }: Pick<Thing, 'layers'>): string => layers.flatMap(({ text }) => text?.content.split(/\s+/u).filter(Boolean) ?? []).join(' ');
const nameOf = (thing: Pick<Thing, 'layers'>): string => wordsOf(thing) || rootOf(thing).name;

/** What lies on the photo but cannot be given, such as a logo with a mask, so that a person is told. Paint and mending go without saying. */
export function staysOnPhoto(document: Document, putOn: readonly PutOnPhoto[]): string[] {
  const taken = new Set(putOn.flatMap(({ layers }) => layers.map(({ id }) => id)));
  return document.layers.slice(photoIndex(document) + 1).filter((root) => root.parentId === null && root.visible && !taken.has(root.id)).flatMap((root) => {
    const ids = expandedLayerTreeIds(document, [root.id]), drawn = document.layers.filter(({ id, type }) => type === 'raster' && ids.has(id));
    return drawn.some(({ sourceProvenance, text, vector }) => sourceProvenance || text || vector) ? [nameOf({ layers: [root, ...drawn.filter(({ id }) => id !== root.id)] })] : [];
  });
}

/** The badges, words, shapes and placed pictures on the open photo, with what is needed to put them on others. */
export function putOnPhoto(document: Document, bridge: Pick<LayerResourceBridge, 'readLayerPixels'> | null): PutOnPhoto[] {
  return thingsOn(document).flatMap((thing): PutOnPhoto[] => {
    const pixels = new Map<string, NonNullable<ReturnType<NonNullable<LayerResourceBridge['readLayerPixels']>>>>();
    for (const layer of thing.layers.filter(isPicture)) {
      const read = bridge?.readLayerPixels?.(layer);
      if (!read) return [];
      pixels.set(layer.id, read);
    }
    const words = wordsOf(thing);
    return [{ ...thing, label: words ? `“${words}”` : rootOf(thing).name, of: { width: document.width, height: document.height }, pixels }];
  });
}

/** The photo with itself as the chosen layer when that is something put on it: its adjustments are the photo's edit, not those of a logo placed last. */
export function withPhotoChosen(document: Document): Document {
  const isPutOn = thingsOn(document).some(({ layers }) => layers.some(({ id }) => id === document.activeLayerId));
  return isPutOn ? { ...document, activeLayerId: document.layers[photoIndex(document)]?.id ?? null } : document;
}

/** Words are only drawn in their own font once the page has it, and a photo opened from the project shows them without. */
export async function loadFontsOf(putOn: readonly PutOnPhoto[]): Promise<void> {
  const texts = putOn.flatMap(({ layers }) => layers.flatMap(({ text }) => text ?? []));
  await Promise.all(texts.flatMap((text) => [undefined, ...(text.runs ?? []).map(({ style }) => style)].map((style) =>
    globalThis.document.fonts.load(fragmentFontShorthand(resolveRunStyle(text, style)), text.content).catch(() => undefined))));
}

/** The part of `a` and `b` that both cover, in pixels. */
function shared(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const areaOf = ({ height, width }: Box): number => width * height;
/** Badges and words differ in length, so half of the smaller one counts. A logo that lies on a product is not in its place, so pictures must be about as large. */
const isAtPlace = ({ kind }: Pick<Thing, 'kind'>, a: Box, b: Box): boolean => shared(a, b) >= Math[kind === 'picture' ? 'max' : 'min'](areaOf(a), areaOf(b)) / 2;
const apart = (a: Box, b: Box): number => Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2);

export const isPrice = (thing: Pick<Thing, 'layers'>): boolean => readsAsPrice(wordsOf(thing));

/**
 * Where a thing on a photo came from is kept in the id of its root layer, which saving and moving leave as it is: Give
 * This Edit marks what it puts there, and with which thing it was. A copy a person makes of it has an id of its own.
 */
const GIVEN = 'given-';
const givenId = (from: string): string => `${createId('given')}-${from.slice(-12)}`;
const isGiven = (thing: Thing): boolean => rootOf(thing).id.startsWith(GIVEN);
const hasSameOrigin = (a: Thing, b: Thing): boolean => rootOf(a).id.slice(-12) === rootOf(b).id.slice(-12);
function isSameFile(a: Thing, b: Thing): boolean {
  const file = ({ kind, layers }: Thing) => (kind === 'picture' ? JSON.stringify(layers.filter(isPicture).map((layer) => layer.sourceProvenance?.original.fingerprint?.value ?? [layer.name, layerSourceSize(layer)])) : null);
  return file(a) !== null && file(a) === file(b);
}

/** The layer at its new place and size. Words and shapes get a new size of their own, so that they are drawn sharp. */
function settled(layer: Layer, to: Readonly<{ x: number; y: number; scale: number }>, box: Box, document: Document): Layer {
  if (layer.type === 'group') return { ...layer, size: { w: document.width, h: document.height }, sourceSize: { w: document.width, h: document.height } };
  const { scale } = to, isSame = Math.abs(scale - 1) < 1e-6;
  // Moved first and sized there, so that a shape's layer need not reach from its old place to its new one.
  const x = isSame ? Math.round(to.x) : to.x, y = isSame ? Math.round(to.y) : to.y;
  const moved = mappedLayer(layer, { a: 1, b: 0, c: 0, d: 1, e: x - box.x, f: y - box.y }) ?? layer;
  if (isSame) return moved;
  const map: LayerSetMap = { a: scale, b: 0, c: 0, d: scale, e: x * (1 - scale), f: y * (1 - scale) };
  const sized = mappedLayer(moved, map) ?? moved;
  if (layer.vector) return shapeLayerAtScale(moved, sized, map, document, null)?.layer ?? sized;
  const plan = layer.text && planUniformTextScale({ ...moved, locked: false }, scale, mapPoint(map, layerDocumentCorners(moved)[0]!), true);
  return plan ? { ...moved, ...plan } : sized;
}

/** A new layer whose pixels are still to be drawn: a picture's own, or none for what is drawn from its words or shape. */
interface ToDraw { readonly layer: Layer; readonly pixels: Readonly<{ width: number; height: number; data: Uint8Array }> | null }

/**
 * The one rule of what `thing` may take away from a photo: what an earlier giving put there, a price for a price, and the
 * very same thing. Whatever else a person put there is theirs and stays, however much it looks like what is given.
 */
const isReplaceable = (old: Thing, thing: Thing, box: Box): boolean => isGiven(old) || (isPrice(old) && isPrice(thing))
  || (isSameFile(old, thing) && isAtPlace(thing, old.box, box)) || (hasSameOrigin(old, thing) && wordsOf(old) === wordsOf(thing));

/**
 * Where each of `putOn` goes on this photo, and what gives way to it: the same thing given before, wherever it was moved
 * to, or else what lies at its place, or else the same picture. A price also takes the place of the nearest price.
 */
function planPutOn(document: Document, putOn: readonly PutOnPhoto[]) {
  const placed = putOn.map((thing) => {
    const to = placeAsOnPhotoV1(thing, document);
    return { thing, to, box: { x: to.x, y: to.y, width: thing.box.width * to.scale, height: thing.box.height * to.scale } };
  });
  const there = thingsOn(document), gone = new Set<Thing>(), went = new Map<PutOnPhoto, Thing>();
  const fits: readonly ((old: Thing, thing: Thing, box: Box) => boolean)[] = [hasSameOrigin,
    (old, thing, box) => old.kind === thing.kind && isAtPlace(thing, old.box, box), isSameFile];
  for (const fit of fits) for (const { box, thing } of placed) {
    const old = went.has(thing) ? undefined : there.find((one) => !gone.has(one) && fit(one, thing, box) && isReplaceable(one, thing, box));
    if (old) { went.set(thing, old); gone.add(old); }
  }
  for (const { box, thing } of placed) {
    const old = went.get(thing);
    if (!isPrice(thing) || (old && isPrice(old))) continue;
    const [price] = there.filter((one) => !gone.has(one) && isPrice(one)).sort((a, b) => apart(a.box, box) - apart(b.box, box));
    if (price) gone.add(price);
  }
  return { placed, gone: [...gone], stays: there.filter((old) => !gone.has(old)) };
}

/** All a person can see of a thing: one moved, recolored or faded by hand since it was given is another. */
const lookOf = ({ layers }: Thing): string => JSON.stringify(layers.map(({ blendMode, effects, name, offset, opacity, rotation, size, text, type, vector }) => (type === 'group' ? [name, opacity, blendMode]
  : [name, opacity, blendMode, rotation, Math.round(offset.x), Math.round(offset.y), Math.round(size.w), Math.round(size.h), effects.map((node) => [node.type, node.params]),
    text && [text.content, text.color, text.fontFamily, Math.round(text.fontSize)], vector?.shapes.map(({ fill, stroke }) => [fill, stroke])])));

/** What a person should know of a photo before and after `putOn` is given to it, by its words or its name. */
export interface PutOnEffect {
  /** Is taken away, and nothing that says the same comes in its place. */
  readonly goes: readonly string[];
  /** Stays, as it is the person's own, but lies under what is given. */
  readonly covered: readonly string[];
  /** The same with less than half of it. */
  readonly partly: readonly string[];
}

/**
 * From this share of its box on, a thing is named as partly covered. On forty pairs of ordinary signs this named every one
 * that lost a tenth of what is drawn, and none whose corners only met but for ribbons, seals, bursts and logos: their boxes
 * are larger than what is drawn.
 */
const COVERED_SHARE = 0.1;

export function effectOfPutOn(document: Document, putOn: readonly PutOnPhoto[]): PutOnEffect {
  const { gone, placed, stays } = planPutOn(document, putOn);
  const comes = new Set(thingsOn(documentWithPutOn(document, putOn).document).filter((thing) => !stays.some((old) => rootOf(old).id === rootOf(thing).id)).map(lookOf));
  const coveredShare = (old: Thing): number => placed.reduce((sum, { box }) => sum + shared(old.box, box), 0) / areaOf(old.box);
  return {
    goes: gone.filter((old) => !comes.has(lookOf(old))).map(nameOf),
    covered: stays.filter((old) => coveredShare(old) >= 0.5).map(nameOf),
    partly: stays.filter((old) => coveredShare(old) >= COVERED_SHARE && coveredShare(old) < 0.5).map(nameOf),
  };
}

/** The document with `putOn` on top, each at the corner, edge or middle it keeps to on its own photo, in place of what `planPutOn` says. */
export function documentWithPutOn(document: Document, putOn: readonly PutOnPhoto[]): { readonly document: Document; readonly toDraw: readonly ToDraw[] } {
  const { gone, placed } = planPutOn(document, putOn);
  const toDraw: ToDraw[] = [];
  const added = placed.flatMap(({ thing: { box, layers, pixels }, to }) => {
    const root = rootOf({ layers });
    const { clones, idMap } = cloneLayerForest({ ...document, layers: [...layers] }, [root.id]);
    const rootId = idMap.get(root.id)!, markedId = givenId(root.id);
    const sourceOf = new Map([...idMap].map(([from, clone]) => [clone, layers.find(({ id }) => id === from)!]));
    return clones.map((clone) => {
      const source = sourceOf.get(clone.id)!, layer = settled({ ...clone, id: clone.id === rootId ? markedId : clone.id, parentId: clone.parentId === rootId ? markedId : clone.parentId, name: source.name }, to, box, document);
      if (layer.type === 'raster') toDraw.push({ layer, pixels: pixels.get(source.id) ?? null });
      return layer;
    });
  });
  const goneIds = new Set(gone.flatMap(({ layers }) => layers.map(({ id }) => id)));
  const kept = document.layers.filter(({ id }) => !goneIds.has(id));
  const active = kept.some(({ id }) => id === document.activeLayerId) ? document.activeLayerId : kept[0]?.id ?? null;
  return { document: replaceLayers(document, [...kept, ...added], active), toDraw };
}

/** Gives the new layers their pixels on this canvas; all of them, or none and the error. */
export function drawPutOn(renderer: Compositor, toDraw: readonly ToDraw[]): void {
  const draw = createSourceLayerPixels(() => renderer as unknown as LayerResourceBridge);
  const made: string[] = [];
  try {
    for (const { layer, pixels } of toDraw) {
      made.push(layer.id);
      if (pixels) {
        if (!renderer.installLayerPixelsChecked(layer, pixels.width, pixels.height, pixels.data)) throw new Error('The picture could not be put on this photo.');
      } else if (layer.vector) draw.renderVectorLayerPixels(layer);
      else draw.renderTextLayerPixels(layer);
    }
  } catch (error) {
    for (const id of made) renderer.disposeLayerResource(id);
    throw error;
  }
}
