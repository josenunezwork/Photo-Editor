import { creativeAssignmentFollowUpV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/** Words that keep the draft in view, beyond `isAskKeepConfirmation`. */
export const ASK_KEEP_WORDS = /^(?:keep(?: (?:it|that|this|the draft))?|apply (?:it|that|this|the draft))$/u;

const RESULT = '(?:it|that|this|that one|(?:the|that|this|my) (?:discarded )?(?:result|draft|version|edit|change|last one))';
/** Said before the request itself ("oops, undo"). Alone they ask for nothing, so they stay. */
const LEAD_IN = /^(?:(?:oops|whoops|oh|wait|no|sorry|never ?mind)[\s,.!;:]+)+/u;
/**
 * Asking for the discarded result itself. "Bring back the sky" and "restore the old photo" are edits, so they are not
 * here. "I want it back" arrives as "it back": the shared edge words drop its start.
 */
const BRING_BACK = new RegExp(`^(?:(?:(?:bring|get|put|give|take|have|want)(?: me)? )?${RESULT} back|(?:bring|get) back(?: ${RESULT})?`
  + `|(?:restore|recover|undelete|undiscard|un-discard)(?: ${RESULT})?|(?:undo|reverse|revert|cancel) (?:the |that |my )?discard(?:ing(?: ${RESULT})?)?`
  + `|(?:don't|do not|(?:i )?(?:didn't|did not) mean to) discard(?: ${RESULT})?|show(?: me)? ${RESULT} again|(?:i (?:hit|pressed|clicked) the )?wrong button)$`, 'u');
const KEEP_RESULT = new RegExp(`^keep ${RESULT}$`, 'u');
/**
 * "Never mind", "scrap that": they take back a change in an open draft, but here they may mean leaving the result
 * discarded, so like keeping it they only say how to bring it back.
 */
const LEAVES_DISCARDED = /^(?:(?:scrap|forget|cancel|ditch|discard|drop) (?:that|it|this)|discard|never ?mind(?: that)?|no|nope|nah|no thanks)$/u;

/**
 * What words typed while a discarded result still offers Undo say about that result:
 * - `undo`: bring it back;
 * - `keep`: keep it, though it was discarded, or leave it ("never mind", "scrap that");
 * - `undo-and-more`: bring it back and change something ("undo that but warmer");
 * - `undo-other`: undo something else by name ("undo the crop"), which only the editor's own Undo can do;
 * - null: nothing, so they may be a new request.
 */
export type AskDiscardWords = 'undo' | 'keep' | 'undo-and-more' | 'undo-other';

const keeps = (words: string) => LEAVES_DISCARDED.test(words) || ASK_KEEP_WORDS.test(words) || KEEP_RESULT.test(words) || isAskKeepConfirmation(words);
const bringsBack = (words: string) => !LEAVES_DISCARDED.test(words) && (BRING_BACK.test(words) || creativeAssignmentFollowUpV1(words)?.kind === 'undo');

export function readAskDiscardWords(text: string): AskDiscardWords | null {
  const said = stripConversationalEdgesV1(text);
  const words = stripConversationalEdgesV1(said.replace(LEAD_IN, '')) || said;
  if (!words) return null;
  // "Wrong button. Bring it back" asks twice for the same thing.
  const parts = words.split(/\s*[,;.!]\s*|\s+(?:and|then|but)\s+/u);
  if (bringsBack(words) || parts.every(bringsBack)) return 'undo';
  if (keeps(words)) return 'keep';
  // "Not that, put it on a beach" turns the result down again, so only words that ask for it back are held.
  const first = parts[0]!;
  if (first !== words && !/^(?:no|not)\b/u.test(first) && (bringsBack(first) || keeps(first))) return 'undo-and-more';
  if (/^undo (?:it|that|this)\b/u.test(words)) return 'undo-and-more';
  return /^(?:undo|revert)\b/u.test(words) ? 'undo-other' : null;
}
