import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

type Shadow = Extract<CreativeAssignmentOperationValueV1, { kind: 'floor-shadow' }>;
export type ContactShadowV1 = Shadow & Readonly<{ softnessPermille: number }>;
export const DEFAULT_SHADOW_SOFTNESS_V1 = 1000;
/** How far one "softer" or "sharper" moves the shadow's edge, and one "a bit softer". */
export const SHADOW_SOFTNESS_STEP_V1 = Object.freeze({ normal: 350, small: 150 });

const PRODUCT = '(?:it|(?:this|that|the|my) (?:product|subject|item|locker|mailbox))';
const LOCATION = `(?:underneath(?: ${PRODUCT})?|(?:under|beneath) ${PRODUCT}|on the (?:floor|ground))`;
const SHADOW = `(?:(?:an?|some) )?(?:(soft|subtle|natural|gentle|light|strong) )?(?:(contact|ground) )?shadow(?: (${LOCATION}))?`;
const ADD_SHADOW = new RegExp(`^(?:(add|put|create|give ${PRODUCT}) )?${SHADOW}$`, 'u');
const GROUND_PRODUCT = new RegExp(`^ground ${PRODUCT} with ${SHADOW}$`, 'u');

export function readContactShadowIntentV1(wording: string): ContactShadowV1 | null {
  const text = stripConversationalEdgesV1(wording);
  const grounding = GROUND_PRODUCT.exec(text);
  const add = ADD_SHADOW.exec(text);
  if (!grounding && (!add || !(add[3] || add[4] || add[1] && add[2]))) return null;
  const modifier = grounding?.[1] ?? add?.[2] ?? '';
  const strengthPermille = /^(?:subtle|gentle|light)$/u.test(modifier) ? 300 : modifier === 'strong' ? 750 : 500;
  return { kind: 'floor-shadow', softnessPermille: DEFAULT_SHADOW_SOFTNESS_V1, strengthPermille };
}

export function isContactShadowV1(operation: CreativeAssignmentOperationValueV1 | null | undefined): operation is ContactShadowV1 {
  return operation?.kind === 'floor-shadow' && operation.softnessPermille !== undefined;
}

const DRAFT_SHADOW = '(?:(?:the|this|that|my|your|any) )?(?:(?:soft|new|added|fake) )?(?:(?:contact|floor|ground|drop) )?shadow';
const REMOVE_SHADOW = new RegExp([
  `^(?:remove|undo|delete|erase|clear|lose|drop|ditch|kill|cancel|take (?:off|out|away)|get rid of) ${DRAFT_SHADOW}(?: (?:again|${LOCATION}))?$`,
  `^take ${DRAFT_SHADOW} (?:off|out|away|back)$`,
  `^(?:no(?: more)?|without) ${DRAFT_SHADOW}$`,
  `^(?:i )?(?:do not|don't) (?:want|need|like) ${DRAFT_SHADOW}$`,
].join('|'), 'u');

/** “Remove the shadow”: one shadow, not “the shadows”, which name the photo's dark tones. */
export function asksToRemoveShadowV1(wording: string): boolean {
  return REMOVE_SHADOW.test(stripConversationalEdgesV1(wording));
}

const SHADOW_STEP = /^(?:(?<small>a (?:bit|little|touch)) )?(?<direction>stronger|darker|deeper|more|softer|sharper|lighter|subtler|gentler|less)(?: (?:(?:contact|floor|ground|drop) )?(?<named>shadow))?$/u;
const MAKE_SHADOW_STEP = /^make (?<named>(?:the |this |that )?(?:(?:contact|floor|ground|drop) )?shadow) (?:(?<small>a (?:bit|little|touch)|slightly) )?(?<direction>softer|sharper)$/u;
const SOFTEN_SHADOW = /^(?<direction>soften|sharpen) (?<named>(?:the |this |that )?(?:(?:contact|floor|ground|drop) )?shadow)(?: (?<small>a (?:bit|little|touch)|slightly))?$/u;

export function stepContactShadowV1(wording: string, current: Shadow, isLastChange: boolean): ContactShadowV1 | null {
  const text = stripConversationalEdgesV1(wording);
  const match = SHADOW_STEP.exec(text)?.groups ?? MAKE_SHADOW_STEP.exec(text)?.groups ?? SOFTEN_SHADOW.exec(text)?.groups;
  if (!match?.direction || (!match.named && !isLastChange)) return null;
  const { direction, small } = match;
  if (direction === 'softer' || direction === 'soften' || direction === 'sharper' || direction === 'sharpen') {
    // Naming the shadow distinguishes edge softness from the draft's existing bare amount controls.
    if (current.softnessPermille === undefined && !match.named) return null;
    const step = small ? SHADOW_SOFTNESS_STEP_V1.small : SHADOW_SOFTNESS_STEP_V1.normal;
    const softer = direction === 'softer' || direction === 'soften';
    const softnessPermille = Math.max(500, Math.min(2200,
      (current.softnessPermille ?? DEFAULT_SHADOW_SOFTNESS_V1) + (softer ? step : -step)));
    return { kind: 'floor-shadow', strengthPermille: current.strengthPermille, softnessPermille };
  }
  if (current.softnessPermille === undefined) return null;
  const more = /^(?:stronger|darker|deeper|more)$/u.test(direction);
  const step = small ? 75 : 180;
  return { kind: 'floor-shadow', softnessPermille: current.softnessPermille, strengthPermille: Math.max(100, Math.min(1000, current.strengthPermille + (more ? step : -step))) };
}
