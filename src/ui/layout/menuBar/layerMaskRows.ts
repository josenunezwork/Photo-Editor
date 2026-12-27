import { layerMaskCreateOptions, layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { useMaskViewStore } from '@/lib/layer/maskViewStore';
import type { SelectionAdjustKind } from '@/lib/selection/selectionAdjust';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { putBehindRefusal, requestPutBehind } from '@/lib/shell/putBehindRequest';
import { putOnSurfaceRefusal, requestPutOnSurface } from '@/lib/shell/putOnSurfaceRequest';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import type { Document } from '@/model/Document';
import type { MaskFill } from '@/model/EditorValueTypes';
import type { Layer } from '@/model/Layer';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { addMaskWhereItShows } from '@/ui/canvas/addMaskWhereItShows';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { runMaskCommand } from '@/ui/dialogs/maskCommandStore';
import { MENU_BAR_SELECTION_COPY } from '@/ui/layout/menuBarSelectionCopy';
import { selectionRefinementCommand } from '@/ui/layout/menuBar/selectionValueCommands';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

export interface LayerMaskRowsContext extends Pick<EditorState,
  'maskClipboard' | 'selectFromActiveLayerMask' | 'toggleLayerMaskEnabled'
> {
  actions: CanvasActions | null;
  activeLayer: Layer | null;
  canApplyMask: boolean;
  document: Document | null;
  hasDocument: boolean;
  hasSelection: boolean;
  openApplyLayerMaskDialog: () => void;
  openDeleteLayerMaskDialog: () => void;
  openSelectionAdjustDialog: (kind: SelectionAdjustKind) => void;
}

/**
 * Layer > Masks: `maskRows` show in the menu, `hiddenMaskRows` stay registered for the palette and automation.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
export function layerMaskRows(context: LayerMaskRowsContext): { maskRows: DropdownItem[]; hiddenMaskRows: DropdownItem[]; putBehindItem: DropdownItem; putOnSurfaceItem: DropdownItem } {
  const {
    actions, activeLayer, canApplyMask, document, hasDocument, hasSelection, maskClipboard,
    openApplyLayerMaskDialog, openDeleteLayerMaskDialog, openSelectionAdjustDialog, selectFromActiveLayerMask,
    toggleLayerMaskEnabled,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;

  // The Layers panel already derives these rows' availability AND their
  // reason from `layerMaskCreateOptions`; the menu derived only the
  // availability and left the reason to the generic dispatcher, which ordered
  // its branches differently. Reading the same function keeps one answer: a
  // layer that already has a mask says so, rather than asking for a selection
  // that would not help. The menu keeps its own Title Case labels — the panel
  // names a button, this names a menu command.
  const maskCreateOptions = layerMaskCreateOptions(activeLayer, hasSelection, document);
  // A lock on the layer or on a group it sits in refuses every mask edit;
  // view and read rows (Show Mask, Mask to Selection, Copy Mask) stay open.
  const maskLockedReason = layerMaskEditLockedReason(document, activeLayer);
  const maskEditReason = !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : !activeLayer.hasMask ? MASK_COMMAND_COPY.noMask : maskLockedReason;
  const maskEditDisabled = !activeLayer?.hasMask || maskLockedReason !== undefined;
  const maskItem = (label: string, fillMode: MaskFill): DropdownItem => {
    const option = maskCreateOptions.find((candidate) => candidate.fill === fillMode);

    return {
      label,
      disabled: option?.disabled ?? true,
      ...(!hasDocument
        ? { disabledReason: noDocumentReason }
        : option?.disabledReason ? { disabledReason: option.disabledReason } : {}),
      commandId: fillMode === 'white' ? 'editor.layer.add-white-layer-mask' : fillMode === 'black' ? 'editor.layer.add-black-layer-mask' : fillMode === 'selection' ? 'editor.layer.add-mask-from-selection' : 'editor.layer.add-mask-hide-selection',
      // Declared, not inferred: "Hide All" and "Hide Selection" start with a
      // camera verb, and the title rule would file an undoable document
      // change under 'view'.
      sideEffect: 'reversible-edit',
      onSelect: () => addMaskWhereItShows(fillMode, actions),
    };
  };

  // Layer ▸ Masks follows the layer's mask as the Layers right-click does: with none, the rows that can start one;
  // with one, the rows that work on it. The rest stay registered through the menu's palette-only list.
  const maskCreateRows: DropdownItem[] = [
    maskItem('Add Mask', 'white'),
    maskItem('Hide All', 'black'),
    maskItem('Reveal Selection', 'selection'),
    maskItem('Hide Selection', 'selection-inverted'),
  ];
  const pasteMaskItem: DropdownItem = { commandId: 'editor.layer.mask-paste', label: MASK_COMMAND_COPY.paste, sideEffect: 'reversible-edit', disabled: !activeLayer || maskLockedReason !== undefined || !maskClipboard,
    disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : activeLayer.locked ? MASK_COMMAND_COPY.locked : maskLockedReason ?? MASK_COMMAND_COPY.noClipboard,
    onSelect: () => activeLayer && useEditorStore.getState().pasteLayerMask(activeLayer.id) };
  const featherSelectionItem: DropdownItem = { commandId: 'editor.layer.mask-refine-selection', label: MASK_COMMAND_COPY.refineCommand, sideEffect: 'reversible-edit', opensDialog: true, managesFocusOnClose: true,
    disabled: !hasSelection, disabledReason: !hasDocument ? noDocumentReason : MENU_BAR_SELECTION_COPY.makeSelectionFirst, onSelect: selectionRefinementCommand(actions, () => openSelectionAdjustDialog('feather')) };
  const maskStateRows: DropdownItem[] = [
    {
      commandId: 'editor.layer.toggle-layer-mask',
      label: activeLayer?.maskEnabled === false ? 'Enable Layer Mask' : 'Disable Layer Mask',
      sideEffect: 'reversible-edit',
      disabledReason: maskEditReason,
      disabled: maskEditDisabled,
      onSelect: () => activeLayer && toggleLayerMaskEnabled(activeLayer.id),
    },
    { commandId: 'editor.layer.toggle-mask-link', label: activeLayer?.maskLinked === false ? 'Link Mask' : 'Unlink Mask', sideEffect: 'reversible-edit', disabledReason: maskEditReason, disabled: maskEditDisabled, onSelect: () => activeLayer && useEditorStore.getState().toggleLayerMaskLinked(activeLayer.id) },
    { commandId: 'editor.layer.invert-mask', label: 'Invert Mask', sideEffect: 'reversible-edit', disabledReason: maskEditReason, disabled: maskEditDisabled, onSelect: () => activeLayer && useEditorStore.getState().setLayerMaskProperties(activeLayer.id, { inverted: !activeLayer.maskProperties?.inverted }) },
  ];
  const maskSelectionRows: DropdownItem[] = [
    {
      label: MASK_COMMAND_COPY.selection,
      commandId: 'editor.layer.mask-to-selection',
      sideEffect: 'reversible-edit',
      disabled: !activeLayer?.hasMask,
      // 'Mask to Selection' matches neither of the mask branches in
      // paletteDisabledReason (it is the one row in this submenu whose
      // title says "Mask" without "Layer Mask"), so it fell through to
      // the Layer-menu generic while the three rows below it said the
      // true thing. Same predicate, same sentence.
      disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? 'Select a layer first' : 'Add a layer mask first',
      // An all-black mask used to REPLACE the current selection with
      // nothing — no HUD, a History entry, and not a word said. The
      // store now refuses before committing; this reports the refusal,
      // exactly as Alpha to Selection has always done.
      onSelect: async () => {
        const result = await selectFromActiveLayerMask();

        if (result === 'empty') {
          actions?.showToast(MENU_BAR_SELECTION_COPY.maskEmpty, 'info');
        } else if (result !== 'applied' && result !== 'superseded') {
          actions?.showToast(pixelFailureReason(MENU_BAR_SELECTION_COPY.maskUnavailable, 'other'), 'error');
        }
      },
    },
    ...(['add', 'subtract', 'intersect'] as const).map(mode => ({
      commandId: 'editor.layer.mask-selection-' + mode,
      label: MASK_COMMAND_COPY[mode], sideEffect: 'reversible-edit' as const,
      // Subtract and intersect act on the current selection: without one they do nothing or act as Replace.
      disabled: !activeLayer?.hasMask || (mode !== 'add' && !hasSelection),
      disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : !activeLayer.hasMask ? MASK_COMMAND_COPY.noMask : MASK_COMMAND_COPY.noSelection,
      onSelect: async () => {
        const result = await selectFromActiveLayerMask(mode);

        if (result === 'empty') {
          actions?.showToast(MENU_BAR_SELECTION_COPY.maskEmpty, 'info');
        } else if (result !== 'applied' && result !== 'superseded') {
          actions?.showToast(pixelFailureReason(MENU_BAR_SELECTION_COPY.maskUnavailable, 'other'), 'error');
        }
      },
    })),
  ];
  const copyMaskItem: DropdownItem = { commandId: 'editor.layer.mask-copy', label: MASK_COMMAND_COPY.copy, sideEffect: 'read', disabled: !activeLayer?.hasMask,
    disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : MASK_COMMAND_COPY.noMask,
    onSelect: () => activeLayer && useEditorStore.getState().copyLayerMaskToClipboard(activeLayer.id) };
  const copyMaskToLayerItem: DropdownItem = { commandId: 'editor.layer.mask-copy-to-layer', label: MASK_COMMAND_COPY.copyTo, sideEffect: 'reversible-edit', opensDialog: true, managesFocusOnClose: true,
    disabled: !activeLayer?.hasMask || !document?.layers.some(layer => layer.id !== activeLayer.id && !layerMaskEditLockedReason(document, layer)),
    disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : !activeLayer.hasMask ? MASK_COMMAND_COPY.noMask : MASK_COMMAND_COPY.noDestination,
    onSelect: (parameters?: unknown) => activeLayer && runMaskCommand('copyTo', activeLayer.id, parameters) };
  const maskEdgeRows: DropdownItem[] = [
    ...(['feather', 'density'] as const).map(kind => ({ commandId: 'editor.layer.mask-' + kind,
      label: MASK_COMMAND_COPY[kind], sideEffect: 'reversible-edit' as const, opensDialog: true, managesFocusOnClose: true,
      disabled: maskEditDisabled, disabledReason: maskEditReason,
      onSelect: (parameters?: unknown) => activeLayer && runMaskCommand(kind, activeLayer.id, parameters) })),
  ];
  const maskViewRows: DropdownItem[] = [
    { commandId: 'editor.layer.show-mask-alone', label: 'Show Mask Alone', sideEffect: 'view', disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : MASK_COMMAND_COPY.noMask, disabled: !activeLayer?.hasMask, onSelect: () => document && activeLayer && useMaskViewStore.getState().toggle(document.id, activeLayer.id, 'alone') },
    { commandId: 'editor.layer.show-mask-overlay', label: 'Show Mask Overlay', sideEffect: 'view', disabledReason: !hasDocument ? noDocumentReason : !activeLayer ? MASK_COMMAND_COPY.noLayer : MASK_COMMAND_COPY.noMask, shortcut: SHORTCUTS.peekBeforeEffects, disabled: !activeLayer?.hasMask, onSelect: () => document && activeLayer && useMaskViewStore.getState().toggle(document.id, activeLayer.id, 'overlay') },
  ];
  const maskFinishRows: DropdownItem[] = [
    { label: 'Apply Layer Mask', sideEffect: 'destructive', managesFocusOnClose: true, disabled: !canApplyMask || maskLockedReason !== undefined,
      ...(activeLayer?.hasMask && maskLockedReason ? { disabledReason: maskLockedReason } : {}), onSelect: openApplyLayerMaskDialog },
    { label: 'Delete Layer Mask', sideEffect: 'destructive', tone: 'danger', managesFocusOnClose: true, disabled: maskEditDisabled,
      ...(activeLayer?.hasMask && maskLockedReason ? { disabledReason: maskLockedReason } : {}), onSelect: openDeleteLayerMaskDialog },
  ];
  const rule: DropdownItem = { label: '-' };
  const behindRefusal = putBehindRefusal(document, activeLayer);
  const putBehindItem: DropdownItem = { commandId: 'editor.layer.put-behind', label: 'Put Behind…', sideEffect: 'reversible-edit', managesFocusOnClose: true,
    disabled: behindRefusal !== undefined, disabledReason: hasDocument ? behindRefusal : noDocumentReason,
    onSelect: () => document && activeLayer && requestPutBehind({ documentId: document.id, layerId: activeLayer.id }) };
  const surfaceRefusal = putOnSurfaceRefusal(document, activeLayer);
  const putOnSurfaceItem: DropdownItem = { commandId: 'editor.layer.put-on-surface', label: 'Put on a Surface…', sideEffect: 'reversible-edit', managesFocusOnClose: true,
    disabled: surfaceRefusal !== undefined, disabledReason: hasDocument ? surfaceRefusal : noDocumentReason,
    onSelect: () => document && activeLayer && requestPutOnSurface({ documentId: document.id, layerId: activeLayer.id }) };
  const layerHasMask = activeLayer?.hasMask === true;
  const maskRows: DropdownItem[] = layerHasMask
    ? [
        ...maskStateRows, rule, ...maskSelectionRows, rule, copyMaskItem, pasteMaskItem, copyMaskToLayerItem, rule,
        ...maskEdgeRows, featherSelectionItem, ...maskViewRows, rule, ...maskFinishRows,
      ]
    : [...maskCreateRows, rule, pasteMaskItem, featherSelectionItem];
  const hiddenMaskRows: DropdownItem[] = layerHasMask
    ? maskCreateRows
    : [...maskStateRows, ...maskSelectionRows, copyMaskItem, copyMaskToLayerItem, ...maskEdgeRows, ...maskViewRows, ...maskFinishRows];

  return { maskRows, hiddenMaskRows, putBehindItem, putOnSurfaceItem };
}
