import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openChangeWords } from '@/ui/canvas/changeWordsState';
import type { LookCommand } from '@/ui/canvas/look-commands-lazy/lookCommands';

/** One row, two ways in: with its values the command runs to the end by itself, from the menu it opens its window. */
export const lookCommand = (command: LookCommand, actions: CanvasActions | null, open: () => void) => (parameters?: unknown): unknown => {
  if (!isEditorCommandParameters(parameters)) { open(); return undefined; }
  return import('@/ui/canvas/look-commands-lazy/lookCommands').then(({ runLookCommand }) => runLookCommand(command, parameters, actions));
};

export const changeWordsCommand = (actions: CanvasActions | null) => lookCommand('change-words', actions, openChangeWords);
