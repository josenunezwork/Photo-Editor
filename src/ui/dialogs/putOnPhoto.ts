import type { Compositor } from '@/engine/Compositor';
import { placeAsOnPhotoV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { readsAsPrice } from '@/lib/badge/priceWords';
import { layerContentBounds, unionBox } from '@/lib/layer/layerContentBounds';
import { mapPoint, mappedLayer, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { fragmentFontShorthand } from '@/lib/text/text';
import { replaceLayers, type Document } from '@/model/Document';
import { layerSourceSize, resolveRunStyle, type Layer } from '@/model/Layer';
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
    return [{ ...thing, label: words ? `“${words}”` : thing.layers.find(({ parentId }) => parentId === null)!.name, of: { width: document.width, height: document.height }, pixels }];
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

/** The share of the smaller one that both cover. */
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.min(a.width * a.height, b.width * b.height) : 0;
}

/** The form of a badge or the file of a picture, by which it is known when it was moved since; other words and shapes have no such sign. A price is known in any form. */
const formOf = (thing: Thing): string | null => {
  const { kind, layers } = thing;
  if (readsAsPrice(wordsOf(thing))) return 'price';
  return kind === 'words' || kind === 'shape' ? null : JSON.stringify([kind, layers.filter(({ type, text }) => type === 'raster' && !text).map((layer) => [layer.name, isPicture(layer) ? layerSourceSize(layer) : null])]);
};

const apart = (a: Box, b: Box): number => Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2);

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
 * Where each of `putOn` goes on this photo, and what gives way to it, so that a new price takes the place of the old one:
 * a thing of the same kind that lies there, and else the same badge, the same picture or the nearest price elsewhere on
 * the photo. A price goes also when other words lie at its old place, or the photo would show two.
 */
function planPutOn(document: Document, putOn: readonly PutOnPhoto[]) {
  const placed = putOn.map((thing) => {
    const to = placeAsOnPhotoV1(thing, document);
    return { thing, to, box: { x: to.x, y: to.y, width: thing.box.width * to.scale, height: thing.box.height * to.scale } };
  });
  const there = thingsOn(document).map((old) => ({ ...old, form: formOf(old) })), gone = new Set<(typeof there)[number]>();
  const rest = placed.filter(({ box, thing }) => {
    const at = there.find((old) => !gone.has(old) && old.kind === thing.kind && overlap(old.box, box) >= 0.5);
    if (at) gone.add(at);
    return !at || (at.form !== 'price' && formOf(thing) === 'price');
  });
  for (const { box, thing } of rest) {
    const form = formOf(thing);
    const [moved] = there.filter((old) => !gone.has(old) && form !== null && old.form === form).sort((a, b) => apart(a.box, box) - apart(b.box, box));
    if (moved) gone.add(moved);
  }
  return { placed, gone: [...gone] };
}

/** The words on a photo that `putOn` would take away and put nothing like them there: an old price that gives way to a new one is not among them. */
export function wordsGivingWay(document: Document, putOn: readonly PutOnPhoto[]): string[] {
  const given = new Set(putOn.map(wordsOf)), hasPrice = putOn.some((thing) => formOf(thing) === 'price');
  return planPutOn(document, putOn).gone.flatMap((old) => {
    const words = wordsOf(old);
    return !words || given.has(words) || (hasPrice && old.form === 'price') ? [] : [words];
  });
}

/** The document with `putOn` on top, each at the corner, edge or middle it keeps to on its own photo, in place of what `planPutOn` says. */
export function documentWithPutOn(document: Document, putOn: readonly PutOnPhoto[]): { readonly document: Document; readonly toDraw: readonly ToDraw[] } {
  const { gone, placed } = planPutOn(document, putOn);
  const toDraw: ToDraw[] = [];
  const added = placed.flatMap(({ thing: { box, layers, pixels }, to }) => {
    const root = layers.find(({ parentId }) => parentId === null)!;
    const { clones, idMap } = cloneLayerForest({ ...document, layers: [...layers] }, [root.id]);
    const sourceOf = new Map([...idMap].map(([from, clone]) => [clone, layers.find(({ id }) => id === from)!]));
    return clones.map((clone) => {
      const source = sourceOf.get(clone.id)!, layer = settled({ ...clone, name: source.name }, to, box, document);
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
