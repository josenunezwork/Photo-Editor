import type { AskMessage } from './askPresentationTypes';

export type AskTurnFate = 'kept' | 'undone' | 'draft' | 'discarded' | 'said';

/**
 * The request words of each Ask Keep in the photo's History, read from the receipts the Keeps left: `standing` for
 * Keeps still in the Undo stack, `undone` for Keeps waiting in Redo. A Keep that left History both ways (Redo
 * cleared, or the oldest steps dropped) is in neither, and nothing can say whether it stands.
 */
export interface AskKeepStanding {
  readonly standing: ReadonlySet<string>;
  readonly undone: ReadonlySet<string>;
}

/**
 * What became of one request, read from the flags the session already sets: a reply that drafted is `unkept` until
 * Keep clears it or Discard marks it `discarded`. A thread read back from storage keeps only the words
 * (`replyDrafted` is absent), so its turns read as `said`: a saved reply is never claimed as kept.
 *
 * A Keep undone without its draft coming back leaves the turn's flags as kept, so a kept turn is checked against
 * History too: it reads `kept` only while its Keep stands, `undone` while that Keep waits in Redo, and `said`
 * when History no longer holds it, because then whether it stands cannot be known.
 */
export function askTurnFate(message: Pick<AskMessage, 'text' | 'reply' | 'replyDrafted' | 'discarded' | 'unkept'>, keeps: AskKeepStanding): AskTurnFate | null {
  if (message.discarded) return 'discarded';
  if (!message.reply) return null;
  if (message.unkept) return 'draft';
  if (message.replyDrafted !== true) return 'said';
  return keeps.standing.has(message.text) ? 'kept' : keeps.undone.has(message.text) ? 'undone' : 'said';
}
