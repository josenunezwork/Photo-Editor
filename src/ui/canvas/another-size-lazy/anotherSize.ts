import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { edgeBand, edgeColor, FRAME_SIDES, type FrameSize, type Rgb } from '@/lib/document/canvasFrame';
import { planCollage } from '@/lib/document/collageInSize';
import type { GroundLook } from '@/lib/document/groundRoom';
import { documentInAnotherSize, planAnotherSize, type AnotherSizePlan, type GroundFit } from '@/lib/document/sameInAnotherSize';
import { agreedInAll, hasOwnPicture, printMask, printPicture, type SizeInHand } from '@/lib/document/sizeNews';
import { encodeExactPngInWorker } from '@/lib/export/encoderWorker';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { layerContentBounds, type ContentBox } from '@/lib/layer/layerContentBounds';
import { mapPoint, mappedMaskLayer, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { documentToSourcePoint, layerDocumentCorners } from '@/lib/layer/layerTransform';
import { maskGeometry } from '@/lib/layer/maskProperties';
import { isPhotoFrame, photoFrameRadius } from '@/lib/layer/photoFrame';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { PROJECT_FILE_EXTENSION } from '@/lib/project/projectFileKinds';
import { renderTextToPixels } from '@/lib/text/text';
import { rectPathWithRadius, roundedRectOf } from '@/lib/vector/rectCorners';
import { renderVectorToPixels } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import { layerKey, type SizeLink } from '@/model/SizeLink';
import type { Point } from '@/model/types';
import type { VectorContent } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { planUniformTextScale } from '@/state/textUniformScale';
import { CANVAS_FILL_LAYER_NAME } from '@/ui/canvas/geometryCompanion';
import { deepSaveOptions } from '@/ui/canvas/hooks/documentDepth';
import { settleMissingMasks } from '@/ui/canvas/missingLayerMasks';

import { rememberPrints } from './pixelPrints';

/** Async GPU readbacks and worker-encoded PNGs shared across all sizes made from one source picture. */
export interface SourcePixelCache {
  readonly layers: ReadonlyMap<string, ReadbackPixels>;
  readonly masks: ReadonlyMap<string, ReadbackPixels>;
  readonly encodePixels: (pixels: ReadbackPixels) => Promise<Uint8Array>;
}

/** Reads every source layer and mask once asynchronously and caches its worker PNG encode across sizes. */
export async function readSourcePixelCache(
  compositor: Compositor,
  document: Document,
  tabId: string,
  signal?: AbortSignal,
): Promise<SourcePixelCache> {
  const settled = await settleMissingMasks({
    document,
    tabId,
    masks: compositor,
    isCurrent: () => useEditorStore.getState().document === document,
  });
  if (settled.unreadable.length > 0) throw new Error('A layer mask could not be read.');
  const layers = new Map<string, ReadbackPixels>();
  const masks = new Map<string, ReadbackPixels>();
  for (const layer of settled.document.layers) {
    if (signal?.aborted) break;
    const picture = layer.type === 'raster' ? await compositor.readLayerPixelsSrgbAsync(layer, signal) : null;
    if (signal?.aborted) break;
    if (picture) layers.set(layer.id, picture);
    const mask = layer.hasMask ? await compositor.readMaskPixelsSrgbAsync(layer, signal) : null;
    if (signal?.aborted) break;
    if (mask) masks.set(layer.id, mask);
    if ((picture || !hasOwnPicture(layer)) && (mask || !layer.hasMask)) {
      rememberPrints(compositor, layer.id, {
        picture: hasOwnPicture(layer) && picture ? printPicture(picture) : '',
        mask: mask ? printMask(mask) : '',
      });
    }
  }
  const encoded = new WeakMap<ReadbackPixels, Promise<Uint8Array>>();
  const encodePixels = (pixels: ReadbackPixels): Promise<Uint8Array> => {
    let pending = encoded.get(pixels);
    if (!pending) {
      pending = encodeExactPngInWorker(pixels);
      encoded.set(pixels, pending);
    }
    return pending;
  };
  return { layers, masks, encodePixels };
}

/** The open picture, looked at once: what each layer shows, and what the ground is like. */
export interface PictureInHand {
  readonly document: Document;
  readonly boxOf: (layer: Layer) => ContentBox | null;
  /** The ground is a photo, so covering a new shape cuts some of it off; an even or graded one is simply made larger. */
  readonly photoGround: boolean;
  /** Where a person is not asked. */
  readonly startFit: GroundFit;
  /** What the picture is like along its edges, for room around it; null when that is see-through. */
  readonly edge: Rgb | null;
  /** The photo under everything, for words that have to keep clear of what is in it. */
  readonly look: GroundLook | null;
}

type Pixels = { readonly width: number; readonly height: number; readonly data: ArrayLike<number> };
/** Fine enough to place a cut-out by, and small enough to be read at once. */
const LOOK_EDGE = 512;
const GROUND_EDGE = 48;
/** Fine enough to find a plate by, and coarse enough that the grain of a table is even. */
const PHOTO_EDGE = 96;
/** A small copy of a document. */
export function readSmall(compositor: Compositor, document: Document, edge: number, signal: AbortSignal, averaged = false) {
  return signal.aborted ? Promise.resolve(null) : compositor.captureCompositeSampleAsync(document, edge, signal, undefined, averaged);
}

function shownBox({ data, height, width }: Pixels, document: FrameSize): ContentBox | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3]! < 16) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const across = document.width / width, down = document.height / height;
  return x1 < 0 ? null : { x: x0 * across, y: y0 * down, w: (x1 - x0 + 1) * across, h: (y1 - y0 + 1) * down };
}

