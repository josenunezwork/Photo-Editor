import type { AskMessage } from './askPresentationTypes';

export type AskTurnFate = 'kept' | 'draft' | 'discarded' | 'said';

/**
 * What became of one request, read from the flags the session already sets: a reply that drafted is `unkept` until
 * Keep clears it or Discard marks it `discarded`. A thread read back from storage keeps only the words
 * (`replyDrafted` is absent), so its turns read as `said`: a saved reply is never claimed as kept.
 */
export function askTurnFate(message: Pick<AskMessage, 'reply' | 'replyDrafted' | 'discarded' | 'unkept'>): AskTurnFate | null {
  if (message.discarded) return 'discarded';
  if (!message.reply) return null;
  if (message.unkept) return 'draft';
  return message.replyDrafted === true ? 'kept' : 'said';
}
