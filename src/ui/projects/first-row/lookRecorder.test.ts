import { describe, expect, it, vi } from 'vitest';
import { decodeRecordEvent, lookCounts, type LookCounterKeyV1, type NewRecordEvent, type RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import { H, INSTALL, PROJECT, testEvidence } from '@/lib/automation/project/record/recordTestFixtures';
import { projectLookRecorderPorts, recordLook, type LookRecorderPorts } from './lookRecorder';
import type { WalkStop } from './walkOrder';

const counter: LookCounterKeyV1 = { lookContentDigest: H('3'), codeDigest: H('9'), fixSetDigest: H('5') };
const stop = (ordinal: number, sampled = true): WalkStop => ({
  ordinal, documentRefId: `ref-${ordinal}`, position: 'Spot check 1 of 13', sampled, shownReasons: sampled ? ['spot-check'] : ['logo-removed'],
});

function ports(overrides: Partial<LookRecorderPorts> = {}) {
  const rows: NewRecordEvent[] = [];
  const append = vi.fn(async (event: NewRecordEvent) => { rows.push(event); return true; });
  return { rows, append, ports: { append, counterOf: async () => counter, outputDigestOf: () => H('d'), ...overrides } satisfies LookRecorderPorts };
}
const look = (shownMs: number, verdict: 'ok' | 'changed' = 'ok', at = stop(4)) =>
  ({ project: PROJECT, jobId: 'job-1', stop: at, shownMs, verdict, policyDigest: H('e') });

/** What the writer adds before the row is stored. */
const stored = (rows: readonly NewRecordEvent[]): RecordEventV1[] =>
  rows.map((row, index) => ({ ...row, v: 1, seq: index + 1, at: 1_700_000_000_000 + index, installId: INSTALL }) as RecordEventV1);

describe('recordLook', () => {
  it('writes nothing for a look under two seconds', async () => {
    const p = ports();
    expect(await recordLook(p.ports, look(1_999))).toBe('too-short');
    expect(p.append).not.toHaveBeenCalled();
  });

  it('writes one look row with the fields the count reads at two seconds', async () => {
    const p = ports();
    expect(await recordLook(p.ports, look(2_000))).toBe('written');
    expect(p.rows).toEqual([{
      projectId: PROJECT.projectId, projectCreatedAt: PROJECT.projectCreatedAt, actor: 'person', refId: 'ref-4', jobId: 'job-1',
      type: 'result-looked', resultId: 'method:job-1:4', outputDigest: H('d'), counter, backdrop: null, sampled: true, view: 'full-size',
      shownMs: 2_000, verdict: 'ok', changedWhy: null, shownReasons: ['spot-check'], policyDigest: H('e'),
    }]);
    expect(decodeRecordEvent(stored(p.rows)[0])).not.toBeNull();
  });

  it('caps a very long look at one day', async () => {
    const p = ports();
    await recordLook(p.ports, look(90_000_000));
    expect(p.rows[0]).toMatchObject({ shownMs: 86_400_000 });
  });

  it('writes nothing without a counter or an output digest', async () => {
    const noCounter = ports({ counterOf: async () => null });
    expect(await recordLook(noCounter.ports, look(5_000))).toBe('no-basis');
    expect(noCounter.append).not.toHaveBeenCalled();
    const noOutput = ports({ outputDigestOf: () => null });
    expect(await recordLook(noOutput.ports, look(5_000))).toBe('no-basis');
    expect(noOutput.append).not.toHaveBeenCalled();
  });

  it('gives failed and never throws when the append rejects or refuses', async () => {
    expect(await recordLook(ports({ append: () => Promise.reject(new Error('quota')) }).ports, look(3_000))).toBe('failed');
    expect(await recordLook(ports({ append: async () => false }).ports, look(3_000))).toBe('failed');
    expect(await recordLook(ports({ counterOf: () => Promise.reject(new Error('read')) }).ports, look(3_000))).toBe('failed');
  });

  it('records Not This One as changed with no reason asked', async () => {
    const p = ports();
    await recordLook(p.ports, look(2_500, 'changed'));
    expect(p.rows[0]).toMatchObject({ verdict: 'changed', changedWhy: null });
  });

  it('counts exactly the looks given: sampled ones in the sample, all of them in every look', async () => {
    const p = ports();
    const given: [WalkStop, number, 'ok' | 'changed'][] = [
      [stop(0), 2_000, 'ok'], [stop(1), 1_999, 'ok'], [stop(2), 7_000, 'changed'], [stop(3, false), 2_400, 'ok'],
      [stop(4, false), 500, 'changed'], [stop(5), 30_000, 'ok'], [stop(6, false), 2_001, 'changed'],
    ];
    for (const [at, shownMs, verdict] of given) await recordLook(p.ports, look(shownMs, verdict, at));
    const counted = given.filter(([, shownMs]) => shownMs >= 2_000);
    expect(lookCounts(stored(p.rows), counter)).toEqual({
      sample: { looked: counted.filter(([at]) => at.sampled).length, changed: 1 },
      everyLook: { looked: counted.length, changed: 2 },
    });
    expect(counted.length).toBe(5);
  });
});

describe('projectLookRecorderPorts', () => {
  it('reads the output digest from the full-size row before the draft row, and only for this run', () => {
    const draft = testEvidence({ jobId: 'job-1', ordinal: 2, stage: 'draft', outputDigest: H('1'), writtenAt: 5 });
    const full = testEvidence({ jobId: 'job-1', ordinal: 2, stage: 'full-size', outputDigest: H('2'), writtenAt: 1 });
    const other = testEvidence({ jobId: 'job-2', ordinal: 3, stage: 'full-size', outputDigest: H('4'), writtenAt: 9 });
    const p = projectLookRecorderPorts([draft, full, other], 'job-1');
    expect(p.outputDigestOf(2)).toBe(H('2'));
    expect(projectLookRecorderPorts([draft], 'job-1').outputDigestOf(2)).toBe(H('1'));
    expect(p.outputDigestOf(3)).toBeNull();
  });
});
