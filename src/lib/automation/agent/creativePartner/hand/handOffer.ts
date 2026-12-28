import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { HAND_FAULTS, HAND_LIGHTS, HAND_LIMITS, type HandFault } from '@/lib/hand/contract';
import { strokePicked } from '@/lib/hand/pickPlace';
import { GRAY_PLACE, THIN_LINE } from './placeWords';
import type { OfferedPlace } from '@/lib/hand/placesStain';

/** What the app found in the whole photo for a wish: a model picks one of these places by its number. */
export interface HandOffer { readonly what: HandFault; readonly places: readonly OfferedPlace[] }

const NO_SHADOW = /\b(?:no|without|missing|lost|lacks?|needs?|add|give|put|cast)\b[^.;!?]{0,40}\bshadow\b|\bfloat(?:s|ing)?\b/u, STAIN = /\b(?:stain(?:s|ed)?|spill(?:s|ed|t)?)\b/u;
const FACE = /\bfaces?\b/u, DARK = /\b(?:dark|darker|shade|shadow|underexposed|lighten|brighten|brighter|lighter|light up)\b/u;

/** What a wish says is wrong with one place, as far as the app can look for it by itself. Only what is said plainly: any other wish goes its way without numbers. */
export function faultIn(wish: string): HandFault | null {
  const said = wish.toLowerCase();
  return GRAY_PLACE.test(said) ? 'lost color' : STAIN.test(said) ? 'stain' : THIN_LINE.test(said) && !/\bfrom scratch\b/u.test(said) ? 'thin line' : FACE.test(said) && DARK.test(said) ? 'dark face' : NO_SHADOW.test(said) && !/\b(?:remove|take|get rid)\b[^.;!?]{0,30}\bshadow\b/u.test(said) ? 'missing shadow' : null;
}

/** The fields a stroke has while places are offered, beside those of every stroke. */
export const OFFER_FIELDS = { what: { type: 'string', enum: HAND_FAULTS }, pick: { type: 'integer' }, resize: { type: 'string', enum: ['larger', 'smaller'] } };

export const offerWords = ({ what, places }: HandOffer): string => {
  const shaded = what === 'missing shadow' ? places.flatMap((place, index) => (place.hasShadow ? [index + 1] : [])) : [];
  const shadowNote = shaded.length ? ` Place${shaded.length === 1 ? ` ${shaded[0]} already has` : `s ${shaded.join(', ')} already have`} a shadow on the ground: pass "keep": "shadow" to strengthen that shadow in place without adding a second direction of light.` : '';
  return `The app has looked through the whole photo for ${what === 'lost color' ? 'a place that lost its color' : `a ${what}`} and drawn ${places.length === 1 ? 'one place' : `${places.length} places`} that could be meant into the picture of the whole photo: a thin white line around each, or along a thin line or the foot of a thing that lacks a shadow, with its number. The lines are not part of the photo.${shadowNote} If one of them is right, place nothing yourself: the whole stroke is {"what": "${what}", "pick": NUMBER}${what === 'missing shadow' ? `, with "lightFrom" (${HAND_LIGHTS.join(', ')}) when the wish or the photo tells it, or "keep": "shadow" to strengthen an existing shadow` : what === 'lost color' ? ', with "color": "#rrggbb" only when the whole thing is gray and nothing around it has its color' : ''}, without "tool", "path" or "seen". The app knows its outline and its amount. If you see afterwards that it was plainly too small or too large, send it once more with "resize": "larger" or "smaller", or take another number. If no number fits, place the stroke as always.`;
};

/** Turns every picked number into the stroke for that place, before the answer is read: it then has to pass everything that a stroke of the model's own has to. */
export function withPicked(raw: unknown, offer: HandOffer | null, photo: { readonly width: number; readonly height: number }): { readonly raw: unknown } | { readonly wrong: string } {
  const outer = readExactDataRecord(raw, { required: ['action', 'strokes'], optional: ['seen', 'lines'] }), strokes = [...outer && readDenseDataArray(outer.strokes, HAND_LIMITS.strokes) || []];
  let picked = false;
  for (const [index, one] of strokes.entries()) {
    if (one === null || typeof one !== 'object' || !Object.hasOwn(one, 'pick')) continue;
    const own = readExactDataRecord(one, { required: ['what', 'pick'], optional: ['resize', 'lightFrom', 'color', 'keep'] }), answer = !offer ? { wrong: 'There are no numbered places in these pictures.' } : own?.what !== offer.what ? { wrong: `A picked place has "what": "${offer.what}", "pick", if needed "resize", "lightFrom", "color" or "keep", and nothing else.` } : strokePicked(offer.places, own, photo);
    if ('wrong' in answer) return { wrong: `Stroke ${index + 1}: ${answer.wrong}` };
    strokes[index] = answer.stroke; picked = true;
  }
  return { raw: picked ? { ...outer, strokes } : raw };
}
