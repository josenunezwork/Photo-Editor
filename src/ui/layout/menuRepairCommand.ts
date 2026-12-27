import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { RepairCommand } from '@/ui/canvas/repair-with-values-lazy/repairWithValues';
import { commandWithValues } from '@/ui/layout/menuBar/commandWithValues';

/** With the values of a program, a command that finds and repairs runs to its end; a person gets its window. */
export function menuRepairCommand(actions: CanvasActions | null, command: RepairCommand, open: () => void): (parameters?: unknown) => unknown {
  return commandWithValues(
    open,
    (parameters) => import('@/ui/canvas/repair-with-values-lazy/repairWithValues').then(({ repairWithValues }) => repairWithValues(command, parameters, actions)),
  );
}
