/**
 * What the person has opened in one look run, worked out from the project record. Every number comes from
 * `lookCounts`; the only arithmetic here is `others` (every look minus the spot checks) and the found-later tally.
 */
import {
  lookCounts, MIN_COUNTED_LOOK_MS, sameLookCounter, sampleBound, type LookCounterKeyV1, type RecordEventV1,
} from '@/lib/automation/project/record/recordEvents';

type LookedEvent = Extract<RecordEventV1, { type: 'result-looked' }>;

export interface SpotCheckView {
  readonly spot: { readonly opened: number; readonly changed: number };
  /** Looks at results that are not spot checks: every look minus the spot checks, never shown summed with them. */
  readonly others: { readonly opened: number; readonly changed: number };
  /** True only when `sampleBound(0, spot.opened)` is non-null and nothing was changed. */
  readonly mayBound: boolean;
  readonly foundLater: number;
  /** Results whose newest counted look says changed (for the band's "Look Through the Rest"). */
  readonly changedResultIds: readonly string[];
  /** Results with any counted look under this counter (for "the rest"). */
  readonly lookedResultIds: ReadonlySet<string>;
}

/** The newest look at each result picture that `lookCounts` counts: same counter, full size, long enough. */
export function countedLooks(events: readonly RecordEventV1[], counter: LookCounterKeyV1): LookedEvent[] {
  const latest = new Map<string, LookedEvent>();
  for (const event of events) {
    if (event.type !== 'result-looked' || event.view !== 'full-size' || event.shownMs < MIN_COUNTED_LOOK_MS
      || !sameLookCounter(event.counter, counter)) continue;
    const key = `${event.resultId}\n${event.outputDigest}`;
    const held = latest.get(key);
    if (!held || held.seq < event.seq) latest.set(key, event);
  }
  return [...latest.values()];
}

const countsAsChanged = (event: LookedEvent) => event.verdict === 'changed' && event.changedWhy !== 'taste';

export function spotCheckView(events: readonly RecordEventV1[], counter: LookCounterKeyV1, jobId: string): SpotCheckView {
  const { sample, everyLook } = lookCounts(events, counter);
  const prefix = `method:${jobId}:`;
  const mine = countedLooks(events, counter).filter(event => event.resultId.startsWith(prefix));
  // A result with a changed look and a later unchanged look on another picture is still named once.
  const changedResultIds = [...new Set(mine.filter(countsAsChanged).map(event => event.resultId))];
  const found = new Set<string>();
  for (const event of events) if (event.type === 'found-later') found.add(event.resultId);
  return {
    spot: { opened: sample.looked, changed: sample.changed },
    others: { opened: everyLook.looked - sample.looked, changed: everyLook.changed - sample.changed },
    mayBound: sample.changed === 0 && sampleBound(0, sample.looked) !== null,
    foundLater: found.size,
    changedResultIds,
    lookedResultIds: new Set(mine.map(event => event.resultId)),
  };
}
