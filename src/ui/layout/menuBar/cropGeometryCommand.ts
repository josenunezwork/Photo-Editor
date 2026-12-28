import { selectCropPreset } from '@/lib/command/cropPresetCommands';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { CropGeometryCommand } from '@/ui/dialogs/cropGeometryCommands';
import { commandWithValues } from '@/ui/layout/menuBar/commandWithValues';

/**
 * Runs a crop or angle-rotation command when a program supplies validated values,
 * loading the geometry runner on demand; otherwise runs the person's UI path.
 */
export function cropGeometryCommand(
  command: CropGeometryCommand,
  openForPerson: () => unknown,
): (values?: unknown) => unknown {
  return commandWithValues(openForPerson, (values) =>
    import('@/ui/dialogs/cropGeometryCommands').then(({ runCropGeometryCommand }) => runCropGeometryCommand(command, values)));
}

/** Opens the Crop tool and its preview frame when a person invokes Crop to Shape or Crop to Box from Search Commands. */
export function openCropFrameForPerson(actions: CanvasActions | null, free = false): void {
  const state = useEditorStore.getState();
  if (!state.document) return;
  if (free) {
    if (!selectCropPreset('free', actions?.startCropPreview)) state.setActiveTool('crop');
    return;
  }
  state.setActiveTool('crop');
  actions?.startCropPreview?.('canvas', undefined, true);
}
