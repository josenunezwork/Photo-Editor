import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { buildProjectContext, type ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import { inferProjectAdjustments, type ProjectAdjustmentV1 } from '@/lib/automation/project/context/projectInference';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { methodJobJson } from './projectMethodPlan';
import { runProjectMethodJob, type ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { PhotoSceneV1 } from '@/lib/automation/project/context/contextTypes';

// Copied from projectMethodExecutor.context.test.ts (same fixtures). Photos whose identity is listed here come back from the real runner as a size hold, as a Look whose framing needs
// more enlargement than it allows reports one. Every other photo runs the real Method.
const shared = vi.hoisted(() => ({ held: new Set<string>(), fast: false }));
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  const sizeHold = (receipt: object) => ({ status: 'needs-check' as const, receipt: { ...receipt,
    failures: ['source-enlargement-required'], keepSizeEligible: true, requiredEnlargement: 2.5, enlargementLimit: 1.5 } });
  return {
    ...actual,
    runLocalMethod: vi.fn(async (...args: Parameters<typeof actual.runLocalMethod>) => {
      const source = args[1];
      if (shared.fast && shared.held.has(source.identity)) {
        return sizeHold({ methodDigest: null, invocationDigest: null, catalogDigest: null, pixelDigest: null,
          source: { width: source.width, height: source.height }, checks: [] });
      }
      const result = await actual.runLocalMethod(...args);
      return shared.held.has(source.identity) ? sizeHold(result.receipt) : result;
    }),
  };
});

afterEach(() => { vi.restoreAllMocks(); shared.held.clear(); shared.fast = false; });

const TOTAL = 8;
const HELD = [3, 5, 7];

/** Three Keep Size choices for size holds across two earlier runs: enough for a relax adjustment. */
function keepSizeAdjustments(): ProjectAdjustmentV1[] {
  const events: ProjectContextEvent[] = [
    { jobId: 'run-a', ordinal: 0, reason: 'source-enlargement-required', outcome: 'keep-size', at: 10 },
    { jobId: 'run-a', ordinal: 1, reason: 'source-enlargement-required', outcome: 'keep-size', at: 11 },
    { jobId: 'run-b', ordinal: 4, reason: 'source-enlargement-required', outcome: 'keep-size', at: 12 },
  ];
  const adjustments = inferProjectAdjustments(buildProjectContext(events, 100));
  expect(adjustments).toMatchObject([{ kind: 'relax', override: 'keep-size', reason: 'source-enlargement-required' }]);
  return adjustments;
}

async function setup(total = TOTAL, held = HELD) {
  const [sample] = await sampleTestSources(1);
  const extra: LocalMethodSource[] = Array.from({ length: total - 3 }, (_, i) => ({ ...sample!, identity: `catalogue-photo-${i + 3}` }));
  const s = await methodJobTestSetup(() => 5_000, false, extra);
  for (const ordinal of held) shared.held.add(s.sources[ordinal]!.identity);
  return s;
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function run(s: Setup, ports: Partial<ProjectMethodExecutionPorts> = {}) {
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, { readSource: s.publication.readSource, ...ports },
    async () => s.project, { assertActive() {} });
}

/** Everything a run leaves behind that a person or a later step reads: item rows, receipts and candidate payloads. */
async function output(s: Setup) {
  const { items } = await s.database.listItems('method-job');
  const candidates = await Promise.all(items.map(async item => {
    const record = await s.database.readMethodCandidate('method-job', item.ordinal);
    return record ? { payloadDigest: record.payloadDigest, receipt: methodJobJson(record.receipt) } : null;
  }));
  const { job } = await s.database.load('method-job');
  return {
    statuses: items.map(item => item.status),
    items: items.map(({ ordinal, documentRefId, status, skipReason, methodFailureJson, methodResult }) =>
      methodJobJson({ ordinal, documentRefId, status, skipReason: skipReason ?? null, methodFailureJson: methodFailureJson ?? null,
        methodResult: methodResult ?? null })),
    candidates,
    summary: methodJobJson(job!.batchSummary),
    status: job!.status,
  };
}

async function baseline() {
  const s = await setup();
  await run(s);
  return output(s);
}

