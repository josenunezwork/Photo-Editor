import type { Compositor } from '@/engine/Compositor';
import { loadRecoveryLayerMasks } from '@/lib/platform/sessionRecovery';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { MISSING_MASK_COPY } from './hooks/projectSaveCopy';

export type LayerMaskStore = Pick<Compositor, 'maskIsGone' | 'reinstallMask'>;

export interface DocumentToStore {
  /** The live document, or a copy of it without the masks that are lost. */
  readonly document: Document;
  readonly lost: readonly Layer[];
}

/**
 * The one answer to "this layer names a mask the renderer does not hold", for every save and for geometry.
 * A mask in the tab's recovery copy goes back on the canvas. One found nowhere is left out of what is stored,
 * because the layer is drawn without it. A mask that is paged out, loading, or in a lost context is not
 * missing: the caller's own read of it returns null and refuses.
 */
export async function settleMissingMasks({ document, tabId, masks, isCurrent }: {
  document: Document;
  tabId: string;
  masks: LayerMaskStore;
  isCurrent: () => boolean;
}): Promise<DocumentToStore> {
  const missing = () => document.layers.filter(layer => layer.hasMask && masks.maskIsGone(layer));
  // The second try covers an autosave that replaced the recovery copy halfway through the first.
  for (let attempt = 0; attempt < 2 && missing().length > 0 && isCurrent(); attempt += 1) {
    try {
      const recovered = await loadRecoveryLayerMasks(tabId, document.id, missing());
      if (!isCurrent()) break;
      for (const layer of missing()) {
        const mask = recovered.get(layer.id);
        if (mask) masks.reinstallMask(layer, mask.width, mask.height, mask.data);
      }
      break;
    } catch { /* Read it once more, then store the layer without the mask rather than block the save. */ }
  }
  const lost = missing();
  return { document: lost.length > 0 ? withoutMasks(document, lost) : document, lost };
}

function withoutMasks(document: Document, lost: readonly Layer[]): Document {
  return {
    ...document,
    layers: document.layers.map(layer => !lost.includes(layer) ? layer : {
      ...layer,
      hasMask: false,
      maskEnabled: true,
      // An enabled mask also isolates a pass-through group, so the group would blend differently once it has none.
      ...(layer.type === 'group' && layer.blendMode === 'pass-through' && layer.maskEnabled ? { blendMode: 'normal' as const } : {}),
    }),
  };
}

const told = new Set<string>();

/** Says once per layer that a mask is lost: when an autosave notices, and when a save leaves it out. */
export function reportLostMasks(lost: readonly Layer[], moment: 'noticed' | 'saved', showToast: ShowNotification): void {
  const untold = lost.filter(layer => !told.has(`${moment}:${layer.id}`));
  if (untold.length === 0) return;
  for (const layer of untold) told.add(`${moment}:${layer.id}`);
  showToast(MISSING_MASK_COPY[moment](untold.map(layer => layer.name)), 'info');
}
