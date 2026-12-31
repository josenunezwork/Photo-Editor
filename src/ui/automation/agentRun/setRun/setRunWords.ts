import type { SetWork } from './setRunJob';

/** Whether a sentence asks for one look over a set: that is made by a program and a look at every photo, which a warmer light or a crop for all is not. */
const TOGETHER = /\b(?:one (?:look|set|series|style)|as (?:a|one) (?:set|series)|like (?:a|one) (?:set|series)|(?:look|looks|photographed|shot|taken|belong|go|fit) (?:all )?together|look alike|match(?:es)? (?:each other|one another)|(?:all|every\w*)(?: of)?(?: (?:them|these|the photos|the products))? match\b)/iu;
const SAME = /\b(?:same|equal(?:ly)?|uniform|consistent|identical|matching)\b/iu;
const GROUND = /\b(?:back ?grounds?|backdrops?|ground|shadows?)\b/iu;
const SET = /\b(?:all|every|each|everything|these|those|them|they|both|whole|set|photos|pictures|images|products)\b/iu;
/** One photo is the measure, or an earlier wish is: the set on the device does that, for nothing. */
const LIKE_ONE = /#\s?\d|\b(?:photo|picture|image|number|no\.?) ?\d|\b(?:like|as|to|than) (?:the )?(?:first|last|second|third|this|that|before)\b|\bagain\b|\bundo\b|\bkeep\b/iu;

/** The ground stays, so nothing is cut out and set anew: a light, a color or a crop for all is a program's work on each photo, and a look at cut-outs would doubt each for nothing. */
const GROUND_STAYS = /\b(?:back ?grounds?|backdrops?|grounds?|shadows?|rest|everything else)\b[^.,;]{0,24}\b(?:stays?|remains?|unchanged|untouched|as (?:it|they) (?:is|are|was|were))\b|\b(?:leave|without (?:touching|changing))\b[^.,;]{0,24}\b(?:back ?grounds?|backdrops?|grounds?)\b/iu;

/** Only the light, the color or the frame of the whole photo is spoken of, and nothing of a ground, a shadow or a thing alone. */
const LIGHT = /\b(?:light(?:er|ing)?|bright\w*|dark\w*|warm\w*|cool\w*|tones?|tint\w*|contrast|exposure|saturat\w*|vivid|colou?rs?|sharp\w*|crop\w*|black and white)\b/iu, ALONE = /\b(?:alone|isolat\w*|cut ?outs?|white|gr[ae]y|beige|transparent|centered)\b/iu;
const isOfLight = (words: string): boolean => LIGHT.test(words) && !GROUND.test(words) && !ALONE.test(words.replace(/\bblack and white\b/giu, ''));

export const asksForOneLook = (words: string): boolean => !LIKE_ONE.test(words) && !GROUND_STAYS.test(words) && !isOfLight(words) && (TOGETHER.test(words) || (SAME.test(words) && GROUND.test(words) && SET.test(words)));

/** Up to so many photos the usual way has the photo tools for each (ask-face-lazy/photoRoad.ts). */
const FEW = 8;
/** Which work on a set the words ask for; null leaves them to the usual way. Of the rest only what one program without the photo tools gets wrong is worked out once. */
export const workFor = (words: string, photos: number, isHard: (words: string) => boolean): SetWork | null => (asksForOneLook(words) ? 'look' : photos > FEW && !LIKE_ONE.test(words) && isHard(words) ? 'once' : null);
