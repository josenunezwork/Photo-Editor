import { type EditorCommandParameters, isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import { savedSelectionToSelection } from '@/model/SavedSelection';
import { combineSelections, type SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { LOAD_MESSAGES, SAVE_MESSAGES, SAVED_SELECTION_LOAD_FAILURE, SAVED_SELECTION_SAVE_FAILURE } from '@/ui/dialogs/savedSelectionDialogCopy';

const SELECT_FIRST = 'Run editor.select.subject or editor.select.color-range first.';

function refused(code: string, reason: string) {
  return { code, reason, status: 'no-op' } as const;
}

/** A person gets the panel; a caller that gave the values gets the change itself. Without `kind` the values name it. */
export function selectionRefinementCommand(actions: CanvasActions | null, open: () => void, kind?: RefinementKind) {
  return (parameters?: unknown): unknown => {
    if (!isEditorCommandParameters(parameters)) return open();
    return actions?.openSelectionRefinement(kind ?? parameters.adjustment as RefinementKind, parameters.radius as number)
      ?? refused('run-canvas-unavailable', 'The photo is not on screen yet. Run the command again in a moment.');
  };
}

function runSaved(command: 'save' | 'load', parameters: EditorCommandParameters) {
  const slot = parameters.slot as number, mode = parameters.mode as SelectionCombineMode;
  const state = useEditorStore.getState(), before = state.document;
  if (!before) return refused('run-document-missing', 'Open a photo first.');
  const stored = state.savedSelectionsForDocument(), entry = stored[slot - 1];
  if (!entry && (command === 'load' || slot > stored.length + 1)) {
    return refused('run-empty-result', `Saved selection ${slot.toString()} does not exist; ${stored.length.toString()} saved so far. `
      + (command === 'save' ? `Run editor.select.save-selection with slot ${(stored.length + 1).toString()} and mode replace.`
        : stored.length > 0 ? `Use a slot no higher than ${stored.length.toString()}.` : 'Run editor.select.save-selection first.'));
  }
  if (!entry && mode !== 'replace') {
    return refused('run-empty-result', `Saved selection ${slot.toString()} is still empty, so there is nothing to join. Use mode replace.`);
  }
  if (!before.selection?.bounds && (command === 'save' || mode === 'subtract' || mode === 'intersect')) {
    return refused('run-empty-result', `Nothing is selected. ${SELECT_FIRST}`);
  }
  // The window shows an empty result; a program would go on as if something were selected.
  if (entry && (mode === 'subtract' || mode === 'intersect')) {
    const saved = savedSelectionToSelection(entry, before.width, before.height);
    const [base, other] = command === 'save' ? [saved, before.selection] : [before.selection, saved];
    if (base && other && !combineSelections(base, other, mode, before.width, before.height)?.bounds) {
      return refused('run-empty-result', mode === 'intersect'
        ? 'The two selections do not overlap, so nothing would be left. Use mode add or replace.'
        : 'Subtracting would leave nothing selected. Use mode add or replace.');
    }
  }
  if (command === 'save') {
    // The store finds the entry to replace by its name, and takes the first of two that share one.
    if (entry && stored.findIndex((candidate) => candidate.name === entry.name) !== slot - 1) {
      return refused('run-no-op', `Another saved selection has the same name. Run editor.select.save-selection with slot ${(stored.length + 1).toString()}.`);
    }
    const result = state.saveActiveSelection(entry?.name, undefined, mode);
    if (result !== 'saved') return refused('run-no-op', SAVE_MESSAGES[result] ?? SAVED_SELECTION_SAVE_FAILURE);
  } else {
    const result = state.loadSavedSelection(entry!.id, { mode });
    if (result !== 'loaded') return refused('run-no-op', LOAD_MESSAGES[result] ?? SAVED_SELECTION_LOAD_FAILURE);
  }
  return {
    documentRevisionAfter: useEditorStore.getState().document?.revision ?? before.revision,
    documentRevisionBefore: before.revision,
    sideEffect: 'document',
    status: 'applied',
  } as const;
}

/** Save Selection and Load Selection: the window, or with values the store command its button calls. */
export function savedSelectionCommand(command: 'save' | 'load') {
  return (parameters?: unknown): unknown => (isEditorCommandParameters(parameters)
    ? runSaved(command, parameters) : useEditorStore.getState().openSavedSelectionDialog(command));
}
