import { stripConversationalEdgesV1 } from './requestNormalizer';

const CABLE_NOUN_RE = /^(?:(?:the|this|these|those|a|all|some|any|overhead|hanging|stray|black|white|dark|light|thin|thick|electrical|electric|power|phone|telephone|utility|charging|loose|dangling|visible)\s+)*(?:cables?|wires?|power\s*lines?|phone\s*lines?|telephone\s*lines?|utility\s*lines?|cords?|strings?)$/u;

/**
 * Plain requests to remove cables, wires, power lines or cords from the open photo
 * ("remove the cables", "take the power lines out", "erase the overhead wires").
 * Compound edits with another task stay with Ask's clause planner instead.
 */
export function isCableRemovalRequest(words: string): boolean {
  const spoken = stripConversationalEdgesV1(words);
  if (!spoken) return false;
  if (/[,;.!?&]|\b(?:and|then|also|but|while)\b/u.test(spoken)) {
    // Allow "cables and wires" as a single noun pair, refuse separate edit clauses.
    if (!/\bcables?\s+and\s+wires?\b|\bwires?\s+and\s+cables?\b/iu.test(spoken)) return false;
  }
  const normalized = spoken.replace(/\bcables?\s+and\s+wires?\b|\bwires?\s+and\s+cables?\b/iu, 'cables');

  // "take the power lines out", "take out the power lines", "remove the cables", "get rid of the wires"
  const frontVerb = /^(?:remove|erase|delete|clean(?:\s+up)?|clear(?:\s+out)?|hide|retouch|heal|get\s+rid\s+of|take\s+out|take\s+away|pull\s+out)\s+(.+)$/u.exec(normalized);
  let tail: string | null = null;
  if (frontVerb) {
    tail = frontVerb[1]!.replace(/\s+(?:out|away|off)$/u, '');
  } else {
    const splitVerb = /^take\s+(.+?)\s+(?:out|away|off)(?:\s+(?:of|from)\s+.+)?$/u.exec(normalized);
    if (splitVerb) tail = splitVerb[1]!;
  }
  if (!tail) return false;

  // Strip trailing location phrase ("from the sky", "in the background", "across the house", "on the wall").
  const target = tail.replace(/\s+(?:from|in|on|off|across|over|through|behind|out\s+of|down)\s+.+$/u, '').trim();
  return CABLE_NOUN_RE.test(target);
}
