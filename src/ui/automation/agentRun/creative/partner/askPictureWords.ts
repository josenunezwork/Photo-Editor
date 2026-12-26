import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { asksForNewPicture, continuesRequest, removesWhatIsMarked } from '@/lib/automation/generalImage/newPictureRequest';
import { asksForNoChange } from '@/lib/automation/generalImage/noChangeRequest';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { ASK_KEEP_WORDS } from './askDiscardWords';
import { isAskEditStep } from './askEditStep';
import { askOnDeviceHasOwnWayV1, askOnDeviceServesV1 } from './askOnDevice';

const PICTURE = '(?:it|this|that|(?:this|that) one|(?:the|this|that) (?:picture|photo|version|result|change)|the last one)';
const KEEPS = new RegExp(`^(?:(?:keep|save|use|take|apply) ${PICTURE}|(?:it |that |this )?(?:looks? )?(?:perfect|great|good|nice|lovely|beautiful|wonderful)|(?:i )?(?:love|like) ${PICTURE}|yes|yep|yeah|done)$`, 'u');
/** "Remove it", "take it out" and "remove the picture" are not here: they may be about a thing in the picture. */
const DISCARDS = new RegExp(`^(?:no|nope|nah|(?:undo|discard|delete|drop|scrap|cancel|revert|reject|ditch|forget)(?: ${PICTURE})?|(?:trash|bin|dump|toss|lose|get rid of|don't keep|do not keep|don't use|do not use) ${PICTURE}`
  + `|(?:throw|toss) ${PICTURE} (?:away|out)|(?:throw|toss) (?:away|out) ${PICTURE}|(?:put|take) ${PICTURE} back|remove (?:(?:this|that) (?:picture|photo)|(?:the|this|that) (?:version|result|change))|go back|never ?mind)$`, 'u');
