import { stripConversationalEdgesV1 } from './requestNormalizer';

const CABLE_NOUN = /^(?:(?:the|this|these|those|a|all|some|any|overhead|hanging|stray|black|white|dark|light|thin|thick|electrical|electric|power|phone|telephone|utility|charging|loose|dangling|visible)\s+)*(?:cables?|wires?|power\s*lines?|phone\s*lines?|telephone\s*lines?|utility\s*lines?|cords?|strings?)$/u;

/** Plain requests to remove cables, wires, power lines or cords; compound edits stay with Ask's planner. */
export function isCableRemovalRequest(words: string): boolean {
  const spoken = stripConversationalEdgesV1(words);
  if (!spoken) return false;
  const normalized = spoken.replace(/\bcables?\s+and\s+wires?\b|\bwires?\s+and\s+cables?\b/iu, 'cables');
  if (/[,;.!?&]|\b(?:and|then|also|but|while)\b/u.test(normalized)) return false;
  const match = /^(?:remove|erase|delete|clean(?:\s+up)?|clear(?:\s+out)?|hide|retouch|heal|get\s+rid\s+of|take\s+out|take\s+away|pull\s+out)\s+(.+?)(?:\s+(?:out|away|off))?$/u.exec(normalized)
    ?? /^take\s+(.+?)\s+(?:out|away|off)(?:\s+(?:of|from)\s+.+)?$/u.exec(normalized);
  if (!match) return false;
  return CABLE_NOUN.test(match[1]!.replace(/\s+(?:from|in|on|off|across|over|through|behind|out\s+of|down)\s+.+$/u, '').trim());
}
