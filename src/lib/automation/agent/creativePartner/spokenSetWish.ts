/** "…, and tell me which ones are doubtful": the grid always does that, so the words are taken off before the rest is read as the wish. */
const WHO = '(?:the ones?|those|the photos?|photos?|the pictures?|which(?: (?:ones?|photos?|pictures?))?|what|any(?: (?:ones?|photos?))?|if any)';
const DOUBT = '(?:doubtful|uncertain|unsure|questionable|unclear|wrong|risky|bad|failed|(?:not|n[o’\']t) (?:sure|certain|clean|good|right|ok(?:ay)?)|(?:need|needs|needing) (?:a |another |my |to be |me )?(?:look|check|checking|checked|eyes?|attention|review)|did(?:n[’\']?t| not) (?:work|come out)(?: well| right)?|went wrong|to (?:check|look at|review))';
const TAIL = new RegExp(`(?:\\s*[,;.–—-]\\s*|\\s+)(?:(?:and|then|but)\\s+)*(?:please\\s+)?(?:tell|show|let|give|mark|flag|point out|list|name)(?: me)?(?: know)? ${WHO}(?: (?:that|which|where|who))?(?: (?:you|it|they))?(?:[ ’']?(?:are|is|re|look|looks|seem|seems|were|was|do|did))?(?: (?:you|it|they))?(?: (?:are|is|look|looks|seem|seems))? ${DOUBT}(?: (?:of|about))?(?: (?:them|it))?\\s*[.!?]*$`, 'iu');

/** The wish without a last clause that only asks to hear which results are doubtful; the same text where nothing else would be left. */
export function withoutTellDoubtful(text: string): string {
  const rest = text.replace(TAIL, '').trim();
  return rest.length >= 3 ? rest : text;
}

const NO_VERB = /^(?:(?:all|the|these|my|of)\s+)*(?:(\d{1,4})\s+)?(?:photos?|pictures?|images?)\s+(?=(?:square|on|in|with|to|white|transparent)\b)/iu;

/** "300 photos square on white" with its verb, where the number is all there are; null for any other words. */
export function wishWithVerb(text: string, photoCount: number | undefined): string | null {
  const said = NO_VERB.exec(text.trim());
  if (!said || (said[1] !== undefined && Number(said[1]) !== photoCount)) return null;
  return `put all photos ${text.trim().slice(said[0].length)}`;
}
