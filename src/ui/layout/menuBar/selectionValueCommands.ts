import type { RefinementKind } from '@/lib/selection/refinementMask';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { commandWithValues } from '@/ui/layout/menuBar/commandWithValues';

function refused(code: string, reason: string) {
  return { code, reason, status: 'no-op' } as const;
}

/** A person gets the panel; a caller that gave the values gets the change itself. Without `kind` the values name it. */
export function selectionRefinementCommand(actions: CanvasActions | null, open: () => void, kind?: RefinementKind) {
  return commandWithValues(
    open,
    (parameters) => actions?.openSelectionRefinement(kind ?? parameters.adjustment as RefinementKind, parameters.radius as number)
      ?? refused('run-canvas-unavailable', 'The photo is not on screen yet. Run the command again in a moment.'),
  );
}

/** Save Selection and Load Selection: the window, or with values the store command its button calls. */
export function savedSelectionCommand(command: 'save' | 'load') {
  return commandWithValues(
    () => useEditorStore.getState().openSavedSelectionDialog(command),
    (parameters) => import('@/ui/dialogs/savedSelectionByValues').then(({ runSaved }) => runSaved(command, parameters)),
  );
}
