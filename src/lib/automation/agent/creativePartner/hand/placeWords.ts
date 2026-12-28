import { isOldPhotoRequest } from '@/lib/command/oldPhotoRequest';
import { stripConversationalEdgesV1 as strip } from '@/lib/command/requestNormalizer';
import type { HandFault, HandLightFrom } from '@/lib/hand/contract';

const STAIN = /\b(?:stains?|spills?|splotch(?:es)?|blotch(?:es)?|spilled|spilt)\b/u, NO_STAIN = /\bstained[- ]glass\b|\bwood stain\b/u;
/** A spot is a stain where it is on a thing; on skin it is a blemish, and in the light it is something else. */
const SPOT = /\b(?:spots?|marks?|patch(?:es)?)\b.{0,20}\b(?:on|in|from|off) (?:the|his|her|its|my|our|their|your|this|that)\b/u, NO_SPOT = /\b(?:hot|sun|light|bald|bright|glare) ?spots?\b|\b(?:face|skin|nose|chin|cheeks?|forehead|neck|lens|logo|water ?marks?|corner|photo|picture|image)\b/u;
/** Hair on a head is no fault, and cables have a tool of their own. */
export const THIN_LINE = /\bscratch(?:es)?\b|\b(?:stray|loose|single) (?:hairs?|threads?)\b|\b(?:a|the) (?:thin )?(?:hair|crease) (?:on|across|over|in|from|off|that)\b(?! (?:his|her|their|my) head)/u;
const NO_LINE = /\b(?:from scratch|scratch(?:ed|ing)|skin|face|cheeks?|forehead|arms?|legs?|hand|heads?|longer|shorter|darker|lighter)\b/u;
const FACE = /\bfaces?\b/u, DARK = /\b(?:dark|shaded?|shadows?|underexposed|lighten|brighten|brighter|lighter|light up)\b/u, NO_FACE = /\b(?:darken|darker|dog|cat|horse|puppy|kitten|bird|animal|clock|watch)\b/u;
const NO_SHADOW = /\b(?:no|without|missing|lost|lacks?|needs?|add|give|put|cast)\b[^.;!?]{0,40}\bshadow\b|\bfloat(?:s|ing)?\b/u, OTHER_SHADOW = /\b(?:remove|take|get rid|less|no more|drop shadow|inner shadow|text|letters?|logo|layer|eye ?shadow)\b/u;
/** A place that lost its color, not a whole thing: that has nothing of its own color around it. */
export const GRAY_PLACE = /\b(?:gr[ae]y|faded|bleached|colou?rless|discolou?red) (?:patch|spot|area|place|mark)\b/u;
/** Said to have none of it, to keep it or to make one: nothing is to be cleaned. */
const NOT_WANTED = /\b(?:keep|leave|dont|don['’]t|do not|not|never|without touching|only|except|everything|every photo|all photos)\b/u, MAKES = /^(?:add|draw|paint|put|make|create|place) (?:a|an|some|more)\b/u;
/** A second sentence that is about the same place: "Take it out.", "The light comes from the left." */
const SAME = /^(?:(?:please|just|can you|could you) )*(?:(?:remove|clean|erase|fix|get rid of|take|get|wash|brighten|lighten|give|bring|make) (?:it|them|that|this|one|her|him|its?|a)\b(?! (?:warmer|cooler|black|bigger|smaller|blurr?y))|(?:the )?light comes from\b|(?:it|she|he|they) (?:is|are|looks?|seems?|floats?)\b(?!.*\b(?:warm|cool|blurr?y|crooked)\b))/u;

function faultOf(said: string): HandFault | null {
  if (GRAY_PLACE.test(said) && !MAKES.test(said) && !NO_SPOT.test(said)) return 'lost color';
  if (STAIN.test(said) && !NO_STAIN.test(said) && !MAKES.test(said)) return 'stain';
  if (THIN_LINE.test(said) && !NO_LINE.test(said) && !MAKES.test(said)) return 'thin line';
  if (FACE.test(said) && DARK.test(said) && !NO_FACE.test(said)) return 'dark face';
  if (NO_SHADOW.test(said) && !OTHER_SHADOW.test(said)) return 'missing shadow';
  return SPOT.test(said) && !NO_SPOT.test(said) && !MAKES.test(said) ? 'stain' : null;
}

/**
 * The one fault a wish names, for a person who clicks the place on the photo. Wider than `faultIn`, which a model reads
 * with: "there is a spot on the wall" counts here. A wish that also asks for something else goes its usual way, since a
 * click would do only half of it, and so does one for scratches all over: Restore Old Photo mends those in one go.
 */
export function placeNamed(words: string): HandFault | null {
  const said = strip(words).toLowerCase();
  if (!said || said.length > 200 || isOldPhotoRequest(said)) return null;
  let fault: HandFault | null = null;
  for (const part of said.split(/[.!?;]+\s*|,? (?:and|then|but|so|because) |, /u)) {
    if (!part) continue;
    const own = faultOf(part);
    if (own && (!fault || own === fault) && !NOT_WANTED.test(part.replace(/\bnot (?:any|a) shadow\b/u, ''))) fault = own;
    else if (!(fault && SAME.test(part)) && !/^(?:somebody|someone|i|we)\b/u.test(part)) return null;
  }
  return fault;
}

/** Where the light comes from, if a wish says so: "the light comes from the left". */
export const lightSaid = (words: string): HandLightFrom | null => {
  const side = /\blight\b[^.;!?]{0,30}\b(left|right|behind|above)\b|\bfrom the (left|right)\b/u.exec(words.toLowerCase());
  return (side?.[1] ?? side?.[2] ?? null) as HandLightFrom | null;
};
