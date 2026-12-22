import { useEditorStore } from '@/state/editorStore';

/** After a style is added from the Layers menu, open the Layer styles section of the panel that edits it. */
export function revealLayerStyles(layerId: string): void {
  const state = useEditorStore.getState();
  if (!state.document || state.document.activeLayerId !== layerId) return;
  if (state.experienceMode === 'essentials') state.focusPanel('properties');
  else if (state.collapsedPanels.properties) state.togglePanel('properties');
  state.requestPanelDockFocus('properties', { kind: 'disclosure', id: 'layer-effects', documentId: state.document.id, layerId });
}
