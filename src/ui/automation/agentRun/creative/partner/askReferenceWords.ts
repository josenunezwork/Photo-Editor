import { ASK_REFERENCE_DROP_COPY } from './askReferenceDropCopy';

/**
 * Whether a request needs an added image: its words take something from a picture that is not the open photo ("match
 * the look of this image", "use this photo as the background", "make it look like this"). Without that image the engine
 * would be paid to guess, so the host refuses the hand-off (`engineHandOff.ts`).
 *
 * People call the open photo "this image" too: "change the background for this photo to white", "put it on a beach but
 * keep the same angle as this photo", "add a lamp and match the light of this photo". A wrong yes refuses a good
 * request, so a doubtful sentence reads as no. A picture counts only as the source of the change, and only where its
 * name ends the phrase (`END`): whatever follows it says what else to do with that photo. A likeness or a match counts
 * only as the request's opening words, because after another change it describes how the open photo is to stay.
 */
const NOUN = '(?:image|photo|photograph|picture|pic|screenshot|reference)';
const ADDED = '(?:attached|added|uploaded|reference)';
const PICTURE = `(?:(?:this|that)(?: ${ADDED})? ${NOUN}|(?:the|my) ${ADDED} ${NOUN}|the reference)`;
const STYLE = '(?:look|style|mood|feel|vibe|aesthetic|palette|grade|grading)';
const LOOK = `(?:${STYLE}|colou?rs?|tones?|light|lighting)`;
const LOOKS = `(?:(?:overall|general|exact|same|whole|warm|cool|soft|colou?r) )?${LOOK}(?: and (?:the )?${LOOK})?`;
/** The request's own subject, in a sentence that says what it should look like. */
const SUBJECT = '(?:it|this(?: photo| picture| image)?|(?:the|my) (?!new |added |pasted |inserted )(?:\\w+ )?\\w+)';
const PHOTO = '(?:it|(?:this|the|my) (?:photo|photograph|picture|image)|this)';
const MORE = '(?:(?:(?:much|a (?:bit|little|lot)) )?more |a (?:bit|little|lot) |exactly |just |really )?';
const SURFACE = '(?:background|backdrop|sky|label|logo|screen|poster|sign|wall|floor|billboard|window|door|mug|cup|shirt|t-shirt|tee|bag|box|bottle|can|table|shelf|scene|photo|photograph|picture|image)';
/** The phrase ends with the picture. "…, but bluer" and "… and add a lamp" go on about the open photo. */
const END = '(?=$|[.!?;]|,(?! ?(?:but|only|except|with|without|just)\\b))';
const END_OR_AND = `(?:${END}|(?= and (?!(?:only|just|keep|leave|add|put|place|insert)\\b))|(?= (?:please|exactly|as closely)\\b))`;
/** A look that is matched is never the open photo's own, so an exception may follow, or the photo it goes to. */
const END_MATCH = `(?: (?:to|on|onto) ${PHOTO})?(?:${END_OR_AND}|(?=,? (?:but|except)\\b))`;
/** Files and versions, which "with this photo" replaces outside the picture. */
const NOT_A_FILE = '(?!(?:\\w+ ){0,2}(?:original|version|file|copy|draft|one|thumbnail|cover|hero|photo|photograph|picture|image) )';

