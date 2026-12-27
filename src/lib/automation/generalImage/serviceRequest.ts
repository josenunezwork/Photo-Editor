/**
 * What the verb of a request acts on. "Remove my photo from your servers" has the verb of an edit and the photo in it, and
 * yet nothing seen in a photo would change: it is about the app, the account or the firm behind it.
 */

/** Nothing of these can be seen in a photo, so an order about one is about the app, wherever it stands in the words. */
const SERVICE = '(?:accounts?|subscriptions?|memberships?|passwords?|passcodes?|user ?names?|log-?ins?|sign-?ins?|billing|payments?|refunds?|discounts?|coupons?|currency|api keys?|data|metadata|privacy|personal (?:data|info(?:rmation)?|details)|consent|permissions?|access'
  + '|servers|databases?|back-?ups?|cloud storage|internet|web ?sites?|app|application|software|programs?|updates?|plug-?ins?|features?|functionality|settings?|options?|preferences|short-?cuts?|hot-?keys?|key ?bindings?|tool ?bars?|side ?bars?|menu bars?|(?:dark|light|night|offline) mode'
  + '|notifications?|newsletters?|mailing lists?)';
const NEVER_SEEN = `(?:${SERVICE}|(?:undo|redo|save|share|export|import|delete|search|settings|login) buttons?|(?:log-?in|sign-?in|start|settings|pricing) (?:screen|page)s?|(?<=\\bthis )tool|(?<!(?:solar|electric|electrical|wood|wooden|glass|metal|wall|roof|door|control) )panels?`
  + '|languages?|translations?|units?|limits?|sounds?|pop-?ups?|ads|adverts|tutorials?|support|auto-?save|sync(?:ing)?|analytics|tracking|e-?mail address(?:es)?|adress|way|ability|possibility|money|time|minute|moment|second|hints?|tips?|advice|feedback|examples?|reasons?|suggestions?|explanations?|instructions?|crash(?:es)?|lag)';
/** One of these is the app's only when somebody says whose it is: "my name", but a name on a sign. */
const OF_THE_PERSON = '(?:my|our) (?:\\S+ )?(?:e-?mails?|name|profile|history|cookies|details|info(?:rmation)?|card|plan|trial|credits?|team|uploads?|downloads?)';
/** The photo as a file, and not somebody or something in it. */
const THE_FILE = '(?:it|this|that|them|these|those|everything|(?:(?:the|this|that|my|our|all|any|every|these|those|of|old|other|whole) )*(?:photo|image|picture|pic|shot|upload|copy|copie|file)s?)';
const KEPT_AT = '(?:servers?|databases?|systems?|cloud|internet|web|sites?|websites?|google|gemini|app|account|history|storage|gallery|billing|record|log|training|company|platform|device|computer|phone)';
/** Between a verb and what it acts on: "turn off", "get rid of", "make me". */
const VERB = '\\S+(?: (?:up|out|off|on|down|in|back|rid of))?(?: (?:me|us))?';
const DETERMINER = '(?:(?:the|a|an|this|that|these|those|my|our|its|all|any|some|more|another|other|new|extra|of|no|every|each|full|few) )*';
/** A noun that goes on is another thing: a data cable, a settings dial, an app icon. */
const HEAD_ENDS = '(?=$|[,.!?;]| (?:to|into|from|for|so|if|when|as|with|without|in|on|at|about|of|by|please|now|again|here|too|instead|be|run|work|load|open|start|stop|look|more|less|easier|faster|free|cheaper|available|\\S+er|and|or|that|which|you|i|we)\\b)';

/** Where a thing stands that can be photographed: "change the language on the sign". */
const IN_THE_PHOTO = new RegExp(`\\b(?:on|in|at|off|from|behind|beside|under|over|above|near|next to|in front of) (?:the|a|an|this|that|his|her|their|its) (?!(?:\\S+ )?(?:${NEVER_SEEN}|${KEPT_AT}|tool|menu|left|right|top|bottom|side|corner)\\b)\\S+`, 'u');

const ACTS_ON_THE_SERVICE = [
  new RegExp(`^${VERB} ${DETERMINER}(?:(?!(?:to|into|from|on|in|at|with|of|like|for)\\b)\\S+ ){0,2}?(?:${NEVER_SEEN}|${OF_THE_PERSON})${HEAD_ENDS}`, 'u'),
  new RegExp(`^${VERB} ${OF_THE_PERSON}${HEAD_ENDS}`, 'u'),
  // Tools somebody brings along, the language of the app and the screens it runs on. With a place after them ("to the desk") they are things again.
  new RegExp(`^(?:add|import|install|load|upload|use) (?:my|our) own (?:\\S+ )?(?:brushes|presets|filters|looks|fonts|swatches|gradients|luts)${HEAD_ENDS}`, 'u'),
  /^(?:add|get|have|offer|support) (?:an? |the )?(?:english|spanish|french|german|italian|portuguese|dutch|polish|turkish|russian|ukrainian|arabic|hebrew|hindi|chinese|japanese|korean) (?:version|edition|interface)(?=$|[,.!?;])/u,
  /^(?:add|connect|get|have|support|use) (?:an? |the |my )?(?:second|external|dual|multiple|two) (?:monitor|display|screen)s?(?=$|[,.!?;])/u,
];
/** These end the question whatever stands beside them: where the photo lies as a file, and what belongs to whoever is asked. */
const LEAVES_THE_PHOTO = [
  new RegExp(`^${VERB} ${THE_FILE} (?:\\S+ )?(?:from|off|out of|in|on|to|onto|into|at|with) (?:(?:the|your|this|my|our|any|all|every) )*(?:\\S+ )?${KEPT_AT}(?=$|[,.!?;]| (?:and|so|please|now|when|after|if|once)\\b)`, 'u'),
  new RegExp(`\\b(?:from|off|out of|in|on|to|onto|into|at|with) (?:(?:the|my|our) )?(?:(?:billing|account|payment|settings|profile|pricing|login|privacy) \\S+|google|gemini|servers|(?:the )?internet)(?=$|[,.!?;]| (?:and|so|please|now|when|after|if|once)\\b)`, 'u'),
  new RegExp(`\\b(?:from|off|out of|in|on|to|onto|into|at) ${DETERMINER}(?:\\S+ )?${SERVICE}${HEAD_ENDS}`, 'u'),
  /\b(?:photos?|images?|pictures?|pics?|shots?|files?|everything|all|what|that) i(?:'ve| have)? (?:uploaded|sent|saved|shared|gave)\b/u,
  // How fast something is done shows in no photo.
  /^(?:make|let|have|get) .+ (?:load|run|work|respond|render|start|open|export|save)(?:s|ing)? (?:a (?:bit|little|lot) |much )?(?:faster|quicker|better|smoother)\b/u,
  /\byour (?!best\b|own\b|imagination\b|choice\b|magic\b|thing\b)\S+/u,
  /\b(?:you|google|gemini|the app|they)(?:'ve| have)? (?:have|had|keep|kept|hold|store|stored|save|saved|collect|collected|know|share|shared|sell|sold)\b/u,
];

/** Whether an order (its polite opening gone, in lower case) is about the app, the account or what is kept of the person, and changes nothing one can see. */
export function actsOnTheService(order: string): boolean {
  return LEAVES_THE_PHOTO.some(pattern => pattern.test(order)) || !IN_THE_PHOTO.test(order) && ACTS_ON_THE_SERVICE.some(pattern => pattern.test(order));
}
