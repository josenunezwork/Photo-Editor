import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { revealEditorDockFromAsk } from '@/lib/shell/agentWorkspaceLayout';
import { dispatchAutomationPanelCommand } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import type { LayerCommandName } from '@/ui/dialogs/layerCommandRun';

/** One row, two ways in: a person gets the window, a program that gave every value gets it done. */
export function layerValueCommand(name: LayerCommandName, open: () => void): (parameters?: unknown) => unknown {
  return (parameters) => {
    if (!isEditorCommandParameters(parameters)) { open(); return undefined; }
    const { document } = useEditorStore.getState();
    return import('@/ui/dialogs/layerCommandRun').then(({ runLayerCommand }) => runLayerCommand(name, document, parameters));
  };
}

/** Chooses one layer or a top-down range for a program; a person who runs it from Search Commands lands in the Layers panel. */
export function chooseLayerValueCommand(kind: 'chooseLayer' | 'chooseLayers'): (parameters?: unknown) => unknown {
  return (parameters) => {
    const state = useEditorStore.getState();
    if (!isEditorCommandParameters(parameters)) {
      if (!state.showPanels) state.togglePanels();
      if (state.hiddenPanels.includes('layers')) state.showPanel('layers');
      revealEditorDockFromAsk(state);
      if (state.experienceMode === 'pro') dispatchAutomationPanelCommand('hide');
      state.focusPanel('layers');
      state.requestPanelDockFocus('layers');
      return undefined;
    }
    const { document } = state;
    return import('@/ui/dialogs/chooseLayerCommand').then(({ runChooseLayerCommand }) => runChooseLayerCommand(kind, document, parameters));
  };
}
