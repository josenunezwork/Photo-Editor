import { createNewAdjustmentNode } from '@/engine/ops/registry';
import type { HandPatch } from '@/lib/hand/patch';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { freeLayerName, installPixels, type KeptPixels } from '@/ui/canvas/restore-old-photo-lazy/keptPixels';
import { createLayersOverPhoto } from '@/ui/canvas/restore-old-photo-lazy/layersOverPhoto';
import type { SeenPhoto } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';

import { COLOR_OLD_PHOTO_COPY as COPY } from './colorOldPhotoCopy';

/** One layer in the preview/keep stack: a colored thing or the quiet rest-of-photo layer. */
export interface ColorLayerEntry {
  readonly id: string;
  readonly name: string;
  readonly opacity: number;
  readonly visible: boolean;
}

const REST_LAYER_KEY = '__rest__';

function paperToneAdjustmentLayer(width: number, height: number, parentId: string): Layer {
  const node = createNewAdjustmentNode('channel-mixer');
  Object.assign(node.params, { monochrome: true, rr: 0.2126, rg: 0.7152, rb: 0.0722, gg: 1, bb: 1 });
  return createAdjustmentLayer({ name: COPY.paperTone, width, height, effects: [node], parentId });
}

function patchToKept(
  patch: HandPatch,
  name: string,
  parentId: string,
  scaleX: number,
  scaleY: number,
): KeptPixels {
  const { rect, data } = patch;
  const bytesCopy = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return {
    layer: createRasterLayer({
      name,
      // Only hue and strength of the color come from the layer; the light stays the photo's own, at its full size.
      blendMode: 'lch-color',
      sourceSize: { w: rect.w, h: rect.h },
      width: Math.max(1, Math.round(rect.w * scaleX)),
      height: Math.max(1, Math.round(rect.h * scaleY)),
      offset: { x: Math.round(rect.x * scaleX), y: Math.round(rect.y * scaleY) },
      parentId,
    }),
    columns: rect.w,
    rows: rect.h,
    bytes: bytesCopy.byteLength,
    lay: () => bytesCopy,
  };
}

export type ColorOldPhotoLayers = ReturnType<typeof createColorOldPhotoLayers>;

/**
 * Manages live non-destructive preview layers over the photo (one layer per colored thing, plus optional old-paper-tone
 * neutralization and quiet rest-of-photo tone, all inside one group) and commits them in a single History step on Keep.
 */
