/** A second look at a thing, begun as soon as the finder has answered the first one and is free: whether it is needed shows later. */
import type { Cut, CutAsk } from '@/lib/automation/cutTool/cutOut';
import { asFinder } from '@/lib/automation/cutTool/smallFind';

type Find = CutAsk['find'];
export interface Beside {
  /** The finder for the first look. */
  readonly find: Find;
  /** It is needed: now it may ask, too. */
  wanted(): Promise<Cut>;
  /** It is not: it ends at once, and nothing was asked. */
  drop(): void;
}
/** `cut`: the second look. `isWanted` holds back whatever costs money until it is known. */
export function besideIt(find: Find, signal: AbortSignal, cut: (find: Find, signal: AbortSignal, isWanted: Promise<boolean>) => Promise<Cut>): Beside {
  const stop = new AbortController(), both = AbortSignal.any([signal, stop.signal]);
  let tell = (_: boolean): void => undefined, one: Promise<Cut> | null = null;
  const isWanted = new Promise<boolean>((resolve) => { tell = resolve; });
  const begin = (): Promise<Cut> => { if (!one) { one = cut(find, both, isWanted); one.catch(() => undefined); } return one; };
  const andThen = <Given, Got>(ask: (given: Given, end: AbortSignal) => Promise<Got>) => async (given: Given, end: AbortSignal): Promise<Got> => { const got = await ask(given, end); if (!both.aborted) void begin(); return got; };
  return {
    find: asFinder(andThen(find), find.small ? { small: andThen(find.small) } : {}),
    wanted: () => { tell(true); return begin(); },
    drop: () => { tell(false); stop.abort(); },
  };
}
