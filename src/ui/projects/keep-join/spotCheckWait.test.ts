/** The band's number against the run's own plan, walked look by look with the real plan, walk and record rule. */
import { describe, expect, it } from 'vitest';
import { readKeepJoin } from '@/lib/automation/project/keepJoin/keepJoin';
import type { KeepJoinRead } from '@/lib/automation/project/keepJoin/keepJoinPick';
import { firstRowPlan, taughtStepResultsOf, type FirstRowReason } from '@/lib/automation/project/record/firstRowPolicy';
import type { RecordEventType, RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import { EVENT_EXAMPLES, H, PROJECT, testEvidence } from '@/lib/automation/project/record/recordTestFixtures';
import { sampleSize } from '@/lib/automation/project/record/sampleOrder';
import { walkStops } from '@/ui/projects/first-row/walkOrder';
import { spotCheckWait } from './spotCheckWait';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const MARK = { stepId: 'mark', stepDigest: H('7') }, OUTLINE = { stepId: 'outline', stepDigest: H('8') };

/** What the band says before each spot check of the walk, and how many of them it took until nothing waited. */
async function walked(count: number, stepsOf: (ordinal: number) => readonly (typeof MARK)[], keepAsTheyGo = false) {
  const ids = range(count).map(ordinal => `ref-${ordinal.toString()}`);
  const rows = ids.map((refId, ordinal) => testEvidence({ refId, ordinal, resultId: `method:job-1:${ordinal.toString()}`,
    ...(stepsOf(ordinal).length ? { resultClass: 'computed-with-taught-step', actedSteps: stepsOf(ordinal) } : {}) }));
  const looks: RecordEventV1[] = [];
  const db = {
    readResultEvidenceOfJob: async () => ({ rows, unreadable: 0, truncated: false }),
    readEventsOfType: async (_project: unknown, type: RecordEventType) => ({ rows: type === 'result-looked' ? looks : [], unreadable: 0, truncated: false }),
  };
  // Two results are shown first for a stated reason. Neither is a spot check unless the plan says so.
  const facts = new Map<number, readonly FirstRowReason[]>([[1, ['enlarged']], [2, ['enlarged']]]);
  const plan = await firstRowPlan({ jobId: 'job-1', resultOrdinals: range(count), facts, taught: taughtStepResultsOf(rows) });
  const stops = walkStops(plan, ids, () => true, reason => reason);
  expect(stops.filter(stop => stop.sampled)).toHaveLength(sampleSize(count));
  const kept = new Set<number>();
  const said: (number | undefined)[] = [];
  let released: number | null = null;
  for (const stop of [...stops, null]) {
    const read = await readKeepJoin(db, PROJECT, 'job-1');
    const ready = range(count).filter(ordinal => !kept.has(ordinal));
    const wait = spotCheckWait(read, ready, plan);
    if (wait.spotCheck === undefined) { released = said.length; break; }
    if (!stop) break;
    if (stop.position.startsWith('Spot check')) said.push(wait.spotChecksLeft);
    looks.push({ ...EVENT_EXAMPLES['result-looked'], seq: looks.length + 1, resultId: `method:job-1:${stop.ordinal.toString()}`, sampled: stop.sampled, shownReasons: stop.shownReasons });
    if (keepAsTheyGo) kept.add(stop.ordinal);
  }
  return { said, released };
}

describe('spotCheckWait: the number the band names is how many more planned spot checks release every waiting result', () => {
  it.each([
    ['one step on every photo', 300, () => [MARK], 20],
    ['one step on a third of them', 300, (ordinal: number) => (ordinal % 3 ? [] : [MARK]), null],
    ['two steps on different halves', 100, (ordinal: number) => [ordinal % 2 ? MARK : OUTLINE], 40],
    ['two steps on the same photos', 100, () => [MARK, OUTLINE], 20],
    ['two steps that share some photos', 120, (ordinal: number) => [...(ordinal % 3 ? [MARK] : []), ...(ordinal % 2 ? [OUTLINE] : [])], null],
  ] as const)('%s', async (_name, count, stepsOf, checks) => {
    for (const keepAsTheyGo of [false, true]) {
      const { said, released } = await walked(count, stepsOf, keepAsTheyGo);
      expect(released).toBe(checks ?? said.length);
      expect(released).toBeGreaterThanOrEqual(20);
      expect(said).toEqual(range(said.length).map(done => said.length - done));
    }
  });

  it('names none while opening each is the shorter way, and never a wrong one', async () => {
    const { said, released } = await walked(300, ordinal => (ordinal % 10 ? [] : [MARK]));
    expect(said[0]).toBeUndefined();
    expect(released).toBeGreaterThan(30);
    expect(said.every((left, done) => left === undefined || left === released! - done)).toBe(true);
  });

  it('names none when some can never be released: one step changed too few photos', async () => {
    const { said, released } = await walked(290, ordinal => [ordinal < 280 ? MARK : OUTLINE]);
    expect(released).toBeNull();
    expect(new Set(said)).toEqual(new Set([undefined]));
  });

  it('names none for a result that can only be opened, or with nothing to look through; and says nothing when none waits', async () => {
    const plan = await firstRowPlan({ jobId: 'job-1', resultOrdinals: range(30), facts: new Map(), taught: [range(30)] });
    const ready: KeepJoinRead = { status: 'ready', join: new Set(), openEach: new Set(range(30)), held: new Set(), checksLeft: new Map(range(30).map(ordinal => [ordinal, new Map([['mark', 20]])])) };
    expect(spotCheckWait(ready, range(30), plan)).toEqual({ spotCheck: 30, spotChecksLeft: 20 });
    // One of the 20 planned was kept before anyone looked at it: 19 are left to look through.
    expect(spotCheckWait(ready, range(30).filter(ordinal => ordinal !== plan.walk[0]!.ordinal), plan)).toEqual({ spotCheck: 29 });
    expect(spotCheckWait(ready, range(30), null)).toEqual({ spotCheck: 30 });
    expect(spotCheckWait({ ...ready, openEach: new Set(range(31)) }, range(31), plan)).toEqual({ spotCheck: 31 });
    expect(spotCheckWait({ ...ready, openEach: new Set() }, range(30), plan)).toEqual({});
    expect(spotCheckWait({ status: 'loading' }, range(30), plan)).toEqual({});
  });
});
