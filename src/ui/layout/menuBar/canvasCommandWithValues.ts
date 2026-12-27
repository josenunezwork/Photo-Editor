import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CanvasCommandRuns } from '@/ui/dialogs/canvasCommandRuns';

/** A row's command: its window for a person, and the window's own work at once for a program that brings all the values. */
export function canvasCommandWithValues(command: keyof CanvasCommandRuns, actions: CanvasActions | null, open: () => unknown): (values?: unknown) => unknown {
  return (values) => (isEditorCommandParameters(values)
    ? import('@/ui/dialogs/canvasCommandRuns').then(({ runCanvasCommand }) => runCanvasCommand(command, values, actions))
    : open());
}
