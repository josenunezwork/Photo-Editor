import { stripPoliteClosing, stripPoliteLead } from '@/lib/command/requestNormalizer';
import { actsOnTheService } from './serviceRequest';

/**
 * Words that ask for no change to the photo: a question, a report of what was done, an order to the app itself. Each can
 * hold the verb of a wish ("do you delete my photos?", "you removed the wrong lamp", "delete this layer"), and a paid
 * card that opens for it answers something nobody asked.
 */
const POLITE = /^(?:(?:please|pls|plz|now|then|and|also|ok(?:ay)?|just)\b[\s,]*|(?:(?:can|could|would|will) (?:you|u)|(?:can|could) we)\s+(?:please\s+)?|i(?:'d| would) like (?:you )?to\s+|i want (?:you )?to\s+|let(?:'s| us)\s+|help me\s+)+/u;
const TRAILING_PUNCT = /[\s,.!?]+$/u;
const lower = (words: string) => words.normalize('NFKC').replace(/[\u2018\u2019]/gu, "'").toLowerCase().replace(/\s+/gu, ' ').trim();


const THE = '(?:the|his|her|its|their|my|our|your|this|that|these|those|all|both|every|each)';
const THE_APP = '(?:google|gemini|ask|the (?:app|ai|engine|image engine|(?:ai |image )model|program)|this (?:app|ai|program|tool))';

