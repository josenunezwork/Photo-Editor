import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { ASK_KEEP_WORDS } from './askDiscardWords';

const PICTURE = '(?:it|this|that|(?:this|that) one|(?:the|this|that) (?:picture|photo|version|result|change)|the last one)';
const KEEPS = new RegExp(`^(?:(?:keep|save|use|take|apply) ${PICTURE}|(?:it |that |this )?(?:looks? )?(?:perfect|great|good|nice|lovely|beautiful|wonderful)|(?:i )?(?:love|like) ${PICTURE}|yes|yep|yeah|done)$`, 'u');
const DISCARDS = new RegExp(`^(?:(?:undo|discard|delete|drop|scrap|cancel|revert|reject|ditch|forget)(?: ${PICTURE})?|(?:throw|put|take) ${PICTURE} (?:away|back)|go back|never ?mind)$`, 'u');
/** The same request once more. With a thing of its own ("another lamp") it is the next request, so no other noun counts. */
const ANOTHER = '(?:another|(?:a )?different|one more)(?: (?:one|try|time|go|take|picture|photo|image|version|result))?|(?:a )?new (?:one|picture|photo|image|version)';
/** A "try" in front is gone by the time these are read (`stripConversationalEdgesV1`). */
const AGAIN = new RegExp(`^(?:(?:(?:do|make) )?(?:${PICTURE} )?(?:again|once more|one more time)|redo(?: ${PICTURE})?|retry|(?:(?:show|give)(?: me)? |(?:let me|can i) (?:see|have) |(?:do|make) )?(?:${ANOTHER}))$`, 'u');
/** "No, try again" asks for another; only what follows the no is read. */
const NO = /^(?:no|nope|nah|hmm+|oops)\b[\s,.!;:]*/u;
const TURNS_DOWN = /^(?:not\b|(?:(?:do|make) )?(?:(?:it|that|this) )?again\b|wrong\b|bad\b|ugly\b|terrible\b|awful\b|(?:that|this|it)(?:'s| is| looks?)? (?:not|wrong|bad|ugly|fake|weird|odd|strange|off|terrible|awful)\b|(?:i )?(?:don't|do not|didn't|did not) (?:like|want|ask)\b)/u;

/**
 * What words sent over a picture that waits for Keep say about that picture:
 * - `keep`, `discard`, `again`: just that;
 * - `turns-down`: they turn it down and ask for something else, so it may neither be kept nor thrown away by a guess;
 * - null: they are the next request.
 */
export type AskPictureWords = 'keep' | 'discard' | 'again' | 'turns-down';

export function readAskPictureWords(text: string): AskPictureWords | null {
  const said = stripConversationalEdgesV1(text), rest = stripConversationalEdgesV1(said.replace(NO, ''));
  if (!said) return null;
  if (KEEPS.test(said) || ASK_KEEP_WORDS.test(said) || isAskKeepConfirmation(said)) return 'keep';
  if (AGAIN.test(rest)) return 'again';
  if (rest === '' || DISCARDS.test(rest)) return 'discard';
  return rest !== said || TURNS_DOWN.test(said) ? 'turns-down' : null;
}
