/** A layered file that the desk made, as layers of the open photo: names, places, groups, mixing, and words that stay text. */
import { loadPhotoshop } from '@/lib/project/photoshopLoader';
import { photoshopMixing } from '@/lib/project/photoshopMixing';
import { renderTextToPixels } from '@/lib/text/text';
import { remapImportedDocumentIds } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { DraftLayers } from '@/ui/canvas/program-box-lazy/programBoxDraft';
import type { KeptPixels } from '@/ui/canvas/restore-old-photo-lazy/keptPixels';

import type { DeskPixels } from './deskPicture';
import { pictureAside } from './deskPictureAside';

export interface LayersBack extends DraftLayers {
  readonly width: number;
  readonly height: number;
  /** They are all there is to be seen. Otherwise the lowest of them was the photo itself, and only what is new lies on it. */
  readonly hidesPhoto: boolean;
  readonly hasWords: boolean;
  /** The finished picture that the file brings along; null where it says that it has none. */
  readonly looks: () => DeskPixels | null;
}

const kept = (layer: Layer, columns: number, rows: number, lay: () => Uint8Array): KeptPixels => ({ layer, columns, rows, bytes: columns * rows * 4, lay });
/** What lies there as it is, over the whole page and below all else. */
const isGround = (layer: Layer | undefined, above: Layer | undefined, width: number, height: number): layer is Layer => layer?.type === 'raster' && layer.parentId === null && !layer.text && layer.visible && layer.opacity === 1
  && layer.blendMode === 'normal' && layer.styles.length === 0 && layer.offset.x === 0 && layer.offset.y === 0 && layer.size.w === width && layer.size.h === height && !above?.clipToBelow;

/** The sum and the middle of what is there of a picture. */
function middleOf(data: Uint8Array, width: number): { readonly sum: number; readonly x: number; readonly y: number } {
  let sum = 0, x = 0, y = 0;
  for (let at = 3, p = 0; at < data.length; at += 4, p += 1) { const there = data[at]!; if (there === 0) continue; sum += there; x += there * (p % width); y += there * Math.floor(p / width); }
  return { sum, x: x / sum, y: y / sum };
}
/** Words whose place is such that the app draws them exactly where their picture shows them: a file names the middle of a line in another way than the app, and the line would jump once a letter is changed. */
function wordsInPlace(layer: Layer, data: Uint8Array): Layer {
  const { size: { h, w }, text } = layer;
  if (!text) return layer;
  // Room around it, so that no letter is cut off at the edge.
  const room = Math.ceil(text.fontSize / 2), wide = w + 2 * room;
  let drawn: ReturnType<typeof middleOf>;
  // Without a canvas they stay where the file has them.
  try { drawn = middleOf(renderTextToPixels({ ...text, x: text.x + room, y: text.y + room }, wide, h + 2 * room), wide); } catch { return layer; }
  const shown = middleOf(data, w), x = shown.x - (drawn.x - room), y = shown.y - (drawn.y - room);
  // Drawn in another font they are other letters, and have no such place.
  return Math.abs(drawn.sum / shown.sum - 1) < 0.02 && Math.abs(x) < room && Math.abs(y) < room ? { ...layer, text: { ...text, x: text.x + x, y: text.y + y } } : layer;
}

function isSeeThrough(data: Uint8Array): boolean { for (let at = 3; at < data.length; at += 4) if (data[at]! > 0 && data[at]! < 255) return true; return false; }
/** Mixed as the program saw it, its thinnest edge too. A file that is opened keeps the app's own mixing where hardly more than the edges are see-through; around large letters that is up to 40 levels lighter. */
const mixedAsSeen = (layer: Layer, pixels: Uint8Array | null): Layer => (pixels && !isSeeThrough(pixels) ? layer : { ...layer, blendMode: photoshopMixing(layer.blendMode, 0, null, null).mode });

/** `was`: the photo as it went to the desk; it is empty afterwards. Null where the file holds more than layers of pixels, words and groups, or nothing that is new. */
export async function layersBack(bytes: Uint8Array, was: DeskPixels | null, signal: AbortSignal): Promise<LayersBack | null> {
  const { parsePhotoshopBuffer } = await loadPhotoshop();
  signal.throwIfAborted();
  const file = parsePhotoshopBuffer(bytes, { documentName: 'Ask' }), { document, sourceLayerIdByRuntimeId } = remapImportedDocumentIds(file.document), { height, width } = document;
  if (!document.layers.every(({ effects, hasMask, smartObject, type }) => (type === 'raster' || type === 'group') && !hasMask && !smartObject && effects.length === 0)) return null;
  const pixelsOf = (layer: Layer): Uint8Array => file.layerAssets[sourceLayerIdByRuntimeId.get(layer.id)!]!.data;
  let layers: readonly Layer[] = document.layers.map((layer) => { if (layer.type === 'group') return mixedAsSeen(layer, null); const pixels = pixelsOf(layer); return mixedAsSeen(wordsInPlace(layer, pixels), pixels); }), ground: KeptPixels | null = null, hidesPhoto = true;
  const [lowest, above] = layers;
  if (was?.width === width && was.height === height && isGround(lowest, above, width, height)) {
    // A copy, for it goes to a worker.
    const made = await pictureAside({ width, height, pixels: pixelsOf(lowest).slice() }, was, signal);
    hidesPhoto = made.is === 'whole';
    if (made.is === 'same') layers = layers.slice(1);
    if (made.is === 'over') {
      const { left, picture: { data, height: h, width: w }, top } = made, size = { w, h }, part: Layer = { ...lowest, offset: { x: left, y: top }, size, sourceSize: size };
      layers = [part, ...layers.slice(1)];
      ground = kept(part, w, h, () => data);
    }
  }
  const top = layers.filter(({ parentId }) => parentId === null).at(-1);
  if (!top || !layers.some(({ type }) => type === 'raster')) return null;
  return {
    width, height, layers, hidesPhoto, selected: [top.id], hasWords: layers.some(({ text }) => Boolean(text)),
    kept: layers.flatMap((layer) => (layer.type !== 'raster' ? [] : layer === ground?.layer ? [ground] : [kept(layer, (layer.sourceSize ?? layer.size).w, (layer.sourceSize ?? layer.size).h, () => pixelsOf(layer))])),
    looks: () => { const one = file.canCompareLayers ? file.compositeAsset : null; return one && { width: one.width, height: one.height, data: one.data as Uint8Array<ArrayBuffer> }; },
  };
}
