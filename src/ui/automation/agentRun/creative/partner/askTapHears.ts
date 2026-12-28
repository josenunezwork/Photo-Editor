import { useSyncExternalStore } from 'react';

type Hears = (words: string) => boolean;
let current: Hears | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const set = (next: Hears | null): void => { current = next; for (const listener of [...listeners]) listener(); };

/** While a tap is asked for, a number or "skip" said in the box answers it, for whoever does not point: by keyboard, and an AI program. */
export function answerTapByWords(hears: Hears): () => void {
  set(hears);
  return () => { if (current === hears) set(null); };
}
export const tapHears: Hears = words => current?.(words) ?? false;
/** The things in the photo are looked for beside the draft too while one of them is asked for. */
export const useTapIsAsked = (): boolean => useSyncExternalStore(subscribe, () => current !== null, () => false);
