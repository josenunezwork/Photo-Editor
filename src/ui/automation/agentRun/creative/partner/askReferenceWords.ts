/**
 * Whether a request needs an added image: its words take something from a picture that is not the open photo ("match
 * the look of this image", "use this photo as the background", "make it look like this"). Without that image the engine
 * would be paid to guess, so the host refuses the hand-off (`engineHandOff.ts`).
 *
 * People call the open photo "this image" too: "sharpen this image", "put this photo on a beach", "I'd like this
 * picture brighter", "make it look like this photo was taken at night". So a picture counts only where it is the source
 * of the change, never its target, and a doubtful sentence reads as no: a wrong yes refuses a good request.
 */
const NOUN = '(?:image|photo|photograph|picture|pic|screenshot|reference)';
const ADDED = '(?:attached|added|uploaded|reference)';
const PICTURE = `(?:(?:this|that)(?: ${ADDED})? ${NOUN}|(?:the|my) ${ADDED} ${NOUN}|the reference)\\b`;
const LOOK = '(?:look|style|mood|feel|vibe|aesthetic|palette|colou?rs?|tones?|light|lighting|grade|grading)';
/** "Like this photo was taken at night": the open photo, told what it should have been. */
const NOT_A_CLAUSE = '(?! (?:was|were|is|has|had|came|got|belongs)\\b)';

const NEEDS_PICTURE: readonly RegExp[] = [
  `\\b(?:look|looks|looking|feel|feels) (?:\\w+ ){0,2}(?:like|similar to) (?:in )?${PICTURE}${NOT_A_CLAUSE}`,
  `\\b(?:make|edit|grade|style|light|colou?r|tone|do|get|turn) (?:it|this|(?:the|my) (?:\\w+ )?\\w+) (?:\\w+ ){0,2}(?:like|similar to) (?:in )?${PICTURE}${NOT_A_CLAUSE}`,
  `\\bsame (?:\\w+ ){0,3}(?:as|like) (?:in )?${PICTURE}${NOT_A_CLAUSE}`,
  `\\b(?:match|copy|mimic|borrow|use|apply|recreate|replicate|reproduce) (?:the |its )?(?:\\w+ ){0,3}${LOOK} (?:of|from) ${PICTURE}(?! (?:to|with)\\b)`,
  `\\btake (?:the |its )?(?:look|style|mood|palette|grade|grading) (?:of|from) ${PICTURE}`,
  `^match ${PICTURE}(?:['’]s (?:\\w+ ?){1,4})?(?! ?(?:to|with)\\b)`,
  `\\bmatch (?:it|this|(?:the|my) (?:photo|picture|image|${LOOK})) (?:to|with) ${PICTURE}`,
  `\\bmake (?:it|this|(?:the|my) (?:photo|picture|image)) match ${PICTURE}`,
  `\\buse ${PICTURE} (?:as|for|like) (?:(?:the|a|an|my|its) )?(?:new )?(?:background|backdrop|reference|guide|inspiration|style|look|sky|texture|pattern|logo|label|overlay|wallpaper)\\b`,
  `\\b(?:replace|swap|fill|cover) (?:the |my |its )?(?:\\w+ ){1,3}(?:with|for|by) ${PICTURE}`,
  `\\bchange (?:the |my |its )?(?:\\w+ )?(?:background|backdrop|sky|label|logo|screen|poster|sign|wall|floor) (?:to|with|for) ${PICTURE}`,
  // Into "a frame" or "a mockup" goes the open photo; into "the photo" goes another one.
  `\\b(?:add|insert|paste|overlay) ${PICTURE}(?! (?:to|on|onto|in|into|inside) an?\\b)`,
  `\\b(?:put|place|drop|blend) ${PICTURE} (?:behind\\b|in the background\\b|(?:in|into|inside|on|onto|over) (?:the|my) (?:photo|photograph|picture|image|scene)\\b)`,
  // Named outright. "The attached photo" is not here: people call the open photo that.
  `\\b(?:the reference (?:image|photo|photograph|picture|pic)|(?:the|my) (?:attached|uploaded) (?:logo|graphic|artwork|label|sticker))\\b`,
].map(source => new RegExp(source, 'iu'));

/** Nothing but "this" to go by. With an area marked, "this" is the mark. */
const LIKE_THIS = /\bmake (?:it|this|(?:the|my) (?:photo|picture|image)) (?:(?:look|feel) )?(?:(?:more|just|exactly) )?like this[.!]*$/iu;

/** Words for several photos: there "this image" is the open one, and a set takes no added image. */
const SEVERAL = /\b(?:others|the rest|every|each|these|those|them|both|photos|images|pictures|pics|shots)\b/iu;

export function askWordsNeedPicture(words: string, areaMarked = false): boolean {
  const text = words.trim().replace(/\s+/gu, ' ').replace(/^(?:please|can you|could you|now) /iu, '');
  if (text.length === 0 || SEVERAL.test(text)) return false;
  return NEEDS_PICTURE.some(pattern => pattern.test(text)) || !areaMarked && LIKE_THIS.test(text);
}
