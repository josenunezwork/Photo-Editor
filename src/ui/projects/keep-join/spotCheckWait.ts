import type { KeepJoin, KeepJoinRead } from '@/lib/automation/project/keepJoin/keepJoinPick';
import type { FirstRowPlanV1 } from '@/lib/automation/project/record/firstRowPolicy';

/** What the band says about the ready results Keep N leaves out. Empty when it leaves none out. */
export interface SpotCheckWait {
  /** How many are kept only by opening each, for now. */
  readonly spotCheck?: number;
  /** Given only when this many more of the run's planned spot checks, with none changed, let Keep N take them all. */
  readonly spotChecksLeft?: number;
}

/** `plan` is null while the page offers no look-through (too few ready results, or an Ask set on the grid). */
export function spotCheckWait(read: KeepJoinRead, readyOrdinals: readonly number[], plan: Pick<FirstRowPlanV1, 'walk'> | null): SpotCheckWait {
  if (read.status !== 'ready') return {};
  const waiting = readyOrdinals.filter(ordinal => read.openEach.has(ordinal));
  if (waiting.length === 0) return {};
  const spotCheck = waiting.length;
  const left = plan ? checksToRelease(read, waiting, new Set(readyOrdinals), plan) : null;
  // More checks than results waiting: opening each is the shorter way, so the band says only that.
  return left !== null && left <= spotCheck ? { spotCheck, spotChecksLeft: left } : { spotCheck };
}

/**
 * How many more spot checks, taken in the plan's order and all clean, let every waiting result join. It walks the plan
 * because no sum or maximum of the steps' needs is that number: a planned check may show a photo no step changed, one
 * photo may count for two steps, and two steps may need different photos. Null when one can only be opened, or the
 * plan ends first.
 */
function checksToRelease(read: KeepJoin, waiting: readonly number[], ready: ReadonlySet<number>, plan: Pick<FirstRowPlanV1, 'walk'>): number | null {
  const need = new Map<string, number>();
  for (const ordinal of waiting) {
    const steps = read.checksLeft?.get(ordinal);
    if (!steps) return null;
    for (const [step, more] of steps) need.set(step, more);
  }
  let checks = 0;
  for (const { ordinal, sampleIndex } of plan.walk) {
    if (need.size === 0) break;
    if (sampleIndex === null || !ready.has(ordinal) || read.counted?.has(ordinal)) continue;
    checks += 1;
    for (const step of read.checksLeft?.get(ordinal)?.keys() ?? []) {
      const more = (need.get(step) ?? 0) - 1;
      if (more > 0) need.set(step, more);
      else need.delete(step);
    }
  }
  return need.size === 0 ? checks : null;
}
