import { getOpDefinition, hasOp, opFindsItsArea, type OpCategory } from '@/engine/ops/registry';
import { withoutAdjustmentArea } from '@/model/AdjustmentArea';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import { replaceLayers, updateLayer, type Document } from '@/model/Document';
import { createAdjustmentLayer, createId, findLayerById, type Layer } from '@/model/Layer';
import { clippingBaseForLayer, insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { assertLutAssetAdmission, cloneLutAssets, lutAssetForDigest } from '@/model/LutAsset';
import type { CopiedAdjustment, CopiedAdjustments, PhotoBoundReason } from '@/state/adjustmentClipboardStore';
import { insertionIndexAboveActive } from '@/state/layerStateHelpers';
import { effectName } from './effectName';
import { fittedStepLabels } from './fittedSteps';
import { measurementOf } from './measuredOnPhoto';

/** The parts of an edit a person can leave out of a paste, in the order they are listed. */
export type AdjustmentPart = 'light' | 'color' | 'sharpness' | 'effects';
export const ADJUSTMENT_PARTS: readonly AdjustmentPart[] = ['light', 'color', 'sharpness', 'effects'];

const PART_OF_CATEGORY: Record<OpCategory, AdjustmentPart> = {
  Tone: 'light', Color: 'color', Sharpen: 'sharpness', Noise: 'sharpness', Blur: 'effects', Pixel: 'effects', Distort: 'effects', Stylize: 'effects',
};

export function adjustmentPartOf(type: AdjustmentOpType): AdjustmentPart {
  return PART_OF_CATEGORY[getOpDefinition(type).category];
}

/** Settings that point at a place in the picture. Away from their default they were put there for one photo. */
const PLACE_PARAMS = new Set(['centerX', 'centerY', 'center', 'posX', 'posY']);

function isPlacedByHand(node: AdjustmentNode): boolean {
  return getOpDefinition(node.type).params.some(({ defaultValue, name }) => PLACE_PARAMS.has(name)
    && node.params[name] !== undefined && node.params[name] !== defaultValue);
}

function isPicture(layer: Layer): boolean {
  return layer.type === 'raster' && !layer.text && !layer.vector;
}

/** The layer that holds the photo a person is correcting: the chosen one, else the nearest picture under it, else the largest. */
export function pictureLayerOf(document: Document): Layer | null {
  const { layers } = document;
  for (let index = layers.findIndex(({ id }) => id === document.activeLayerId); index >= 0; index -= 1) {
    if (isPicture(layers[index]!) && layers[index]!.visible) return layers[index]!;
  }
  return layers.filter((layer) => isPicture(layer) && layer.visible)
    .reduce<Layer | null>((largest, layer) => (largest && largest.size.w * largest.size.h >= layer.size.w * layer.size.h ? largest : layer), null);
}

/** Whether `layer` stands in the open: a hidden, masked or isolated group would change what an adjustment in it does. */
function isInOpenGroups(document: Document, layer: Layer): boolean {
  for (let parentId = layer.parentId; parentId !== null;) {
    const group = findLayerById(document.layers, parentId);
    if (!group?.visible || group.hasMask || group.opacity !== 1 || group.blendMode !== 'pass-through') return false;
    parentId = group.parentId;
  }
  return true;
}

function adjustmentLayersOver(document: Document, picture: Layer): Layer[] {
  return document.layers.slice(document.layers.indexOf(picture) + 1).filter((layer) => layer.type === 'adjustment' && layer.visible
    && isInOpenGroups(document, layer) && (!layer.clipToBelow || clippingBaseForLayer(document.layers, layer.id) === picture));
}

function copyLayer(document: Document, layer: Layer): CopiedAdjustment[] {
  const { blendIf, blendMode, clipToBelow, id, name, opacity } = layer;
  const isMasked = layer.type === 'adjustment' && layer.hasMask && layer.maskEnabled;
  return layer.effects.filter((node) => node.enabled && hasOp(node.type) && !opFindsItsArea(node.type)).map((node) => {
    const measured = measurementOf(node);
    const bound: PhotoBoundReason | null = node.area ? 'area' : isMasked ? 'mask' : measured ? 'measured' : isPlacedByHand(node) ? 'placed' : null;
    const lut = typeof node.params.assetId === 'string' ? document.lutAssets[node.params.assetId] : undefined;
    return {
      node: withoutAdjustmentArea(node), label: measured?.label ?? effectName(node), bound,
      ...(bound === 'measured' && measured?.command ? { measuredBy: measured.command } : {}),
      layer: layer.type === 'adjustment' ? { id, name, opacity, blendMode, clipToBelow, ...(blendIf ? { blendIf } : {}) } : null,
      ...(lut ? { lut } : {}),
    };
  });
}

function copiedLayers(document: Document, layerIds?: readonly string[]): Layer[] {
  if (layerIds) return document.layers.filter(({ id }) => layerIds.includes(id));
  const picture = pictureLayerOf(document);
  return picture ? [picture, ...adjustmentLayersOver(document, picture)] : [];
}

/** The adjustments a copy leaves on the photo, by name: they were fitted to what it shows. */
export const adjustmentsLeftBehind = (document: Document, layerIds?: readonly string[]): string[] =>
  fittedStepLabels(copiedLayers(document, layerIds).flatMap(({ effects }) => effects));

/**
 * The adjustments a person sees at work on the photo, bottom first: those on its picture and the adjustment layers over
 * it. With `layerIds`, only what those layers hold. Pixels, crop and masks are never part of it.
 */
export function copyAdjustmentsOf(document: Document, layerIds?: readonly string[]): CopiedAdjustments | null {
  const items = copiedLayers(document, layerIds).flatMap((layer) => copyLayer(document, layer));
  const leftBehind = adjustmentsLeftBehind(document, layerIds);
  return items.length > 0 ? { documentId: document.id, photoName: document.name.trim() || 'Untitled', items, ...(leftBehind.length > 0 ? { leftBehind } : {}) } : null;
}

const settingsOf = (nodes: readonly AdjustmentNode[]): string => JSON.stringify(nodes.map(({ opacity = 1, params, type }) => [type, opacity, params]));
const coversWholeLayer = (node: AdjustmentNode): boolean => node.enabled && !node.area;

/** An unmasked adjustment layer that an earlier paste of `pasted` would have left here. */
function isEarlierPaste(layer: Layer, pasted: Layer): boolean {
  return layer.type === 'adjustment' && !layer.hasMask && layer.parentId === pasted.parentId && layer.name === pasted.name
    && layer.effects.every(coversWholeLayer) && layer.effects.map(({ type }) => type).join() === pasted.effects.map(({ type }) => type).join();
}

/** An adjustment layer that changes the light or the color of everything under it. One that lays a white background is none. */
function correctsWholePhoto(layer: Layer): boolean {
  return layer.type === 'adjustment' && layer.visible && !layer.hasMask && !layer.clipToBelow && layer.effects.length > 0
    && layer.effects.every((node) => coversWholeLayer(node) && hasOp(node.type) && !opFindsItsArea(node.type) && ['light', 'color'].includes(adjustmentPartOf(node.type)));
}

/**
 * Where pasted layers go: over the corrections the photo already has. Under them, bright paper would clip first, and a
 * correction measured on the photo as it was, such as the one that matches a set, would tint what is left of it.
 */
function indexOverCorrections(document: Document, parentId: string | null): number {
  let index = insertionIndexAboveActive(document, parentId);
  for (let next = document.layers[index]; next && next.parentId === parentId && correctsWholePhoto(next); next = document.layers[index]) {
    index = insertionIndexAboveClippingRun(document.layers, next.id, parentId);
  }
  return index;
}

export type AdjustmentsPasted =
  /** `nodes`: each item as it stands in the document. */
  | { readonly ok: true; readonly document: Document; readonly nodes: ReadonlyMap<CopiedAdjustment, AdjustmentNode> }
  | { readonly ok: false; readonly reason: 'no-picture' | 'group' | 'already' | 'lut' };

/**
 * The document with `items` on its picture (or on `layerId`). An adjustment of the same kind that covers the whole layer
 * gives way, so pasting twice, or after correcting the first photo again, leaves the photos the same instead of doubled.
 */
export function documentWithAdjustments(document: Document, items: readonly CopiedAdjustment[], layerId: string | null = null): AdjustmentsPasted {
  const target = layerId === null ? pictureLayerOf(document) : findLayerById(document.layers, layerId);
  if (!target) return { ok: false, reason: 'no-picture' };
  if (target.type === 'group') return { ok: false, reason: 'group' };

  let { lutAssets } = document;
  const nodes = new Map<CopiedAdjustment, AdjustmentNode>();
  try {
    for (const item of items) {
      let { params } = item.node;
      if (item.lut) {
        let held = lutAssetForDigest(lutAssets, item.lut.digest);
        if (!held) {
          held = lutAssets[item.lut.id] ? { ...item.lut, id: createId('lut') } : item.lut;
          assertLutAssetAdmission(lutAssets, held);
          lutAssets = cloneLutAssets({ ...lutAssets, [held.id]: held });
        }
        params = { ...params, assetId: held.id };
      }
      nodes.set(item, { ...structuredClone(item.node), params: structuredClone(params), id: createId('effect') });
    }
  } catch {
    return { ok: false, reason: 'lut' };
  }

  const own = items.filter(({ layer }) => layer === null).map((item) => nodes.get(item)!);
  const kinds = new Set(own.map(({ type }) => type));
  const givesWay = (node: AdjustmentNode) => coversWholeLayer(node) && kinds.has(node.type);
  const layers = [...new Set(items.flatMap(({ layer }) => (layer ? [layer.id] : [])))].map((id): Layer => {
    const held = items.filter(({ layer }) => layer?.id === id);
    const { blendIf, blendMode, clipToBelow, name, opacity } = held[0]!.layer!;
    return { ...createAdjustmentLayer({ name, width: document.width, height: document.height, opacity, parentId: target.parentId,
      clipToBelow, ...(blendIf ? { blendIf } : {}), effects: held.map((item) => nodes.get(item)!) }), blendMode };
  });
  const earlier = layers.flatMap((pasted) => document.layers.find((layer) => layer.id !== target.id && isEarlierPaste(layer, pasted)) ?? []);
  const look = ({ blendIf, blendMode, effects, opacity }: Layer) => JSON.stringify([opacity, blendMode, blendIf ?? null, settingsOf(effects)]);
  if (settingsOf(target.effects.filter(givesWay)) === settingsOf(own) && earlier.map(look).join() === layers.map(look).join()) {
    return { ok: false, reason: 'already' };
  }

  let next = updateLayer({ ...document, lutAssets }, target.id, (layer) => (own.length === 0 ? layer
    : { ...layer, effects: [...layer.effects.filter((node) => !givesWay(node)), ...own] }));
  if (layers.length > 0) {
    const stack = next.layers.filter((layer) => !earlier.some(({ id }) => id === layer.id));
    stack.splice(indexOverCorrections({ ...next, layers: stack, activeLayerId: target.id }, target.parentId), 0, ...layers);
    next = replaceLayers({ ...next, lutAssets }, stack, stack.some(({ id }) => id === document.activeLayerId) ? document.activeLayerId : target.id);
  }
  return { ok: true, document: next, nodes };
}
