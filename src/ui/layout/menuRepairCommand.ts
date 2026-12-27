import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { RepairCommand } from '@/ui/canvas/repair-with-values-lazy/repairWithValues';

/** With the values of a program, a command that finds and repairs runs to its end; a person gets its window. */
export function menuRepairCommand(actions: CanvasActions | null, command: RepairCommand, open: () => void): (parameters?: unknown) => unknown {
  return (parameters) => {
    if (!isEditorCommandParameters(parameters)) return open();
    return import('@/ui/canvas/repair-with-values-lazy/repairWithValues').then(({ repairWithValues }) => repairWithValues(command, parameters, actions));
  };
}
