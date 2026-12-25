import { countNoun } from '@/lib/shell/copyFormat';

/**
 * What the editor says when a step is taken back, or put back.
 *
 * H5-3 — `store.undo()` changed the document and both history stacks and
 * published nothing at all: no toast, no live-region text. The History panel's
 * current row moved, but focus never went there and the row is not in a live
 * region, so the most-used recovery action in the app was also its quietest.
 * A screen-reader user pressed Cmd+Z and could not tell whether anything had
 * happened, or whether the brush stroke or the added layer had gone.
 *
 * The label is not invented here: after an undo, `nextRedoLabel(history)` names
 * the command that was just reversed, and after a redo `nextUndoLabel(history)`
 * names the one just reapplied. This module only frames it as a sentence.
 */
export const APP_SHELL_HISTORY_COPY = Object.freeze({
  done: (label: string) => label + '.',
  shown: (names: readonly string[], visible: boolean) => (names.length === 1 ? names[0]! : countNoun(names.length, 'layer')) + (visible ? ' shown.' : ' hidden.'),
  undone: (label: string) => 'Undid ' + label + '.',
  redone: (label: string) => 'Redid ' + label + '.',
});

/**
 * Two identical consecutive undos are two events but one sentence, and a live
 * region whose text has not changed is announced by nothing. Alternating this
 * suffix makes the second one a DOM content change without changing a single
 * spoken word.
 */
export const HISTORY_ANNOUNCEMENT_REPEAT_MARK = '​';