const NEEDS_PICTURE: readonly RegExp[] = [
  `^(?:(?:i (?:want|need|would like)|i['’]d like) ${SUBJECT} to|${SUBJECT} (?:should|must|has to|needs to)) (?:look|feel|be) ${MORE}(?:like|similar to) ${PICTURE}${END_OR_AND}`,
  `^(?:make|get|have) ${SUBJECT} (?:to )?(?:look|feel) ${MORE}(?:like|similar to) ${PICTURE}${END_OR_AND}`,
  `^(?:make|edit|grade|style|light|colou?r|tone|do|get|turn) ${SUBJECT} ${MORE}(?:like|similar to) ${PICTURE}${END_OR_AND}`,
  `^(?:(?:i (?:want|need|would like)|i['’]d like|use|apply|give (?:it|this|(?:the|my) \\w+)) )?(?:the )?(?:exact )?same ${LOOKS} (?:as|like) (?:in )?${PICTURE}${END_OR_AND}`,
  `^make (?:${PHOTO}|(?:the|its) ${LOOKS}) (?:(?:look|feel) )?(?:exactly )?the same as (?:in )?${PICTURE}${END_OR_AND}`,
  `^(?:match|mimic|borrow|use|apply|recreate|replicate|reproduce) (?:the |its )?${LOOKS} (?:of|from) ${PICTURE}${END_MATCH}`,
  `^(?:copy|take) (?:the |its )?${STYLE} (?:of|from) ${PICTURE}${END_MATCH}`,
  `^match ${PICTURE}(?:['’]s ${LOOKS})?(?:${END_OR_AND}|(?=,? (?:but|except)\\b))`,
  `^match (?:${PHOTO}|(?:the|its) ${LOOKS}) (?:to|with) ${PICTURE}${END_OR_AND}`,
  `^make ${PHOTO} match ${PICTURE}(?:['’]s ${LOOKS})?${END_OR_AND}`,
  `^use ${PICTURE} (?:as|for|like) (?:(?:the|a|an|my|its) )?(?:new )?(?:background|backdrop|reference|guide|inspiration|style|look|sky|texture|logo|label|overlay)${END}`,
  `\\b(?:replace|swap) (?:the |my |its )?${NOT_A_FILE}(?:\\w+ ){1,3}(?:with|by) ${PICTURE}${END}`,
  `\\b(?:fill|cover|change) (?:the |my |its )?(?:\\w+ )?${SURFACE} (?:to|with) ${PICTURE}${END}`,
  `\\b(?:add|insert|paste|overlay) ${PICTURE}(?: (?:to|on|onto|in|into|over|behind) (?:the|my) (?:\\w+ )?${SURFACE})?${END}`,
  `\\b(?:put|place|drop|blend) ${PICTURE} (?:in the background|(?:in|into|inside|on|onto|over) (?:the|my) (?:photo|photograph|picture|image|scene)|behind (?:me|us|him|her|them|(?:the|my) (?!text|title|words|lettering|headline|caption|glass|frame)\\w+))${END}`,
  // Named outright. "The attached photo" and "the attached label" are not here: people say that of what the photo shows.
  `(?<!\\b(?:this|it|photo|picture|image) (?:(?:as|is) )?)\\bthe reference (?:image|photo|photograph|picture|pic)\\b`,
  `\\b(?:my (?:attached|uploaded)|the uploaded) (?:logo|graphic|artwork|label|sticker)\\b`,
  `\\b(?:add|put|place|insert|use|apply|paste|overlay) the attached (?:logo|graphic|artwork|label|sticker)\\b`,
].map(source => new RegExp(source, 'iu'));

/** Nothing but "this" to go by. With an area marked, "this" is the mark. */
const LIKE_THIS = /^make (?:it|this|(?:the|my) (?:photo|picture|image)) (?:(?:look|feel) )?(?:(?:more|just|exactly) )?like this[.!]*$/iu;

/** Words for several photos: there "this image" is the open one, and a set takes no added image. */
const SEVERAL = /\b(?:others|the rest|every|each|these|those|them|both|photos|images|pictures|pics|shots)\b/iu;

/** What people say before the request itself. */
const LEAD = /^(?:(?:please|now|ok|okay|hey|hi|just|(?:can|could|would) you|(?:try|i (?:want|need|would like)|i['’]d like) to)\b[ ,]*)+/iu;

/** The sentences the box writes for an added image (`askReferenceUseText`), always after any words of the person's own. */
const WRITTEN = Object.values(ASK_REFERENCE_DROP_COPY.uses).map(use => use.sentence);

export function askWordsNeedPicture(words: string, areaMarked = false): boolean {
  const said = words.trim().replace(/\s+/gu, ' ');
  if (WRITTEN.some(sentence => said.endsWith(sentence))) return true;
  const text = said.replace(LEAD, '');
  if (text.length === 0 || SEVERAL.test(text)) return false;
  return NEEDS_PICTURE.some(pattern => pattern.test(text)) || !areaMarked && LIKE_THIS.test(text);
}
