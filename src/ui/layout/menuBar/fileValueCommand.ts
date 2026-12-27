import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { commandWithValues } from '@/ui/layout/menuBar/commandWithValues';

/** Export and Open Documents: the window for a person, the same work at once for a program that brings the values. */
export function fileValueCommand(command: 'choosePhoto' | 'export', actions: CanvasActions | null, open: () => unknown): (values?: unknown) => unknown {
  return commandWithValues(open, (values) =>
    import('@/ui/dialogs/fileCommandRun').then(({ runChoosePhotoCommand, runExportCommand }) => (command === 'export' ? runExportCommand : runChoosePhotoCommand)(values, actions)));
}