type Recorded = { run: { projectId: string; lookId: string; jobId: string }; entry: { ordinal: number; scene: PhotoSceneV1 } };

describe('project run shadow scene log (released photos)', () => {
  it('records each released photo\'s scene after its write, and leaves every status, receipt, candidate and note as with the switch off', async () => {
    const main = await baseline();
    const engineArgs = async (ports: Partial<ProjectMethodExecutionPorts>) => {
      const { runLocalMethod } = await import('@/lib/automation/generalImage/methodLocalRunner');
      const spy = vi.mocked(runLocalMethod);
      const s = await setup();
      // Cleared after setup: its sample proof runs three engine calls concurrently, in an order set by digest timing,
      // and none of them is the run's. The run's own calls are serial, so their order is compared as is.
      spy.mockClear();
      const fetchSpy = vi.spyOn(globalThis, 'fetch' as never);
      await run(s, ports);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(spy).toHaveBeenCalledTimes(TOTAL);
      return { s, calls: spy.mock.calls.map(call => methodJobJson([call[0], call[2], call.length,
        { identity: call[1].identity, width: call[1].width, height: call[1].height, revision: call[1].revision, evidence: call[1].evidence?.route ?? null }])) };
    };
    const off = await engineArgs({});
    // The held photos' notes as they were before this change: the same shadow, scene log recording into nowhere.
    const offNotes: ContextNoteV1[] = [];
    await engineArgs({ contextShadow: async () => ({ adjustments: keepSizeAdjustments(),
      recordContextNote: note => { offNotes.push(note); } }), recordReleasedScene: () => undefined });

    const recorded: Recorded[] = [];
    const notes: ContextNoteV1[] = [];
    const on = await engineArgs({
      contextShadow: async () => ({ adjustments: keepSizeAdjustments(), recordContextNote: note => { notes.push(note); } }),
      recordReleasedScene: (run, entry) => { recorded.push({ run: { ...run }, entry: { ...entry } }); },
    });
    // Recorded before the run returned (chained with the notes and settled before the terminal write).
    const released = [0, 1, 2, 4, 6];
    expect(recorded.map(r => r.entry.ordinal)).toEqual(released);
    expect(recorded.every(r => r.run.projectId === 'project' && r.run.jobId === 'method-job' && typeof r.run.lookId === 'string')).toBe(true);
    expect(recorded.every(r => Object.keys(r.entry).sort().join() === 'ordinal,scene'
      && ['plain-light', 'plain-dark', 'plain-colour', 'textured'].includes(r.entry.scene.backdrop))).toBe(true);
    expect(notes.map(note => note.ordinal)).toEqual(HELD);
    expect(notes).toEqual(offNotes);
    // Byte-identical output and identical engine inputs with the switch on and off.
    expect(await output(on.s)).toEqual(main);
    expect(await output(off.s)).toEqual(main);
    expect(on.calls).toEqual(off.calls);
  }, 60_000);

  it('records nothing without the shadow switch, and a throwing recorder changes nothing', async () => {
    const main = await baseline();
    const record = vi.fn(() => { throw new Error('storage full'); });
    const s1 = await setup();
    await run(s1, { recordReleasedScene: record });
    expect(record).not.toHaveBeenCalled();
    expect(await output(s1)).toEqual(main);
    const s2 = await setup();
    await run(s2, { contextShadow: async () => ({ adjustments: [], recordContextNote: () => undefined }), recordReleasedScene: record });
    expect(record).toHaveBeenCalledTimes(5);
    expect(await output(s2)).toEqual(main);
  }, 60_000);

  it('a holder whose lease is gone records no scene', async () => {
    const s = await setup();
    const recorded: Recorded[] = [];
    let active = true;
    const claimed = await s.database.claim('method-job', 'tab', 100_000);
    if (claimed.status !== 'claimed') throw new Error('Missing method job');
    await runProjectMethodJob(claimed.job, claimed.fence, s.database, { readSource: s.publication.readSource,
      contextShadow: async () => { active = false; return null; },
      recordReleasedScene: (run, entry) => { recorded.push({ run, entry }); } },
    async () => s.project, { assertActive() { if (!active) throw new Error('lease lost'); } }).catch(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(recorded).toEqual([]);
  }, 60_000);
});
