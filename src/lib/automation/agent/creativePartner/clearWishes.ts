import { sayPlainly } from '@/lib/command/steps/plainWish';
import { readCreativeAssignmentCompoundStepsV1 } from './compoundSteps';
import { canDraftCreativeAssignmentInRegionV1 } from './intentCompiler';
import { readStraightenIntentV1 } from './geometryAndNoise';
import { LEAVES_AS_IT_IS, asksForSomething } from './messageSentences';
import { readSubjectBackgroundRequest } from './regions/subjectBackgroundRequest';
import { readTapWish, type TapWish } from './tapWish';

/** "The bottle has to go, my brother in law owns another brand": what follows the order and asks for nothing is a story. */
function withoutStory(step: string): string {
  const at = step.indexOf(', ');
  return at > 0 && !asksForSomething(step.slice(at + 2)) && readTapWish(step.slice(0, at)) ? step.slice(0, at) : step;
}

/** What the app finds by its color or by itself wherever it is; there Ask needs no tap. */
const FOUND_BY_ITSELF = /\b(?:sky|skin|face|hair|teeth|eyes?|lips|grass|sea|water|product|subject|person|people|man|woman|child|kid|baby)\b/iu;
const A_LITTLE = /\b(?:a (?:tiny|wee|small|slight) (?:bit|touch)|(?:just )?slightly|a tad|a smidge)\b/iu;
const LITTLE = /\b(?:up )?a (?:little )?(?:bit|little|touch)\b/iu;
/** The way each order is said of a place. */
const BECOMES: Readonly<Record<string, string>> = { darken: 'darker', brighten: 'brighter', lighten: 'brighter', sharpen: 'sharper', soften: 'softer', warm: 'warmer', cool: 'cooler', lighter: 'brighter' };
/** "Would you mind making the bag brighter, and blurring the wall?" */
const MIND = /\b(?:would|do) you mind\s+/iu;
const DOING = /\b(mak|tak|remov|blurr|brighten|lighten|darken|sharpen|soften|warm|cool|whiten)ing\b/giu;
/** "… and leave the black as it is": what nobody asked to change stays as it is anyway. */
const LEFT_ALONE = /,? (?:and|but) (?:please )?(?:leave|keep) (?:the|my|our|everything)\b[^,.;!?]*? (?:as (?:it|they) (?:is|are)|as is|alone|unchanged|the same)\b/giu;
const FRAMES = /^(?:please )?(?:crop|straighten|level|cut it|square|make it (?:a )?square|rotate|flip|turn it)\b/iu;
const EVERYTHING = /\b(?:everything|all of it|it all|the whole thing|the whole lot)\b/iu;

/** "Darken the floor" as a wish for a place. Said plainly, it would darken the whole photo. */
function atItsPlace(step: string, { thing, say }: TapWish): string {
  if (FOUND_BY_ITSELF.test(thing)) return sayPlainly(step) ?? step;
  const how = say.replace(/\b(?:make )?this\b/iu, '').replace(LITTLE, '').replace(/\s+/gu, ' ').trim().replace(/^\p{L}+/u, verb => BECOMES[verb.toLowerCase()] ?? verb);
  const placed = `${LITTLE.test(say) ? 'a little ' : ''}${how} at: ${thing}`;
  return canDraftCreativeAssignmentInRegionV1(how) && readTapWish(placed) ? placed : sayPlainly(step) ?? step;
}

/**
 * A message of several clear wishes of which at least one lacks only its place, said wish by wish: "it" is the photo
 * there, and no wish gets lost. Null where most of it is less than clear.
 */
export function sayWishesByPlaceV1(text: string): readonly string[] | null {
  const asked = MIND.test(text) ? text.replace(MIND, 'please ').replace(DOING, (_all, verb: string) => verb.replace(/([^aeiou])\1$/iu, '$1').replace(/^(mak|tak|remov)$/iu, '$1e')) : text;
  const { steps: all, unboundProtection, exclusion } = readCreativeAssignmentCompoundStepsV1(asked.replace(/:\s+(?=\p{L})/gu, '. ').replace(LEFT_ALONE, '')), steps = all.filter(step => !LEAVES_AS_IT_IS.test(step));
  if (unboundProtection || exclusion || steps.length < 2) return null;
  const isServed = (step: string) => readSubjectBackgroundRequest(step, 'local') !== null || readStraightenIntentV1(step) !== null || FRAMES.test(step);
  const own = steps.map(step => withoutStory(step).replace(EVERYTHING, 'it').replace(A_LITTLE, 'a bit')), places = own.map(step => isServed(step) ? null : readTapWish(step));
  // One odd part is named as not done. More of them, and the message is something else.
  const unclear = own.filter((step, at) => !places[at] && !isServed(step) && !canDraftCreativeAssignmentInRegionV1(step)).length;
  if (!places.some(Boolean) || unclear > 1 || unclear * 2 >= own.length) return null;
  return own.map((step, at) => {
    const place = places[at];
    return !place ? step : place.takesOut ? `remove ${place.thing || 'this'}` : atItsPlace(step, place);
  });
}
