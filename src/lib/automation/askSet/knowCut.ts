/** One photo of a set, cut out and measured: all arithmetic, so a worker or another process may do it. */
import { packCut, type KeptCut } from './keptCuts';
import { knowPhoto } from './photoFacts';
import { cutProduct, type CutHands } from './productCut';
import type { Own, Pixels } from './types';

export interface KnowAsk { readonly name: string; readonly print: string; readonly how: Pick<Own, 'box' | 'near' | 'even' | 'solid'> }

export async function knowCut(photo: Pixels, { how, name, print }: KnowAsk, hands: CutHands, signal: AbortSignal): Promise<KeptCut> {
  const cut = await cutProduct(photo, print, how.box, hands, signal), known = await knowPhoto(name, print, photo, cut.cover, how, cut, hands.plain);
  return packCut(photo, cut.isRefused && known.facts.not === null && !how.even ? { ...known, facts: { ...known.facts, not: 'unsure' } } : known);
}
