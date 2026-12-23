/**
 * How a shop owner says a set request, put in the words the set compiler reads ("match the tone of the first one" →
 * "match all of these to the first photo"). `readAskSetRequest` tries these only where the words as typed would leave
 * work for the image engine, and takes them only where nothing is left for it, so a rule here can bring a request onto
 * this device and never send one away from it.
 */

const PHOTO_NOUN = '(?:ones?|photos?|images?|pictures?|shots?|products?|items?)';
const COUNT = '(?:two|three|four|five|six|seven|eight|nine|ten|\\d{1,3})';
const ORDINAL = '(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|\\d{1,4}(?:st|nd|rd|th))';
const REFERENCE = `(?:the (${ORDINAL})(?: ${PHOTO_NOUN})?|(?:photo |number )?#?(\\d{1,4}))`;
const LOOK_QUALITY = '(?:tones?|colou?rs?|look|style|light(?:ing)?|brightness|exposure|feel|mood|white balance)';
const ALL = 'all of these';

/** Where the photos are for, after a change that says itself what to do: "brighten them all for the marketplace". */
const PURPOSE_TAIL = /\s+(?:for|on) (?:the |my |our |a |an )?(?:online )?(?:marketplaces?|stores?|shops?|web ?shops?|web ?sites?|sites?|listings?|product pages?|catalog(?:ue)?s?|amazon|etsy|ebay|shopify)(?: (?:listings?|shops?|stores?|pages?|photos?))?$/iu;
const SELECTED_TARGET = new RegExp(`\\b(?:the |all (?:the )?|my )?(?:selected|picked|chosen|ticked|highlighted) ${PHOTO_NOUN}\\b`, 'giu');
const SELECTED_TAIL = new RegExp(`\\s+(?:on|for|to|in|across|of) (?:the |all (?:the )?|my )?(?:selected|picked|chosen|ticked|highlighted) ${PHOTO_NOUN}$`, 'iu');
const COUNTED_TARGET = new RegExp(`\\b(?:all )?(?:these|those|the|my) ${COUNT}(?: ${PHOTO_NOUN})?\\b`, 'giu');
const SET_TAIL = /\s+(?:on|for|to|in|across|from) (?:all(?: of (?:them|these|those))?|everything|every one|everyone|each(?: one)?|the (?:whole )?lot)$/iu;
const PLACE_TAIL = /\s+(?:in|on|from) (?:the|this|my) (?:project|page|grid|catalog(?:ue)?|collection|folder|batch)$/iu;
const SUBJECT_COMPLAINT = /^(?:(?:these|those|they|all of (?:these|them)|the photos)(?:'re| are| all look| look| seem| feel| came out)?(?: all)?(?: a (?:bit|little))?) (too .+)$/iu;
const VERB_PARTICLE = /^(warm|cool) (?:them|these|those|all of these)(?: all)? (up|down)\b/iu;

const MATCH_REFERENCE = new RegExp(`^(?:match|copy)(?: (?:them|these|those|${ALL})(?: all)?)?(?: (?:to|with))?(?: the)?(?: ${LOOK_QUALITY}(?: and ${LOOK_QUALITY})?)?(?: (?:of|to|with|from|in|on))? ${REFERENCE}$`, 'iu');
const LOOK_LIKE_REFERENCE = new RegExp(`^(?:make|get|have) (?:them|these|those|${ALL}|the (?:rest|others))(?: all)?(?: (?:look|be|feel))?(?: (?:more|just|the same))? (?:like|as|match(?:ing)?) ${REFERENCE}$`, 'iu');

/** The change without what the photos are for, for a drafts title: "Brighter", never "Brighter for the marketplace". */
export const withoutPurpose = (words: string): string => words.replace(PURPOSE_TAIL, '').trim() || words;

/** The request in the compiler's words, or null where no rule here knows it. `scope` is set when the words name the selection. */
export function plainSetWords(text: string): { readonly words: string; readonly selection: boolean } | null {
  const original = text.trim().replace(/\s+/gu, ' ');
  const selection = new RegExp(SELECTED_TARGET.source, 'iu').test(original);
  let words = original
    .replace(PURPOSE_TAIL, '')
    .replace(SELECTED_TAIL, '')
    .replace(PLACE_TAIL, '')
    .replace(SET_TAIL, '')
    .replace(SELECTED_TARGET, ALL)
    .replace(COUNTED_TARGET, ALL)
    .replace(/\b(?:all (?:these|those)|those all|these all|all my (?:photos|products))\b/giu, ALL)
    .replace(VERB_PARTICLE, '$1 $2')
    .replace(SUBJECT_COMPLAINT, '$1')
    .trim();
  const reference = MATCH_REFERENCE.exec(words) ?? LOOK_LIKE_REFERENCE.exec(words);
  if (reference) words = `match ${ALL} to ${reference[1] ? `the ${reference[1]} photo` : `#${reference[2]!}`}`;
  return words && words.toLowerCase() !== original.toLowerCase() ? { words, selection } : null;
}

export type AskSetSubset = 'dark' | 'bright' | 'blur';

const SUBSET: Readonly<Record<string, AskSetSubset>> = {
  dark: 'dark', darker: 'dark', dim: 'dark', underexposed: 'dark', bright: 'bright', brighter: 'bright', overexposed: 'bright', blurry: 'blur', soft: 'blur',
};
const SUBSET_TARGET = '(?:all |only |just )?the (?:too |really |very )?(dark|darker|dim|underexposed|bright|brighter|overexposed|blurry|soft) (?:ones|photos|images|pictures|shots)';
const SUBSET_VERB = new RegExp(`^(brighten|lighten|darken|warm up|cool down|sharpen|soften|fix)(?: up)? ${SUBSET_TARGET}(?: up)?((?: a (?:bit|little|lot)| slightly)?)$`, 'iu');
const SUBSET_MAKE = new RegExp(`^make ${SUBSET_TARGET} (.+)$`, 'iu');
const SUBSET_FIX: Readonly<Record<AskSetSubset, string>> = { dark: 'brighten', bright: 'darken', blur: 'sharpen' };

/**
 * A change for the photos that measure a certain way ("brighten the dark ones"): which photos, and the change in words
 * for all of a set. Which photos those are is known only once each is measured, so the caller measures them first.
 */
export function readSetSubsetRequest(text: string): { readonly subset: AskSetSubset; readonly words: string } | null {
  const plain = text.trim().replace(/[.!]+$/u, '').replace(/\s+/gu, ' ');
  const verb = SUBSET_VERB.exec(plain);
  if (verb) {
    const subset = SUBSET[verb[2]!.toLowerCase()]!;
    const change = verb[1]!.toLowerCase() === 'fix' ? SUBSET_FIX[subset] : verb[1]!.toLowerCase();
    return { subset, words: `${change} ${ALL}${verb[3] ?? ''}` };
  }
  const make = SUBSET_MAKE.exec(plain);
  return make ? { subset: SUBSET[make[1]!.toLowerCase()]!, words: `make ${ALL} ${make[2]!}` } : null;
}

/** "Do the same as last time" on a project: its own last request, run again. */
export function isRepeatLastSetRequest(text: string): boolean {
  const plain = text.toLowerCase().trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ').replace(/^(?:please|can you|could you|now) /u, '').replace(/ please$/u, '')
    .replace(/ (?:on|for|to) (?:all of )?(?:these|them|the new ones|the selected ones|the new photos|the selected photos)$/u, '');
  return /^(?:(?:do|apply|use|make|repeat) )?(?:the )?(?:exact )?same(?: thing| edits?| looks?| changes?)?(?: again)?(?: (?:as|like) (?:last time|before|the last time|yesterday|last week|i did (?:last time|before)))?$/u.test(plain)
    || /^(?:do|repeat|run) (?:that|it|the last (?:one|edit|change|request))(?: again)?$/u.test(plain) && plain !== 'do it' && plain !== 'do that'
    || /^(?:like|as) last time$/u.test(plain);
}
