import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerCommandName } from '@/ui/dialogs/layerCommandRun';
import { LAYER_TRANSFORM_COPY } from '@/ui/layout/menuBarCopy';
import type { usePanelNavigation } from '@/ui/layout/usePanelNavigation';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

/** One row, two ways in: a person gets the window, a program that gave every value gets it done. */
export function layerValueCommand(name: LayerCommandName, open: () => void): (parameters?: unknown) => unknown {
  return (parameters) => {
    if (!isEditorCommandParameters(parameters)) { open(); return undefined; }
    const { document } = useEditorStore.getState();
    return import('@/ui/dialogs/layerCommandRun').then(({ runLayerCommand }) => runLayerCommand(name, document, parameters));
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
  const openPosition = () => {
    const current = useEditorStore.getState().document;
    const chosen = findLayerById(current?.layers, current?.activeLayerId);
    goToPanel(
      'properties',
      current && chosen ? { kind: 'disclosure', id: 'position', documentId: current.id, layerId: chosen.id } : undefined,
    );
  };
  const placeTurnDisabledReason = !hasDocument
    ? noDocumentReason
    : !activeLayer || activeLayer.type !== 'raster'
      ? LAYER_TRANSFORM_COPY.needsLayer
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
      onSelect: layerValueCommand('setOpacity', () => goToPanel('layers')),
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
      onSelect: layerValueCommand('setBlendMode', () => goToPanel('layers')),
    },
    {
      commandId: 'editor.layer.place-layer',
      label: 'Place Layer',
      opensDialog: true,
      managesFocusOnClose: true,
      sideEffect: 'reversible-edit',
      disabled: !canAlignLayer,
      disabledReason: placeTurnDisabledReason,
      onSelect: layerValueCommand('placeLayer', openPosition),
    },
    {
      commandId: 'editor.layer.turn-layer',
      label: 'Turn Layer',
      opensDialog: true,
      managesFocusOnClose: true,
      sideEffect: 'reversible-edit',
      disabled: !canAlignLayer,
      disabledReason: placeTurnDisabledReason,
      onSelect: layerValueCommand('turnLayer', openPosition),
    },
  ];
}
