import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { ProjectMethodBatchPool } from './projectMethodBatchPool';
import { materializeProjectMethodCandidate } from './projectMethodCandidate';
import { runProjectMethodJob, type ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { ProjectMethodWorkerRequest, ProjectMethodWorkerResponse } from './projectMethodBatchProtocol';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import {
  readTestSnapshot, realProjectMethodWorkers, realWorkerJobSetup, type ProjectMethodSnapshotPixels, type RealWorkerSetup,
} from './projectMethodBatchWorker.testFixture';

const shared = vi.hoisted(() => ({
  snapshots: new Map() as ProjectMethodSnapshotPixels,
  held: new Set<string>(),
  gate: null as Promise<void> | null,
}));
// The one seam: the worker reads a snapshot photo's pixels from the library's snapshot store. A test can hold every
// read behind `gate`.
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(),
  loadProjectDocumentSnapshotResource: async (tileDocumentId: string, _resource: string, maxPixels?: number) => {
    await shared.gate;
    return readTestSnapshot(shared.snapshots, tileDocumentId, maxPixels);
  },
}));
// Photos listed in `held` come back from the real runner as a size hold.
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  return { ...actual, runLocalMethod: vi.fn(async (...args: Parameters<typeof actual.runLocalMethod>) => {
    const result = await actual.runLocalMethod(...args);
    return shared.held.has(args[1].identity) ? { status: 'needs-check' as const, receipt: { ...result.receipt,
      failures: ['source-enlargement-required'], keepSizeEligible: true, requiredEnlargement: 2.5, enlargementLimit: 1.5 } } : result;
  }) };
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); shared.snapshots.clear(); shared.held.clear(); shared.gate = null; });

async function run(s: RealWorkerSetup, ports: Partial<ProjectMethodExecutionPorts> = {}) {
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  await runProjectMethodJob(claimed.job, claimed.fence, s.database,
    { readSource: s.publication.readSource, browserWorker: { ensureReadPermission: async () => true }, ...ports },
    async () => s.project, { assertActive() {} });
  return { job: (await s.database.load('method-job')).job!, items: (await s.database.listItems('method-job')).items };
}

/** A real worker driven by hand: its replies, and a wait for the next one that matches. */
function rawWorker() {
  const worker = new Worker(new URL('./projectMethodBatch.worker.ts', import.meta.url), { type: 'module' });
  const replies: ProjectMethodWorkerResponse[] = [];
  let wake: (() => void) | null = null;
  worker.onmessage = ({ data }: MessageEvent<ProjectMethodWorkerResponse>) => { replies.push(data); wake?.(); };
  const next = async (match: (reply: ProjectMethodWorkerResponse) => boolean) => {
    for (;;) {
      const found = replies.find(match);
      if (found) return found;
      await new Promise<void>(resolve => { wake = resolve; });
    }
  };
  const post = (message: ProjectMethodWorkerRequest, transfer?: Transferable[]) => worker.postMessage(message, transfer ?? []);
  return { worker, replies, next, post };
}

/** A few macrotasks, enough for every queued delivery in the harness to land. */
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 20));

