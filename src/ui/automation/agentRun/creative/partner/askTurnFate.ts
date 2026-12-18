import type { AskMessage } from './askPresentationTypes';

export type AskTurnFate = 'kept' | 'undone' | 'draft' | 'discarded' | 'said';

/** One turn's identity in a Keep's receipt: its id, with its words so a reused id in a cleared thread does not match. */
export function askTurnKey(message: Pick<AskMessage, 'id' | 'text'>): string {
  return `${message.id}\n${message.text}`;
}

/**
 * The turn keys (`askTurnKey`) each Ask Keep in the photo's History settled, read from its receipt: `standing` for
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
export function askTurnFate(message: Pick<AskMessage, 'id' | 'text' | 'reply' | 'replyDrafted' | 'discarded' | 'unkept'>, keeps: AskKeepStanding): AskTurnFate | null {
  if (message.discarded) return 'discarded';
  if (!message.reply) return null;
  if (message.unkept) return 'draft';
  if (message.replyDrafted !== true) return 'said';
  const key = askTurnKey(message);
  return keeps.standing.has(key) ? 'kept' : keeps.undone.has(key) ? 'undone' : 'said';
}