export function createColorOldPhotoLayers(
  actions: CanvasActions,
  photo: SeenPhoto,
  workWidth: number,
  workHeight: number,
  bridge: LayerResourceBridge,
  onTrouble: (reason: string) => void,
) {
  const { document } = photo;
  const over = createLayersOverPhoto(actions, photo, bridge, COPY, onTrouble);
  const group = createGroupLayer({ name: freeLayerName(document, COPY.title), width: document.width, height: document.height });
  const paperLayer = paperToneAdjustmentLayer(document.width, document.height, group.id);
  const scaleX = document.width / Math.max(1, workWidth);
  const scaleY = document.height / Math.max(1, workHeight);

  const previewPixels = new Map<string, KeptPixels>();
  let leaving: KeptPixels[] = [];

  const flushLeaving = (): void => {
    if (!leaving.length) return;
    over.drop(leaving);
    leaving = [];
  };

  return {
    /** Installs or replaces a working-resolution preview patch for `id` (or removes it when `patch` is null). */
    async layPreview(id: string, name: string, patch: HandPatch | null, signal: AbortSignal): Promise<boolean> {
      let next: KeptPixels | null = null;
      if (patch) {
        next = patchToKept(patch, name, group.id, scaleX, scaleY);
        const ok = await installPixels(next, bridge, signal);
        if (!ok || signal.aborted) {
          if (ok) over.drop([next]);
          if (!signal.aborted) onTrouble(COPY.failed);
          return false;
        }
      }
      const prev = previewPixels.get(id);
      if (prev) leaving.push(prev);
      if (next) previewPixels.set(id, next); else previewPixels.delete(id);
      return true;
    },

    layRestPreview(patch: HandPatch | null, signal: AbortSignal): Promise<boolean> {
      return this.layPreview(REST_LAYER_KEY, COPY.restOfPhoto, patch, signal);
    },

    removePreview(id: string): void {
      const prev = previewPixels.get(id);
      if (prev) {
        leaving.push(prev);
        previewPixels.delete(id);
      }
    },

    /** Shows the live layered preview on the canvas (or clears when `showsBefore` is true or nothing is active). */
    show(state: {
      readonly showsBefore: boolean;
      readonly removePaperTone: boolean;
      readonly restVisible: boolean;
      readonly restOpacity: number;
      readonly entries: readonly ColorLayerEntry[];
    }): void {
      if (state.showsBefore) {
        over.clear();
        flushLeaving();
        return;
      }
      const layers: Layer[] = [];
      if (state.removePaperTone) layers.push(paperLayer);
      const rest = previewPixels.get(REST_LAYER_KEY);
      if (rest && state.restVisible && state.restOpacity > 0) {
        layers.push({ ...rest.layer, opacity: state.restOpacity });
      }
      for (const entry of state.entries) {
        const held = previewPixels.get(entry.id);
        if (held && entry.visible && entry.opacity > 0) {
          layers.push({ ...held.layer, name: entry.name, opacity: entry.opacity });
        }
      }
      if (layers.length) over.show([group, ...layers]);
      else over.clear();
      flushLeaving();
    },

    /**
     * Commits the finer layers in one History step. When `fullPatches` is omitted (the previews are fine enough),
     * promotes the already-installed preview layers directly.
     */
    async keep(
      state: {
        readonly removePaperTone: boolean;
        readonly restVisible: boolean;
        readonly restOpacity: number;
        readonly entries: readonly ColorLayerEntry[];
      },
      fullPatches: {
        readonly width: number;
        readonly height: number;
        readonly thingPatches: readonly { readonly id: string; readonly patch: HandPatch | null }[];
        readonly restPatch: HandPatch | null;
      } | null,
      signal: AbortSignal,
      onInstallProgress?: (share: number) => void,
    ): Promise<string | null> {
      const committedLayers: Layer[] = [];
      const committedPixels: KeptPixels[] = [];
      const newlyInstalled: KeptPixels[] = [];
      const keptPreviewKeys = new Set<string>();

      if (state.removePaperTone) committedLayers.push(paperLayer);

      try {
        if (fullPatches) {
          const toInstall: { readonly pixel: KeptPixels; readonly opacity: number }[] = [];
          if (state.restVisible && state.restOpacity > 0 && fullPatches.restPatch) {
            toInstall.push({
              pixel: patchToKept(fullPatches.restPatch, COPY.restOfPhoto, group.id, document.width / fullPatches.width, document.height / fullPatches.height),
              opacity: state.restOpacity,
            });
          }
          const byId = new Map(fullPatches.thingPatches.map((item) => [item.id, item.patch]));
          for (const entry of state.entries) {
            const patch = byId.get(entry.id);
            if (!patch || !entry.visible || !(entry.opacity > 0)) continue;
            toInstall.push({
              pixel: patchToKept(patch, entry.name, group.id, document.width / fullPatches.width, document.height / fullPatches.height),
              opacity: entry.opacity,
            });
          }
          for (let i = 0; i < toInstall.length; i += 1) {
            const { pixel, opacity } = toInstall[i]!;
            const ok = await installPixels(pixel, bridge, signal, (s) => onInstallProgress?.((i + s) / Math.max(1, toInstall.length)));
            if (!ok || signal.aborted) {
              if (ok) over.drop([pixel]);
              over.drop(newlyInstalled);
              return signal.aborted ? null : COPY.failed;
            }
            newlyInstalled.push(pixel);
            committedPixels.push(pixel);
            committedLayers.push({ ...pixel.layer, opacity });
          }
        } else {
          const rest = previewPixels.get(REST_LAYER_KEY);
          if (rest && state.restVisible && state.restOpacity > 0) {
            committedPixels.push(rest);
            committedLayers.push({ ...rest.layer, opacity: state.restOpacity });
            keptPreviewKeys.add(REST_LAYER_KEY);
          }
          for (const entry of state.entries) {
            const held = previewPixels.get(entry.id);
            if (!held || !entry.visible || !(entry.opacity > 0)) continue;
            committedPixels.push(held);
            committedLayers.push({ ...held.layer, name: entry.name, opacity: entry.opacity });
            keptPreviewKeys.add(entry.id);
          }
        }

        if (!committedLayers.length) return null;
        const refusal = over.keep([group, ...committedLayers], committedPixels);
        if (refusal) {
          over.drop(newlyInstalled);
          return refusal;
        }
        // Remove promoted preview keys so `letGo` will not dispose committed layers.
        for (const key of keptPreviewKeys) previewPixels.delete(key);
        return null;
      } catch {
        over.drop(newlyInstalled);
        return COPY.failed;
      }
    },

    /** Releases all preview layers that were not kept. */
    letGo(): void {
      over.clear();
      over.drop([...previewPixels.values(), ...leaving]);
      previewPixels.clear();
      leaving = [];
    },
  };
}
