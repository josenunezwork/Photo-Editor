import { commandWithValues } from '@/ui/layout/menuBar/commandWithValues';
import { layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { create } from 'zustand';
import { useEditorStore } from '@/state/editorStore';
import { flattenAllLayersTopDown, type Document } from '@/model/Document';

export type MaskCommandKind = 'feather' | 'density' | 'copyTo';
export interface MaskCommandRequest { kind: MaskCommandKind; layerId: string; document: Document }
export const useMaskCommandStore = create<{ request: MaskCommandRequest | null }>(() => ({ request: null }));
export function openMaskCommand(kind: MaskCommandKind, layerId: string): void {
  const document = useEditorStore.getState().document;
  if (document?.layers.some(layer => layer.id === layerId && layer.hasMask)) {
    useMaskCommandStore.setState({ request: { kind, layerId, document } });
  }
}
export function closeMaskCommand(): void { useMaskCommandStore.setState({ request: null }); }

/**
 * Layers that can receive a copy of `sourceId`'s mask, ordered top-down like
 * the Layers panel: every other layer that neither it nor a group it sits in locks.
 */
export function maskCopyDestinations(document: Document, sourceId: string): Document['layers'] {
  return flattenAllLayersTopDown(document).filter(candidate => candidate.id !== sourceId && !layerMaskEditLockedReason(document, candidate));
}

/** A parsed scalar request uses the same store command as the dialog's Keep. */
export function runMaskCommand(kind: MaskCommandKind, layerId: string, parameters?: unknown): unknown {
  return commandWithValues(() => { openMaskCommand(kind, layerId); }, (values) => {
    const state = useEditorStore.getState();
    const before = state.document;
    const layer = before?.layers.find(layer => layer.id === layerId);
    if (!before || !layer?.hasMask) {
      return { status: 'no-op', code: 'command-disabled', reason: 'Select a layer with a mask first.' } as const;
    }
    if (kind === 'copyTo') {
      // 1 is the top row in the Layers panel with every group open, matching `getStatus().layers` and `choose-layer`.
      const rows = flattenAllLayersTopDown(before);
      const index = values.destinationIndex as number;
      const target = rows[index - 1];
      if (!target) {
        return {
          status: 'no-op',
          code: 'run-no-op',
          reason: `There is no layer ${index.toString()}: this photo has ${rows.length.toString()}, and 1 is the top one.`,
        } as const;
      }
      if (target.id === layerId) {
        return { status: 'no-op', code: 'run-no-op', reason: 'Choose a different destination layer from the source mask layer.' } as const;
      }
      const lockedReason = layerMaskEditLockedReason(before, target);
      if (lockedReason) {
        return { status: 'no-op', code: 'run-no-op', reason: lockedReason } as const;
      }
      state.copyLayerMask(layerId, target.id);
    } else state.setLayerMaskProperties(layerId, kind === 'density' ? { density: (values.density as number) / 100 } : { feather: values.feather as number });
    const after = useEditorStore.getState().document;
    return after && after !== before ? { status: 'applied', sideEffect: 'document', documentRevisionBefore: before.revision, documentRevisionAfter: after.revision }
      : { status: 'no-op', code: 'run-result-unverified', reason: 'Could not update the layer mask.' };
  })(parameters);
}
