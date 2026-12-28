import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { madeByPlacedLight } from '@/lib/effect/effectName';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import { pruneUnreferencedLutAssets, updateLayer, withLutAsset, type Document } from '@/model/Document';
import { createId, createRasterLayer, findLayerById, type Layer } from '@/model/Layer';
import { lutAssetByteLength, lutAssetForDigest, type LutAsset } from '@/model/LutAsset';
import { layerName } from '@/state/editorStateHelpers';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { insertionIndexAboveActive, insertLayer } from '@/state/layerStateHelpers';

/** A shadow on the ground. */
export interface ShadowPixels {
  /** Black, as dark as its alpha says; rows top down. */
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** Where these pixels lie in the photo. */
  readonly at: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

/** What the place a thing stands in does to it. Lengths are in the layer's own pixels. */
export interface PlaceFit {
  readonly light: LutAsset;
  /** Sigma of the blur that makes the thing as soft as the photo round it; 0 for none. */
  readonly blur: number;
  readonly grain: { readonly strength: number; readonly size: number; readonly colored: boolean } | null;
  /** Null where the thing touches no ground, or none is wanted. */
  readonly shadow: ShadowPixels | null;
}

/** A layer's pixels and mask at their own size, rows top down; the mask 0 to 1. */
export interface CutPixels { readonly data: Uint8Array; readonly mask: Float32Array }

/** True when at least one pixel has both non-zero alpha and non-zero mask coverage. */
export function hasVisibleCutPixels({ data, mask }: CutPixels): boolean {
  const count = Math.min(mask.length, Math.floor(data.length / 4));
  for (let at = 0; at < count; at += 1) {
    if (mask[at]! > 0 && data[at * 4 + 3]! > 0) return true;
  }
  return false;
}
export interface DrawnLayer { readonly layer: Layer; readonly data: Uint8Array; readonly mask?: Float32Array }

/** How a step goes into History: a later one with the same key becomes part of it. */
interface DrawnStep { readonly label: string; readonly coalesceKey?: string }

export interface AddFromAnotherPhotoSlice {
  /** Puts a cut-out over the current layer, with its shadow under it. False when nothing was changed; a lack of memory has been said then. */
  addFromAnotherPhoto: (source: Document, cutOut: Layer, pixels: CutPixels, fit: PlaceFit) => boolean;
  /** Puts layers with their pixels at place `at` in the stack, the lowest first, in one step that chooses the last and lets go of the selection. False as above. */
  addDrawnLayers: (source: Document, step: DrawnStep, drawn: readonly DrawnLayer[], at: number) => boolean;
  /**
   * Fits such a thing to where it stands now; its new shadow has as many pixels as the old one. What the person set
   * stays: the strength of the light, and a shadow taken away.
   */
  matchPlaceAgain: (source: Document, layerId: string, fit: PlaceFit) => boolean;
}

interface AddFromAnotherPhotoPorts {
  readonly get: () => { readonly document: Document | null; readonly resourceBridge: LayerResourceBridge | null };
  readonly settlePendingStroke: () => void;
  readonly runDocumentCommand: (
    label: string,
    buildNext: (document: Document) => Document,
    resourceDo?: () => void,
    resourceUndo?: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: { readonly coalesceKey?: string },
    selectAfter?: () => readonly string[],
  ) => void;
  readonly admitDocumentGrowthOrWarn: (before: Document, after: Document) => boolean;
}

function node(type: AdjustmentOpType, params: AdjustmentNode['params'], old?: AdjustmentNode): AdjustmentNode {
  const made = old ?? createNewAdjustmentNode(type);
  return { ...made, params: { ...made.params, ...params } };
}

/** The adjustments with those of the place renewed. They lie next to one another: blur, light, grain. */
export function fitted(
  effects: readonly AdjustmentNode[],
  { blur, grain, light }: { readonly blur: number; readonly grain: PlaceFit['grain']; readonly light: LutAsset | null },
): AdjustmentNode[] {
  const at = effects.findIndex(madeByPlacedLight), old = at < 0 ? undefined : effects[at];
  const under = at > 0 && effects[at - 1]!.type === 'gaussian-blur' ? effects[at - 1] : undefined;
  const over = at >= 0 && effects[at + 1]?.type === 'film-grain' ? effects[at + 1] : undefined;
  const litNode = light ? (() => {
    const { disabledReason, ...lit } = node('3d-lut', { assetId: light.id, digest: light.digest }, old);
    return { ...lit, enabled: lit.enabled || disabledReason !== undefined };
  })() : null;
  return [
    ...effects.slice(0, at < 0 ? undefined : at - (under ? 1 : 0)),
    ...(blur > 0 ? [node('gaussian-blur', { stdDevX: blur, stdDevY: blur }, under)] : []),
    ...(litNode ? [litNode] : []),
    ...(grain ? [node('film-grain', { intensity: grain.strength, size: grain.size, monochrome: !grain.colored }, over)] : []),
    ...(at < 0 ? [] : effects.slice(at + (over ? 2 : 1))),
  ];
}

/** Its edge as soft as the rest of it, or as the person made it. */
export function softened(layer: Layer, blur: number): Layer['maskProperties'] {
  const { feather, ...properties } = layer.maskProperties ?? {}, at = layer.effects.findIndex(madeByPlacedLight), under = layer.effects[at - 1];
  if (feather && !(under?.type === 'gaussian-blur' && under.params.stdDevX === feather)) return layer.maskProperties;
  return blur > 0 ? { ...properties, feather: blur } : Object.keys(properties).length > 0 ? properties : undefined;
}

const lyingAt = ({ h, w, x, y }: ShadowPixels['at']) => ({ offset: { x, y }, quad: undefined, rotation: 0, size: { w, h } });

/** The shadow that `addFromAnotherPhoto` put under a thing, unless the person made it their own. */
export function shadowOfThing({ layers }: Document, thing: Layer): Layer | null {
  const beside = layers.filter((layer) => layer.parentId === thing.parentId), under = beside[beside.indexOf(thing) - 1];
  return under?.type === 'raster' && !under.vector && !under.text && !under.locked && under.name.startsWith(CONTACT_SHADOW_COPY.layer) ? under : null;
}

/** The document with `drawn` from place `at` on, the last of them active. */
const withLayers = (before: Document, drawn: readonly DrawnLayer[], at: number): Document => ({
  ...drawn.reduce((document, { layer }, index) => insertLayer(document, layer, at + index), before), activeLayerId: drawn.at(-1)!.layer.id,
});

export function createAddFromAnotherPhotoSlice({ admitDocumentGrowthOrWarn, get, runDocumentCommand, settlePendingStroke }: AddFromAnotherPhotoPorts): AddFromAnotherPhotoSlice {
  /** A light the document already holds goes by the name it has there. */
  const withItsLight = (document: Document, fit: PlaceFit) => ({ ...fit, light: lutAssetForDigest(document.lutAssets, fit.light.digest) ?? fit.light });
  const canvas = () => {
    const live = get().resourceBridge;
    if (!live) throw new Error('The canvas backing store is unavailable for a thing from another photo.');
    return live;
  };
  /** Runs a step. False when the graphics card had no room; the notice has said so. */
  const hadRoom = (step: () => void): boolean => {
    try {
      step();
      return true;
    } catch (error) {
      if (error instanceof TextureRefusedError) return false;
      throw error;
    }
  };
  /** The step from `before` to `after`, where `drawn` came in and `chosen` are selected. */
  const layIn = ({ label, ...options }: DrawnStep, before: Document, after: Document, drawn: readonly DrawnLayer[], chosen: readonly DrawnLayer[], assetBytes = 0): boolean => {
    if (!admitDocumentGrowthOrWarn(before, after)) return false;
    const install = () => {
      const live = canvas();
      try {
        for (const { data, layer, mask } of drawn) {
          const { h, w } = layer.sourceSize;
          if (live.installLayerPixelsChecked?.(layer, w, h, data) !== true) throw new TextureRefusedError('No room for the pixels of an added layer.');
          if (!mask) continue;
          live.createMask(layer, 1);
          (live.uploadMaskTopDown ?? live.uploadMask)(layer.id, w, h, mask);
        }
      } catch (error) {
        for (const { layer } of drawn) live.disposeLayer(layer.id);
        throw error;
      }
    };
    const bytes = drawn.reduce((sum, { data, mask }) => sum + data.byteLength + (mask?.byteLength ?? 0), assetBytes);
    return hadRoom(() => {
      runDocumentCommand(label, () => after, install, () => { for (const { layer } of drawn) get().resourceBridge?.disposeLayer(layer.id); },
        undefined, bytes, options, () => chosen.map(({ layer }) => layer.id));
    }) && (get().document?.layers.some(({ id }) => id === after.activeLayerId) ?? false);
  };

  return {
    addFromAnotherPhoto: (source, cutOut, pixels, given) => {
      settlePendingStroke();
      const { document: before, resourceBridge } = get();
      if (!before || before !== source || !resourceBridge || !hasVisibleCutPixels(pixels)) return false;
      const fit = withItsLight(before, given), maskProperties = softened(cutOut, fit.blur);
      const thing: DrawnLayer = { ...pixels, layer: { ...cutOut, effects: fitted(cutOut.effects, fit), ...(maskProperties ? { maskProperties } : {}) } };
      const shadow: DrawnLayer | null = fit.shadow && {
        data: fit.shadow.data,
        layer: {
          ...createRasterLayer({ name: layerName(before, CONTACT_SHADOW_COPY.layer), width: fit.shadow.width, height: fit.shadow.height, parentId: cutOut.parentId }),
          ...lyingAt(fit.shadow.at),
        },
      };
      const parts = shadow ? [shadow, thing] : [thing];
      // The light last: a document drops the ones that no layer in it uses.
      const after = withLutAsset(withLayers(before, parts, insertionIndexAboveActive(before, cutOut.parentId)), fit.light);
      return layIn({ label: 'Add from another photo' }, before, after, parts, parts, lutAssetByteLength(fit.light));
    },

    addDrawnLayers: (source, step, drawn, at) => {
      settlePendingStroke();
      const { document: before, resourceBridge } = get();
      return before === source && resourceBridge !== null && layIn(step, before, withLayers({ ...before, selection: null }, drawn, at), drawn, drawn.slice(-1));
    },

    matchPlaceAgain: (source, layerId, given) => {
      settlePendingStroke();
      const before = get().document, thing = findLayerById(before?.layers, layerId);
      if (!before || before !== source || !thing || layerHasLockedAncestry(before, thing)) return false;
      const fit = withItsLight(before, given), old = shadowOfThing(before, thing);
      // Hung on a wall a thing has an empty one, so that it is there again as soon as the thing stands.
      const shadow = old && (fit.shadow ?? {
        at: { ...old.offset, ...old.size }, data: new Uint8Array(old.sourceSize.w * old.sourceSize.h * 4), height: old.sourceSize.h, width: old.sourceSize.w,
      });
      let after = updateLayer(before, thing.id, (layer) => ({ ...layer, effects: fitted(layer.effects, fit), maskProperties: softened(layer, fit.blur) }));
      if (old && shadow) after = updateLayer(after, old.id, (layer) => ({ ...layer, ...lyingAt(shadow.at) }));
      after = pruneUnreferencedLutAssets(withLutAsset(after, fit.light));

      const light = lutAssetByteLength(fit.light), kept = createId('shadow-before');
      let hasCopy = false;
      const redraw = old && shadow && (() => {
        const live = canvas();
        if (!hasCopy) live.copyLayer(old.id, kept);
        hasCopy = true;
        if (live.replaceLayerPixelsChecked?.(old, shadow.width, shadow.height, shadow.data) !== true) throw new TextureRefusedError('No room for the new shadow.');
      });
      return hadRoom(() => {
        if (redraw) runDocumentCommand('Match again', () => after, redraw, () => { canvas().restoreLayer(kept, old.id); }, [kept], light + shadow.data.byteLength * 3);
        else runDocumentCommand('Match again', () => after, undefined, undefined, undefined, light);
      }) && get().document !== before;
    },
  };
}