/** One color, or colors that run evenly into one another: no line or patch that stretching would show. */
export function isSmooth({ data, height, width }: Pixels): boolean {
  const step = 2;
  let bent = 0, seen = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if (data[at + 3]! < 250) return false;
      for (const [room, by] of [[x >= step && x < width - step, step * 4], [y >= step && y < height - step, step * width * 4]] as const) {
        if (!room) continue;
        seen += 1;
        if ([0, 1, 2].some((channel) => Math.abs(data[at + channel - by]! + data[at + channel + by]! - 2 * data[at + channel]!) > 9)) bent += 1;
      }
    }
  }
  return bent <= seen * 0.01;
}

const onlyLayers = (document: Document, shows: (layer: Layer) => boolean): Document => ({
  ...document, selection: null, layers: document.layers.map((layer) => (layer.type !== 'raster' || shows(layer) || !layer.visible ? layer : { ...layer, visible: false })),
});

function edgesOf(sample: Pixels): Rgb | null {
  const bands = FRAME_SIDES.map((side) => {
    const band = edgeBand(sample, side);
    const pixels = new Uint8Array(band.w * band.h * 4);
    for (let y = 0; y < band.h; y += 1) {
      for (let x = 0; x < band.w * 4; x += 1) pixels[y * band.w * 4 + x] = sample.data[((band.y + y) * sample.width + band.x) * 4 + x]!;
    }
    return pixels;
  });
  return edgeColor(bands);
}

/** Whether the photo ends in this one color almost everywhere, as a product on white does. */
function evenEdges({ data, height, width }: Pixels, color: Rgb): boolean {
  let near = 0, seen = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += y === 0 || y === height - 1 ? 1 : Math.max(1, width - 1)) {
      const at = (y * width + x) * 4;
      seen += 1;
      if (color.every((value, channel) => Math.abs(data[at + channel]! - value) <= 6)) near += 1;
    }
  }
  return near >= seen * 0.95;
}

