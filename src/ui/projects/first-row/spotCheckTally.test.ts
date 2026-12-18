import { describe, expect, it } from 'vitest';
import { lookCounts, type LookCounterKeyV1, type RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import { EVENT_EXAMPLES, H } from '@/lib/automation/project/record/recordTestFixtures';
import { countedLooks, spotCheckView } from './spotCheckTally';

const COUNTER = EVENT_EXAMPLES['result-looked'].counter;
const OTHER_COUNTER: LookCounterKeyV1 = { ...COUNTER, codeDigest: H('8') };
type Looked = Extract<RecordEventV1, { type: 'result-looked' }>;

let seq = 100;
const look = (n: number, over: Partial<Looked> = {}, job = 'job-1'): Looked => ({
  ...EVENT_EXAMPLES['result-looked'], seq: ++seq, resultId: `method:${job}:${n}`, outputDigest: H('d'), counter: COUNTER, sampled: true, shownMs: 3_000, ...over,
});
const changed = (n: number, over: Partial<Looked> = {}) => look(n, { verdict: 'changed', changedWhy: 'mistake', ...over });
const foundLater = (resultId: string): RecordEventV1 => ({ ...EVENT_EXAMPLES['found-later'], seq: ++seq, resultId });
const setAside = (n: number): RecordEventV1 => ({ ...EVENT_EXAMPLES['result-set-aside'], seq: ++seq, resultId: `method:job-1:${n}` });
const putBack = (n: number): RecordEventV1 => ({ ...EVENT_EXAMPLES['result-put-back'], seq: ++seq, resultId: `method:job-1:${n}` });
const range = (from: number, to: number, make: (n: number) => Looked) => Array.from({ length: to - from }, (_, i) => make(from + i));

describe('spotCheckView', () => {
  it('keeps spot checks and other looks apart: 13 spot checks with one changed and 4 others', () => {
    const events = [...range(0, 12, n => look(n)), changed(12), ...range(13, 17, n => look(n, { sampled: false }))];
    const view = spotCheckView(events, COUNTER, 'job-1');
    expect(view.spot).toEqual({ opened: 13, changed: 1 });
    expect(view.others).toEqual({ opened: 4, changed: 0 });
    const numbers = [view.spot.opened, view.spot.changed, view.others.opened, view.others.changed];
    expect(numbers).not.toContain(17);
    expect(view.changedResultIds).toEqual(['method:job-1:12']);
  });

  it('leaves out a look under 2 s, a look under another counter, and an older look replaced by a newer one', () => {
    const events = [
      look(0), look(1, { shownMs: 1_999, verdict: 'changed', changedWhy: 'mistake' }),
      look(2, { counter: OTHER_COUNTER }),
      changed(3, { seq: 10 }), look(3, { seq: 20 }),
    ];
    const view = spotCheckView(events, COUNTER, 'job-1');
    expect(view.spot).toEqual({ opened: 2, changed: 0 });
    expect([...view.lookedResultIds].sort()).toEqual(['method:job-1:0', 'method:job-1:3']);
    expect(view.changedResultIds).toEqual([]);
    expect(view.lookedResultIds.has('method:job-1:1')).toBe(false);
    expect(view.lookedResultIds.has('method:job-1:2')).toBe(false);
  });

  it('does not count a taste change as changed, nor list it', () => {
    const view = spotCheckView([look(0, { verdict: 'changed', changedWhy: 'taste' }), look(1)], COUNTER, 'job-1');
    expect(view.spot).toEqual({ opened: 2, changed: 0 });
    expect(view.changedResultIds).toEqual([]);
    expect(view.lookedResultIds.size).toBe(2);
  });

  it('allows the bound sentence only from 60 spot checks with none changed', () => {
    expect(spotCheckView(range(0, 59, n => look(n)), COUNTER, 'job-1').mayBound).toBe(false);
    expect(spotCheckView(range(0, 60, n => look(n)), COUNTER, 'job-1').mayBound).toBe(true);
    expect(spotCheckView([...range(0, 59, n => look(n)), changed(59)], COUNTER, 'job-1').mayBound).toBe(false);
  });

  it('counts two found-later events for one result once', () => {
    const view = spotCheckView([foundLater('r-1'), foundLater('r-1'), foundLater('r-2')], COUNTER, 'job-1');
    expect(view.foundLater).toBe(2);
  });

  it('counts a spot check set aside from the grid after it was looked at as changed, until it is put back', () => {
    const looks = range(0, 60, n => look(n));
    const aside = spotCheckView([...looks, setAside(4)], COUNTER, 'job-1');
    expect(aside.spot).toEqual({ opened: 60, changed: 1 });
    expect(aside.others).toEqual({ opened: 0, changed: 0 });
    expect(aside.mayBound).toBe(false);
    expect(aside.changedResultIds).toEqual(['method:job-1:4']);
    const back = spotCheckView([...looks, setAside(4), putBack(4)], COUNTER, 'job-1');
    expect(back.spot).toEqual({ opened: 60, changed: 0 });
    expect(back.mayBound).toBe(true);
    // Set aside before the look that said ok: the look is the newer word.
    const before = setAside(7);
    expect(spotCheckView([before, ...range(0, 60, n => look(n))], COUNTER, 'job-1').spot.changed).toBe(0);
    // Already changed in the walk: counted once.
    expect(spotCheckView([...range(0, 3, n => look(n)), changed(3), setAside(3)], COUNTER, 'job-1').spot).toEqual({ opened: 4, changed: 1 });
    // A look that is not a spot check counts among the others.
    const other = spotCheckView([look(0), look(1, { sampled: false }), setAside(1)], COUNTER, 'job-1');
    expect([other.spot, other.others]).toEqual([{ opened: 1, changed: 0 }, { opened: 1, changed: 1 }]);
  });

  it('names only this run\'s results in the id lists while the counts follow the counter', () => {
    const view = spotCheckView([look(0), changed(1), look(0, {}, 'job-2'), changed(1, {}), changed(5, {}).resultId ? look(5, { verdict: 'changed', changedWhy: 'mistake' }, 'job-2') : look(5)], COUNTER, 'job-1');
    expect([...view.lookedResultIds].sort()).toEqual(['method:job-1:0', 'method:job-1:1']);
    expect(view.changedResultIds).toEqual(['method:job-1:1']);
    expect(view.spot.opened).toBe(4);
  });

  it('has helper totals equal to lookCounts on a mixed list of 40 events', () => {
    const events: RecordEventV1[] = [];
    for (let n = 0; n < 40; n++) {
      const over: Partial<Looked> = {
        sampled: n % 3 === 0, shownMs: n % 7 === 0 ? 500 : 2_000 + n, counter: n % 11 === 0 ? OTHER_COUNTER : COUNTER,
        verdict: n % 4 === 0 ? 'changed' : 'ok', changedWhy: n % 4 === 0 ? (n % 8 === 0 ? 'taste' : 'mistake') : null,
        outputDigest: H(n % 5 === 0 ? 'e' : 'd'),
      };
      events.push(look(n % 25, over));
    }
    const counts = lookCounts(events, COUNTER);
    const looks = countedLooks(events, COUNTER);
    const tally = (list: readonly Looked[]) => ({ looked: list.length, changed: list.filter(e => e.verdict === 'changed' && e.changedWhy !== 'taste').length });
    expect(tally(looks.filter(e => e.sampled))).toEqual(counts.sample);
    expect(tally(looks)).toEqual(counts.everyLook);
    expect(looks.length).toBeGreaterThan(10);
  });
});
