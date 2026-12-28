import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import { samSelectionEntryCopy } from '@/lib/selection/samSelectionEntryCopy';
import type { SelectionAdjustKind } from '@/lib/selection/selectionAdjust';
import { SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { SELECTION_REFINEMENT_COPY } from '@/ui/canvas/selectionRefinementCopy';
import { openTransformSelection } from '@/ui/canvas/transformSelectionState';
import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { lookCommand } from '@/ui/layout/menuBar/lookCommand';
import { menuFamily } from '@/ui/layout/menuBar/menuFamilies';
import { savedSelectionCommand, selectionRefinementCommand } from '@/ui/layout/menuBar/selectionValueCommands';
import { selectRectangleCommand } from '@/ui/layout/menuBar/selectRectangleCommand';
import type { WorkspaceMenu } from '@/ui/layout/menuBar/workspaceMenu';
import { MENU_BAR_COPY } from '@/ui/layout/menuBarCopy';
import { MENU_BAR_SELECTION_COPY } from '@/ui/layout/menuBarSelectionCopy';

export interface SelectMenuContext extends Pick<EditorState,
  'invertSelection' | 'quickMaskActive' | 'selectAll' | 'selectLuminosity' | 'selectNone'
> {
  actions: CanvasActions | null;
  activeLayer: Layer | null;
  canReselect: boolean;
  colorRangeCommand: (parameters?: unknown) => unknown;
  document: Document | null;
  hasDocument: boolean;
  hasSavedSelection: boolean;
  hasSelection: boolean;
  openSelectionAdjustDialog: (kind: SelectionAdjustKind) => void;
}

/**
 * The Select menu's rows.
 * Called inside the menu bar's memo; pass the context as shorthand names only, so lint checks the memo's list.
 */
const pickWand = () => { useEditorStore.getState().setActiveTool('wand'); };

export function selectMenu(context: SelectMenuContext): WorkspaceMenu {
  const {
    actions, activeLayer, canReselect, colorRangeCommand, document, hasDocument, hasSavedSelection, hasSelection,
    invertSelection, openSelectionAdjustDialog, quickMaskActive, selectAll, selectLuminosity, selectNone,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;
  const selectionReason = hasDocument ? MENU_BAR_SELECTION_COPY.makeSelectionFirst : noDocumentReason;
  const noSavedSelectionReason = hasDocument ? MENU_BAR_SELECTION_COPY.noSavedSelection : noDocumentReason;

  return {
    label: 'Select',
    items: [
      { label: 'All', shortcut: SHORTCUTS.selectAll, disabled: !hasDocument, onSelect: selectAll },
      // Satisfied, not refused: a recipe that deselects with nothing selected still runs.
      { label: 'None', shortcut: SHORTCUTS.selectNone, disabled: !document?.selection, disabledReason: !hasDocument ? noDocumentReason : MENU_BAR_SELECTION_COPY.nothingSelected, alreadySatisfied: hasDocument, onSelect: selectNone },
      { label: 'Invert', shortcut: SHORTCUTS.selectInvert, disabled: !document?.selection, disabledReason: !hasDocument ? noDocumentReason : MASK_COMMAND_COPY.noSelection, onSelect: invertSelection },
      { label: 'Reselect', shortcut: SHORTCUTS.reselect, disabled: !canReselect, disabledReason: !hasDocument ? noDocumentReason : MENU_BAR_SELECTION_COPY.nothingToReselect, onSelect: () => useEditorStore.getState().reselect() },
      { label: '-' },
      {
        commandId: 'editor.select.subject',
        label: 'Subject',
        sideEffect: 'reversible-edit',
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: () => actions?.openLocalSegmentationSelection('subject'),
      },
      {
        commandId: 'editor.select.background',
        label: 'Background',
        sideEffect: 'reversible-edit',
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: () => actions?.openLocalSegmentationSelection('background'),
      },
      {
        commandId: 'editor.select.sky',
        label: 'Sky…',
        sideEffect: 'reversible-edit',
        opensDialog: true,
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: lookCommand('select-sky', actions, () => actions?.openLocalSegmentationSelection('sky-estimate')),
      },
      ...(__AGENTIC_PROVIDERS__ ? [{
        // The id predates SAM 3.1 and stays: recipes, shortcuts and pins store it (ADR 0098).
        commandId: 'editor.select.sam2',
        label: samSelectionEntryCopy.menu,
        sideEffect: 'reversible-edit' as const,
        opensDialog: true,
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: () => actions?.openSamSelection(),
      }] : []),
      { label: '-' },
      {
        label: 'Color Range…',
        // Declared rather than inferred: the id keys this command's
        // automation parameters schema, and slug('Color Range…') already
        // produces exactly this, so the pinned catalog row does not move.
        commandId: 'editor.select.color-range',
        opensDialog: true,
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: colorRangeCommand,
      },
      {
        label: 'Luminosity',
        disabled: activeLayer?.type !== 'raster',
        // Without this the Select menu's catch-all answers "Open or create a
        // document first" for a command whose blocker is the active layer's
        // type — a sentence that is false with a document already open. The
        // wording is Alpha to Selection's, the next row.
        disabledReason: !hasDocument
          ? noDocumentReason
          : 'Select a pixel layer first',
        // A fully dark or fully transparent layer yields no luma coverage;
        // the store refuses it rather than committing an empty selection.
        onSelect: async () => {
          const result = await selectLuminosity();

          if (result === 'empty') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.luminosityEmpty, 'info');
          } else if (result !== 'applied' && result !== 'superseded') {
            actions?.showToast(pixelFailureReason(MENU_BAR_SELECTION_COPY.luminosityUnavailable, 'other'), 'error');
          }
        },
      },
      {
        label: 'Alpha to Selection',
        commandId: 'editor.select.alpha-to-selection',
        disabled: activeLayer?.type !== 'raster',
        disabledReason: !hasDocument
          ? noDocumentReason
          : 'Select a pixel layer first',
        // The store reports why it could not build a selection; without this
        // an empty layer or a torn-down compositor would look like a menu
        // item that simply does nothing.
        onSelect: async () => {
          const result = await useEditorStore.getState().alphaToSelection();

          if (result === 'empty') {
            actions?.showToast(MENU_BAR_SELECTION_COPY.alphaEmpty, 'info');
          } else if (result !== 'applied' && result !== 'superseded') {
            actions?.showToast(pixelFailureReason(MENU_BAR_SELECTION_COPY.alphaUnavailable, 'other'), 'error');
          }
        },
      },
      { label: '-' },
      ...menuFamily('Refine Selection', [
        { label: SELECTION_REFINEMENT_COPY.edgeMenu, commandId: 'editor.select.refine-edge', sideEffect: 'reversible-edit',
          opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, disabledReason: selectionReason,
          onSelect: selectionRefinementCommand(actions, () => actions?.openSelectionRefinement('edge'), 'edge') },
        { label: 'Transform Selection', commandId: 'editor.select.transform-selection', sideEffect: 'reversible-edit',
          disabled: !hasSelection, disabledReason: !hasDocument ? noDocumentReason : MASK_COMMAND_COPY.noSelection, onSelect: openTransformSelection },
        {
          label: 'Modify',
          children: [
            { label: 'Feather…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, disabledReason: selectionReason, onSelect: selectionRefinementCommand(actions, () => openSelectionAdjustDialog('feather'), 'feather') },
            { label: 'Grow…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, disabledReason: selectionReason, onSelect: selectionRefinementCommand(actions, () => openSelectionAdjustDialog('grow'), 'grow') },
            { label: 'Shrink…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, disabledReason: selectionReason, onSelect: selectionRefinementCommand(actions, () => openSelectionAdjustDialog('shrink'), 'shrink') },
            { label: 'Border…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, disabledReason: selectionReason, onSelect: selectionRefinementCommand(actions, () => openSelectionAdjustDialog('border'), 'border') },
            { label: 'Smooth…', opensDialog: true, managesFocusOnClose: true, disabled: !hasSelection, disabledReason: selectionReason, onSelect: selectionRefinementCommand(actions, () => actions?.openSelectionRefinement('smooth'), 'smooth') },
          ],
        },
      ], !hasDocument ? noDocumentReason : MASK_COMMAND_COPY.noSelection),
      {
        label: 'Saved Selections',
        ...(hasSelection || hasSavedSelection ? {} : { disabled: true, disabledReason: !hasDocument ? noDocumentReason : 'Make a selection before saving it' }),
        children: [
          // 'reversible-edit' is DECLARED, not inferred: the title inference rule
          // matches /\bsave\b/ and would class these as 'external', which is
          // wrong — a stored selection never leaves the device. It lives beside
          // the document in memory and, once saved, inside the .gimpshop archive.
          // Declaring the honest class here is what keeps the confirmation ladder
          // meaningful instead of noisy.
          {
            label: 'Save Selection…',
            commandId: 'editor.select.save-selection',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasSelection,
            disabledReason: selectionReason,
            onSelect: savedSelectionCommand('save'),
          },
          {
            label: 'Load Selection…',
            commandId: 'editor.select.load-selection',
            sideEffect: 'reversible-edit',
            opensDialog: true,
            disabled: !hasSavedSelection,
            disabledReason: noSavedSelectionReason,
            onSelect: savedSelectionCommand('load'),
          },
          {
            label: MENU_BAR_COPY.manageSavedSelections,
            commandId: 'editor.select.manage-saved-selections',
            sideEffect: 'view',
            opensDialog: true,
            disabled: !hasSavedSelection,
            disabledReason: noSavedSelectionReason,
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('manage'),
          },
          // Deletion requires explicit review even though History can restore the stored record.
          {
            label: 'Delete Saved Selection…',
            commandId: 'editor.select.delete-saved-selection',
            sideEffect: 'destructive',
            tone: 'danger',
            opensDialog: true,
            disabled: !hasSavedSelection,
            disabledReason: noSavedSelectionReason,
            onSelect: () => useEditorStore.getState().openSavedSelectionDialog('delete'),
          },
        ],
      },
      {
        label: 'Toggle Quick Mask',
        // Declared rather than inferred: a toggle's pinned id must never
        // re-key when its label changes (slug inference happens to produce
        // exactly this string today).
        commandId: 'editor.select.toggle-quick-mask',
        shortcut: SHORTCUTS.quickMask,
        checked: quickMaskActive,
        // An independent on/off switch, not one option of a group: nothing
        // in this menu is mutually exclusive with it. Without this the item
        // would be announced as a radio option of a set that does not exist.
        standaloneToggle: true,
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: () => useEditorStore.getState().toggleQuickMask(),
      },
      { label: '-' },
      // It changes the photo, so it stands apart from the rows that only select.
      {
        commandId: 'editor.select.replace-background',
        label: BACKGROUND_REPLACEMENT_COPY.menu,
        sideEffect: 'reversible-edit',
        opensDialog: true,
        // It finds the photo's own layer, so any layer may be selected.
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: lookCommand('replace-background', actions, () => actions?.openBackgroundReplacement()),
      },
    ],
    paletteOnly: [
      {
        commandId: 'editor.select.rectangle',
        label: 'Select Rectangle',
        opensDialog: true,
        sideEffect: 'reversible-edit',
        disabled: !hasDocument,
        disabledReason: noDocumentReason,
        onSelect: selectRectangleCommand(),
      },
      // For programs, which point badly and count well. A person who runs one gets the tool that selects what they click.
      { commandId: 'editor.select.photo-map', label: 'Map of the Photo', requiresInput: true, sideEffect: 'view', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: lookCommand('photo-map', actions, pickWand) },
      { commandId: 'editor.select.parts', label: 'Select Parts by Number', requiresInput: true, sideEffect: 'reversible-edit', disabled: !hasDocument, disabledReason: noDocumentReason, onSelect: lookCommand('select-parts', actions, pickWand) },
    ],
  };
}
