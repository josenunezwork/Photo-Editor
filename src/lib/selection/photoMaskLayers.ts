import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import type { Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';

import type { CutoutEdgeTile } from './cutoutEdgeColor';

/** What changes in one layer when the old background's color is taken out of a cut-out's edge. */
export interface CutoutEdge {
  readonly layerId: string;
  readonly size: { readonly w: number; readonly h: number };
  readonly tiles: readonly CutoutEdgeTile[];
}

/** What a mask made from a subject goes on. */
export interface PhotoMaskTarget {
  /** The photo's own layer, or the group that puts its layers together. */
  readonly layer: Layer;
  /** The open document, or the same one with `layer` as a new group around the photo's layers. */
  readonly document: Document;
  /** Copies of the photo right behind it: they would show the old background through a clear one. */
  readonly copiesBelow: readonly string[];
  /** The plain layer already under the photo, whose place a new color takes. */
  readonly ground?: Layer;
  /** The photo, when it lies on another picture: a new color then fills its frame, so that the rest of the picture stays. */
  readonly frame?: Layer | null;
  /** The old background's color out of the edge, worked out on the first call: a big photo takes a moment. */
  readonly edges?: () => readonly CutoutEdge[];
  /** Has `edges` worked out off the page, so that the call finds them there. It never fails: then the call does the work. */
  readonly readyEdges?: () => Promise<void>;
}

/** The cut-out photo or group standing right on a pixel layer, or null. Whether that layer is a plain ground its pixels tell. */
export function cutOutOn(layers: readonly Layer[], layer: Layer | null | undefined): Layer | null {
  const next = layer?.type === 'raster' && !layer.text && !layer.vector && !layer.hasMask ? layers[layers.indexOf(layer) + 1] : undefined;
  return next?.hasMask && next.maskEnabled && next.type !== 'adjustment' && next.parentId === layer?.parentId ? next : null;
}

/** The stack with `layer` masked, shared by the preview and the kept change so both show the same photo. */
export function layersWithPhotoMask(layers: readonly Layer[], layer: Layer, hidden: readonly string[] = []): Layer[] {
  return layers.map((candidate) => (candidate === layer && !layer.hasMask
    ? { ...candidate, hasMask: true, maskEnabled: true, maskLinked: true, maskProperties: undefined }
    : hidden.includes(candidate.id) ? { ...candidate, visible: false } : candidate));
}

/** The layer a new color goes on, right under the cut-out: as large as the picture, or in the photo's own frame, turned and bent as that is. */
export function newGround({ height, width }: Document, cutOut: Layer, name: string, target?: PhotoMaskTarget): Layer {
  const { frame } = target ?? {}, { parentId } = cutOut;
  if (!frame) return createRasterLayer({ name, width, height, parentId });
  const { offset, quad, rotation, size, sourceSize } = frame;
  // One color needs no more pixels than are seen, nor more than the photo has.
  const pixels = { w: Math.max(1, Math.min(sourceSize.w, Math.round(size.w))), h: Math.max(1, Math.min(sourceSize.h, Math.round(size.h))) };
  return { ...createRasterLayer({ name, width: size.w, height: size.h, offset, rotation, sourceSize: pixels, parentId }), ...(quad ? { quad } : {}) };
}

/** A layer that already has its mask needs a colour to put under it, or a ground there to take away; one without needs a subject the size of the photo. */
export function canReplaceBackground(source: Document, layer: Layer, subject: Selection | null, color: string | null, target?: PhotoMaskTarget): boolean {
  if (!(layer.type === 'raster' || (target && layer.type === 'group')) || layer.locked || layer.clipToBelow) return false;
  if (!(target?.document ?? source).layers.includes(layer) || (color !== null && !/^#[0-9a-f]{6}$/i.test(color))) return false;
  if (layer.hasMask) return layer.maskEnabled && (color !== null || target?.ground !== undefined);
  return Boolean(subject?.bounds) && subject?.width === source.width && subject.height === source.height;
}

/** The stack with the photo masked and, for a colour, a filled layer right under it. */
export function planNewBackground(source: Document, layer: Layer, color: string | null, name: string, target?: PhotoMaskTarget) {
  const base = (target?.document ?? source).layers;
  const layers = layersWithPhotoMask(base, layer, color === null ? target?.copiesBelow : undefined).filter((kept) => kept !== target?.ground);
  if (color === null) return { backdrop: null, fill: undefined, layers };
  const backdrop = newGround(source, layer, target?.ground?.name ?? name, target);
  layers.splice(layers.findIndex(({ id }) => id === layer.id), 0, backdrop);
  return { backdrop, fill: rgbaToLinearTuple(hexToRgba(color)), layers };
}
