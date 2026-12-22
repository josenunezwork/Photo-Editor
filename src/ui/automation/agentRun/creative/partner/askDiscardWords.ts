import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/** Words that keep the draft in view, beyond `isAskKeepConfirmation`. */
export const ASK_KEEP_WORDS = /^(?:keep(?: (?:it|that|this|the draft))?|apply (?:it|that|this|the draft))$/u;

const RESULT = '(?:it|that|this|that one|(?:the|that|this|my) (?:discarded )?(?:result|draft|version|edit|change|last one))';
/** Asking for the discarded result itself. "Bring back the sky" and "restore the old photo" are edits, so they are not here. */
const BRING_BACK = new RegExp(`^(?:(?:bring|get|put|give|take|have|want)(?: me)? ${RESULT} back|i want ${RESULT} back|bring back(?: ${RESULT})?`
  + `|(?:restore|recover|undelete|undiscard|un-discard)(?: ${RESULT})?|(?:undo|reverse|revert|cancel) (?:the |that |my )?discard(?:ing(?: ${RESULT})?)?`
  + `|(?:don't|do not|didn't mean to) discard(?: ${RESULT})?)$`, 'u');

/**
 * What words typed while a discarded result still offers Undo say about that result:
 * - `undo`: bring it back;
 * - `keep`: keep it, though it was discarded;
 * - `undo-and-more`: bring it back and change something ("undo that but warmer");
 * - `undo-other`: undo something else by name ("undo the crop"), which only the editor's own Undo can do;
 * - null: nothing, so they may be a new request.
 */
export type AskDiscardWords = 'undo' | 'keep' | 'undo-and-more' | 'undo-other';

const bringsBack = (words: string) => BRING_BACK.test(words) || creativeAssignmentFollowUpV1(words)?.kind === 'undo';

export function readAskDiscardWords(text: string): AskDiscardWords | null {
  const words = stripConversationalEdgesV1(text);
  if (!words) return null;
  if (bringsBack(words)) return 'undo';
  if (ASK_KEEP_WORDS.test(words) || isAskKeepConfirmation(text)) return 'keep';
  // "Not that, put it on a beach" turns the result down again, so only words that ask for it back are held.
  const first = words.split(/\s*[,;.]\s*|\s+(?:and|then|but)\s+/u, 1)[0]!;
  if (first !== words && !/^(?:no|not)\b/u.test(first) && bringsBack(first)) return 'undo-and-more';
  if (/^undo (?:it|that|this)\b/u.test(words)) return 'undo-and-more';
  return /^(?:undo|revert)\b/u.test(words) ? 'undo-other' : null;
}
