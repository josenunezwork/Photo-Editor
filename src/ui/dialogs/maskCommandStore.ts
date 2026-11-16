import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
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

/** A parsed scalar request uses the same store command as the dialog's Keep. */
export function runMaskCommand(kind: MaskCommandKind, layerId: string, parameters?: unknown): unknown {
  if (!isEditorCommandParameters(parameters)) { openMaskCommand(kind, layerId); return; }
  const state = useEditorStore.getState();
  const before = state.document;
  const layer = before?.layers.find(layer => layer.id === layerId);
  if (!before || !layer?.hasMask) return { status: 'refused', code: 'command-disabled' };
  if (kind === 'copyTo') {
    const target = before.layers[(parameters.destinationIndex as number) - 1];
    if (!target || target.id === layerId || target.locked) return { status: 'refused', code: 'command-disabled' };
    state.copyLayerMask(layerId, target.id);
  } else state.setLayerMaskProperties(layerId, kind === 'density' ? { density: (parameters.density as number) / 100 } : { feather: parameters.feather as number });
  const after = useEditorStore.getState().document;
  return after && after !== before ? { status: 'applied', sideEffect: 'document', documentRevisionBefore: before.revision, documentRevisionAfter: after.revision }
    : { status: 'refused', code: 'run-result-unverified' };
}