describe('the real project method worker module', () => {
  it('evaluates once per worker, prepares every photo there and hands the page the row it compressed', async () => {
    const s = await realWorkerJobSetup(shared.snapshots, { total: 5 });
    const trace = realProjectMethodWorkers();
    const { job, items } = await run(s);
    expect(job.status).toBe('succeeded');
    // Each worker's own module evaluation registered its own listener: one module instance per worker.
    expect(trace.created).toBeGreaterThan(1);
    expect(trace.listenersPerWorker).toEqual(Array(trace.created).fill(1));
    expect(items.map(item => item.status)).toEqual(Array(5).fill('succeeded'));
    expect(s.publication.readSource).not.toHaveBeenCalled();
    const results = trace.fromWorker.filter(message => message.kind === 'result');
    expect(results).toHaveLength(5);
    expect(results.every(message => message.result.kind === 'candidate' && message.result.stored !== undefined)).toBe(true);
    expect(trace.fromWorker.filter(message => message.kind === 'ports-done')).toHaveLength(5);
  }, 60_000);

  it('reports each held photo\'s context, so a held photo gets its note and a released one its scene', async () => {
    const s = await realWorkerJobSetup(shared.snapshots, { total: 6 });
    for (const ordinal of [1, 4]) shared.held.add(s.sources[ordinal]!.identity);
    const trace = realProjectMethodWorkers();
    const notes: ContextNoteV1[] = [];
    const scenes: number[] = [];
    const { job, items } = await run(s, { contextShadow: async () => ({ adjustments: [], recordContextNote: note => { notes.push(note); } }),
      recordReleasedScene: (_run, entry) => { scenes.push(entry.ordinal); } });
    expect(job.status).toBe('succeeded');
    expect(trace.configs.length).toBeGreaterThan(0);
    expect(trace.configs.every(config => config.photoContext === true)).toBe(true);
    expect(items.map(item => item.status)).toEqual(['succeeded', 'skipped', 'succeeded', 'succeeded', 'skipped', 'succeeded']);
    // Stored by the time the run reaches its terminal write.
    expect(notes.map(note => [note.ordinal, note.holdReason])).toEqual([[1, 'source-enlargement-required'], [4, 'source-enlargement-required']]);
    expect(scenes).toEqual([0, 2, 3, 5]);
  }, 60_000);

  it('makes a review draft when the plan asks for one', async () => {
    const s = await realWorkerJobSetup(shared.snapshots, { total: 1, reviewDrafts: true, targetEdge: 660, sourceScale: 14 });
    realProjectMethodWorkers();
    const { items } = await run(s);
    expect(items.map(item => item.status)).toEqual(['succeeded']);
    expect((await s.database.readMethodCandidate('method-job', 0))?.candidate.deferredRaster).toBeDefined();
  }, 60_000);

  it('holds a photo it cannot read, or one larger than the photo its witness recorded, as unavailable', async () => {
    const s = await realWorkerJobSetup(shared.snapshots, { total: 3, unreadable: [0] });
    const grown = shared.snapshots.get('head-2')!;
    shared.snapshots.set('head-2', { width: grown.width * 2, height: grown.height, data: new Uint8Array(grown.data.length * 2) });
    realProjectMethodWorkers();
    const { items } = await run(s);
    expect(items.map(item => [item.status, item.skipReason])).toEqual([
      ['skipped', COPY.unavailableSource], ['succeeded', null], ['skipped', COPY.unavailableSource]]);
  }, 60_000);

  it('replies failed to a task whose source is not the plan\'s target', async () => {
    const s = await realWorkerJobSetup(shared.snapshots, { total: 2 });
    const trace = realProjectMethodWorkers();
    const claimed = await s.database.claim('method-job', 'tab', 100_000);
    if (claimed.status !== 'claimed') throw new Error('Missing method job');
    const raw = rawWorker();
    raw.post({ kind: 'configure', config: { jobId: 'method-job', plan: claimed.job.plan, markSet: null, useBrowserSubject: false,
      capabilitySummaries: [] } });
    raw.post({ kind: 'task', id: 1, task: { kind: 'prepare', ordinal: 0, usePairedSam: false,
      source: { kind: 'snapshot', id: s.sources[1]!.identity, tileDocumentId: 'head-1', revisionAtAdd: 1 } } });
    expect(await raw.next(reply => reply.id === 1)).toEqual({ kind: 'failed', id: 1, error: 'The method worker target is invalid.' });
    raw.worker.terminate();
    expect(trace.listenersPerWorker).toEqual([1]);
  }, 60_000);

  it('answers witness and materialize tasks through the pool as the direct calls do, and moves transferred planes', async () => {
    const s = await realWorkerJobSetup(shared.snapshots, { total: 1 });
    realProjectMethodWorkers();
    await run(s);
    const plan = (await s.database.load('method-job')).job!.plan;
    const pool = new ProjectMethodBatchPool(1);
    try {
      const source = { kind: 'snapshot' as const, id: s.sources[0]!.identity, tileDocumentId: 'head-0', revisionAtAdd: 1 };
      expect(await pool.witness(source)).toEqual(await methodSampleWitness(s.sources[0]!.identity, s.sources[0]!));
      const record = (await s.database.readMethodCandidate('method-job', 0))!;
      const expected = await materializeProjectMethodCandidate(plan, structuredClone(record));
      const sent = structuredClone(record);
      const materialized = pool.materialize(plan, sent);
      // The planes left with the task: the page's copy is detached, as in a browser.
      expect(sent.candidate.source.rgba.byteLength).toBe(0);
      expect(await materialized).toEqual(expected);
    } finally {
      pool.dispose();
    }
  }, 60_000);

  it('ignores a task that arrives while another is active', async () => {
    const s = await realWorkerJobSetup(shared.snapshots, { total: 2 });
    realProjectMethodWorkers();
    let open!: () => void;
    shared.gate = new Promise<void>(resolve => { open = resolve; });
    const raw = rawWorker();
    const witness = (id: number, ordinal: number) => raw.post({ kind: 'task', id, task: { kind: 'witness', cacheBytes: 0,
      source: { kind: 'snapshot', id: s.sources[ordinal]!.identity, tileDocumentId: `head-${ordinal}`, revisionAtAdd: 1 } } });
    witness(1, 0);
    await settle();
    witness(2, 1);
    await settle();
    open();
    const first = await raw.next(reply => reply.id === 1);
    expect(first).toMatchObject({ kind: 'result', result: { kind: 'witness', witness: { id: s.sources[0]!.identity } } });
    await settle();
    expect(raw.replies.map(reply => reply.id)).toEqual([1]);
    // The next task after the first ends is taken.
    witness(3, 1);
    expect(await raw.next(reply => reply.id === 3)).toMatchObject({ kind: 'result', result: { witness: { id: s.sources[1]!.identity } } });
    raw.worker.terminate();
  }, 60_000);

  it('the boundary refuses what a browser refuses: a function in a message throws at postMessage', async () => {
    realProjectMethodWorkers();
    const raw = rawWorker();
    expect(() => raw.worker.postMessage({ kind: 'configure', config: { jobId: 'job', run: () => undefined } } as never)).toThrow(/could not be cloned/u);
    raw.worker.terminate();
  });
});
