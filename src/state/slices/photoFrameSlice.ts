import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { opFindsItsArea } from '@/engine/ops/registry';
import { hexToRgba, srgbToLinearChannel } from '@/lib/color/color';
import {
  isLayoutPart, isPhotoFrame, layersInPhotoFrame, newLayoutPartShapeId, newPhotoFrameShapeId, photoFrameBox, photoFrameHolding, photoFramesInOrder,
  photoInFrame, refittedToFrame, type PhotoLayoutPart,
} from '@/lib/layer/photoFrame';
import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { rectPathWithRadius, roundedRectOf } from '@/lib/vector/rectCorners';
import { planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, createRasterLayer, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import type { Point } from '@/model/types';
import { createVectorFill, createVectorStroke, shapePathFromRect, validateVectorContent, type VectorPath, type VectorShape } from '@/model/VectorContent';
import { layerName } from '@/state/editorStateHelpers';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { insertionIndexAboveActive, insertLayer, parentForNewLayer } from '@/state/layerStateHelpers';

export interface PhotoFrameSliceState {
  document: Document | null;
  resourceBridge: LayerResourceBridge | null;
  selectedLayerIds: readonly string[];
}

export type PhotoFrameShape = 'rectangle' | 'rounded' | 'circle';

export interface PhotoLayoutRequest {
  readonly cells: readonly RectShape[];
  readonly radius: number;
  /** `#rrggbb` behind the photos, or null for none. */
  readonly background: string | null;
  /** The line between two photos that are compared. */
  readonly line: RectShape | null;
}

/** Frames that hold a photo: a shape with the photo clipped to it (`lib/layer/photoFrame.ts`). */
export interface PhotoFrameSlice {
  /** An empty frame in `box`, chosen. False when there was no room for it, which has been said. */
  addPhotoFrame: (shape: PhotoFrameShape, box: RectShape) => boolean;
  /**
   * Puts the photo's frames in the layout, in one History step: the photos keep their order and go along, frames too many
   * go if they are empty, and missing ones are made. On a canvas just made, `blankLayerId` is its empty layer, which goes,
   * and `coalesceKey` lets the photos placed right after join this same History step.
   */
  applyPhotoLayout: (request: PhotoLayoutRequest, blankLayerId?: string, coalesceKey?: string) => boolean;
  /**
   * `photo`, whose pixels are on the graphics card already, takes the place of the one in its frame, in one History step.
   * It keeps the old one's look but not its mask, which was cut for another picture. Throws when nothing was changed.
   */
  replaceFramedPhoto: (oldId: string, photo: Layer, label: string) => void;
  /** One frame in another box, its photo filling it again. False when it is no plain frame, and nothing was changed. */
  resizePhotoFrame: (frameId: string, box: RectShape, label: string) => boolean;
}

export interface PhotoFrameSlicePorts<State extends PhotoFrameSliceState> {
  get: () => State;
  settlePendingStroke: () => void;
  runDocumentCommand: (
    label: string,
    buildNext: (document: Document) => Document,
    resourceDo?: (before: Document, after: Document) => void,
    resourceUndo?: (before: Document, after: Document) => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: { readonly coalesceKey?: string; readonly consumesFreshCanvas?: boolean },
    selectAfter?: (before: Document, after: Document, beforeSelectedLayerIds: readonly string[]) => readonly string[],
  ) => void;
  renderVectorLayerPixels: (layer: Layer) => void;
  admitDocumentGrowthOrWarn: (before: Document, after: Document) => boolean;
}

/** White, so a cut-out product stands on white in its frame. That a frame is empty is drawn over the photo, not into it. */
const FRAME_FILL = '#ffffff';
const LINE_FILL = '#ffffff';
const PART_NAMES: Readonly<Record<PhotoLayoutPart, string>> = { background: 'Background Color', line: 'Divider' };

/** Its size is written into its path; one with a mask, a turn or a bend keeps those, and is sized as any shape is. */
export const isPlainPhotoFrame = (layer: Layer | null | undefined): layer is Layer => isPhotoFrame(layer) && !layer.hasMask && !layer.quad
  && Math.abs(layer.rotation) <= 1e-9;

export function createPhotoFrameSlice<State extends PhotoFrameSliceState>(ports: PhotoFrameSlicePorts<State>): PhotoFrameSlice {
  const { get, settlePendingStroke, runDocumentCommand, renderVectorLayerPixels, admitDocumentGrowthOrWarn } = ports;

  const shapeLayer = (document: Document, name: string, parentId: string | null, shape: VectorShape): Layer => {
    const content = validateVectorContent({ shapes: [shape] })!;
    // A plain solid rectangle sits on its exact pixel box so GPU clear fills it directly without a 128 px padded canvas readback.
    const rect = !shape.stroke.enabled && shape.fill.enabled && !shape.fill.gradient ? roundedRectOf(shape.path) : null;
    if (rect && rect.radius <= 1e-6 && Number.isInteger(rect.x) && Number.isInteger(rect.y) && Number.isInteger(rect.w) && Number.isInteger(rect.h)
      && rect.w >= 1 && rect.h >= 1 && rect.w <= (get().resourceBridge?.maxTextureSize ?? Infinity) && rect.h <= (get().resourceBridge?.maxTextureSize ?? Infinity)) {
      const localPath = rectPathWithRadius({ x: 0, y: 0, w: rect.w, h: rect.h, radius: 0 }, 0);
      return {
        ...createRasterLayer({ name, width: rect.w, height: rect.h, offset: { x: rect.x, y: rect.y }, parentId }),
        vector: validateVectorContent({ shapes: [{ ...shape, path: localPath }] })!,
      };
    }
    return planNewShapeLayer(
      createRasterLayer({ name, width: document.width, height: document.height, parentId }),
      content, get().resourceBridge?.maxTextureSize ?? Infinity);
  };

  const newFrame = (document: Document, name: string, parentId: string | null, path: VectorPath): Layer => shapeLayer(document, name, parentId, {
    id: newPhotoFrameShapeId(), path, fill: createVectorFill({ color: FRAME_FILL }), stroke: createVectorStroke(),
  });

  /** The same frame, by its id, in another box; `radius` makes a rectangle of it, and without one it keeps its shape. */
  const reframed = (document: Document, frame: Layer, box: RectShape, radius?: number): Layer => {
    const shape = frame.vector!.shapes[0]!;
    const from = photoFrameBox(frame);
    const own = roundedRectOf(shape.path);
    const carried = (point: Point): Point => {
      const at = trySourceToDocumentPoint(frame, point) ?? point;
      return { x: box.x + (at.x - from.x) * box.w / from.w, y: box.y + (at.y - from.y) * box.h / from.h };
    };
    const path: VectorPath = radius !== undefined ? rectPathWithRadius({ ...box, radius }, radius)
      : own ? rectPathWithRadius({ ...box, radius: own.radius }, own.radius)
        : { subpaths: shape.path.subpaths.map((subpath) => ({ ...subpath, anchors: subpath.anchors.map((anchor) => ({
          ...carried(anchor), ...(anchor.hIn ? { hIn: carried(anchor.hIn) } : {}), ...(anchor.hOut ? { hOut: carried(anchor.hOut) } : {}),
        })) })) };
    const { offset, size, sourceSize, vector } = shapeLayer(document, frame.name, frame.parentId, { ...shape, path });
    return { ...frame, offset, size, sourceSize, vector };
  };

  /** Linear-light fill when a frame or layout part is a single solid rectangle covering its source box, avoiding a synchronous pixel readback. */
  const solidRectFill = (layer: Layer): readonly [number, number, number, number] | null => {
    const vector = layer.vector;
    if (!vector || vector.code || vector.shapes.length !== 1) return null;
    const shape = vector.shapes[0]!;
    if (!shape.fill.enabled || shape.fill.gradient || (shape.stroke.enabled && shape.stroke.width > 0 && shape.stroke.alpha > 0)) return null;
    const rect = roundedRectOf(shape.path);
    if (!rect || rect.radius > 1e-6) return null;
    const { w, h } = layerSourceSize(layer);
    if (rect.x > 1e-6 || rect.y > 1e-6 || rect.x + rect.w < w - 1e-6 || rect.y + rect.h < h - 1e-6) return null;
    const srgb = hexToRgba(shape.fill.color);
    return [srgbToLinearChannel(srgb.r), srgbToLinearChannel(srgb.g), srgbToLinearChannel(srgb.b), shape.fill.alpha];
  };

  /** Puts the layers of `to` on the graphics card where those of `from` were. All or nothing: what was there comes back. */
  const exchange = (from: readonly Layer[], to: readonly Layer[]): void => {
    const bridge = get().resourceBridge;
    if (!bridge) return;
    const make = (layer: Layer) => {
      const solid = solidRectFill(layer);
      if (solid) {
        bridge.createLayer(layer, solid);
        return;
      }
      bridge.createLayer(layer);
      renderVectorLayerPixels(layer);
    };
    for (const layer of from) bridge.disposeLayer(layer.id);
    const made: Layer[] = [];
    try {
      for (const layer of to) { made.push(layer); make(layer); }
    } catch (error) {
      for (const layer of made) bridge.disposeLayer(layer.id);
      from.forEach(make);
      throw error;
    }
  };

  /** One History step that redraws the shapes named by `drawn` and drops the shapes `after` no longer has. */
  const commit = (label: string, before: Document, after: Document, drawn: ReadonlySet<string>, select: (kept: readonly string[]) => readonly string[], fresh = false, coalesceKey?: string): boolean => {
    if (!admitDocumentGrowthOrWarn(before, after)) return false;
    const kept = new Set(after.layers.map((layer) => layer.id));
    const old = before.layers.filter((layer) => drawn.has(layer.id) || !kept.has(layer.id));
    const next = after.layers.filter((layer) => drawn.has(layer.id));
    const options = fresh || coalesceKey ? { ...(fresh ? { consumesFreshCanvas: true } : {}), ...(coalesceKey ? { coalesceKey } : {}) } : undefined;
    try {
      runDocumentCommand(label, () => after, () => exchange(old, next), () => exchange(next, old), undefined, undefined,
        options, (_before, _after, selected) => select(selected));
    } catch (error) {
      // The graphics card had no room, and the notice has said so.
      if (error instanceof TextureRefusedError) return false;
      throw error;
    }
    return get().document?.layers.some((layer) => drawn.has(layer.id)) ?? false;
  };

  return {
    addPhotoFrame: (shape, box) => {
      settlePendingStroke();
      const document = get().document;
      if (!document) return false;
      const short = Math.min(box.w, box.h);
      const parentId = parentForNewLayer(document);
      const frame = newFrame(document, layerName(document, 'Frame'), parentId, shape === 'circle'
        ? shapePathFromRect('ellipse', box) : rectPathWithRadius({ ...box, radius: 0 }, shape === 'rounded' ? Math.round(short * 0.1) : 0));
      // Over the frames that are there, not under the photo of one of them.
      const at = document.layers.reduce((index, layer, position) => (
        layer.parentId === parentId && photoFrameHolding(document.layers, layer) ? Math.max(index, position + 1) : index), insertionIndexAboveActive(document, parentId));
      return commit('Add frame', document, insertLayer(document, frame, at), new Set([frame.id]), () => [frame.id], true);
    },

    applyPhotoLayout: ({ background, cells, line, radius }, blankLayerId, coalesceKey) => {
      settlePendingStroke();
      const document = get().document;
      if (!document || cells.length === 0) return false;
      const frames = photoFramesInOrder(document).filter(isPlainPhotoFrame);
      const filled = frames.filter((frame) => photoInFrame(document.layers, frame));
      if (filled.length > cells.length) return false;
      // Photos keep their order. Only when frames go do the empty ones between them close up.
      const used = frames.length > cells.length ? [...filled, ...frames.filter((frame) => !filled.includes(frame))].slice(0, cells.length) : frames;
      const parentId = used[0]?.parentId ?? null;
      const drawn = new Set<string>();
      const draw = (layer: Layer): Layer => { drawn.add(layer.id); return layer; };
      const runs = cells.map((cell, index): Layer[] => {
        const frame = used[index];
        const own = { ...cell, radius };
        if (!frame) return [draw(newFrame(document, 'Frame ' + (index + 1).toString(), parentId, rectPathWithRadius(own, radius)))];
        return [
          draw({ ...reframed(document, frame, cell, radius), parentId }),
          ...refittedToFrame(layersInPhotoFrame(document.layers, frame), photoFrameBox(frame), cell, document).map((layer) => ({ ...layer, parentId })),
        ];
      });
      const part = (kind: PhotoLayoutPart, box: RectShape, color: string, within: string | null): Layer => {
        const old = document.layers.find((layer) => isLayoutPart(layer, kind));
        const fresh = shapeLayer(document, PART_NAMES[kind], within, {
          id: newLayoutPartShapeId(kind), path: shapePathFromRect('rect', box), fill: createVectorFill({ color }), stroke: createVectorStroke(),
        });
        return draw(old ? { ...fresh, id: old.id, name: old.name } : fresh);
      };
      const gone = new Set(document.layers.filter((layer) => isLayoutPart(layer, 'background') || isLayoutPart(layer, 'line')
        || layer.id === blankLayerId).map((layer) => layer.id));
      for (const frame of frames) {
        gone.add(frame.id);
        for (const layer of layersInPhotoFrame(document.layers, frame)) gone.add(layer.id);
      }
      const at = document.layers.findIndex((layer) => used.includes(layer));
      const below = document.layers.slice(0, Math.max(0, at)).filter((layer) => !gone.has(layer.id));
      const above = document.layers.slice(Math.max(0, at)).filter((layer) => !gone.has(layer.id));
      const lineColor = document.layers.find((layer) => isLayoutPart(layer, 'line'))?.vector?.shapes[0]?.fill.color ?? LINE_FILL;
      const layers = [
        ...(background ? [part('background', { x: 0, y: 0, w: document.width, h: document.height }, background, null)] : []),
        ...below,
        // The first photo on top in the Layers panel, as it is read on the canvas.
        ...runs.reverse().flat(),
        ...(line && line.w > 0 && line.h > 0 ? [part('line', line, lineColor, parentId)] : []),
        ...above,
      ];
      const first = runs.at(-1)![0]!.id;
      const active = layers.some((layer) => layer.id === document.activeLayerId) ? document.activeLayerId! : first;
      return commit(blankLayerId ? 'Create collage' : 'Change photo layout', document, replaceLayers(document, layers, active), drawn, (selected) => {
        const kept = selected.filter((id) => layers.some((layer) => layer.id === id));
        return kept.includes(active) ? kept : [active];
      }, blankLayerId !== undefined, coalesceKey);
    },

    replaceFramedPhoto: (oldId, photo, label) => {
      const old = findLayerById(get().document?.layers, oldId);
      if (!old) throw new Error('The photo to replace is no longer in the document.');
      const backup = createId('replaced-photo-backup');
      const maskBackup = old.hasMask ? createId('replaced-photo-mask-backup') : undefined;
      const backupIds = [backup, ...(maskBackup ? [maskBackup] : [])];
      const { w, h } = layerSourceSize(old);
      let backedUp = false;
      runDocumentCommand(label, (document) => replaceLayers(document, document.layers.map((layer) => (layer.id === oldId
        ? { ...photo, blendMode: old.blendMode, effects: old.effects.filter(({ type }) => !opFindsItsArea(type)), opacity: old.opacity, visible: old.visible } : layer)), photo.id), () => {
        const bridge = get().resourceBridge;
        try {
          if (!backedUp) {
            bridge?.copyLayer(oldId, backup);
            if (maskBackup) bridge?.copyMask(oldId, maskBackup);
          }
          bridge?.disposeLayer(oldId);
          backedUp = true;
        } catch (error) {
          if (!backedUp) for (const id of backupIds) bridge?.disposeBackup(id);
          throw error;
        }
      }, () => get().resourceBridge?.replaceLayer(backup, oldId, maskBackup), backupIds, w * h * 8 * backupIds.length, undefined, () => [photo.id]);
    },

    resizePhotoFrame: (frameId, box, label) => {
      settlePendingStroke();
      const document = get().document;
      const frame = findLayerById(document?.layers, frameId);
      if (!document || !isPlainPhotoFrame(frame) || !(box.w >= 1 && box.h >= 1)) return false;
      const next = new Map([reframed(document, frame, box),
        ...refittedToFrame(layersInPhotoFrame(document.layers, frame), photoFrameBox(frame), box, document)].map((layer) => [layer.id, layer]));
      return commit(label, document, replaceLayers(document, document.layers.map((layer) => next.get(layer.id) ?? layer)), new Set([frameId]), (selected) => selected);
    },
  };
}
