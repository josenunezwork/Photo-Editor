/**
 * What a request's words say about an added image: "match the look of this image", "use this photo as the background".
 *
 * People call the open photo "this image" and "the reference photo" too, and no word tells the two apart: "use this
 * photo as the background, and add a big title" is about the open one. So a request needs an added image
 * (`askWordsNeedPicture`) only when it says nothing else, from its first word to its last. The host refuses such a
 * request (`engineHandOff.ts`), and a wrong yes refuses a good one: never look for these phrases inside a longer request
 * there, and name what a phrase may be about instead of listing what it may not.
 */
const NOUN = '(?:image|photo|photograph|picture|pic|screenshot|reference)';
const ADDED = '(?:attached|added|uploaded|reference)';
const PICTURE = `(?:(?:this|that)(?: ${ADDED})? ${NOUN}|(?:the|my) ${ADDED} ${NOUN}|the reference)`;
const STYLE = '(?:look|style|mood|feel|vibe|aesthetic|palette|grade|grading)';
const LOOK = `(?:${STYLE}|colou?rs?|tones?|light|lighting)`;
const LOOKS = `(?:(?:overall|general|exact|same|whole|warm|cool|soft|colou?r) )?${LOOK}(?: and (?:the )?${LOOK})?`;
/** The open photo as a whole. A part of it, or something put on it, may be meant to fit the open photo itself. */
const PHOTO = '(?:it|this|(?:this|the|my) (?:photo|photograph|picture|image)|the (?:room|scene))';
const MORE = '(?:(?:(?:much|a (?:bit|little|lot)) )?more |a (?:bit|little|lot) |exactly |just |really )?';
const LIKE = `${MORE}(?:like|similar to) ${PICTURE}`;
/** What a picture can cover or stand behind in a photo. */
const THING = '(?:mug|cup|shirt|t-shirt|bag|box|bottle|can)';
const PLACE = `(?:background|backdrop|sky|wall|floor|window|door|table|shelf|billboard|poster|sign|label|logo|${THING})`;
const ONTO = `(?:to|on|onto|in|into|over) (?:the|my) (?:${PLACE}|screen|photo|photograph|picture|image|scene)`;

const TAKES_PICTURE: readonly string[] = [
  `(?:(?:i (?:want|need|would like)|i['’]d like) ${PHOTO} to|${PHOTO} (?:should|must|has to|needs to)) (?:look|feel|be) ${LIKE}`,
  `(?:make|get|have) ${PHOTO} (?:to )?(?:look|feel) ${LIKE}`,
  `(?:make|edit|grade|style|light|colou?r|tone|do|get|turn) ${PHOTO} ${LIKE}`,
  `(?:(?:i (?:want|need|would like)|i['’]d like|use|apply|give ${PHOTO}) )?(?:the )?(?:exact )?same ${LOOKS} (?:as|like) (?:in )?${PICTURE}`,
  `make (?:${PHOTO}|(?:the|its) ${LOOKS}) (?:(?:look|feel) )?(?:exactly )?the same as (?:in )?${PICTURE}`,
  `(?:match|mimic|borrow|use|apply) (?:the |its )?${LOOKS} (?:of|from) ${PICTURE}(?: (?:to|on|onto) ${PHOTO})?`,
  `(?:copy|take|transfer) (?:the |its )?${LOOKS} (?:of|from) ${PICTURE} (?:to|on|onto) ${PHOTO}`,
  `match ${PICTURE}(?:['’]s ${LOOKS})?`,
  `match (?:${PHOTO}|(?:the|its) ${LOOKS}) (?:to|with) ${PICTURE}`,
  `make ${PHOTO} match ${PICTURE}(?:['’]s ${LOOKS})?`,
  `use ${PICTURE} (?:as|for|like) (?:(?:the|a|an|its) )?(?:new )?(?:background|backdrop|reference|guide|inspiration|style|look|sky|texture|overlay)`,
  `(?:replace|swap|fill|cover|change) (?:the|its) ${PLACE} (?:with|to) ${PICTURE}`,
  `(?:add|insert|paste|overlay) ${PICTURE}(?: ${ONTO})?`,
  `(?:put|place|drop|blend) ${PICTURE} (?:in the background|(?:in|into|inside|on|onto|over) (?:the|my) (?:photo|photograph|picture|image|scene))`,
  `(?:put|place) ${PICTURE} behind (?:me|us|him|her|them|the (?:subject|person|people|man|woman|product|${THING}))`,
  `(?:add|put|place|insert|use|apply|paste|overlay) (?:the|my) (?:attached|uploaded) (?:logo|graphic|artwork|label|sticker)(?: ${ONTO})?`,
];
const ANY = `(?:${TAKES_PICTURE.join('|')})`;

/** What people say around a request without asking for anything more. */
const LEAD = '(?:(?:please|now|ok|okay|hey|hi|just|(?:can|could|would) you|(?:try|i (?:want|need|would like)|i[\'’]d like) to)[ ,]+)*';
const CLOSE = '(?:,? (?:please|thanks|thank you|exactly|as closely as (?:possible|you can)))*[ .!?]*';

const ONLY_TAKES_PICTURE = new RegExp(`^${LEAD}${ANY}${CLOSE}$`, 'iu');
/** Nothing but "this" to go by. With an area marked, "this" is the mark. */
const ONLY_LIKE_THIS = new RegExp(`^${LEAD}make ${PHOTO} (?:(?:look|feel) )?(?:(?:more|just|exactly) )?like this${CLOSE}$`, 'iu');
const TAKES_PICTURE_SOMEWHERE = new RegExp(`\\b${ANY}(?=$|[^\\w ]| (?:and|but|with|except|please|exactly)\\b)`, 'iu');

const plain = (words: string): string => words.trim().replace(/\s+/gu, ' ');

/** Whether the request is only to take something from an image, so without one there is nothing to do. In doubt, no. */
export function askWordsNeedPicture(words: string, areaMarked = false): boolean {
  const said = plain(words);
  return ONLY_TAKES_PICTURE.test(said) || !areaMarked && ONLY_LIKE_THIS.test(said);
}

/** Whether an image that was added may go with the request: some part of it takes something from one. Never a reason to refuse. */
export const askWordsTakePicture = (words: string): boolean => TAKES_PICTURE_SOMEWHERE.test(plain(words));
