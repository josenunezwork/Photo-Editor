/**
 * New layers whose pixels are on the graphics card before the document knows of them, so that a whole group of them is one
 * step of History. Restore Old Photo and Touch Up Portrait keep what they made this way.
 */
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

/** History keeps `bytes`; `lay` makes the layer's pixels from them when they are needed. */
export interface KeptPixels { readonly layer: Layer; readonly columns: number; readonly rows: number; readonly bytes: number; readonly lay: () => Uint8Array }

/** The first of "Name", "Name 2", "Name 3" that no layer has. */
export function freeLayerName({ layers }: Document, title: string): string {
  const taken = new Set(layers.map(({ name }) => name));
  let name = title;
  for (let count = 2; taken.has(name); count += 1) name = `${title} ${String(count)}`;
  return name;
}

export const dropPixels = (kept: readonly KeptPixels[], bridge: LayerResourceBridge): void => { for (const { layer } of kept) bridge.disposeLayer(layer.id); };

export async function installPixels({ layer, columns, rows, lay }: KeptPixels, bridge: LayerResourceBridge, signal: AbortSignal, onProgress?: (share: number) => void): Promise<boolean> {
  return await bridge.installLayerPixelsCheckedAsync?.(layer, columns, rows, lay(), { signal, stripRows: 256, onProgress }).catch(() => false) ?? false;
}

/** All of them or none. */
function installAgain(kept: readonly KeptPixels[], bridge: LayerResourceBridge): void {
  kept.forEach(({ layer, columns, rows, lay }, index) => {
    if (bridge.installLayerPixelsChecked?.(layer, columns, rows, lay())) return;
    dropPixels(kept.slice(0, index), bridge);
    throw new Error('A layer was not put back.');
  });
}

const bytesOf = (kept: readonly KeptPixels[]): number => kept.reduce((sum, { bytes }) => sum + bytes, 0);

/** Why the memory has no room for `after` and what Undo needs of it; null when it has. */
export function noRoomFor(before: Document, after: Document, kept: readonly KeptPixels[]): string | null {
  const { history } = useEditorStore.getState();
  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: before, predictedAfterRetainedBytes: estimateDocumentRetainedBytes(after), historyBytes: history.estimatedMemoryBytes, additionalCommandHistoryBytes: bytesOf(kept), history,
  });
  return admission.admitted ? null : admission.refusal.message;
}

/** Publishes `after` as one step of History. False when the document has changed since `before`. */
export function commitWithPixels(title: string, before: Document, after: Document, kept: readonly KeptPixels[],
  options: Parameters<ReturnType<typeof useEditorStore.getState>['commitCompletedDocumentResourceCommand']>[7]): boolean {
  const live = (): LayerResourceBridge => {
    const { resourceBridge } = useEditorStore.getState();
    if (!resourceBridge) throw new Error('The photo is not ready to be changed.');
    return resourceBridge;
  };
  return Boolean(useEditorStore.getState().commitCompletedDocumentResourceCommand(title, before, after, () => installAgain(kept, live()), () => dropPixels(kept, live()), [], bytesOf(kept), options));
}
