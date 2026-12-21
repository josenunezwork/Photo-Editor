import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { create } from 'zustand';
import { useEditorStore } from '@/state/editorStore';
import type { Document } from '@/model/Document';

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
 * Layers that can receive a copy of `sourceId`'s mask: every other layer that neither it
 * nor a group it sits in locks, the rule the Layers panel uses for mask edits.
 */
export function maskCopyDestinations(document: Document, sourceId: string): Document['layers'] {
  return document.layers.filter(candidate => candidate.id !== sourceId && !layerMaskEditLockedReason(document, candidate));
}

/** A parsed scalar request uses the same store command as the dialog's Keep. */
export function runMaskCommand(kind: MaskCommandKind, layerId: string, parameters?: unknown): unknown {
  if (!isEditorCommandParameters(parameters)) { openMaskCommand(kind, layerId); return; }
  const state = useEditorStore.getState();
  const before = state.document;
  const layer = before?.layers.find(layer => layer.id === layerId);
  if (!before || !layer?.hasMask) return { status: 'refused', code: 'command-disabled' };
  if (kind === 'copyTo') {
    const target = before.layers[(parameters.destinationIndex as number) - 1];
    if (!target || !maskCopyDestinations(before, layerId).includes(target)) return { status: 'refused', code: 'command-disabled' };
    state.copyLayerMask(layerId, target.id);
  } else state.setLayerMaskProperties(layerId, kind === 'density' ? { density: (parameters.density as number) / 100 } : { feather: parameters.feather as number });
  const after = useEditorStore.getState().document;
  return after && after !== before ? { status: 'applied', sideEffect: 'document', documentRevisionBefore: before.revision, documentRevisionAfter: after.revision }
    : { status: 'refused', code: 'run-result-unverified' };
}
