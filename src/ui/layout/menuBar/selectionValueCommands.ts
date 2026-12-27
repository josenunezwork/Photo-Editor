import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { RefinementKind } from '@/lib/selection/refinementMask';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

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

/** Save Selection and Load Selection: the window, or with values the store command its button calls. */
export function savedSelectionCommand(command: 'save' | 'load') {
  return (parameters?: unknown): unknown => (isEditorCommandParameters(parameters)
    ? import('@/ui/dialogs/savedSelectionByValues').then(({ runSaved }) => runSaved(command, parameters)) : useEditorStore.getState().openSavedSelectionDialog(command));
}
