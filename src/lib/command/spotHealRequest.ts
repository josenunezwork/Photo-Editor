import { isOldPhotoRequest } from './oldPhotoRequest';
import { stripConversationalEdgesV1 } from './requestNormalizer';

const RETOUCH_REMOVE_VERB_RE = /^(?:remove|erase|delete|retouch|clean\s+up|get\s+rid\s+of|take\s+off|wipe(?:\s+out)?)\s+/iu;
const RETOUCH_REMOVE_TARGET_RE = /\b(?:text|lettering|words|promo(?:tional)?|watermark|watermarks|stamp|stamps|logo|logos|badge|badges|emblem|emblems|label|labels|mark|marks|object|objects)\b/iu;

const SMALL_DEFECT_RE = /^(?:(?:the|this|these|those|a|all|some|small|tiny|dark|pale|light|visible|sensor)\s+)*(?:spots?|blemish(?:es)?|dust(?:\s+(?:spots?|specks?))?|specks?|mold|mould|scuffs?|chips?|scratch(?:es)?|dents?|dings?|gouges?|cracks?|stains?|creases?|scrapes?|smudges?|nicks?)$/u;

/** Ask needs a person's points before it can repair these small defects. */
export function isSpotHealRequest(words: string): boolean {
  if (isOldPhotoRequest(stripConversationalEdgesV1(words))) return false;
  const request = /^(?:remove|erase|heal|clean(?:\s+up)?|fix|repair|retouch|touch\s+up|buff\s+out|patch(?:\s+up)?|smooth\s+out|fill\s+in|get\s+rid\s+of|take\s+out|spot[- ]?(?:clean|heal|fix))\s+(.+)$/u.exec(stripConversationalEdgesV1(words));
  if (!request) return false;
  const [, defects, surface] = /^(.+?)(?:\s+(?:off|from|on|in)\s+(.+))?$/u.exec(request[1]!)!;
  if (surface && /[,;.!?&]|\b(?:and|then|also|but|while)\b/u.test(surface)) return false;
  return defects!.split(/\s*(?:,\s*(?:and\s+)?|\s+(?:and|&)\s+)\s*/u).every(defect => SMALL_DEFECT_RE.test(defect));
}

/** Text, logo, stamp, watermark, label and object erasures can be handed to Heal and Clone. */
export function isRetouchRemoveRequest(words: string): boolean {
  const spoken = stripConversationalEdgesV1(words);
  if (!spoken || isSpotHealRequest(spoken)) return false;
  return RETOUCH_REMOVE_VERB_RE.test(spoken) && RETOUCH_REMOVE_TARGET_RE.test(spoken);
}

/** Reads a single removal target for the handoff reply. Compounds keep their own clause handling. */
export function readRetouchRemoveTarget(words: string): Readonly<{ target: string; toolsOnly: boolean }> | null {
  const spoken = stripConversationalEdgesV1(words);
  if (!RETOUCH_REMOVE_VERB_RE.test(spoken) || /[,;]|\b(?:and|then|also|but|while)\b/u.test(spoken)) return null;
  const object = spoken.replace(RETOUCH_REMOVE_VERB_RE, '');
  const directObject = object.split(/\b(?:in|from|on|at|near|over|across|behind|above|below)\b/u, 1)[0] ?? '';
  const matched = RETOUCH_REMOVE_TARGET_RE.exec(directObject)?.[0];
  if (!matched) return null;
  const target = /^(?:lettering|words|promo(?:tional)?)$/u.test(matched) ? 'text' : matched;
  const smallMark = /^(?:logo|badge|emblem|mark|watermark|stamp|label)$/u.test(target)
    && /\b(?:corner|small|tiny|top[- ]left|top[- ]right|bottom[- ]left|bottom[- ]right)\b/u.test(object);
  return { target, toolsOnly: smallMark };
}