/** The same request once more. With a thing of its own ("another lamp") it is the next request, so no other noun counts. */
const ANOTHER = '(?:another|(?:a )?different|one more)(?: (?:one|try|time|go|shot|take|picture|photo|image|version|result))?|(?:a )?new (?:one|picture|photo|image|version)';
/** A "try" or "can I" in front is gone by the time these are read (`stripConversationalEdgesV1`). */
const AGAIN = new RegExp(`^(?:(?:(?:do|make) )?(?:${PICTURE} )?(?:again|once more|one more time)|redo(?: ${PICTURE})?|retry|(?:(?:show|make)(?: me)? |give (?:(?:me|it) )?|(?:(?:let me|can i) )?(?:see|have) |(?:do|take) )?(?:${ANOTHER}))$`, 'u');
/** "No, try again" asks for another; only what follows the no is read. */
const NO = /^(?:no|nope|nah|hmm+|oops)\b[\s,.!;:]*/u;
const APPROVES = /^(?:(?:it |that |this )?(?:looks? )?(?:perfect|great|good|nice|lovely|beautiful|wonderful|awesome|cool)|(?:i )?(?:love|like) (?:it|this|that)|yes|yep|yeah|done)(?:[,.!;:]+\s*(?:but\s+)?|\s+but\s+)/iu;
/** Said of the picture and not asked of it: "it's too dark", "the lamp is still there", "looks fake", "put the lamp back". */
const TURNS_DOWN = [
  /^(?:not|wrong|bad|ugly|terrible|awful|horrible|worse|fake|weird|too|still|never|nothing|looks?|stop|wait)\b/u,
  /^(?:(?:do|make) )?(?:(?:it|that|this) )?again\b/u,
  /^(?:i )?(?:don't|do not|didn't|did not|hate|dislike|never|preferred|liked|can't|cannot)\b/u,
  /^(?:you|it|he|she|they|there|something|everything|(?:this|that|these|those|the|his|her|its|their|my)(?: \S+){0,4}?)(?:'s|'re| (?:is|are|was|were|isn't|aren't|wasn't|weren't|has|have|had|looks?|looked|feels?|seems?|still|did|didn't|does|doesn't|do|don't|got|went|disappeared|vanished|changed|stayed|became))\b(?! to\b)/u,
  /(?<!\b(?:the|a|his|her|its|their|my|your) )\bback\b(?! there\b)|^(?:bring|put|give|get) (?:(?:me|him|her|them) )?back\b|^(?:undo|revert|reset|restore|(?:leave|keep)(?! only\b|.* (?:and|but)\b))\b/u,
  /(?<!\ban )\boriginal\b|\b(?:the|my) (?:old|previous|earlier|first|before) (?:one|version|photo|picture|image)\b|\b(?:as|like|how|where|the way) (?:it|they|he|she|that) (?:was|were|started|used to be)\b|\b(?:like|to) before\b/u,
  /\bwhat you\b|\byou (?:(?:just|already|should have) )?(?:added|put|did|made|changed|drew|created|messed|ruined|broke|removed|erased|deleted|left|missed|generated)\b/u,
  /\bsomething (?:else|(?:completely |totally |entirely |a bit |very |really )?(?:different|new|better|nicer|other))\b|^(?:(?:do|make|try|give(?: me)?|show(?: me)?) )?(?:anything else|another way|a different (?:way|approach|direction|idea|thing))\b|^give up$/u,
  // "Take the hat off again", "let the lamp stay", "delete this and add a plant", "make a better one".
  /^(?:add|draw|give|paint|put|show|take)\b.* again$|\b(?:normal|(?:her|him|it)self) again$|\bstay$|^(?:delete|discard|drop|scrap|cancel|forget) (?:it|this|that)(?:,| and| but) |^(?:(?:do|draw|give|make|paint|show)(?: me)? )?a better (?:one|version|picture)$|^change nothing\b|^cool$/u,
];
/** "Fix it", "make it better", "remove the picture": they do not say what to do, or not to what. */
const SAYS_NOT_WHAT = new RegExp(`^(?:remove|erase|clear|hide|close|show|fix|change|improve|correct|repair|edit|replace|adjust|enhance|retouch|cut|leave|give|move|make|do|set|turn|get|put|take|clean) (?:${PICTURE}|them|these|those)(?: (?:up|out|look|more|less|fake|weird|better|right|properly|nicer|nice|good|real|realistic|natural|believable|differently|different|normal|work|like (?:it was|before|that|this)|as (?:it was|before)))*$`, 'u');
/** Only whether the words name an edit counts here, so any photo will do. */
const ANY_PHOTO = { documentId: 'any', width: 3000, height: 2000 };
function goesOn(words: string): boolean {
  // What shall stay as it is says nothing about the picture that waits: "remove the cable, keep the original colors".
  const said = stripConversationalEdgesV1(words).replace(/(?:,| and| but)+ (?:keep|leave)\b.*$/u, '');
  if (TURNS_DOWN.some(pattern => pattern.test(said)) || SAYS_NOT_WHAT.test(said) || removesWhatIsMarked(words) || asksForNoChange(words)) return false;
  return asksForNewPicture(words) || continuesRequest(words) || isAskEditStep(words) || askOnDeviceHasOwnWayV1(words) || askOnDeviceServesV1(words, ANY_PHOTO, null, null, false);
}

const isKeep = (said: string) => KEEPS.test(said) || ASK_KEEP_WORDS.test(said) || isAskKeepConfirmation(said);

/**
 * What words sent over a picture that waits for Keep say about that picture:
 * - `keep`, `discard`, `again`: just that;
 * - `neither`: they turn it down, ask about it or say anything else that is no edit. A guess would keep a picture nobody
 *   wanted, or throw a paid one away, so it goes on waiting;
 * - null: they are a further edit, which starts from this picture.
 */
export type AskPictureWords = 'keep' | 'discard' | 'again' | 'neither';

export function readAskPictureWords(text: string): AskPictureWords | null {
  if (text.trim() === '') return null;
  const said = stripConversationalEdgesV1(text), rest = stripConversationalEdgesV1(said.replace(NO, ''));
  if (isKeep(said)) return 'keep';
  if (AGAIN.test(rest)) return 'again';
  if (DISCARDS.test(said) || DISCARDS.test(rest)) return 'discard';
  if (rest !== said) return 'neither';
  const next = text.trim().replace(APPROVES, '');
  if (next !== text.trim() && isKeep(stripConversationalEdgesV1(next))) return 'keep';
  return goesOn(next) ? null : 'neither';
}
