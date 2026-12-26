/**
 * New layers over the photo that the canvas shows before the document knows of them. Keep publishes the very same layers,
 * so what was seen is what is kept. Touch Up Portrait and Background Blur work this way.
 */
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { replaceLayers, type Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { commitWithPixels, dropPixels, noRoomFor, type KeptPixels } from './keptPixels';
import type { SeenPhoto } from './photoAsSeen';

/** What the window says: its name in History, that the photo shows the change, and why it does not. */
export interface OverPhotoCopy { readonly title: string; readonly shown: string; readonly changed: string; readonly failed: string; readonly occupied: string }

export type LayersOverPhoto = ReturnType<typeof createLayersOverPhoto>;

export function createLayersOverPhoto(actions: CanvasActions, { document, top }: SeenPhoto, bridge: LayerResourceBridge, copy: OverPhotoCopy, onTrouble: (reason: string) => void) {
  const ownerToken = createId('over-photo');
  let lease: string | null = null, turn = 0;

  /** The document with `layers` right over the photo, below its words; the first of them is the chosen one. */
  const documentWith = (layers: readonly Layer[]): Document => {
    const all = [...document.layers];
    all.splice(insertionIndexAboveClippingRun(all, top.id, null), 0, ...layers);
    return replaceLayers(document, all, layers[0]!.id);
  };
  const clear = (): void => {
    const leaseToken = lease;
    turn += 1;
    lease = null;
    if (leaseToken) actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken });
  };

  return {
    clear,
    drop: (pixels: readonly KeptPixels[]): void => { if (useEditorStore.getState().resourceBridge === bridge) dropPixels(pixels, bridge); },
    /** Shows the photo with these layers, whose pixels are on the graphics card already. */
    show(layers: readonly Layer[]): void {
      turn += 1;
      const mine = turn, answer = actions.previewTransientDocument({
        kind: 'show', ownerToken, sourceDocument: document, previewDocument: { ...documentWith(layers), revision: document.revision }, affectedEffectNodeIds: [],
        presentation: { previewAtViewport: true, visualLabel: '', announceShown: copy.shown, announceCleared: '' },
        onCleared: (reason) => {
          if (mine !== turn) return;
          lease = null;
          if (reason === 'source-changed') onTrouble(copy.changed);
        },
      });
      lease = answer.code === 'shown' ? answer.leaseToken : null;
      if (answer.code !== 'shown') onTrouble(answer.code === 'occupied' ? copy.occupied : answer.code === 'stale' ? copy.changed : copy.failed);
    },
    /** One step of History; the pixels belong to the document from then on. Returns why there is none. */
    keep(layers: readonly Layer[], pixels: readonly KeptPixels[]): string | null {
      const after = documentWith(layers);
      if (useEditorStore.getState().document !== document) return copy.changed;
      const refusal = noRoomFor(document, after, pixels);
      if (refusal) return refusal;
      clear();
      if (!commitWithPixels(copy.title, document, after, pixels, { selectedLayerIdsAfter: [layers[0]!.id] })) return copy.changed;
      shopReadyPort()?.markDirty();
      return null;
    },
  };
}