/** How much of each cell something stands in front of: a cut-out by what it shows, a Put Behind mask by what it hides. */
function coverage({ data, height, width }: Pixels, cells: FrameSize, shows: boolean, before: Float32Array | null): Float32Array {
  return Float32Array.from({ length: cells.width * cells.height }, (_, cell) => {
    const x = cell % cells.width, y = Math.floor(cell / cells.width);
    let sum = 0;
    for (let at = 0; at < 9; at += 1) {
      const u = Math.floor((x + (at % 3 + 0.5) / 3) * width / cells.width), v = Math.floor((y + (Math.floor(at / 3) + 0.5) / 3) * height / cells.height);
      sum += shows ? data[(v * width + u) * 4 + 3]! : 255 - data[(v * width + u) * 4]!;
    }
    return Math.max(sum / 9 / 255, before?.[cell] ?? 0);
  });
}

export async function lookAtPicture(compositor: Compositor, document: Document, signal: AbortSignal): Promise<PictureInHand | null> {
  const sample = (shown: Document, edge: number, averaged = false) => readSmall(compositor, shown, edge, signal, averaged);
  // A mask hides part of its layer, so what is left is measured from the picture itself.
  const measured = new Map<string, ContentBox | null>();
  for (const layer of document.layers) {
    if (layer.type !== 'raster' || !layer.hasMask || layer.maskEnabled === false || layer.clipToBelow || !layer.visible) continue;
    const pixels = await sample(onlyLayers(document, ({ id }) => id === layer.id), LOOK_EDGE);
    // Placed by a box that is not its own, a cut-out would lie beside or on the words.
    if (signal.aborted || !pixels) return null;
    measured.set(layer.id, shownBox(pixels, document));
  }
  const boxOf = (layer: Layer) => (measured.has(layer.id) ? measured.get(layer.id)! : layerContentBounds(layer));
  const collage = planCollage(document, document);
  const { bare, front, ground } = collage ?? planAnotherSize(document, document, 'cover', boxOf);
  const needsGround = !collage && ground.size > 0;
  const groundPixels = needsGround ? await sample(onlyLayers(document, ({ id }) => ground.has(id)), GROUND_EDGE, true) : null;
  const all = await sample(document, LOOK_EDGE);
  if (signal.aborted || !all || (needsGround && !groundPixels)) return null;
  const photoGround = needsGround && !(groundPixels && isSmooth(groundPixels));
  const edge = edgesOf(all);
  const photo = photoGround && !bare ? await sample(onlyLayers(document, ({ id }) => ground.has(id)), PHOTO_EDGE, true) : null;
  if (signal.aborted || (photoGround && !bare && !photo)) return null;
  let standing: Float32Array | null = null;
  for (const layer of photo ? document.layers.filter(({ id }) => front.has(id)) : []) {
    const pixels = layer.type === 'raster' ? await sample(onlyLayers(document, ({ id }) => id === layer.id), PHOTO_EDGE, true) : compositor.readMaskPixelsSrgb(layer);
    if (signal.aborted) return null;
    if (pixels) standing = coverage(pixels, photo!, layer.type === 'raster', standing);
  }
  const look = photo && { width: photo.width, height: photo.height, data: photo.data, front: standing, edge };
  return { document, boxOf, photoGround, edge, look, startFit: !photoGround ? 'stretch' : bare && edge && evenEdges(all, edge) ? 'whole' : 'cover' };
}

export interface InAnotherSize { readonly document: Document; readonly plan: AnotherSizePlan; readonly fill: Rgb | null }

export function pictureInSize({ boxOf, document, edge, look }: PictureInHand, target: FrameSize, fit: GroundFit): InAnotherSize {
  const plan = planAnotherSize(document, target, fit, boxOf, look);
  return { document: documentInAnotherSize(document, target, plan), plan, fill: plan.needsFill ? edge : null };
}

/** The same for a look at it: the masks that lie on the whole canvas are drawn where the file will have them. */
export function previewInSize({ document: source }: PictureInHand, { document, plan }: InAnotherSize): Document {
  const originals = new Map(source.layers.map((layer) => [layer.id, layer]));
  const across = source.width / document.width, down = source.height / document.height;
  return { ...document, layers: document.layers.map((layer) => {
    const before = originals.get(layer.id), map = plan.maps.get(layer.id);
    if (layer.type === 'raster' || !layer.hasMask || !before || !map) return layer;
    // Such a mask is read in the pixels it was made in, stretched over the canvas.
    const placed = mappedMaskLayer(before, { ...map, a: map.a * across, d: map.d * down, e: map.e * across, f: map.f * down });
    return placed ? { ...placed, effects: layer.effects, styles: layer.styles } : layer;
  }) };
}

