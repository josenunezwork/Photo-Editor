/**
 * Words that ask for no change to the photo: a question, a report of what was done, an order to the app itself. Each can
 * hold the verb of a wish ("do you delete my photos?", "you removed the wrong lamp", "delete this layer"), and a paid
 * card that opens for it answers something nobody asked.
 */
const POLITE = /^(?:(?:please|pls|plz|now|then|and|also|ok(?:ay)?|hey|hi|just)\b[\s,]*|(?:can|could|would|will) (?:you|u)\s+(?:please\s+)?|i(?:'d| would) like (?:you )?to\s+|i want (?:you )?to\s+|let(?:'s| us)\s+|help me\s+)+/u;
const POLITE_END = /(?:[\s,.!?]|\b(?:please|pls|plz|thanks|thank you)\b)+$/u;
const lower = (words: string) => words.normalize('NFKC').replace(/[\u2018\u2019]/gu, "'").toLowerCase().replace(/\s+/gu, ' ').trim();

/** The words without what is only polite. */
export const bareRequest = (words: string) => lower(words).replace(POLITE, '').replace(POLITE_END, '');

const THE = '(?:the|his|her|its|their|my|our|your|this|that|these|those|all|both|every|each)';
const THE_APP = '(?:google|gemini|ask|the (?:app|ai|engine|image engine|model|program)|this (?:app|ai|program|tool))';

const LEAD = /^(?:(?:please|pls|plz|now|then|and|also|so|but|ok(?:ay)?|hey|hi|hello|well|wait|sorry|just)\b[\s,.!]*)+/u;
const QUESTION = new RegExp('^(?:' + [
  "(?:what|who|whose|when|where|why|which|how)(?:'s|'re|'d|'ll)?",
  "(?:is|are|was|were|am|does|did|has|had|should|shall|may|might|must)(?:n't)?",
  "(?:do|don't|have|haven't) (?:you|i|we|they)",
  // "Can you remove the lamp" and "can this be blue" are wishes; "can it remove people" and "can I remove it" are not.
  `(?:can|could|will|would)(?:n't)? (?:${THE_APP}|they|(?:it|this|that)(?! (?:\\S+ ){0,3}be\\b)|i(?! (?:please )?(?:have|get|see)\\b))`,
  '(?:will|would) (?:it|this|that|i|we)',
  '(?:will|would) you (?:keep|rather|recommend|suggest|say|store|share|sell|see)',
  '(?:tell|show) me (?:what|how|why|where|when|who|which|if|whether|about)', 'explain', "i(?:'m| am)? wonder(?:ing)?",
].join('|') + ')\\b', 'u');

const DONE = "(?:removed|erased|deleted|took|taken|cleared|cut|changed|made|put|added|replaced|swapped|moved|painted|turned|did(?:n't| not)?|gave|left|lost|kept|missed|forgot|ruined|broke|destroyed|messed|cropped|blurred|covered|asked|meant|said|told)";
const REPORTS = [
  // "You removed the wrong lamp", "it changed my face", "I never asked for that".
  new RegExp(`^(?:you|it|that|this|i|we|he|she|they|${THE_APP})(?:'ve|'d)? (?:(?:have|has|had|just|already|also|only|never|still|even|really|somehow|accidentally) )*${DONE}\\b`, 'u'),
  // "The lamp is gone", "the people were removed".
  new RegExp(`^${THE}(?: \\S+){1,4}? (?:(?:is|are|was|were|has been|have been|got) (?:\\S+ )?(?:gone|removed|missing|erased|deleted|replaced|moved|different)|(?:has |have )?(?:disappeared|vanished)|looks? different)\\b`, 'u'),
];

/** The app's own things. The same word can name one in the photo: a layer of snow, a file cabinet, the folder on the desk. */
const OWN = '(?:layers?(?! (?:of|cakes?)\\b)|selections?(?! of\\b)|masks?|settings|preferences|chats?(?! bubbles?\\b)|projects?|folders?|files?(?! cabinets?\\b))';
const PLACES_OF_THE_APP = `(?:${OWN}|albums?|library|gallery|computer|desktop|laptop|phone|cloud|disk|drive|app|tabs?|groups?(?! of\\b)|grid|(?<=\\b(?:new|another|separate|second|other|different) )window)`;
const IN_THE_PHOTO = `(?:masks?|folders?|files?|projects?) (?:on|off|under|beside|behind|near|by|from|in|at|over|above|against|next to|in front of) (?:${THE}|an?) (?!(?:\\S+ )?${PLACES_OF_THE_APP}\\b)\\S+`;
const BODY = '(?:him|her|them|me|us|everyone|everybody|m[ae]n|wom[ae]n|person|people|boys?|girls?|kids?|child(?:ren)?|dogs?|cats?|nurses?|doctors?)';
/** "Draw a mask around the woman" is no mask she wears. */
const WORN = `(?:face|surgical|medical|gas|ski|diving|sleep(?:ing)?|halloween|party|carnival|cloth|paper)[- ]masks?|(?:his|her|their)(?: \\S+)? masks?|masks? (?:on|to) (?:the |this |that )?${BODY}|\\b${BODY}\\b(?: \\S+){0,4} masks?`;
const THINGS_IN_THE_PHOTO = new RegExp(`\\b(?:${WORN}|${IN_THE_PHOTO})\\b`, 'gu');
const FOR_WHAT = /\bfor (?:my|our|the|this|an?) (?:\S+ ){0,2}(?:projects?|folders?|files?|chats?)\b/gu;
const withoutTheirNames = (words: string) => words.replace(FOR_WHAT, 'for it').replace(THINGS_IN_THE_PHOTO, 'the thing');
const HOLDS_ITS_OWN = new RegExp(`\\b${OWN}\\b`, 'u');

