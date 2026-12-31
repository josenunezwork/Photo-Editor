/** One edge is told once: a look at it, what was measured of its cut, and that it was drawn by hand would each send the person to the same place. */
import type { Doubt, Looked } from '@/lib/automation/askLook/look';
import type { Box } from '@/lib/automation/askChain/types';

import type { Step } from './passes';

const OF_AN_EDGE = /\b(?:edges?|outlines?|rims?|fringes?|halos?|ragged|jagged|chewed)\b/iu;
export const isOfEdge = ({ kind, why }: Doubt): boolean => (kind !== undefined && kind !== 'shadow') || OF_AN_EDGE.test(why);
/** What cutTool/sureCut.ts says of a chewed line. */
const isMeasured = (doubt: string): boolean => /\bis ragged\b/u.test(doubt);
const meet = (one: Box, other: Box): boolean => one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom;

export interface EdgeLines { /** That it was drawn by hand; null when a look names a place at that edge. */ readonly byHand: string | null; /** The doubts that the steps brought along. */ readonly steps: readonly string[] }
/** `isOf`: whether a finished picture was made of that file; `lies`: the picture whose places are places of its photo. */
export function edgeOnce(byHand: { readonly step: Step; readonly why: string } | null, steps: readonly Step[], looks: readonly Looked[], isOf: (picture: string, file: string) => boolean, lies: string | null): EdgeLines {
  const isSeen = ({ at, of }: Step): boolean => looks.some(({ doubts, name }) => isOf(name, of) && doubts?.some((one) => isOfEdge(one) && (name !== lies || !one.place || !at || meet(one.place.box, at)))), hand = byHand && !isSeen(byHand.step) ? byHand : null;
  const isSameEdge = ({ at, of }: Step): boolean => hand !== null && of === hand.step.of && (!at || !hand.step.at || meet(at, hand.step.at));
  return { byHand: hand?.why ?? null, steps: [...new Set(steps.flatMap((step) => (step.doubt && !(isMeasured(step.doubt) && (isSameEdge(step) || isSeen(step))) ? [step.doubt] : [])))] };
}
