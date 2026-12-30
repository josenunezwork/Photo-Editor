import { asksForNoChange, bareRequest } from './noChangeRequest';

const PHOTOS = '(?:photo|picture|image|pic|shot|product|file)s?';
/** All of them, not "this photo": "every photo", "all the pictures", "each of my product photos". */
const ALL_OF_THEM = `(?:(?:every|each)(?: (?:one|single))?(?: of)?|all(?: of)?|both(?: of)?)(?: (?:the|these|those|my|our))?(?: \\S+)? ${PHOTOS}`;
const MADE_OF_THEM = '(?:csv|spreadsheet|table|list|price ?list|catalog(?:ue)?|sheet|report|text file|json|excel file)';
const WORK = [
  // "Write the file name on every photo", "put the date under each picture".
  new RegExp(`^(?:put|write|print|add|place|stamp|set|show|repeat|draw)\\b.* (?:on|onto|in|into|to|under|below|above|over|across|inside|of) ${ALL_OF_THEM}\\b`, 'u'),
  // "Rename the files by what they show": with what it goes by, for a bare "rename this file" is the app's own.
  new RegExp(`^(?:re)?(?:name|number|sort|order|group) (?:(?:all|every|each|the|these|those|my|our|of) )*(?:\\S+ )?${PHOTOS} (?:by|after|with|from|to|using|according to|so that|in the order)\\b`, 'u'),
  // "Which of these photos are too small", "tell me which photos have writing on them", "how many products are on each photo".
  new RegExp(`^(?:(?:tell|show) me |find out |count |say )?(?:which|what|how many) (?:of )?(?:(?:the|these|those|my|our|all) )*(?:\\S+ )?${PHOTOS} (?!(?:can|could|do|does|did|will|would|should|may|am) (?:i|you|we|it)\\b)(?=\\S)`, 'u'),
  // "Make a CSV with name, width and height", "make a price list picture from prices.csv".
  new RegExp(`^(?:make|create|build|write|give me|generate|save|export)(?: me)? (?:an?|one|the) (?:\\S+ ){0,2}${MADE_OF_THEM}\\b.*(?:\\b(?:with|of|from|for|about|where|that)\\b)`, 'u'),
];
/** Data that has nothing to do with photos: no program over the photos answers it. */
const OTHER_WORK = /\b(?:customers?|mailing|contacts?|to-?do|grocery|shopping|invoices?|budgets?|e-?mails?|meetings?|appointments?|calendar|sales)\b/u;
/** The app keeps these itself, and no program may touch them. */
const OF_THE_APP = /\b(?:projects?|folders?|layers?|selections?|masks?|albums?|library|settings|account|chat|history|trash|bin)\b/u;

/**
 * Whether the words ask, on a project's page, for work with its photos that a program can do: names and numbers written on them, files named
 * anew, a table of them, a question they answer. The Ask panel reads such words as orders to the app or as other people's work and says
 * "I only edit photos". Asked only where the new Ask stands ready.
 */
export function isWorkOnTheFiles(text: string): boolean {
  const words = bareRequest(text);
  return !OTHER_WORK.test(words) && !OF_THE_APP.test(words) && WORK.some(kind => kind.test(words));
}

const FROM_A_LIST = /^(?:make|create|build|generate|give me|put|write|add|insert|replace|change|fill|set|translate|update)\b.*\b(?:of|from|in|into|with|to|by|for|using)\b.* \S+\.(?:csv|tsv|txt|json)\b/u;
/** Over an open file: "make it in all colors of colors.csv". The Ask panel takes the name of a list for office work and says "I only edit photos". */
export function isWorkFromAList(text: string): boolean {
  const words = bareRequest(text);
  return !OTHER_WORK.test(words) && FROM_A_LIST.test(words);
}

/** On a project's page: what asks for no change, and is no work with the photos either. */
export const isForThePanel = (text: string): boolean => asksForNoChange(text) && !isWorkOnTheFiles(text);

/**
 * "Make them black and white but keep the red", "darken the photos that are too bright": the panel's own set on this Mac does the first half
 * to every photo and drops the rest. "But not too much" it does know.
 */
export const keepsSomethingApart = (adjustment: string | null): boolean => adjustment !== null
  && /\b(?:but(?! (?:not (?:too|so|very)|only (?:a|slightly|just)|just|gently|softly|subtly)\b)|except|unless|apart from|other than|(?:that|which) (?:are|is|have|has|look|looks|show|shows))\b/iu.test(adjustment);