const ANY = '(?:(?:the|this|that|my|our|your|these|those|all|an?|another|one|more|some|new|last|next|other|whole|entire|old|first|current|original|top|bottom|left|right|active|selected|of) )*';
const PHOTO = '(?:photo|image|picture|pic|shot)s?';
const ORDER = '^(?!(?:i|you|he|she|it|we|they|this|that|the|a|an|my|our|for)\\b)(?:get rid of|\\S+(?: (?:up|out|off|on|down))?)';
const ORDERS_TO_THE_APP = [
  new RegExp(`${ORDER} ${ANY}(?:\\S+ ){0,2}${OWN}\\b`, 'u'),
  new RegExp(`${ORDER} (?:it|this|that|them|these|those|everything|${ANY}${PHOTO}) (?:to|in|into|on|onto|as|from) ${ANY}(?:\\S+ )?${PLACES_OF_THE_APP}\\b`, 'u'),
  new RegExp(`^(?:open|close|reopen|quit|show(?: me)?|hide|toggle|reset|turn(?: on| off)?) ${ANY}(?:\\S+ )?(?:panels?|sidebar|toolbars?|rulers?|guides?|grids?|snapping|histogram|sound|history|conversation|notifications?|document|original|app|image engine|planner|before|after)(?: (?:on|off|away|now|again))?$`, 'u'),
  new RegExp(`^(?:clear|delete|remove|get rid of|change|switch|rename|reset|take(?: off)?|turn(?: on| off)?) ${ANY}(?:\\S+ )?(?:rulers?|guides?|theme|dark mode|light mode|language|zoom|history|conversation|account|password|presets?|filters?|effects?|adjustments?|favou?rites?|bookmarks?|comments?|canvas|document|file ?name)(?: (?:on|off|away|now|again|(?:to|into|as|with) .+))?$`, 'u'),
  new RegExp(`^add ${ANY}(?:rulers?|guides?|grids?)\\b|^(?:add|give|set|make)\\b.* (?:favou?rites?|bookmarks?|comments?|rating|download link|zoom(?: to .+)?|as (?:the|my) (?:\\S+ )?(?:cover|thumbnail|wallpaper|default))$|^give (?:it|this|me) (?:an? )?(?:name|title|copy|original|the original)$`, 'u'),
  // The photo itself, not a picture in it: "delete this photo", "add another image". One may hang on the wall: "remove the picture".
  new RegExp(`^(?:delete|clear|discard|add|insert|place|import|upload|open|close|reopen|save|share|send|export|print|duplicate|rename|show(?: me)?) ${ANY}${PHOTO}(?: (?:here|away|now|again|permanently|forever|in the (?:middle|cent(?:er|re))))?$|^remove ${ANY}(?:photo|image|pic|shot)s?$`, 'u'),
  new RegExp(`^(?:replace|swap|exchange) ${ANY}${PHOTO}(?: (?:with|for|by) .+)?$`, 'u'),
  /^(?:undo|delete|remove|clear|discard|reverse|revert|cancel|get rid of|take)\b.* (?:changes?|edits?|steps?)(?: (?:out|away|back))?$|^(?:clear|delete) (?:everything|all|it all)$/u,
  /^(?:hang|hold) on(?: (?:a|one) (?:second|sec|minute|moment))?$/u,
];
const ordersTheApp = (clause: string) => { const order = withoutTheirNames(bareRequest(clause)); return ORDERS_TO_THE_APP.some(pattern => pattern.test(order)); };

const clausesOf = (words: string) => lower(words).split(/[,;.!?]+(?:\s+|$)|\s+(?:and|but|so|then|because)\s+/u).map(clause => clause.replace(LEAD, '')).filter(clause => clause !== '');
const isNoChange = (clause: string) => QUESTION.test(clause) || REPORTS.some(pattern => pattern.test(clause)) || ordersTheApp(clause);
const EDIT = /^(?:add|blur|brighten|change|clean|clear|close|crop|cut|darken|draw|erase|fill|fix|get rid|give|lighten|make|move|open|paint|put|place|remove|replace|rotate|set|sharpen|straighten|swap|take|turn|warm)\b/u;

/** Whether nothing in the words asks for a change to the photo. "The lamp is gone, bring in a plant" does. */
export function asksForNoChange(words: string): boolean {
  const [first, ...rest] = clausesOf(words);
  return first !== undefined && isNoChange(first) && !rest.some(clause => EDIT.test(bareRequest(clause)) && !isNoChange(clause));
}

/** Of such words, a report: "you missed a spot". The planned way reads one beside the result it is about. */
export function reportsWhatWasDone(words: string): boolean {
  const [first] = clausesOf(words);
  return first !== undefined && REPORTS.some(pattern => pattern.test(first));
}

/** Of such words, an order to the app: "delete this layer". One of its own tools may do it. */
export function ordersTheAppItself(words: string): boolean {
  const [first] = clausesOf(words);
  return first !== undefined && !QUESTION.test(first) && ordersTheApp(first);
}

/** Whether the words name one of the app's own things anywhere: "remove the logo with a mask". No single picture is made from those. */
export function namesTheAppsOwn(words: string): boolean {
  return HOLDS_ITS_OWN.test(withoutTheirNames(lower(words)));
}
