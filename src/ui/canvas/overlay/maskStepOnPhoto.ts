import type { ContextualCommandSuggestion } from '@/lib/shell/contextualCommands';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

/** Add Mask as the bars on the photo offer it: it masks the photo when the selected layer has nothing to show there. */
export function maskStepOnPhoto(step: ContextualCommandSuggestion, actions: () => Pick<CanvasActions, 'maskPhotoToSelection'> | null): ContextualCommandSuggestion {
  if (step.command.id !== 'editor.layer.add-mask-from-selection') return step;
  const { run } = step.command;
  return { ...step, command: { ...step.command, run: () => {
    const masking = actions()?.maskPhotoToSelection();
    if (masking) void masking.then((done) => { if (!done) run(); });
    else run();
  } } };
}
