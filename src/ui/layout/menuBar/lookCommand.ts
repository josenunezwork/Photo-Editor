import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { requestPasteAdjustments } from '@/state/adjustmentClipboardStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openChangeWords } from '@/ui/canvas/changeWordsState';
import type { LookCommand } from '@/ui/canvas/look-commands-lazy/lookCommands';

/** One row, two ways in: with its values the command runs to the end by itself, from the menu it opens its window. */
export const lookCommand = (command: LookCommand, actions: CanvasActions | null, open: () => void) => (parameters?: unknown): unknown => {
  if (!isEditorCommandParameters(parameters)) { open(); return undefined; }
  return import('@/ui/canvas/look-commands-lazy/lookCommands').then(({ runLookCommand }) => runLookCommand(command, parameters, actions));
};

export const changeWordsCommand = (actions: CanvasActions | null) => lookCommand('change-words', actions, openChangeWords);

/** Select Subject for a program: with a box it finds the thing in it. Without values it answers once the selection is made. */
export const subjectCommand = (actions: CanvasActions | null) => (parameters?: unknown): unknown => (isEditorCommandParameters(parameters)
  ? lookCommand('select-subject', actions, () => undefined)(parameters) : actions?.openLocalSegmentationSelection('subject', undefined, false));

/** Paste Adjustments to Other Photos: a program gives the numbers of the photos, a person gets the window. */
export const pasteToOthersCommand = (actions: CanvasActions | null) => (parameters?: unknown): unknown => {
  if (!isEditorCommandParameters(parameters)) { requestPasteAdjustments({ into: 'others' }); return undefined; }
  return import('@/ui/dialogs/pasteAdjustmentsByNumber').then(({ runPasteByNumber }) => runPasteByNumber(parameters, actions));
};
