import { dispatchAutomationPanelCommand } from '@/lib/shell/panelDock';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

export function openToneAdjustment(select: () => unknown): void {
  const before = useEditorStore.getState().selectedEffectId;
  select();
  const state = useEditorStore.getState();
  const { document, selectedEffectId } = state;
  const layer = activeLayerOf(document);
  if (!document || !layer || !selectedEffectId || selectedEffectId === before
    || !layer.effects.some(node => node.id === selectedEffectId)) return;

  if (state.zenMode) state.setZenMode(false);
  if (!state.showPanels) state.togglePanels();
  if (state.experienceMode === 'essentials') {
    state.focusPanel('properties');
  } else {
    dispatchAutomationPanelCommand('hide');
    if (state.collapsedPanels.properties) state.togglePanel('properties');
  }
  state.requestPanelDockFocus('properties', { documentId: document.id, layerId: layer.id, nodeId: selectedEffectId });
}
