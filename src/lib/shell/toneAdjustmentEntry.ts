import { agentWorkspaceLeavesDockShown, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createAdjustmentNode } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

export function openToneAdjustment(select: () => unknown): void {
  const before = useEditorStore.getState().selectedEffectId;
  select();
  const { document, selectedEffectId } = useEditorStore.getState();
  if (!selectedEffectId || selectedEffectId === before) return;
  revealSelectedEffect(document, selectedEffectId);
}

/**
 * The active layer's top effect when it is a `type` node nobody has touched since it was added:
 * enabled, full strength, every parameter still at its default. Such a node changes nothing, so a
 * second Levels, Curves or Hue-Saturation shortcut has nothing to add on top of it.
 */
export function untouchedTopEffectId(document: Document | null, type: AdjustmentOpType): string | null {
  const layer = activeLayerOf(document);
  const top = layer?.effects.at(-1);
  if (!top || top.type !== type || !top.enabled || top.disabledReason || (top.opacity ?? 1) !== 1) return null;
  const defaults = createAdjustmentNode(type).params;
  const keys = Object.keys(defaults);
  if (keys.length !== Object.keys(top.params).length) return null;
  return keys.every((key) => JSON.stringify(top.params[key]) === JSON.stringify(defaults[key])) ? top.id : null;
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
  state.requestPanelDockFocus('properties', { documentId: document.id, layerId: layer.id, nodeId: selectedEffectId });
}
