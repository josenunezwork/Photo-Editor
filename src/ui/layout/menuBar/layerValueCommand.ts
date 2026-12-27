import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { LayerCommandName } from '@/ui/dialogs/layerCommandRun';

/** One row, two ways in: a person gets the window, a program that gave every value gets it done. */
export function layerValueCommand(
  name: LayerCommandName,
  open: () => void,
  actions?: Pick<CanvasActions, 'hasInlineTextDraft'> | null,
): (parameters?: unknown) => unknown {
  return (parameters) => {
    if (!isEditorCommandParameters(parameters)) { open(); return undefined; }
    const { document } = useEditorStore.getState();
    return import('@/ui/dialogs/layerCommandRun').then(({ runLayerCommand }) => runLayerCommand(name, document, parameters, actions));
  };
}
