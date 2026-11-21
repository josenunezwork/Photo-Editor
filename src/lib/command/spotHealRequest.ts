import { stripConversationalEdgesV1 } from './requestNormalizer';

const RETOUCH_REMOVE_VERB_RE = /^(?:remove|erase|delete|retouch|clean\s+up|get\s+rid\s+of|take\s+off|wipe(?:\s+out)?)\s+/iu;
const RETOUCH_REMOVE_TARGET_RE = /\b(?:text|lettering|words|promo(?:tional)?|watermark|watermarks|stamp|stamps|logo|logos|label|labels|mark|marks|object|objects)\b/iu;

/** Only a self-contained repair request arms a click; compound edits stay in Ask. */
export function isSpotHealRequest(words: string): boolean {
  return /^(?:remove|erase|heal|clean\s+up)\s+(?:(?:the|this|these|a)\s+)?(?:spot|spots|blemish|blemishes|dust|dust\s+specks)$/iu.test(stripConversationalEdgesV1(words));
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
  const smallMark = /^(?:logo|mark|watermark|stamp|label)$/u.test(target)
    && /\b(?:corner|small|tiny|top[- ]left|top[- ]right|bottom[- ]left|bottom[- ]right)\b/u.test(object);
  return { target, toolsOnly: smallMark };
}
