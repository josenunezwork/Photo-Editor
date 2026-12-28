import { faultIn } from '@/lib/automation/agent/creativePartner/hand/handOffer';
import type { HandFault } from '@/lib/hand/contract';

/** A thing without its color, and what else is a thin line; what lies on skin is for the spots of the healing brush. */
const LOST = /\b(?:lost|lacks?|without|missing) (?:all )?(?:its|their|his|her|the) colou?r\b/u, LINE = /\b(?:scratch(?:es)?|cables?|wires?|cords?|ropes?|(?:stray|loose) (?:hairs?|threads?)|creases?)\b/u, TAKES = /\b(?:remove|take|erase|get rid|delete|clean|has to go|have to go|must go)\b/u;

/** What the app can look for by itself for a wish. Wider than what Ask offers: a number nobody picks costs a program nothing. */
export const faultWished = (wish: string): HandFault | null => {
  const said = wish.toLowerCase();
  return LINE.test(said) && TAKES.test(said) ? 'thin line' : faultIn(wish) ?? (LOST.test(said) ? 'lost color' : null);
};