/** Renders `made` at preview size, redrawing rounded photo frames so their corners stay circular in the cards too. */
export async function readPreviewPixels(compositor: Compositor, picture: PictureInHand, made: InAnotherSize, signal: AbortSignal): Promise<ReadbackPixels | null> {
  if (signal.aborted) return null;
  const base = previewInSize(picture, made);
  const originals = new Map(picture.document.layers.map((layer) => [layer.id, layer]));
  const cornerScale = Math.min(base.width, base.height) / Math.min(picture.document.width, picture.document.height);
  const temporary: string[] = [];
  try {
    const layers = base.layers.map((layer) => {
      const before = originals.get(layer.id), map = made.plan.maps.get(layer.id);
      if (!before || !map || !isPhotoFrame(before) || Math.abs(map.a - map.d) <= 1e-3 * Math.max(map.a, map.d)) return layer;
      const radius = photoFrameRadius(before);
      if (!(radius && radius > 0)) return layer;
      const again = redrawn(before, layer, map, compositor.caps.maxTextureSize, cornerScale);
      if (!again) return layer;
      const id = createId('preview-frame');
      const pixels = again.pixels();
      temporary.push(id);
      compositor.uploadPixelsToLayer(id, pixels.width, pixels.height, pixels.data);
      return { ...again.layer, id };
    });
    return await readSmall(compositor, temporary.length > 0 ? { ...base, layers } : base, Math.max(base.width, base.height), signal);
  } finally {
    for (const id of temporary) compositor.disposeLayerResource(id);
  }
}

/** A shape's outline at the size it is drawn at, and `x`, `y` further in, so its edges are clean rather than stretched pixels. */
function vectorAt(content: VectorContent, across: number, down: number, x: number, y: number): VectorContent | null {
  const even = Math.abs(across - down) <= 1e-3 * across;
  if (!even && content.shapes.some(({ stroke }) => stroke.enabled && stroke.width > 0)) return null;
  const at = <P extends { x: number; y: number }>(point: P): P => ({ ...point, x: point.x * across + x, y: point.y * down + y });
  return { ...content, shapes: content.shapes.map((shape) => ({
    ...shape,
    path: { ...shape.path, subpaths: shape.path.subpaths.map((subpath) => ({ ...subpath, anchors: subpath.anchors.map((anchor) => ({
      ...at(anchor), ...(anchor.hIn ? { hIn: at(anchor.hIn) } : {}), ...(anchor.hOut ? { hOut: at(anchor.hOut) } : {}),
    })) })) },
    stroke: { ...shape.stroke, width: shape.stroke.width * across,
      ...(shape.stroke.dash ? { dash: { pattern: shape.stroke.dash.pattern.map((step) => step * across), offset: shape.stroke.dash.offset * across } } : {}) },
  })) };
}

/** A rounded photo frame keeps circular corners instead of oval ones when its sides scale differently. */
function frameVectorAt(before: Layer, across: number, down: number, x: number, y: number, scale: number): VectorContent | null {
  const radius = isPhotoFrame(before) ? photoFrameRadius(before) : null;
  const shape = before.vector?.shapes[0];
  const rect = radius && radius > 0 && shape && !(shape.stroke.enabled && shape.stroke.width > 0) ? roundedRectOf(shape.path) : null;
  if (!rect || !shape || !radius) return null;
  const box = { x: rect.x * across + x, y: rect.y * down + y, w: rect.w * across, h: rect.h * down, radius: 0 };
  return { ...before.vector!, shapes: [{ ...shape, path: rectPathWithRadius(box, radius * scale) }] };
}

