/** `findThings` in a worker of its own: nobody at the window waits for it, and it is ended at once when the person turns to something else. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { aside, type AsideWorker } from '@/lib/automation/cutTool/aside';
import type { HasSmallFind } from '@/lib/automation/cutTool/smallFind';

import { findThings, type Finder, type FoundThing } from './found';

export interface FindStart { readonly photo: Pixels; /** Which finders the page has. */ readonly has: readonly string[] }
const start = (): AsideWorker | null => { try { return typeof Worker === 'function' ? new Worker(new URL('./findThings.worker.ts', import.meta.url), { type: 'module' }) : null; } catch { return null; } };

export const findThingsAside = async (photo: Pixels, find: (Finder & HasSmallFind) | null, signal: AbortSignal, open: () => AsideWorker | null = start): Promise<readonly FoundThing[]> => {
  signal.throwIfAborted();
  const hands = find ? { find, ...(find.small ? { findSmall: find.small } : {}) } : {};
  return aside<FindStart, readonly FoundThing[]>({ worker: open(), start: { photo, has: Object.keys(hands) }, hands, here: () => findThings(photo, find ?? undefined, signal), broke: 'The search broke off.' }, signal);
};
