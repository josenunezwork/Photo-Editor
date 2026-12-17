import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { buildProjectContext, type ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import { inferProjectAdjustments, type ProjectAdjustmentV1 } from '@/lib/automation/project/context/projectInference';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { methodJobJson } from './projectMethodPlan';
import { projectMethodContextNote, runProjectMethodJob, type ProjectMethodExecutionPorts } from './projectMethodExecutor';

// Photos whose identity is listed here come back from the real runner as a size hold, as a Look whose framing needs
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

describe('project run shadow context notes', () => {
  it('records one keep-size note per size hold and leaves every status, receipt and candidate as without adjustments', async () => {
    const main = await baseline();
    expect(main.statuses).toEqual(['succeeded', 'succeeded', 'succeeded', 'skipped', 'succeeded', 'skipped', 'succeeded', 'skipped']);
    expect(main.candidates.filter(Boolean)).toHaveLength(5);

    const s = await setup();
    const notes: ContextNoteV1[] = [];
    const contextShadow = vi.fn(async () => ({ adjustments: keepSizeAdjustments(), recordContextNote: (note: ContextNoteV1) => { notes.push(note); } }));
    await run(s, { contextShadow });

    expect(contextShadow).toHaveBeenCalledTimes(1);
    expect(contextShadow).toHaveBeenCalledWith({ projectId: 'project', lookId: expect.any(String), jobId: 'method-job' });
    await vi.waitFor(() => expect(notes).toHaveLength(3));
    expect(notes.map(note => [note.ordinal, note.holdReason, note.wouldApply])).toEqual(
      HELD.map(ordinal => [ordinal, 'source-enlargement-required', 'keep-size']));
    expect(notes[0]!.why.sentence).toBe('Kept their size: you chose Keep Size for 3 photos held for size in the last 2 runs.');
    expect(await output(s)).toEqual(main);
  }, 60_000);

  it('records "none" notes when the project has no adjustments, and the run equals main', async () => {
    const main = await baseline();
    const s = await setup();
    const notes: ContextNoteV1[] = [];
    await run(s, { contextShadow: async () => ({ adjustments: [], recordContextNote: note => { notes.push(note); } }) });
    await vi.waitFor(() => expect(notes).toHaveLength(3));
    expect(notes.every(note => note.wouldApply === 'none' && note.why.evidence.photos === 0)).toBe(true);
    expect(notes[0]!.why.sentence).toBe('No earlier choice applies to photos held for size.');
    expect(await output(s)).toEqual(main);
  }, 60_000);

  it('a throwing or rejecting context source, or a throwing recorder, changes nothing and notes nothing', async () => {
    const main = await baseline();
    for (const contextShadow of [
      () => { throw new Error('source threw'); },
      async () => { throw new Error('source rejected'); },
    ] as ProjectMethodExecutionPorts['contextShadow'][]) {
      const s = await setup();
      await run(s, { contextShadow });
      expect(await output(s)).toEqual(main);
    }
    const s = await setup();
    const record = vi.fn(() => { throw new Error('storage full'); });
    await run(s, { contextShadow: async () => ({ adjustments: keepSizeAdjustments(), recordContextNote: record }) });
    await vi.waitFor(() => expect(record).toHaveBeenCalledTimes(3));
    expect(await output(s)).toEqual(main);
  }, 60_000);

  it('fix 1: records every held photo\'s note before the run returns, even when the context source is slow', async () => {
    const s = await setup();
    const notes: ContextNoteV1[] = [];
    await run(s, { contextShadow: () => new Promise(resolve => setTimeout(() => resolve({ adjustments: keepSizeAdjustments(),
      recordContextNote: (note: ContextNoteV1) => { notes.push(note); } }), 400)) });
    // No waitFor: the notes are on disk when the job reaches its terminal state.
    expect(notes.map(note => note.ordinal)).toEqual(HELD);
    expect((await s.database.load('method-job')).job!.status).toBe('succeeded');
  }, 60_000);

  it('fix 1: a holder whose fence is no longer active writes no note', async () => {
    const s = await setup();
    let active = true;
    const notes: ContextNoteV1[] = [];
    const claimed = await s.database.claim('method-job', 'tab', 100_000);
    if (claimed.status !== 'claimed') throw new Error('Missing method job');
    await runProjectMethodJob(claimed.job, claimed.fence, s.database, { readSource: s.publication.readSource,
      contextShadow: () => new Promise(resolve => setTimeout(() => {
        active = false; // the lease is lost while the shadow is still loading
        resolve({ adjustments: keepSizeAdjustments(), recordContextNote: (note: ContextNoteV1) => { notes.push(note); } });
      }, 300)) }, async () => s.project, { assertActive() { if (!active) throw new Error('lease lost'); } }).catch(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 600));
    expect(active).toBe(false);
    expect(notes).toEqual([]);
  }, 60_000);

  it('fix 1: a context source that resolves after the run returned writes nothing', async () => {
    const s = await setup();
    let release: (() => void) | null = null;
    const notes: ContextNoteV1[] = [];
    await run(s, { contextShadow: () => new Promise(resolve => {
      release = () => resolve({ adjustments: keepSizeAdjustments(), recordContextNote: (note: ContextNoteV1) => { notes.push(note); } });
    }) });
    expect((await s.database.load('method-job')).job!.status).toBe('succeeded');
    (release as (() => void) | null)?.();
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(notes).toEqual([]);
  }, 60_000);

  it('builds the note purely from the photo values: no record for an invalid size, check-first applies nothing', () => {
    expect(projectMethodContextNote('job', 0, { nativeWidth: 0, nativeHeight: 10, holdReason: 'margin-text' }, [])).toBeNull();
    const checkFirst: ProjectAdjustmentV1 = { version: 1, reason: 'margin-text', kind: 'check-first',
      why: { sentence: 'Check', evidence: { outcome: 'fixed-by-hand', reason: 'margin-text', photos: 2, runs: 1 } } };
    expect(projectMethodContextNote('job', 2, { nativeWidth: 10, nativeHeight: 10, holdReason: 'margin-text' }, [checkFirst]))
      .toEqual({ jobId: 'job', ordinal: 2, holdReason: 'margin-text', wouldApply: 'none', why: checkFirst.why });
    // A person-or-animal hold is never adjusted, whatever the adjustments say.
    const relax = { ...checkFirst, reason: 'person-or-animal' as const, kind: 'relax' as const, override: 'keep-size' as const };
    expect(projectMethodContextNote('job', 3, { nativeWidth: 10, nativeHeight: 10, holdReason: 'person-or-animal' }, [relax])!.wouldApply).toBe('none');
  });

  it.runIf(process.env.CTX_TIMING === '1')('times a 256-photo (one job maximum) synthetic run with and without the shadow', async () => {
    const total = 256; // MAX_PROJECT_METHOD_TARGETS: a 300-photo run is two jobs
    const timeOne = async (withShadow: boolean) => {
      const s = await setup(total, Array.from({ length: total }, (_, i) => i).filter(i => i >= 3));
      shared.fast = true;
      const notes: ContextNoteV1[] = [];
      const started = performance.now();
      await run(s, withShadow ? { contextShadow: async () => ({ adjustments: keepSizeAdjustments(), recordContextNote: n => { notes.push(n); } }) } : {});
      const ms = performance.now() - started;
      if (withShadow) await vi.waitFor(() => expect(notes).toHaveLength(total - 3));
      shared.fast = false;
      return ms;
    };
    const rows: string[] = [];
    for (let i = 0; i < 3; i++) rows.push(`off ${(await timeOne(false)).toFixed(0)} ms, on ${(await timeOne(true)).toFixed(0)} ms`);
    console.log(`[ctx-timing] 256 photos (253 held): ${rows.join(' | ')}`);
  }, 600_000);
});
