import { describe, expect, it } from 'vitest';
import type { FirstRowEntryV1, FirstRowPlanV1 } from '@/lib/automation/project/record/firstRowPolicy';
import { lookResultId } from '@/lib/automation/project/record/lookEvidenceAdapter';
import { restStops, walkStops } from './walkOrder';

const entry = (ordinal: number, reason: FirstRowEntryV1['reason'], sampleIndex: number | null): FirstRowEntryV1 => ({
  ordinal, reason, sampleIndex,
  shownReasons: [...(reason ? [reason] : []), ...(sampleIndex !== null ? ['spot-check'] : [])],
});

// Two reason-only entries, then a reason that is also the first spot check, then spot checks 2 to 4.
const plan: FirstRowPlanV1 = {
  v: 1, jobId: 'job-1', policyDigest: 'a'.repeat(64), sampleSize: 13,
  walk: [entry(7, 'logo-removed', null), entry(9, 'enlarged', null), entry(2, 'enlarged', 0), entry(5, null, 1), entry(11, null, 2), entry(3, null, 3)],
};
const ids = Array.from({ length: 14 }, (_, i) => `ref-${i}`);
const captions = { 'usual-choice': 'Usual choice', 'logo-removed': 'Logo removed', enlarged: 'Enlarged', 'just-passed': 'Only just passed' } as const;

describe('walkStops', () => {
  it('numbers spot checks by their place in the sample, after reason entries', () => {
    const stops = walkStops(plan, ids, () => true, reason => captions[reason]);
    expect(stops.map(stop => stop.position)).toEqual([
      'Logo removed', 'Enlarged', 'Spot check 1 of 13', 'Spot check 2 of 13', 'Spot check 3 of 13', 'Spot check 4 of 13',
    ]);
    expect(stops[5]).toEqual({ ordinal: 3, documentRefId: 'ref-3', position: 'Spot check 4 of 13', sampled: true, shownReasons: ['spot-check'] });
    expect(stops[0]).toMatchObject({ sampled: false, shownReasons: ['logo-removed'] });
    expect(stops[2]).toMatchObject({ sampled: true, shownReasons: ['enlarged', 'spot-check'] });
  });

  it('leaves out a kept stop', () => {
    const stops = walkStops(plan, ids, id => id !== 'ref-5', reason => captions[reason]);
    expect(stops.map(stop => stop.ordinal)).toEqual([7, 9, 2, 11, 3]);
    expect(stops.at(-1)?.position).toBe('Spot check 4 of 13');
  });
});

describe('restStops', () => {
  it('leaves out every result with a counted look and keeps run order', () => {
    const looked = new Set([lookResultId('job-1', 0), lookResultId('job-1', 2), lookResultId('job-1', 5)]);
    const stops = restStops(plan, ids.slice(0, 8), id => id !== 'ref-4', looked, 'job-1');
    expect(stops.map(stop => stop.ordinal)).toEqual([1, 3, 6, 7]);
    expect(stops.map(stop => stop.position)).toEqual(['1 of 4', '2 of 4', '3 of 4', '4 of 4']);
    expect(stops.map(stop => stop.sampled)).toEqual([false, true, false, false]);
    expect(stops[3]?.shownReasons).toEqual(['logo-removed']);
    expect(stops[0]?.shownReasons).toEqual([]);
  });

  it('reads looks under this run only', () => {
    const stops = restStops(plan, ids.slice(0, 3), () => true, new Set([lookResultId('job-2', 1)]), 'job-1');
    expect(stops.map(stop => stop.ordinal)).toEqual([0, 1, 2]);
  });
});
