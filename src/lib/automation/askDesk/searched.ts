/** The search for what stands in a photo, for whoever goes on without it when it breaks off: a search that failed knows nothing of the photo, and is never told as one that found nothing. */
import type { Pixels } from '@/lib/automation/askChain/types';

import { findThings, type Finder, type FoundThing } from './found';

export interface Searched { readonly things: readonly FoundThing[]; /** What the search does not know, in words for whoever writes; empty when it ran as it should. */ readonly trouble: string }
export interface SearchedBy { /** Where somebody has looked already or looks elsewhere (foundAside.ts). */ readonly things?: ((photo: Pixels, signal: AbortSignal) => Promise<readonly FoundThing[]>) | undefined; readonly standsOut?: Finder | undefined; readonly signal: AbortSignal }

export const SEARCH_BROKE = 'The search for what stands in the photo broke off, so nothing in it has a number. That does not say that nothing stands there.';
const FINDER_BROKE = 'The model that tells things from their ground gave no answer, so the search went by edges and colors alone';

export async function searched(photo: Pixels, { signal, standsOut, things }: SearchedBy): Promise<Searched> {
  let isWithout = false;
  const finder: Finder | undefined = standsOut && ((...given) => standsOut(...given).catch((error: unknown) => { isWithout = !signal.aborted; throw error; }));
  try {
    const found = await (things ? things(photo, signal) : findThings(photo, finder, signal));
    return { things: found, trouble: !isWithout ? '' : found.length ? `${FINDER_BROKE}: a part may be numbered as a thing, and a thing may be missing.` : `${FINDER_BROKE} and found nothing. That does not say that nothing stands there.` };
  } catch (error) { if (signal.aborted) throw error; return { things: [], trouble: SEARCH_BROKE }; }
}
