import { stripConversationalEdgesV1 } from './requestNormalizer';

const RETOUCH_REMOVE_VERB_RE = /^(?:remove|erase|delete|retouch|clean\s+up|get\s+rid\s+of|take\s+off|wipe(?:\s+out)?)\s+/iu;
const RETOUCH_REMOVE_TARGET_RE = /\b(?:text|lettering|words|promo(?:tional)?|watermark|watermarks|stamp|stamps|logo|logos|label|labels|mark|marks|object|objects)\b/iu;

/** Only a self-contained repair request arms a click; compound edits stay in Ask. */
export function isSpotHealRequest(words: string): boolean {
  return /^(?:remove|erase|heal|clean\s+up)\s+(?:(?:the|this|these|a)\s+)?(?:spot|spots|blemish|blemishes|dust|dust\s+specks)$/iu.test(stripConversationalEdgesV1(words));
}

/** Text, logo, stamp, watermark, label or object erasures offer Heal and Clone alongside the image engine. */
export function isRetouchRemoveRequest(words: string): boolean {
  const spoken = stripConversationalEdgesV1(words);
  if (!spoken || isSpotHealRequest(spoken)) return false;
  return RETOUCH_REMOVE_VERB_RE.test(spoken) && RETOUCH_REMOVE_TARGET_RE.test(spoken);
}
