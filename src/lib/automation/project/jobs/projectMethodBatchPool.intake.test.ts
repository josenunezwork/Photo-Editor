import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import {
  browserProjectBatchPoolLimits, computeSnapshotBrandSummaries, computeTargetWitnessesParallel, createIntakeGate, takeProjectMethodBatchPool,
} from './projectMethodBatchPool';
import type { ProjectMethodWorkerRequest, ProjectMethodWorkerResponse } from './projectMethodBatchProtocol';

const reads = vi.hoisted(() => ({ active: 0, widest: 0, order: [] as string[], failOn: new Set<string>() }));

vi.mock('./projectMethodSourceReader', () => ({
  projectMethodSourceInput: async (_project: unknown, id: string, ensure: (handle: unknown) => Promise<boolean>) => {
    reads.active++;
    reads.widest = Math.max(reads.widest, reads.active);
    reads.order.push(id);
    try {
      await ensure({ id });
      if (reads.failOn.has(id)) throw new Error('permission refused');
      return { kind: 'file', id };
    } finally { reads.active--; }
  },
}));

const PROJECT_ID = 'project-intake';
const workers = { created: 0, busy: 0, widest: 0, bigBeside: -1, ids: new Set<string>(), failOn: new Set<string>(),
  // A test that asks for a count of busy workers holds every reply until that many tasks are in flight at once, so the
  // count does not depend on how fast the reads run against the reply timers.
  holdRepliesUntilBusy: 0, opened: Promise.resolve(), open: () => undefined as void };

beforeEach(() => {
  workers.created = 0; workers.busy = 0; workers.widest = 0; workers.bigBeside = -1; workers.ids.clear(); workers.failOn.clear();
  workers.holdRepliesUntilBusy = 0; workers.opened = Promise.resolve(); workers.open = () => undefined;
  reads.active = 0; reads.widest = 0; reads.order = []; reads.failOn.clear();
  vi.stubGlobal('navigator', { hardwareConcurrency: 18, deviceMemory: 8 });
  class TestWorker {
    onmessage?: (event: MessageEvent<ProjectMethodWorkerResponse>) => void;
    onerror?: () => void;
    constructor() { workers.created++; }
    postMessage(message: ProjectMethodWorkerRequest) {
      if (message.kind !== 'task') return;
      const { id, task } = message;
      const taskId = 'source' in task ? (task.source as { id: string }).id : '?';
      workers.busy++;
      workers.widest = Math.max(workers.widest, workers.busy);
      workers.ids.add(taskId);
      if (workers.ids.has('big')) workers.bigBeside = Math.max(workers.bigBeside, workers.ids.size - 1);
      if (workers.holdRepliesUntilBusy && workers.busy >= workers.holdRepliesUntilBusy) workers.open();
      void Promise.all([new Promise(resolve => setTimeout(resolve, 5)), workers.opened]).then(() => {
        workers.busy--;
        workers.ids.delete(taskId);
        if (workers.failOn.has(taskId)) { this.onerror?.(); return; }
        const source = 'source' in task ? task.source as { id: string } : { id: '?' };
        const result = task.kind === 'witness' ? { kind: 'witness' as const, witness: { id: source.id } as never }
          : { kind: 'brand-summary' as const, summary: { id: source.id } as never };
        this.onmessage?.({ data: { kind: 'result', id, result } } as unknown as MessageEvent<ProjectMethodWorkerResponse>);
      });
    }
    terminate() { /* nothing to free */ }
  }
  vi.stubGlobal('Worker', TestWorker);
});

afterEach(() => {
  takeProjectMethodBatchPool(PROJECT_ID, 1).dispose();
  vi.unstubAllGlobals();
});

const doc = (id: string, kind: 'handle' | 'snapshot', width = 1000, height = 1000): LibraryDocumentRef => ({
  id, width, height,
  source: kind === 'handle' ? { kind, handle: {} } : { kind, tileDocumentId: `tile-${id}` },
}) as unknown as LibraryDocumentRef;
const projectOf = (documents: LibraryDocumentRef[]) => ({ id: PROJECT_ID, documents }) as unknown as LibraryProject;

