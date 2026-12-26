import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { addLayer, type Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { MOVE_THING_COPY as COPY } from './moveThingCopy';
import type { DepthRect } from './moveThingDepth';
import type { FilledPatch, ThingSprite } from './moveThingExtraction';

export interface CommitMovedThingOptions {
  readonly beforeDocument: Document;
  readonly bridge: LayerResourceBridge;
  readonly sprite: ThingSprite;
  /** Destination box of the thing layer in document pixels (may be scaled by depth). */
  readonly placement: DepthRect;
  /** Filled hole patch placed under the moved thing; null when Option-copying. */
  readonly filledPatch: FilledPatch | null;
  readonly isCopy: boolean;
}

export type CommitMovedThingResult =
  | { readonly ok: true; readonly thingLayerId: string; readonly filledLayerId: string | null }
  | { readonly ok: false; readonly reason: 'stale' | 'memory' | 'failed' };

/**
 * Commits a moved (or Option-copied) thing as one History step:
 *   - Original photo layers remain untouched at the bottom.
 *   - On Move: adds the filled hole patch on a layer underneath, and the moved thing (+ shadow) on a layer above it.
 *   - On Option-Copy: adds only the copied thing (+ shadow) on a layer above, leaving no hole behind.
 * One Undo removes everything cleanly and disposes the GPU textures.
 */
export function commitMovedThing({
  beforeDocument,
  bridge,
  sprite,
  placement,
  filledPatch,
  isCopy,
}: CommitMovedThingOptions): CommitMovedThingResult {
  const state = useEditorStore.getState();
  if (state.document !== beforeDocument || state.resourceBridge !== bridge) {
    return { ok: false, reason: 'stale' };
  }
  try {
    state.assertDocumentTransitionIdle();
    state.assertDocumentMutationAuthority(undefined);
  } catch {
    return { ok: false, reason: 'stale' };
  }
  if (typeof bridge.installLayerPixelsChecked !== 'function') {
    return { ok: false, reason: 'failed' };
  }
  // Never silently turn a Move into a Copy when the background fill failed.
  if (!isCopy && !filledPatch) {
    return { ok: false, reason: 'failed' };
  }

  const aiMade = aiMadeIn(beforeDocument);
  const createdLayers: { readonly layer: Layer; readonly width: number; readonly height: number; readonly pixels: Uint8Array }[] = [];

  let draft = beforeDocument;
  let filledLayerId: string | null = null;
  if (!isCopy && filledPatch) {
    const filledLayer = createRasterLayer({
      name: COPY.layerFilled,
      width: filledPatch.rect.w,
      height: filledPatch.rect.h,
      offset: { x: filledPatch.rect.x, y: filledPatch.rect.y },
      aiMade,
    });
    draft = addLayer(draft, filledLayer);
    createdLayers.push({
      layer: filledLayer,
      width: filledPatch.rect.w,
      height: filledPatch.rect.h,
      pixels: filledPatch.rgba,
    });
    filledLayerId = filledLayer.id;
  }

  const placedW = Math.max(1, Math.round(placement.w));
  const placedH = Math.max(1, Math.round(placement.h));
  const baseThingLayer = createRasterLayer({
    name: isCopy ? COPY.layerCopied : COPY.layerMoved,
    width: sprite.rect.w,
    height: sprite.rect.h,
    offset: { x: Math.round(placement.x), y: Math.round(placement.y) },
    aiMade,
  });
  // Keep full source pixels in `sourceSize` and apply perspective scaling non-destructively via `size`.
  const thingLayer: Layer = placedW === sprite.rect.w && placedH === sprite.rect.h
    ? baseThingLayer
    : { ...baseThingLayer, size: { w: placedW, h: placedH } };

  draft = addLayer(draft, thingLayer);
  createdLayers.push({
    layer: thingLayer,
    width: sprite.rect.w,
    height: sprite.rect.h,
    pixels: sprite.rgba,
  });

  const afterDocument: Document = {
    ...draft,
    activeLayerId: thingLayer.id,
    revision: beforeDocument.revision,
  };

  if (!admitDocumentByteGrowth({
    beforeDocument,
    afterDocument,
    historyBytes: state.history.estimatedMemoryBytes,
    history: state.history,
  }).admitted) {
    return { ok: false, reason: 'memory' };
  }

  const keptBytes = createdLayers.reduce((sum, entry) => sum + entry.pixels.byteLength, 0);

  const installAll = () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (!liveBridge || typeof liveBridge.installLayerPixelsChecked !== 'function') {
      throw new Error('The canvas backing store is unavailable.');
    }
    const installed: string[] = [];
    try {
      for (const entry of createdLayers) {
        if (liveBridge.installLayerPixelsChecked(entry.layer, entry.width, entry.height, entry.pixels) !== true) {
          throw new Error(`Could not install pixels for ${entry.layer.name}.`);
        }
        installed.push(entry.layer.id);
      }
    } catch (error) {
      for (const id of installed) {
        try { liveBridge.disposeLayer(id); } catch { /* report first failure */ }
      }
      throw error;
    }
  };

  const disposeAll = () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (!liveBridge) return;
    for (const entry of createdLayers) {
      try { liveBridge.disposeLayer(entry.layer.id); } catch { /* best-effort cleanup */ }
    }
  };

  try {
    installAll();
  } catch {
    return { ok: false, reason: 'failed' };
  }

  const label = isCopy ? COPY.historyCopy : COPY.historyMove;
  try {
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
      label,
      beforeDocument,
      afterDocument,
      installAll,
      disposeAll,
      [],
      keptBytes,
      { selectedLayerIdsAfter: [thingLayer.id] },
    );
    if (!witness) {
      disposeAll();
      return { ok: false, reason: 'failed' };
    }
    return { ok: true, thingLayerId: thingLayer.id, filledLayerId };
  } catch {
    disposeAll();
    return { ok: false, reason: 'failed' };
  }
}
