import { agentWorkspaceLeavesDockShown, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { untouchedTopEffectId } from '@/lib/effect/untouchedEffect';
import { useEditorStore } from '@/state/editorStore';

export { untouchedTopEffectId };

export function openToneAdjustment(select: () => unknown): void {
  const before = useEditorStore.getState().selectedEffectId;
  select();
  const { document, selectedEffectId } = useEditorStore.getState();
  if (!selectedEffectId || selectedEffectId === before) return;
  revealSelectedEffect(document, selectedEffectId);
}

/**
 * The Levels / Curves / Hue-Saturation shortcut. Photoshop opens the adjustment each time it is
 * pressed and discards it on Cancel; here the adjustment is a live effect node with its own
 * History step, so pressing the shortcut again after looking — or after Escape, which leaves the
 * node in place — used to stack another identical no-op node and another History step each time,
 * and every one of them is a full-resolution compositor pass. When the layer's top effect is an
 * untouched node of the same kind, the shortcut reopens that node instead of adding one.
 */
export function openToneAdjustmentOfType(type: AdjustmentOpType, add: () => unknown, reveal = true): void {
  const state = useEditorStore.getState();
  const reusable = untouchedTopEffectId(state.document, type);
  if (!reusable) {
    if (reveal) openToneAdjustment(add);
    else add();
    return;
  }
  state.selectEffect(reusable);
  if (reveal) revealSelectedEffect(state.document, reusable);
}

function revealSelectedEffect(document: Document | null, selectedEffectId: string): void {
  const state = useEditorStore.getState();
  const layer = activeLayerOf(document);
  if (!document || !layer || !layer.effects.some(node => node.id === selectedEffectId)) return;

  if (state.zenMode) state.setZenMode(false);
  if (!state.showPanels) state.togglePanels();
  const ask = useAgentWorkspaceStore.getState();
  if (!agentWorkspaceLeavesDockShown(ask)) ask.showEditorPanels();
  if (state.experienceMode === 'essentials') {
    state.focusPanel('properties');
  } else if (state.collapsedPanels.properties) {
    state.togglePanel('properties');
  }
  state.requestPanelDockFocus('properties', { kind: 'effect', documentId: document.id, layerId: layer.id, nodeId: selectedEffectId });
}
