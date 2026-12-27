import { roundedRectOf } from '@/lib/vector/rectCorners';
import { createId, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import type { Document } from '@/model/Document';
import type { RectShape } from '@/model/Selection';
import type { Point, Size } from '@/model/types';

import { layerContentBounds, shapeContainsDocumentPoint } from './layerContentBounds';
import { layerWithMappedAreas, mappedLayer, translationMap, type LayerSetMap } from './layerSetTransform';
import { layerHasLockedAncestry, layerHasVisibleAncestry } from './layerTransform';

/**
 * A photo frame is a shape layer with a photo clipped to it, so an older build opens it as exactly that. Only the id of
 * its shape says it is a frame: saving, copying and older builds all keep that id.
 */
const FRAME_SHAPE = 'photo-frame';
/** The color behind a layout and the line between its photos, found again by the same kind of id. */
const LAYOUT_PARTS = { background: 'photo-layout-background', line: 'photo-layout-line' } as const;
export type PhotoLayoutPart = keyof typeof LAYOUT_PARTS;

export const newPhotoFrameShapeId = (): string => createId(FRAME_SHAPE);
export const newLayoutPartShapeId = (part: PhotoLayoutPart): string => createId(LAYOUT_PARTS[part]);

const hasShapeId = (layer: Layer, prefix: string): boolean =>
  layer.vector?.shapes.length === 1 && layer.vector.shapes[0]!.id.startsWith(prefix + '-');

export const isPhotoFrame = (layer: Layer | null | undefined): layer is Layer => Boolean(layer) && hasShapeId(layer!, FRAME_SHAPE);
/** Its size is written into its path; one with a mask, a turn or a bend keeps those, and is sized as any shape is. */
export const isPlainPhotoFrame = (layer: Layer | null | undefined): layer is Layer =>
  isPhotoFrame(layer) && !layer.hasMask && !layer.quad && Math.abs(layer.rotation) <= 1e-9;
export const isLayoutPart = (layer: Layer, part: PhotoLayoutPart): boolean => hasShapeId(layer, LAYOUT_PARTS[part]);

/** The frame's box on the canvas. */
export const photoFrameBox = (frame: Layer): RectShape => layerContentBounds(frame);
/** The corner radius of a frame that is still a rectangle, in canvas pixels; null for a circle or an edited shape. */
export function photoFrameRadius(frame: Layer): number | null {
  const rect = roundedRectOf(frame.vector!.shapes[0]!.path);
  return rect && rect.radius * (frame.size.w / Math.max(1, frame.sourceSize.w));
}

/** Everything clipped to the frame, bottom first: its photo, and whatever a person clipped on top of that. */
export function layersInPhotoFrame(layers: readonly Layer[], frame: Layer): Layer[] {
  const siblings = layers.filter((layer) => layer.parentId === frame.parentId);
  const above = siblings.slice(siblings.indexOf(frame) + 1);
  const end = above.findIndex((layer) => !layer.clipToBelow);
  return end < 0 ? above : above.slice(0, end);
}

const isPhoto = (layer: Layer): boolean => layer.type === 'raster' && !layer.text && !layer.vector;

export function photoInFrame(layers: readonly Layer[], frame: Layer): Layer | null {
  return layersInPhotoFrame(layers, frame).find(isPhoto) ?? null;
}

/** The frame this layer is, or is inside of. */
export function photoFrameHolding(layers: readonly Layer[], layer: Layer | null | undefined): Layer | null {
  if (!layer) return null;
  const frame = layer.clipToBelow ? clippingBaseForLayer(layers, layer.id) : layer;
  return isPhotoFrame(frame) ? frame : null;
}

/** The one photo these layers are, by itself or with the frame it is in, when it can fill another frame as it is. */
export function photoForFrame(layers: readonly Layer[], ids: readonly string[]): Layer | null {
  const held = layers.filter((layer) => ids.includes(layer.id));
  const frame = held.find(isPhotoFrame);
  const photo = frame ? photoInFrame(layers, frame) : held.find(isPhoto);
  const alone = held.every((layer) => layer === photo || layer === frame);
  return photo && alone && !photo.hasMask && isUpright(photo) ? photo : null;
}

/** A frame moves with what is in it, whichever of them was picked up. */
export function withPhotoFrames(layers: readonly Layer[], ids: readonly string[]): readonly string[] {
  const all = new Set(ids);
  for (const id of ids) {
    const frame = photoFrameHolding(layers, layers.find((layer) => layer.id === id));
    if (!frame) continue;
    all.add(frame.id);
    for (const layer of layersInPhotoFrame(layers, frame)) all.add(layer.id);
  }
  return all.size === ids.length ? ids : [...all];
}

/** `after` with a frame's contents moved as far as the frame was, when `before` only moved that one layer. */
export function withFrameContentsAlong(before: Document, after: Document, layerId: string): Document {
  const from = before.layers.find((layer) => layer.id === layerId), to = after.layers.find((layer) => layer.id === layerId);
  if (!to || !isPhotoFrame(from)) return after;
  const inside = new Set(layersInPhotoFrame(before.layers, from).map((layer) => layer.id));
  const map = translationMap(to.offset.x - from.offset.x, to.offset.y - from.offset.y);
  if (inside.size === 0 || (map.e === 0 && map.f === 0)) return after;
  return { ...after, layers: after.layers.map((layer) => (!inside.has(layer.id) ? layer
    : layer.type === 'raster' ? mappedLayer(layer, map) ?? layer : layerWithMappedAreas(layer, map, after))) };
}

const isOpenTo = (document: Document, frame: Layer): boolean =>
  isPhotoFrame(frame) && layerHasVisibleAncestry(document, frame) && !layerHasLockedAncestry(document, frame);

/** The frames a photo can go in, as a page is read: from the top, then from the left. */
export function photoFramesInOrder(document: Document): Layer[] {
  return document.layers.filter((layer) => isOpenTo(document, layer))
    .map((frame) => ({ frame, box: photoFrameBox(frame) }))
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
    .map(({ frame }) => frame);
}

export function emptyPhotoFrames(document: Document | null): Layer[] {
  if (!document?.layers.some(isPhotoFrame)) return [];
  return photoFramesInOrder(document).filter((frame) => !photoInFrame(document.layers, frame));
}

/** The frame the next photo goes in when no place was pointed at: the chosen one, else the first empty one. */
export function nextEmptyPhotoFrame(document: Document): Layer | null {
  const empty = emptyPhotoFrames(document);
  return empty.find((frame) => frame.id === document.activeLayerId) ?? empty[0] ?? null;
}

/** The topmost frame under the point, whatever it is `besides` left out. */
export function photoFrameAt(document: Document | null, point: Point, besides?: string): Layer | null {
  if (!document) return null;
  for (let index = document.layers.length - 1; index >= 0; index -= 1) {
    const layer = document.layers[index]!;
    if (layer.id !== besides && isOpenTo(document, layer) && shapeContainsDocumentPoint(layer, point)) return layer;
  }
  return null;
}

/** The smallest whole-pixel size and place at which an image covers the box, from its middle or from `focus`, 0 to 1 across and down. */
export function coveringPlacement(image: Size, box: RectShape, focus: Point = { x: 0.5, y: 0.5 }): { size: Size; offset: Point } {
  const scale = Math.max(box.w / image.w, box.h / image.h);
  // A rounding error in the scale must not add a pixel to the side that fits exactly.
  const side = (length: number) => Math.max(1, Math.ceil(length * scale - 1e-6));
  const size = { w: side(image.w), h: side(image.h) };
  const at = (start: number, spare: number, share: number) => Math.round(start - spare * Math.min(1, Math.max(0, share))) || 0;
  return { size, offset: { x: at(box.x, size.w - box.w, focus.x), y: at(box.y, size.h - box.h, focus.y) } };
}

const isUpright = (layer: Layer): boolean => !layer.quad && Math.abs(layer.rotation) <= 1e-9;

/** Where a frame's photo goes when its frame goes from one box to another: the same part of it in the middle, as close as it was. */
export function refitMap(photo: Layer, from: RectShape, to: RectShape): LayerSetMap {
  const upright = isUpright(photo);
  const { size, offset } = photo;
  const covering = (box: RectShape) => Math.max(box.w / size.w, box.h / size.h);
  const before = covering(from);
  const scale = upright ? covering(to) / before : Math.max(to.w / from.w, to.h / from.h);
  const along = (place: number, length: number, start: number, reach: number, end: number, room: number) => {
    const next = end + room / 2 + (place - start - reach / 2) * scale;
    const long = length * scale;
    // A photo that filled its frame goes on filling it, also where it had been pushed to one side.
    return upright && before <= 1 + 1e-6 && long >= room - 1e-3 ? Math.min(end, Math.max(end + room - long, next)) : next;
  };
  const x = along(offset.x, size.w, from.x, from.w, to.x, to.w), y = along(offset.y, size.h, from.y, from.h, to.y, to.h);
  return { a: scale, b: 0, c: 0, d: scale, e: x - offset.x * scale, f: y - offset.y * scale };
}

/** What is in a frame, fitted to another box. */
export function refittedToFrame(inside: readonly Layer[], from: RectShape, to: RectShape, canvas: Pick<Document, 'width' | 'height'>): Layer[] {
  const photo = inside.find(isPhoto);
  if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) return [...inside];
  const map: LayerSetMap = photo ? refitMap(photo, from, to)
    : { a: to.w / from.w, b: 0, c: 0, d: to.h / from.h, e: to.x - from.x * to.w / from.w, f: to.y - from.y * to.h / from.h };
  return inside.map((layer) => (layer.type === 'raster' ? mappedLayer(layer, map) ?? layer : layerWithMappedAreas(layer, map, canvas)));
}

/** Two frames with their contents exchanged; either may be empty. The frames stay where they are. */
export function withPhotoFramesSwapped(document: Document, firstId: string, secondId: string): Layer[] | null {
  const { layers } = document;
  const first = layers.find((layer) => layer.id === firstId), second = layers.find((layer) => layer.id === secondId);
  if (!isPhotoFrame(first) || !isPhotoFrame(second) || first === second) return null;
  const inFirst = layersInPhotoFrame(layers, first), inSecond = layersInPhotoFrame(layers, second);
  const firstBox = photoFrameBox(first), secondBox = photoFrameBox(second);
  const moved = new Set([...inFirst, ...inSecond]);
  const into = (inside: Layer[], from: RectShape, to: RectShape, frame: Layer) =>
    refittedToFrame(inside, from, to, document).map((layer) => ({ ...layer, parentId: frame.parentId }));
  return layers.filter((layer) => !moved.has(layer)).flatMap((layer) => (
    layer === first ? [layer, ...into(inSecond, secondBox, firstBox, first)]
      : layer === second ? [layer, ...into(inFirst, firstBox, secondBox, second)] : [layer]));
}