export interface Redrawn { readonly layer: Layer; readonly pixels: () => { width: number; height: number; data: Uint8Array } }

/** Text and shapes drawn again for their new size; null for one that can only be stretched. */
export function redrawn(before: Layer, after: Layer, map: LayerSetMap, max: number, cornerScale?: number): Redrawn | null {
  if (before.text && map.a === map.d && map.a !== 1) {
    const plan = planUniformTextScale({ ...before, locked: false }, map.a, mapPoint(map, layerDocumentCorners(before)[0]), true);
    if (!plan || plan.sourceSize.w > max || plan.sourceSize.h > max) return null;
    const { w: width, h: height } = plan.sourceSize;
    return { layer: { ...after, ...plan }, pixels: () => ({ width, height, data: renderTextToPixels(plan.text, width, height) }) };
  }
  if (!before.vector || before.hasMask || before.quad || before.rotation) return null;
  const source = layerSourceSize(before);
  // Laid on whole pixels: a layer between two would blur an edge that falls on one.
  const x = Math.floor(after.offset.x), y = Math.floor(after.offset.y), inX = after.offset.x - x, inY = after.offset.y - y;
  const width = Math.ceil(inX + after.size.w), height = Math.ceil(inY + after.size.h);
  if (width < 1 || height < 1 || width > max || height > max) return null;
  const across = after.size.w / source.w, down = after.size.h / source.h;
  const radiusScale = Math.abs(map.a - map.d) <= 1e-9 ? map.a : cornerScale ?? Math.min(map.a, map.d);
  const vector = frameVectorAt(before, across, down, inX, inY, radiusScale) ?? vectorAt(before.vector, across, down, inX, inY);
  return vector && {
    layer: { ...after, vector, offset: { x, y }, sourceSize: { w: width, h: height }, size: { w: width, h: height } },
    pixels: () => ({ width, height, data: new Uint8Array(renderVectorToPixels(vector, width, height)) }),
  };
}

/**
 * A canvas-wide mask carried along with the picture from where it lay on the canvas `from`, moved or turned there or not.
 * Past the old canvas it goes on as it was at that edge, as the preview has it.
 */
export function movedMask({ data, height, width }: Pixels, layer: Layer, map: LayerSetMap, from: FrameSize, target: FrameSize) {
  const placed = maskGeometry(layer);
  const [origin, right, down] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }].map((point) => documentToSourcePoint(placed, point)) as [Point, Point, Point];
  const next = new Uint8Array(target.width * target.height * 4);
  const at = (column: number, row: number) => data[(row * width + column) * 4]!;
  for (let y = 0; y < target.height; y += 1) {
    const inY = Math.min(from.height - 0.5, Math.max(0.5, (y + 0.5 - map.f) / map.d));
    for (let x = 0; x < target.width; x += 1) {
      const inX = Math.min(from.width - 0.5, Math.max(0.5, (x + 0.5 - map.e) / map.a));
      const across = origin.x + (right.x - origin.x) * inX + (down.x - origin.x) * inY, far = origin.y + (right.y - origin.y) * inX + (down.y - origin.y) * inY;
      const to = (y * target.width + x) * 4;
      next[to + 3] = 255;
      if (across < 0 || far < 0 || across >= width || far >= height) continue;
      const u = Math.min(width - 1, Math.max(0, across - 0.5)), left = Math.floor(u), side = Math.min(width - 1, left + 1);
      const v = Math.min(height - 1, Math.max(0, far - 0.5)), top = Math.floor(v), foot = Math.min(height - 1, top + 1);
      const upper = at(left, top) + (at(side, top) - at(left, top)) * (u - left), lower = at(left, foot) + (at(side, foot) - at(left, foot)) * (u - left);
      next[to] = next[to + 1] = next[to + 2] = Math.round(upper + (lower - upper) * (v - top));
    }
  }
  return { width: target.width, height: target.height, data: next };
}

