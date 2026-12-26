import { createAdjustmentNode, createNewAdjustmentNode } from '@/engine/ops/registry';
import { madeByMatchColor, madeByPlacedLight } from '@/lib/effect/effectName';
import type { EffectSoloTarget } from '@/lib/effect/effectSoloPreview';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import { planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { pruneUnreferencedLutAssets, updateLayer, withLutAsset, type Document } from '@/model/Document';
import { createRasterLayer, findLayerById, type Layer } from '@/model/Layer';
import { lutAssetByteLength, lutAssetForDigest, type LutAsset } from '@/model/LutAsset';
import type { VectorContent } from '@/model/VectorContent';
import type { ActiveEditTarget } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { insertLayer, insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';

export interface AddFromAnotherPhotoInput {
  readonly source: Document;
  readonly layerName: string;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly mask: Float32Array;
  readonly offset: { readonly x: number; readonly y: number };
  readonly size: { readonly w: number; readonly h: number };
  readonly lightAsset: LutAsset;
  readonly lightOpacity: number;
  readonly blurSourcePx: number;
  readonly grain: { readonly intensity: number; readonly size: number; readonly monochrome: boolean } | null;
  readonly shadow: { readonly content: VectorContent; readonly blur: number; readonly opacity: number } | null;
}

export interface AddFromAnotherPhotoSlice {
  /**
   * Inserts a thing cut from another photo as its own masked layer (keeping all its source pixels),
   * with non-destructive sharpness/light/grain adjustments and an optional Contact Shadow layer below it,
   * all in one Undo step.
   */
  addFromAnotherPhoto: (input: AddFromAnotherPhotoInput) => { readonly layerId: string; readonly shadowLayerId: string | null } | null;
  /**
   * Updates (or adds) the Match Color 3D LUT adjustment on `layerId` in one Undo step, preserving its
   * existing strength slider value when replacing a prior light match.
   */
  replaceLayerMatchColor: (layerId: string, asset: LutAsset, label?: string) => boolean;
}

interface AddFromAnotherPhotoPorts {
  readonly get: () => {
    readonly document: Document | null;
    readonly resourceBridge: LayerResourceBridge | null;
    readonly selectedLayerIds: string[];
    readonly activeEditTarget: ActiveEditTarget | null;
  };
  readonly set: (partial: {
    readonly selectedEffectId?: string | null;
    readonly effectSoloTarget?: EffectSoloTarget | null;
  }) => void;
  readonly hasPendingRasterCommit: () => boolean;
  readonly settlePendingStroke: () => void;
  readonly layerName: (document: Document, baseName: string) => string;
  readonly admitDocumentGrowthOrWarn: (before: Document, after: Document) => boolean;
  readonly renderVectorLayerPixels: (layer: Layer) => void;
  readonly executeCommand: (command: Command) => void;
  readonly setDocumentFromCommand: (
    next: Document,
    isolationToken?: undefined,
    selectedLayerIds?: string[],
    activeEditTarget?: ActiveEditTarget | null,
  ) => void;
}

export function createAddFromAnotherPhotoSlice(ports: AddFromAnotherPhotoPorts): AddFromAnotherPhotoSlice {
  return {
    addFromAnotherPhoto: (input) => {
      ports.settlePendingStroke();
      const beforeState = ports.get();
      const before = beforeState.document;
      const bridge = beforeState.resourceBridge;
      if (
        !before
        || before !== input.source
        || !bridge
        || ports.hasPendingRasterCommit()
        || !(input.width > 0 && input.height > 0)
        || input.pixels.length !== input.width * input.height * 4
        || input.mask.length !== input.width * input.height
      ) {
        return null;
      }

      const parentId = parentForNewLayer(before);
      const insertAt = insertionIndexAboveActive(before, parentId);
      const existingLut = lutAssetForDigest(before.lutAssets, input.lightAsset.digest);
      const canonicalLut = existingLut ?? input.lightAsset;

      // Physical order: optical softness first -> scene light & color -> matching film grain last.
      const effects: AdjustmentNode[] = [];
      if (Number.isFinite(input.blurSourcePx) && input.blurSourcePx >= 0.2) {
        const blur = createAdjustmentNode('gaussian-blur');
        blur.params.stdDevX = input.blurSourcePx;
        blur.params.stdDevY = input.blurSourcePx;
        effects.push(blur);
      }
      const matchNode = createAdjustmentNode('3d-lut');
      matchNode.params.assetId = canonicalLut.id;
      matchNode.params.digest = canonicalLut.digest;
      matchNode.opacity = Math.min(1, Math.max(0.05, input.lightOpacity));
      effects.push(matchNode);

      if (input.grain && input.grain.intensity > 0) {
        const grain = createNewAdjustmentNode('film-grain');
        grain.params.intensity = input.grain.intensity;
        grain.params.size = input.grain.size;
        grain.params.monochrome = input.grain.monochrome;
        effects.push(grain);
      }

      const placedLayer: Layer = {
        ...createRasterLayer({
          name: ports.layerName(before, input.layerName || 'Added object'),
          width: input.width,
          height: input.height,
          parentId,
        }),
        offset: { x: input.offset.x, y: input.offset.y },
        size: { w: input.size.w, h: input.size.h },
        sourceSize: { w: input.width, h: input.height },
        hasMask: true,
        maskEnabled: true,
        maskLinked: true,
        effects,
      };

      let shadowLayer: Layer | null = null;
      if (input.shadow) {
        const wholeShadow = createRasterLayer({
          name: ports.layerName(before, CONTACT_SHADOW_COPY.layer),
          width: before.width,
          height: before.height,
          parentId,
        });
        const blur = createAdjustmentNode('gaussian-blur');
        blur.params.stdDevX = input.shadow.blur;
        blur.params.stdDevY = input.shadow.blur;
        wholeShadow.opacity = input.shadow.opacity;
        wholeShadow.blendMode = 'multiply';
        wholeShadow.effects = [blur];
        shadowLayer = planNewShapeLayer(
          wholeShadow,
          input.shadow.content,
          bridge.maxTextureSize ?? Infinity,
          bridge.effectReach?.(wholeShadow.effects, before),
        );
      }

      // Insert layers BEFORE `withLutAsset`: `insertLayer` prunes unreferenced LUT assets, so the
      // placed layer that references `input.lightAsset` must be in the document first.
      let after = before;
      if (shadowLayer) {
        after = insertLayer(after, shadowLayer, insertAt);
        after = insertLayer(after, placedLayer, insertAt + 1);
      } else {
        after = insertLayer(after, placedLayer, insertAt);
      }
      after = withLutAsset(after, input.lightAsset);
      after = { ...after, activeLayerId: placedLayer.id };

      if (!ports.admitDocumentGrowthOrWarn(before, after)) return null;

      const memoryBytes =
        input.pixels.byteLength
        + input.mask.byteLength
        + (existingLut ? 0 : lutAssetByteLength(input.lightAsset));

      const beforeSelected = beforeState.selectedLayerIds;
      const beforeTarget = beforeState.activeEditTarget;

      ports.executeCommand({
        label: 'Add from another photo',
        memoryBytes,
        do: () => {
          const live = ports.get().resourceBridge;
          if (!live) throw new Error('The canvas backing store is unavailable.');
          let placedCreated = false;
          let shadowCreated = false;
          try {
            if (live.installLayerPixelsChecked) {
              const ok = live.installLayerPixelsChecked(placedLayer, input.width, input.height, input.pixels);
              if (!ok) throw new Error('Could not upload the added photo layer.');
              placedCreated = true;
            } else {
              live.createLayer(placedLayer);
              placedCreated = true;
              live.applyImage(placedLayer.id, 'layer', input.width, input.height, input.pixels, 1, true, 'srgb');
            }
            live.createMask(placedLayer, 1);
            (live.uploadMaskTopDown ?? live.uploadMask)(placedLayer.id, input.width, input.height, input.mask);

            if (shadowLayer) {
              live.createLayer(shadowLayer);
              shadowCreated = true;
              ports.renderVectorLayerPixels(shadowLayer);
            }
          } catch (error) {
            if (shadowCreated && shadowLayer) {
              try { live.disposeLayer(shadowLayer.id); } catch { /* preserve install error */ }
            }
            if (placedCreated) {
              try { live.disposeLayer(placedLayer.id); } catch { /* preserve install error */ }
            }
            throw error;
          }
          ports.setDocumentFromCommand(after, undefined, [placedLayer.id], { kind: 'layer', layerId: placedLayer.id });
          ports.set({ selectedEffectId: matchNode.id, effectSoloTarget: null });
        },
        undo: () => {
          const live = ports.get().resourceBridge;
          if (!live) throw new Error('The canvas backing store is unavailable.');
          live.disposeLayer(placedLayer.id);
          if (shadowLayer) live.disposeLayer(shadowLayer.id);
          ports.setDocumentFromCommand(before, undefined, beforeSelected, beforeTarget);
          ports.set({ selectedEffectId: null, effectSoloTarget: null });
        },
      });

      return ports.get().document === after
        ? { layerId: placedLayer.id, shadowLayerId: shadowLayer?.id ?? null }
        : null;
    },

    replaceLayerMatchColor: (layerId, asset, label = 'Match light again') => {
      ports.settlePendingStroke();
      const before = ports.get().document;
      const layer = before ? findLayerById(before.layers, layerId) : null;
      if (!before || !layer || layer.type !== 'raster' || layer.locked || ports.hasPendingRasterCommit()) return false;

      const existingLut = lutAssetForDigest(before.lutAssets, asset.digest);
      const canonical = existingLut ?? asset;
      const existingNode = layer.effects.find((node) => madeByPlacedLight(node))
        ?? layer.effects.find((node) => madeByMatchColor(node))
        ?? null;

      let targetNodeId: string;
      let withAsset = withLutAsset(before, asset);
      if (existingNode) {
        targetNodeId = existingNode.id;
        withAsset = updateLayer(withAsset, layerId, (current) => ({
          ...current,
          effects: current.effects.map((node) => (
            node.id === existingNode.id
              ? {
                  ...node,
                  enabled: true,
                  disabledReason: undefined,
                  params: { ...node.params, assetId: canonical.id, digest: canonical.digest },
                }
              : node
          )),
        }));
        withAsset = pruneUnreferencedLutAssets(withAsset);
      } else {
        const added = createAdjustmentNode('3d-lut');
        added.params.assetId = canonical.id;
        added.params.digest = canonical.digest;
        added.opacity = 0.85;
        targetNodeId = added.id;
        withAsset = updateLayer(withAsset, layerId, (current) => ({
          ...current,
          effects: [...current.effects, added],
        }));
      }
      const after = { ...withAsset, revision: before.revision + 1 };

      ports.executeCommand({
        label,
        memoryBytes: existingLut ? 0 : lutAssetByteLength(asset),
        do: () => {
          ports.get().resourceBridge?.invalidateEffectCache(targetNodeId);
          ports.setDocumentFromCommand(after);
          ports.set({ selectedEffectId: targetNodeId, effectSoloTarget: null });
        },
        undo: () => {
          ports.get().resourceBridge?.invalidateEffectCache(targetNodeId);
          ports.setDocumentFromCommand(before);
          ports.set({ selectedEffectId: existingNode ? existingNode.id : null, effectSoloTarget: null });
        },
      });
      return ports.get().document === after;
    },
  };
}