const LEAD = /^(?:(?:please|pls|plz|now|then|and|also|so|but|ok(?:ay)?|well|wait|sorry|just)\b[\s,.!]*)+/u;
/** "Is it possible to remove the lamp?": the verb that follows says whether it is a wish. */
const ASKS_TO = /^(?:(?:(?:is|would|could) (?:it|this|that) (?:be )?possible|is there (?:a|any) way|are you able|would it work) (?:for (?:you|us) )?to|do you think (?:you|we) (?:can|could)|what if (?:you|we)|why not) /u;
const stripLead = (clause: string): string => {
  let rest = clause;
  for (let before = ''; before !== rest;) {
    before = rest;
    rest = stripPoliteLead(rest, true).replace(LEAD, '');
  }
  return rest;
};
/** The words without what is only polite. "Is it possible to add a boat" is as polite as "could you". */
export const bareRequest = (words: string) => stripPoliteClosing(
  stripPoliteLead(stripPoliteLead(lower(words), true).replace(POLITE, '').replace(ASKS_TO, '').replace(POLITE, ''), true),
).replace(TRAILING_PUNCT, '');
const SUGGESTS = new RegExp(`^(?:what if (?!my photos?\\b|the app\\b).+ (?:was|were|had|looked)|(?:how|what) about (?:an?|some|no)|(?:can|could) (?!${THE_APP}\\b)${THE} (?!(?:photo|image|picture)s?\\b).+ (?:be|have|look|wear)) `, 'u');
const QUESTION = new RegExp('^(?:' + [
  "(?:what|who|whose|when|where|why|which|how)(?:'?s|'?re|'d|'ll)?",
  "(?:is|are|was|were|am|does|did|has|had|should|must)(?:n't)?",
  'shall (?!we\\b)|may (?!i (?:please )?(?:have|get|see)\\b)|might (?!it (?:\\S+ ){0,3}(?:be|have|look)\\b)',
  "(?:do|don't|have|haven't) (?:you|i|we|they)",
  // "Can you remove the lamp", "could it have a blue sky" and "can the model wear sunglasses" are wishes; "can it remove people" is not.
  `(?:can|could)(?:n't)? (?:${THE_APP}|they(?! (?:be|look|wear)\\b)|(?:it|this|that)(?! (?:\\S+ ){0,3}(?:be|become|have|get|look)\\b)|i(?! (?:please )?(?:have|get|see)\\b))`,
  `(?:will|would)(?:n't)? (?:${THE_APP}|they|it|this|that|i|we)`,
  '(?:will|would) you (?:keep|rather|recommend|suggest|say|store|share|sell|see)',
  '(?:will|would) (?:an?|the) .+ (?:look|work|be|seem|feel) better\\??$',
  '(?:tell|show) me (?:what|how|why|where|when|who|which|if|whether|about)', 'explain', "i(?:'m| am| was)? wonder(?:ing)?(?! if (?:you|we|it|this) (?:can|could|would|might)\\b)",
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
/** "Draw a mask around the woman" is no mask she wears; "take off the mask" and "remove the mask" are. */
const WORN = `(?:face|surgical|medical|gas|ski|diving|sleep(?:ing)?|halloween|party|carnival|cloth|paper|oxygen|scuba|welding|hockey|venetian|masquerade|costume|eye|kn95|n95)[- ]masks?`
  + `|(?:his|her|their)(?: \\S+)? masks?|masks? (?:on|to) (?:the |this |that )?${BODY}|\\b${BODY}\\b(?: \\S+){0,4} masks?`
  + `|(?:take|pull|lift|slip|peel|strip|rip) off (?:${THE}|an?) (?:\\S+ )?masks?|remove (?:the|this|that) masks?`
  + `|(?:take|pull|lift|slip|peel|strip|rip) (?:${THE}|an?) (?:\\S+ )?masks? (?:off|down)`
  + `|(?:wear(?:ing)?|put(?:ting)? on) (?:${THE}|an?) (?:\\S+ )?masks?`;
/** The last one is what lies in the selection: "fill the selection with grass". */
const THINGS_IN_THE_PHOTO = new RegExp(`\\b(?:${WORN}|${IN_THE_PHOTO}|(?<=(?:fill|paint|change|replace|swap) )the selections?(?= \\S))\\b`, 'gu');
const FOR_WHAT = /\bfor (?:my|our|the|this|an?) (?:\S+ ){0,2}(?:projects?|folders?|files?|chats?)\b/gu;
const withoutTheirNames = (words: string) => words.replace(FOR_WHAT, 'for it').replace(THINGS_IN_THE_PHOTO, 'the thing');
const HOLDS_ITS_OWN = new RegExp(`\\b${OWN}\\b`, 'u');

/**
 * What a person asks the app for and no photo is meant: each is the whole wish, so "give the man a brush", "put a brush in
 * the jar" and "remove the QR code" stay wishes for a picture. Add only words that a command answers: with neither a
 * picture nor a tool, Ask offers the image engine's longer and dearer way.
 */
const ASKS_FOR_THE_APPS_OWN = [
  /^give me (?:(?:an?|the|my) (?:brush|eraser|lasso|magic wand|pencil|pen|clone stamp|healing brush|paint bucket)(?: tool)?|the (?:magnifying glass|colou?r picker|(?:move|hand|text|type|zoom|gradient|healing|sponge|smudge|shape|marquee|history brush|bucket) tool))$/u,
  /^show(?: me)? the grid between (?:the )?pixels$/u,
  /^(?:add|put|place|insert|make|create|give)(?: (?:me|it))? an? qr cod(?:e)?(?: (?:on|to) (?:it|(?:the|this|my) (?:photo|image|picture)))?$/u,
];

const ANY = '(?:(?:the|this|that|my|our|your|these|those|all|an?|another|one|more|some|new|last|next|other|whole|entire|old|first|current|original|top|bottom|left|right|active|selected|of) )*';
const PHOTO = '(?:photo|image|picture|pic|shot)s?';
const UI_PANEL = '(?:(?!(?:solar|electric(?:al)?|wood(?:en)?|glass|metal)\\b)\\S+ )?panels?';
const UI_GUIDE = '(?:(?:smart|snap|ruler|cent(?:er|re)|margin|layout|alignment) )?guides?|(?:(?:pixel|crop|snap|guide|overlay|layout|alignment) )?grids?';
const ORDER = '^(?!(?:i|you|he|she|it|we|they|this|that|the|a|an|my|our|for)\\b)(?:get rid of|\\S+(?: (?:up|out|off|on|down))?)';
const ORDERS_TO_THE_APP = [
  new RegExp(`${ORDER} ${ANY}(?:\\S+ ){0,2}${OWN}\\b`, 'u'),
  new RegExp(`${ORDER} (?:it|this|that|them|these|those|everything|${ANY}${PHOTO}) (?:to|in|into|on|onto|as|from) (?!an? (?:\\S+ )?(?:library|gallery|computer|desktop|laptop|phone|cloud)\\b)${ANY}(?:\\S+ )?${PLACES_OF_THE_APP}\\b`, 'u'),
  new RegExp(`^(?:open|close|reopen|quit|show(?: me)?|hide|toggle|reset|turn(?: on| off)?) ${ANY}(?:${UI_PANEL}|sidebar|toolbars?|rulers?|${UI_GUIDE}|snapping|histogram|sound|(?:(?:edit|undo) )?history|conversation|notifications?|document|original(?: (?:photo|image|picture|version))?|app|image engine|planner|(?:before|after)(?: view)?)(?: (?:on|off|away|now|again))?$`, 'u'),
  new RegExp(`^(?:clear|delete|remove|get rid of|change|switch|rename|reset|take(?: off)?|turn(?: on| off)?) ${ANY}(?:rulers?|${UI_GUIDE}|(?:(?:app|ui|colou?r) )?theme|dark mode|light mode|language|zoom|(?:(?:edit|undo) )?history|conversation|account|password|presets?|filters?|effects?|adjustments?|favou?rites?|bookmarks?|comments?|canvas|document|file ?name)(?: (?:on|off|away|now|again|(?:to|into|as|with) .+))?$`, 'u'),
  new RegExp(`^add ${ANY}(?:rulers?|${UI_GUIDE})\\b|^(?:add|give|set|make)\\b.* (?:favou?rites?|bookmarks?|comments?|rating|download link|zoom(?: to .+)?|as (?:the|my) (?:\\S+ )?(?:cover|thumbnail|wallpaper|default))$|^give (?:it|this|me) (?:an? )?(?:name|title|copy|original|the original)$`, 'u'),
  // The photo itself, not a picture in it: "delete this photo", "add another image". One may hang on the wall: "remove the picture", "replace the picture with a mirror".
  new RegExp(`^(?:delete|clear|discard|add|insert|place|import|upload|open|close|reopen|save|share|send|export|print|duplicate|rename|show(?: me)?) ${ANY}${PHOTO}(?: (?:here|away|now|again|permanently|forever|in the (?:middle|cent(?:er|re))))?$|^remove ${ANY}(?:photo|image|pic|shot)s?$`, 'u'),
  new RegExp(`^(?:replace|swap|exchange) (?:${ANY}(?:photo|image|pic|shot)s?|(?:this|that|my|our) picture)(?: (?:with|for|by) ${ANY}(?:${PHOTO}|files?|ones?|versions?|originals?))?$`, 'u'),
  /^(?:undo|reverse|revert|cancel)\b.* (?:changes?|edits?|steps?)(?: (?:out|away|back))?$|^(?:delete|remove|clear|discard|get rid of|take)\b.* (?:(?:changes?|edits?)|(?:last|previous|prior|recent|latest|earlier|all|my|our|this|that|these|those|edit(?:ing)?|history)(?: \S+)? steps?)(?: (?:out|away|back))?$|^(?:clear|delete) (?:everything|all|it all|.+ steps?)$/u,
  /^(?:hang|hold) on(?: (?:a|one) (?:second|sec|minute|moment))?$/u,
];
const ordersTheApp = (clause: string) => { const order = withoutTheirNames(bareRequest(clause)); return ORDERS_TO_THE_APP.some(pattern => pattern.test(order)) || actsOnTheService(order); };

const clausesOf = (words: string) => lower(words).split(/[,;:.!?—]+(?:\s+|$)|\s+[-–]\s+|\s+(?:and|but|so|then|because)\s+/u).map(stripLead).filter(clause => clause !== '');
/** Verbs that change a photo. After a question only they make a wish: "do you delete my photos? I need them" asks for none. */
const EDIT = /^(?:add|adjust|airbrush|align|apply|balance|blend|blur|boost|brighten|bring|center|centre|change|clean|clear|clone|close|colou?r(?:i[sz]e)?|comb|convert|cover|crop|cut|darken|declutter|decorate|deepen|delete (?=(?:the|this|that|these|those|his|her) )|denoise|desaturate|dim|draw|dress|dye|enhance|enlarge|erase|expand|extend|fill|fix|flip|fold|get (?=rid\b|.+ (?:off|out|away)\b)|give (?!me\b)|have (?=.+ (?:removed|added|changed)\b)|heal|hide|improve|increase|inpaint|insert|iron|lift|lighten|lower|make|melt|mend|mirror|move|open|outpaint|paint|patch|peel|photoshop|place|polish|pull|push|put|raise|re-?paint|recolou?r|reduce|relocate|remove|repair|replace|reposition|restore|restyle|retouch|rotate|saturate|scrub|set|sharpen|shave|shift|shrink|smooth|soften|straighten|stretch|surround|swap|switch|take|tidy|tie|tilt|tint|tone|transform|trim|turn|unfold|untie|unwrap|warm|wash|whiten|widen|wipe|wrap)\b/u;
/** After a story ("I took this at night") a wish needs none of them: "I want it sunny", "it should look green". */
const WISH = /^(?:(?:(?:i|we)(?:'d| would)|would) (?:like|love)|(?:(?:i|we) )?(?:(?:don't|do not) )?(?:want|need|wish)|show|get|give|.+ (?:should(?:n't)?|needs?|must|has to|have to)|(?:a (?:bit|little|touch) )?(?:more|less|brighter|darker|warmer|cooler|lighter|sharper|softer|smoother|cleaner|clearer))\b/u;
/** Undo has these; no picture is made for them. */
const BACK = /^(?:undo|revert)\b|(?<!\b(?:the|his|her|its|my) )\bback\b|\boriginal\b/u;
const changesThePhoto = (clause: string) => EDIT.test(bareRequest(clause)) && !ordersTheApp(clause);
const isPoliteWish = (clause: string) => !BACK.test(clause) && (SUGGESTS.test(clause) || ASKS_TO.test(clause) && changesThePhoto(clause.replace(ASKS_TO, '')));
const isReport = (clause: string) => REPORTS.some(pattern => pattern.test(clause));
const isNoChange = (clause: string) => !isPoliteWish(clause) && (QUESTION.test(clause) || isReport(clause) || ordersTheApp(clause));
/** A verb with nothing to act on is no wish: "what is the difference between remove and heal". */
const hasWish = (clause: string, afterStory: boolean) => clause.includes(' ') && !isNoChange(clause) && !BACK.test(clause) && (isPoliteWish(clause) || changesThePhoto(clause) || afterStory && WISH.test(clause));

/** Whether nothing in the words asks for a change to the photo. "The lamp is gone, bring in a plant" does. */
export function asksForNoChange(words: string): boolean {
  const [first, ...rest] = clausesOf(words);
  return first !== undefined && isNoChange(first) && !rest.some(clause => hasWish(clause, isReport(first)));
}

/** Of such words, a report: "you missed a spot". The planned way reads one beside the result it is about. */
export function reportsWhatWasDone(words: string): boolean {
  const [first] = clausesOf(words);
  return first !== undefined && isReport(first);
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

/** Whether the whole wish is for one of the app's own things: "give me a brush". */
export function asksForTheAppsOwn(words: string): boolean {
  const asked = bareRequest(words);
  return ASKS_FOR_THE_APPS_OWN.some(pattern => pattern.test(asked));
}
