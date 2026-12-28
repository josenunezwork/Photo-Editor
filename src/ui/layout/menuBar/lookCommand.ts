import { requestPasteAdjustments } from '@/state/adjustmentClipboardStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openChangeWords } from '@/ui/canvas/changeWordsState';
import type { LookCommand } from '@/ui/canvas/look-commands-lazy/lookCommands';
import { commandWithValues } from '@/ui/layout/menuBar/commandWithValues';

/** One row, two ways in: with its values the command runs to the end by itself, from the menu it opens its window. */
export const lookCommand = (command: LookCommand, actions: CanvasActions | null, open: () => void) => commandWithValues(
  () => { open(); },
  (parameters) => import('@/ui/canvas/look-commands-lazy/lookCommands').then(({ runLookCommand }) => runLookCommand(command, parameters, actions)),
);

export const changeWordsCommand = (actions: CanvasActions | null) => lookCommand('change-words', actions, openChangeWords);

/** Select Subject for a program: with a box it finds the thing in it. Without values it answers once the selection is made. */
export const subjectCommand = (actions: CanvasActions | null) => commandWithValues(
  () => actions?.openLocalSegmentationSelection('subject', undefined, false),
  (parameters) => import('@/ui/canvas/look-commands-lazy/lookCommands').then(({ runLookCommand }) => runLookCommand('select-subject', parameters, actions)),
);

/** Paste Adjustments to Other Photos: a program gives the numbers of the photos, a person gets the window. */
export const pasteToOthersCommand = (actions: CanvasActions | null) => commandWithValues(
  () => { requestPasteAdjustments({ into: 'others' }); },
  (parameters) => import('@/ui/dialogs/pasteAdjustmentsByNumber').then(({ runPasteByNumber }) => runPasteByNumber(parameters, actions)),
);
