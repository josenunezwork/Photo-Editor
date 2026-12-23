/**
 * What the person has opened in one look run, worked out from the project record. Every number starts from
 * `lookCounts`; the arithmetic here is `others` (every look minus the spot checks), the found-later tally, and the
 * looks the person later answered with "Not This One" from the grid, which count as changed.
 */
import {
  isSpotCheckLook, lookCounts, MIN_COUNTED_LOOK_MS, sameLookCounter, sampleBound, type LookCounterKeyV1, type RecordEventV1,
} from '@/lib/automation/project/record/recordEvents';

type LookedEvent = Extract<RecordEventV1, { type: 'result-looked' }>;

export interface SpotCheckView {
  /** Looks the run planned: its sample, and the ones a taught step needed. */
  readonly spot: { readonly opened: number; readonly changed: number };
  /** Looks at results that are not spot checks: every look minus the spot checks, never shown summed with them. */
  readonly others: { readonly opened: number; readonly changed: number };
  /**
   * True only when `sampleBound(0, spot.opened)` is non-null, nothing was changed and every spot check was in a sample:
   * a taught step's own spot checks were chosen for what was done to them, so they bound nothing about the rest.
   */
  readonly mayBound: boolean;
  readonly foundLater: number;
  /** Results whose newest counted look says changed (for the band's "Look Through the Rest"). */
  readonly changedResultIds: readonly string[];
  /** Results with any counted look under this counter (for "the rest"). */
  readonly lookedResultIds: ReadonlySet<string>;
  /** The ones among them whose newest counted look was a spot check. */
  readonly checkedResultIds: ReadonlySet<string>;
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

/**
 * Seq of each result's standing set-aside: its newest `result-set-aside` with no later `result-put-back`. A result set
 * aside from the grid after it was looked at was changed by the person, though the look itself said ok.
 */
function standingSetAsides(events: readonly RecordEventV1[]): ReadonlyMap<string, number> {
  const newest = new Map<string, { readonly seq: number; readonly aside: boolean }>();
  for (const event of events) {
    if (event.type !== 'result-set-aside' && event.type !== 'result-put-back') continue;
    const held = newest.get(event.resultId);
    if (!held || held.seq < event.seq) newest.set(event.resultId, { seq: event.seq, aside: event.type === 'result-set-aside' });
  }
  return new Map([...newest].filter(([, row]) => row.aside).map(([id, row]) => [id, row.seq]));
}

export function spotCheckView(events: readonly RecordEventV1[], counter: LookCounterKeyV1, jobId: string): SpotCheckView {
  const { sample, everyLook } = lookCounts(events, counter);
  const asides = standingSetAsides(events);
  const looks = countedLooks(events, counter);
  // Looks that said ok but were followed by a standing set-aside of the same result: changed, counted the way
  // `lookCounts` counts (one per result picture).
  const setAsideAfter = new Set(looks.filter(event => !countsAsChanged(event) && (asides.get(event.resultId) ?? 0) > event.seq));
  const isChanged = (event: LookedEvent) => countsAsChanged(event) || setAsideAfter.has(event);
  const prefix = `method:${jobId}:`;
  const mine = looks.filter(event => event.resultId.startsWith(prefix));
  // A result with a changed look and a later unchanged look on another picture is still named once.
  const changedResultIds = [...new Set(mine.filter(isChanged).map(event => event.resultId))];
  const found = new Set<string>();
  for (const event of events) if (event.type === 'found-later') found.add(event.resultId);
  const checks = looks.filter(isSpotCheckLook);
  const spotChanged = checks.filter(isChanged).length;
  return {
    spot: { opened: checks.length, changed: spotChanged },
    others: { opened: everyLook.looked - checks.length, changed: everyLook.changed + setAsideAfter.size - spotChanged },
    mayBound: spotChanged === 0 && checks.length === sample.looked && sampleBound(0, sample.looked) !== null,
    foundLater: found.size,
    changedResultIds,
    lookedResultIds: new Set(mine.map(event => event.resultId)),
    checkedResultIds: new Set(mine.filter(isSpotCheckLook).map(event => event.resultId)),
  };
}
