import type { KeepJoinRead } from '@/lib/automation/project/keepJoin/keepJoinPick';

/** What the band says about the ready results Keep N leaves out. Empty when it leaves none out. */
export interface SpotCheckWait {
  /** How many are kept only by opening each, for now. */
  readonly spotCheck?: number;
  /** Given only when looking through this many more of this run, with none changed, lets Keep N take them all. */
  readonly spotChecksLeft?: number;
}

/** `canLookThrough` is false while the page offers no look-through (too few ready results, or an Ask set on the grid). */
export function spotCheckWait(read: KeepJoinRead, readyOrdinals: readonly number[], run: {
  readonly jobId: string | null; readonly canLookThrough: boolean; readonly checkedResultIds: ReadonlySet<string> | undefined;
}): SpotCheckWait {
  if (read.status !== 'ready') return {};
  const waiting = readyOrdinals.filter(ordinal => read.openEach.has(ordinal));
  if (waiting.length === 0) return {};
  const spotCheck = waiting.length;
  const left = waiting.map(ordinal => read.checksLeft?.get(ordinal) ?? Infinity).reduce((a, b) => Math.max(a, b), 0);
  const unseen = waiting.filter(ordinal => !run.checkedResultIds?.has(`method:${run.jobId}:${ordinal}`)).length;
  return run.canLookThrough && left <= unseen ? { spotCheck, spotChecksLeft: left } : { spotCheck };
}
