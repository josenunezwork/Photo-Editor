/** Whether a sentence asks for one look over a set: that is made by a program and a look at every photo, which a warmer light or a crop for all is not. */
const TOGETHER = /\b(?:one (?:look|set|series|style)|as (?:a|one) (?:set|series)|like (?:a|one) (?:set|series)|(?:look|looks|photographed|shot|taken|belong|go|fit) (?:all )?together|look alike|match(?:es)? (?:each other|one another)|(?:all|every\w*)(?: of)?(?: (?:them|these|the photos|the products))? match\b)/iu;
const SAME = /\b(?:same|equal(?:ly)?|uniform|consistent|identical|matching)\b/iu;
const GROUND = /\b(?:back ?grounds?|backdrops?|ground|shadows?)\b/iu;
const SET = /\b(?:all|every|each|everything|these|those|them|they|both|whole|set|photos|pictures|images|products)\b/iu;
/** One photo is the measure, or an earlier wish is: the set on the device does that, for nothing. */
const LIKE_ONE = /#\s?\d|\b(?:photo|picture|image|number|no\.?) ?\d|\b(?:like|as|to|than) (?:the )?(?:first|last|second|third|this|that|before)\b|\bagain\b|\bundo\b|\bkeep\b/iu;

export const asksForOneLook = (words: string): boolean => !LIKE_ONE.test(words) && (TOGETHER.test(words) || (SAME.test(words) && GROUND.test(words) && SET.test(words)));
