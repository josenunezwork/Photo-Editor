import type { WholeLayerFilterActions } from '@/ui/canvas/pixelOps/wholeLayerFilterActions';
import { commandWithValues } from '@/ui/layout/menuBar/commandWithValues';

/**
 * Parameters complete the existing canvas transaction headlessly on the whole layer (an editor
 * command names no selection of its own, so it never inherits a leftover selection on the open
 * document); ordinary menu gestures open the filter window.
 */
export function menuFilterCommand(
  actions: Partial<WholeLayerFilterActions> | null,
  open: (method: string, label: string) => void,
  method: keyof WholeLayerFilterActions,
  label: string,
): (parameters?: unknown) => unknown {
  return commandWithValues(() => open(method, label), (parameters) => {
    const run = actions?.[method];
    if (!run) {
      return { code: 'run-canvas-unavailable', reason: 'The photo action needs an available canvas.', status: 'no-op' } as const;
    }
    return run(undefined, parameters, 'whole');
  });
}