it('decodes linked-file witnesses on many workers while reading one file at a time, in order', async () => {
  // No worker answers until five tasks are in flight together; the reads run one at a time throughout.
  workers.holdRepliesUntilBusy = 5;
  workers.opened = new Promise<void>(resolve => { workers.open = resolve; });
  const docs = Array.from({ length: 24 }, (_, index) => doc(`d${index}`, 'handle'));
  const ids = docs.map(d => d.id);
  const progress: number[] = [];
  const witnesses = await computeTargetWitnessesParallel(projectOf(docs), ids, async () => {
    await new Promise(resolve => setTimeout(resolve, 1));
    return true;
  }, done => progress.push(done));
  expect(witnesses.map(w => (w as unknown as { id: string }).id)).toEqual(ids);
  expect(reads.order).toEqual(ids);
  expect(reads.widest).toBe(1);
  expect(workers.created).toBeGreaterThan(4);
  expect(workers.widest).toBeGreaterThan(4);
  expect(progress.at(-1)).toBe(24);
});

it('keeps going when one read is refused, answering null for that photo only', async () => {
  const docs = ['a', 'b', 'c', 'd'].map(id => doc(id, 'handle'));
  reads.failOn.add('b');
  const witnesses = await computeTargetWitnessesParallel(projectOf(docs), ['a', 'b', 'c', 'd'], async () => true);
  expect(witnesses.map(w => (w ? (w as unknown as { id: string }).id : null))).toEqual(['a', null, 'c', 'd']);
});

it('reuses the parked pool for the next pass of the same project', async () => {
  const docs = Array.from({ length: 12 }, (_, index) => doc(`d${index}`, 'handle'));
  const ids = docs.map(d => d.id);
  await computeTargetWitnessesParallel(projectOf(docs), ids, async () => true);
  const created = workers.created;
  await computeTargetWitnessesParallel(projectOf(docs), ids, async () => true);
  expect(workers.created).toBe(created);
});

it('still runs one camera file alone among shop photos', async () => {
  const docs = Array.from({ length: 12 }, (_, index) => index === 5 ? doc('big', 'handle', 8000, 6250) : doc(`d${index}`, 'handle'));
  const witnesses = await computeTargetWitnessesParallel(projectOf(docs), docs.map(d => d.id), async () => true);
  expect(witnesses).toHaveLength(12);
  expect(workers.widest).toBeGreaterThan(2);
  expect(workers.bigBeside).toBe(0);
});

it('sizes brand summaries by the full photo, since a snapshot composite inflates at full resolution', async () => {
  const width = 8000;
  const height = 6250;
  const docs = Array.from({ length: 24 }, (_, index) => doc(`s${index}`, 'snapshot', width, height));
  const budget = browserProjectBatchPoolLimits(width * height, docs.length).poolBudgetBytes;
  await computeSnapshotBrandSummaries(PROJECT_ID, docs);
  expect(workers.widest * width * height * 4).toBeLessThanOrEqual(budget);
});

it('still runs small snapshots wide for brand summaries', async () => {
  const docs = Array.from({ length: 24 }, (_, index) => doc(`s${index}`, 'snapshot', 1000, 1000));
  await computeSnapshotBrandSummaries(PROJECT_ID, docs);
  expect(workers.widest).toBeGreaterThan(4);
});

it('stops queued linked-file reads after abort', async () => {
  const docs = Array.from({ length: 12 }, (_, index) => doc(`d${index}`, 'handle'));
  const ac = new AbortController();
  let entered!: () => void;
  const firstEntered = new Promise<void>(resolve => { entered = resolve; });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const run = computeTargetWitnessesParallel(projectOf(docs), docs.map(d => d.id), async () => {
    entered();
    await hold;
    return true;
  }, undefined, ac.signal);
  await firstEntered;
  ac.abort();
  await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  release();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(reads.order).toEqual(['d0']);
});

it('stops queued linked-file reads after a worker crash rejects the pass', async () => {
  const docs = Array.from({ length: 12 }, (_, index) => doc(`d${index}`, 'handle'));
  workers.failOn.add('d0');
  let entered!: () => void;
  const secondEntered = new Promise<void>(resolve => { entered = resolve; });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const run = computeTargetWitnessesParallel(projectOf(docs), docs.map(d => d.id), async handle => {
    if ((handle as unknown as { id: string }).id === 'd1') { entered(); await hold; }
    return true;
  });
  await secondEntered;
  await expect(run).rejects.toThrow();
  release();
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(reads.order).toEqual(['d0', 'd1']);
});

it('gates calls one at a time in call order and survives a rejection', async () => {
  const gate = createIntakeGate();
  const log: string[] = [];
  const run = (name: string, fail = false) => gate(async () => {
    log.push(`start ${name}`);
    await new Promise(resolve => setTimeout(resolve, 2));
    log.push(`end ${name}`);
    if (fail) throw new Error(name);
    return name;
  });
  const results = await Promise.allSettled([run('a'), run('b', true), run('c')]);
  expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
});
