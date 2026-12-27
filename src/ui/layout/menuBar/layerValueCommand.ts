import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { findLayerById, type Layer } from '@/model/Layer';
import { revealEditorDockFromAsk } from '@/lib/shell/agentWorkspaceLayout';
import { dispatchAutomationPanelCommand } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import type { PanelDockFocusTarget } from '@/state/slices/workspaceSlice';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { LayerCommandName } from '@/ui/dialogs/layerCommandRun';
import type { usePanelNavigation } from '@/ui/layout/usePanelNavigation';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

/** One row, two ways in: a person gets the window, a program that gave every value gets it done. */
export function layerValueCommand(
  name: LayerCommandName,
  open: () => void,
  actions?: Pick<CanvasActions, 'hasInlineTextDraft'> | null,
): (parameters?: unknown) => unknown {
  return (parameters) => {
    if (!isEditorCommandParameters(parameters)) { open(); return undefined; }
    const { document } = useEditorStore.getState();
    return import('@/ui/dialogs/layerCommandRun').then(({ runLayerCommand }) => runLayerCommand(name, document, parameters, actions));
  };
}

/** Palette-only commands for the Layers panel's opacity and blend mode and the Transform fields' place and angle. */
export function layerPropertyValueRows(context: {
  activeLayer: Layer | null;
  canAlignLayer: boolean;
  goToPanel: ReturnType<typeof usePanelNavigation>;
  hasActiveLayer: boolean;
  hasDocument: boolean;
  heldByGroup: boolean;
  noDocumentReason: string;
}): DropdownItem[] {
  const { activeLayer, canAlignLayer, goToPanel, hasActiveLayer, hasDocument, heldByGroup, noDocumentReason } = context;
  const openTarget = (
    panel: 'layers' | 'properties',
    makeTarget: (ids: { documentId: string; layerId: string }) => PanelDockFocusTarget,
  ) => () => {
    const current = useEditorStore.getState().document;
    const chosen = findLayerById(current?.layers, current?.activeLayerId);
    goToPanel(panel, current && chosen ? makeTarget({ documentId: current.id, layerId: chosen.id }) : undefined);
  };
  const placeTurnDisabledReason = !hasDocument
    ? noDocumentReason
    : !activeLayer || activeLayer.type !== 'raster'
      ? 'Choose a pixel, text or shape layer first.'
      : activeLayer.locked
        ? 'This layer is locked. Unlock it with Unlock Layer first.'
        : heldByGroup
          ? 'This layer is in a locked group. Select the locked group and run Unlock Layer first.'
          : undefined;
  return [
    {
      commandId: 'editor.layer.set-opacity',
      label: 'Set Layer Opacity',
      opensDialog: true,
      managesFocusOnClose: true,
      sideEffect: 'reversible-edit',
      disabled: !hasActiveLayer,
      disabledReason: !hasDocument ? noDocumentReason : 'Select a layer first',
      onSelect: layerValueCommand('setOpacity', openTarget('layers', (ids) => ({ ...ids, kind: 'layer-control', control: 'opacity' }))),
    },
    {
      commandId: 'editor.layer.set-blend-mode',
      label: 'Set Layer Blend Mode',
      opensDialog: true,
      managesFocusOnClose: true,
      sideEffect: 'reversible-edit',
      disabled: !activeLayer || activeLayer.type === 'adjustment',
      disabledReason: !hasDocument
        ? noDocumentReason
        : !activeLayer
          ? 'Select a layer first'
          : 'An adjustment layer has no blend mode. Choose a pixel layer or a group.',
      onSelect: layerValueCommand('setBlendMode', openTarget('layers', (ids) => ({ ...ids, kind: 'layer-control', control: 'blend-mode' }))),
    },
    {
      commandId: 'editor.layer.place-layer',
      label: 'Place Layer',
      opensDialog: true,
      managesFocusOnClose: true,
      sideEffect: 'reversible-edit',
      disabled: !canAlignLayer,
      disabledReason: placeTurnDisabledReason,
      onSelect: layerValueCommand('placeLayer', openTarget('properties', (ids) => ({ ...ids, kind: 'disclosure', id: 'position', field: 'x' }))),
    },
    {
      commandId: 'editor.layer.turn-layer',
      label: 'Turn Layer',
      opensDialog: true,
      managesFocusOnClose: true,
      sideEffect: 'reversible-edit',
      disabled: !canAlignLayer,
      disabledReason: placeTurnDisabledReason,
      onSelect: layerValueCommand('turnLayer', openTarget('properties', (ids) => ({ ...ids, kind: 'disclosure', id: 'position', field: 'angle' }))),
    },
  ];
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