/** The picture in one size, as the project file its tab opens from, tied to the one it is made `from`. Everything is read now, while the picture is the open one. */
export async function fileInSize(
  compositor: Compositor,
  tabId: string,
  picture: PictureInHand,
  target: FrameSize & { readonly dpi?: number },
  fit: GroundFit,
  name: string,
  from: SizeInHand,
  cache?: SourcePixelCache,
): Promise<File> {
  const isCurrent = () => useEditorStore.getState().document === picture.document;
  const settled = await settleMissingMasks({ document: picture.document, tabId, masks: compositor, isCurrent });
  if (settled.unreadable.length > 0) throw new Error('A layer mask could not be read.');
  const source = settled.document;
  const made = pictureInSize({ ...picture, document: source }, target, fit);
  const drawn = new Map<string, Redrawn>();
  const originals = new Map(source.layers.map((layer) => [layer.id, layer]));
  const cornerScale = Math.min(target.width, target.height) / Math.min(source.width, source.height);
  let layers = made.document.layers.map((layer) => {
    const before = originals.get(layer.id), map = made.plan.maps.get(layer.id);
    const again = before && map ? redrawn(before, layer, map, compositor.caps.maxTextureSize, cornerScale) : null;
    if (again) drawn.set(layer.id, again);
    return again?.layer ?? layer;
  });
  const { fill } = made;
  const ground = fill ? createRasterLayer({ name: CANVAS_FILL_LAYER_NAME, locked: true, width: target.width, height: target.height, sourceSize: { w: 1, h: 1 } }) : null;
  if (ground) layers = [ground, ...layers];
  const { readLayerDeepPixels, ...deep } = deepSaveOptions(compositor, source, () => undefined);
  const own = (layer: Layer) => layer.id === ground?.id || drawn.has(layer.id);
  const moved = new Map(layers.flatMap((layer) => {
    const before = originals.get(layer.id), map = made.plan.maps.get(layer.id);
    const mask = before && map && layer.hasMask && layer.type !== 'raster'
      ? (cache?.masks.get(layer.id) ?? compositor.readMaskPixelsSrgb(layer))
      : null;
    return mask ? [[layer.id, movedMask(mask, before!, map!, source, target)] as const] : [];
  }));
  const link: SizeLink = { family: from.link.family, size: createId('size'), fit, keys: from.link.keys, layers: {} };
  const here: SizeInHand = { document: made.document, link, pixels: (layer) => {
    const known = from.pixels(originals.get(layer.id)!), mask = moved.get(layer.id);
    return known && { picture: known.picture, mask: mask ? printMask(mask) : known.mask };
  } };
  const agreed = Object.fromEntries(layers.map((layer) => [layerKey(link, layer.id),
    layer.id === ground?.id ? { by: link.size, parts: {}, alone: true as const } : agreedInAll(from, originals.get(layer.id)!, here, layer)]));
  const archive = await createGimpshopArchive({
    document: { ...made.document, name, layers, sizeLink: { ...link, layers: agreed }, ...(target.dpi ? { dpi: target.dpi } : {}) },
    viewport: { ...useEditorStore.getState().viewport, fit: true },
    readLayerPixels: (layer) => (layer.id === ground?.id ? { width: 1, height: 1, data: Uint8Array.of(...fill!, 255) }
      : drawn.get(layer.id)?.pixels() ?? cache?.layers.get(layer.id) ?? compositor.readLayerPixelsSrgb(layer)),
    readMaskPixels: (layer) => moved.get(layer.id) ?? cache?.masks.get(layer.id) ?? compositor.readMaskPixelsSrgb(layer),
    ...(cache ? { encodePixels: cache.encodePixels } : {}),
    ...(readLayerDeepPixels ? { ...deep, readLayerDeepPixels: (layer: Layer) => (own(layer) ? null : readLayerDeepPixels(layer)) } : {}),
  });
  if (!isCurrent()) throw new Error('The picture changed while it was being copied.');
  return new File([uint8ArrayToArrayBuffer(archive)], name + PROJECT_FILE_EXTENSION, { type: 'application/x-gimpshop' });
}
