import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

type Shadow = Extract<CreativeAssignmentOperationValueV1, { kind: 'floor-shadow' }>;
export type ContactShadowV1 = Shadow & Readonly<{ softnessPermille: number }>;

const PRODUCT = '(?:it|(?:this|that|the|my) (?:product|subject|item|locker|mailbox))';
const LOCATION = `(?:underneath(?: ${PRODUCT})?|(?:under|beneath) ${PRODUCT}|on the (?:floor|ground))`;
const SHADOW = `(?:(?:an?|some) )?(?:(soft|subtle|natural|gentle|light|strong) )?(?:(contact|floor|ground) )?shadow(?: (${LOCATION}))?`;
const ADD_SHADOW = new RegExp(`^(?:(add|put|create|give ${PRODUCT}) )?${SHADOW}$`, 'u');
const GROUND_PRODUCT = new RegExp(`^ground ${PRODUCT} with ${SHADOW}$`, 'u');

export function readContactShadowIntentV1(wording: string): ContactShadowV1 | null {
  const text = stripConversationalEdgesV1(wording);
  const grounding = GROUND_PRODUCT.exec(text);
  const add = ADD_SHADOW.exec(text);
  if (!grounding && (!add || !(add[3] || add[4] || add[1] && add[2]))) return null;
  const modifier = grounding?.[1] ?? add?.[2] ?? '';
  const strengthPermille = /^(?:subtle|gentle|light)$/u.test(modifier) ? 300 : modifier === 'strong' ? 750 : 500;
  return { kind: 'floor-shadow', softnessPermille: 1000, strengthPermille };
}

export function isContactShadowV1(operation: CreativeAssignmentOperationValueV1 | null | undefined): operation is ContactShadowV1 {
  return operation?.kind === 'floor-shadow' && operation.softnessPermille !== undefined;
}

export function stepContactShadowV1(wording: string, current: ContactShadowV1, isLastChange: boolean): ContactShadowV1 | null {
  const text = stripConversationalEdgesV1(wording);
  const match = /^(?:(a (?:bit|little|touch)) )?(stronger|darker|deeper|more|softer|sharper|lighter|subtler|gentler|less)(?: (?:(?:contact|floor|ground) )?(shadow))?$/u.exec(text);
  if (!match || (!match[3] && !isLastChange)) return null;
  const direction = match[2]!;
  const small = Boolean(match[1]);
  if (direction === 'softer' || direction === 'sharper') {
    const step = small ? 150 : 350;
    const softnessPermille = Math.max(500, Math.min(2200, current.softnessPermille + (direction === 'softer' ? step : -step)));
    return { kind: 'floor-shadow', strengthPermille: current.strengthPermille, softnessPermille };
  }
  const more = /^(?:stronger|darker|deeper|more)$/u.test(direction);
  const step = small ? 75 : 180;
  return { kind: 'floor-shadow', softnessPermille: current.softnessPermille, strengthPermille: Math.max(100, Math.min(1000, current.strengthPermille + (more ? step : -step))) };
}
