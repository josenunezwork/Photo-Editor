import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { applyProjectMethodItems } from './projectMethodApplyParallel';
import {
  ProjectMethodBatchPool, projectMethodPoolProgress, projectMethodWorkerRetryNote, projectMethodWorkerRetryOrdinal,
} from './projectMethodBatchPool';
import type { ProjectMethodWorkerConfig, ProjectMethodWorkerOutcome, ProjectMethodWorkerRequest, ProjectMethodWorkerResponse } from './projectMethodBatchProtocol';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import type { ProjectMethodSourceInput } from './projectMethodSourceReader';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource } from './projectMethodTypes';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Reply = ProjectMethodWorkerOutcome | 'ok' | 'throw' | 'silent' | 'wrong';

/** Stands in for the module worker; `answer` decides each attempt, and a silent one can be answered later. */
function stubWorkers(answer: (ordinal: number, attempt: number) => Reply | Promise<Reply>) {
  const attempts = new Map<number, number>();
  const silent = new Map<number, () => void>();
  class TestWorker {
    onmessage?: (event: MessageEvent<ProjectMethodWorkerResponse>) => void;

    postMessage(message: ProjectMethodWorkerRequest) {
      if (message.kind !== 'task' || message.task.kind !== 'prepare') return;
      const { id, task: { ordinal } } = message;
      const attempt = attempts.get(ordinal) ?? 0;
      attempts.set(ordinal, attempt + 1);
      const emit = (data: ProjectMethodWorkerResponse) => this.onmessage?.({ data } as MessageEvent<ProjectMethodWorkerResponse>);
      const ok = () => emit({ kind: 'result', id, result: { kind: 'skip', reason: 'done' } });
      void Promise.resolve(answer(ordinal, attempt)).then(reply => {
        if (reply === 'silent') silent.set(ordinal, ok);
        else if (reply === 'throw') emit({ kind: 'failed', id, error: 'The worker failed.' });
        else if (reply === 'wrong') emit({ kind: 'result', id, result: { kind: 'witness', witness: null } });
        else if (reply === 'ok') ok();
        else emit({ kind: 'result', id, result: reply });
      });
    }

    terminate() {}
  }
  vi.stubGlobal('Worker', TestWorker);
  return { attempts, finish: (ordinal: number) => silent.get(ordinal)?.() };
}

const source = (ordinal: number) => ({ kind: 'snapshot', id: `photo-${ordinal}`, tileDocumentId: `tile-${ordinal}` }) as ProjectMethodSourceInput;

function pool(jobId: string, onRetry: (ordinal: number) => void, width = 2) {
  const created = new ProjectMethodBatchPool(width);
  created.configure({ jobId } as ProjectMethodWorkerConfig, 0, onRetry);
  return created;
}

it('reads back the photo a retry note names, and nothing from any other message', () => {
  expect(projectMethodWorkerRetryNote(0)).toBe('Photo 1 needed another worker.');
  for (const ordinal of [0, 4, 1_999]) expect(projectMethodWorkerRetryOrdinal(projectMethodWorkerRetryNote(ordinal))).toBe(ordinal);
  for (const message of ['Photo 0 needed another worker.', 'Photo 3 needed another worker', 'Photo x needed another worker.',
    ' Photo 3 needed another worker.', 'It continued on its own.', '']) expect(projectMethodWorkerRetryOrdinal(message)).toBeNull();
});

it('tells the run once per photo, when its second attempt reaches a worker, and agrees with the in-memory count', async () => {
  stubWorkers((ordinal, attempt) => ordinal === 1 || attempt === 0 ? 'throw' : 'ok');
  const onRetry = vi.fn();
  const running = pool('note-job', onRetry);
  await expect(running.prepare(0, source(0), undefined, new Map())).rejects.toThrow('The worker failed.');
  expect(onRetry).not.toHaveBeenCalled();
  await running.prepare(0, source(0), undefined, new Map());
  for (let attempt = 0; attempt < 3; attempt++) await expect(running.prepare(1, source(1), undefined, new Map())).rejects.toThrow();

  expect(onRetry.mock.calls).toEqual([[0], [1]]);
  expect(projectMethodPoolProgress('note-job')).toMatchObject({ retried: 2, retriedOrdinals: [0, 1] });
  running.dispose();
});

it('counts no retry for a refusal at capacity, and counts the attempt that then reaches a worker', async () => {
  const workers = stubWorkers((ordinal, attempt) => ordinal === 1 && attempt === 0 ? 'throw' : ordinal === 0 ? 'silent' : 'ok');
  const onRetry = vi.fn();
  const running = pool('capacity-job', onRetry, 1);
  await expect(running.prepare(1, source(1), undefined, new Map())).rejects.toThrow('The worker failed.');
  const busy = running.prepare(0, source(0), undefined, new Map());
  await expect(running.prepare(1, source(1), undefined, new Map())).rejects.toThrow('at capacity');
  expect(onRetry).not.toHaveBeenCalled();
  expect(projectMethodPoolProgress('capacity-job')?.retried).toBe(0);

  workers.finish(0);
  await busy;
  await running.prepare(1, source(1), undefined, new Map());
  expect(onRetry.mock.calls).toEqual([[1]]);
  expect(projectMethodPoolProgress('capacity-job')?.retried).toBe(1);
  running.dispose();
});

it('counts no retry after a wrong response or a pause', async () => {
  stubWorkers((ordinal, attempt) => ordinal === 0 && attempt === 0 ? 'wrong' : ordinal === 1 && attempt === 0 ? 'silent' : 'ok');
  const onRetry = vi.fn();
  const first = pool('quiet-job', onRetry);
  await expect(first.prepare(0, source(0), undefined, new Map())).rejects.toThrow('wrong response');
  await first.prepare(0, source(0), undefined, new Map());
  const paused = first.prepare(1, source(1), undefined, new Map());
  first.dispose(new DOMException('Paused.', 'AbortError'));
  await expect(paused).rejects.toThrow();

  const resumed = pool('quiet-job', onRetry);
  await resumed.prepare(1, source(1), undefined, new Map());
  expect(onRetry).not.toHaveBeenCalled();
  expect(projectMethodPoolProgress('quiet-job')?.retried).toBe(0);
  resumed.dispose();
});

it('saves one note per retried photo on the job, which a reload reads back as the same count', async () => {
  const [sample] = await sampleTestSources(1);
  const extra = Array.from({ length: 5 }, (_, index) => ({ ...sample!, identity: `catalogue-photo-${index + 3}` }));
  const s = await methodJobTestSetup(() => 1_000, false, extra);
  const claim = await s.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  const parsed = await readProjectMethodPlan(claim.job.plan);
  const candidate = async (ordinal: number): Promise<ProjectMethodWorkerOutcome> => {
    const target = parsed.scope.targets[ordinal]!;
    const prepared = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
    return { kind: 'candidate', record: await createMethodCandidateRecord(claim.job.id, ordinal, prepared.result, undefined, projectMethodTargetHead(target)) };
  };
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  // Photo 3 passes on its second worker; photo 5 fails on both and is skipped. Both needed another worker.
  const workers = stubWorkers((ordinal, attempt) => (ordinal === 3 && attempt === 0) || ordinal === 5 ? 'throw' : candidate(ordinal));
  const append = vi.spyOn(s.database, 'appendEvent');

  expect(await applyProjectMethodItems({
    parsed, job: claim.job, fence: claim.fence, database: s.database, readProject: async () => s.project,
    browserWorker: { ensureReadPermission: async () => false }, capabilitySessions: new Map(), effectiveMarkSet: null,
    photoSetDigest: '0'.repeat(64), markCheckError: null, guard: { assertActive: () => undefined },
  })).toEqual({ stopped: false, markCheckError: null });

  await vi.waitFor(() => expect(append).toHaveBeenCalledTimes(2));
  await Promise.allSettled(append.mock.results.map(result => result.value));
  const { events } = await s.database.listEvents(claim.job.id);
  const noted = events.flatMap(event => event.payload.type === 'info' ? [projectMethodWorkerRetryOrdinal(event.payload.message)] : []);
  const retriedInRun = [...workers.attempts].filter(([, count]) => count > 1).map(([ordinal]) => ordinal).sort();
  expect(noted).toEqual([3, 5]);
  expect(noted).toEqual(retriedInRun);
});

it('saves no second note for a photo the job already has one for, as after a reload or in another tab', async () => {
  // A reload starts with no memory of the earlier run's retries.
  vi.resetModules();
  const { applyProjectMethodItems } = await import('./projectMethodApplyParallel');
  const [sample] = await sampleTestSources(1);
  const extra = Array.from({ length: 5 }, (_, index) => ({ ...sample!, identity: `catalogue-photo-${index + 3}` }));
  const s = await methodJobTestSetup(() => 1_000, false, extra);
  const claim = await s.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  const parsed = await readProjectMethodPlan(claim.job.plan);
  const candidate = async (ordinal: number): Promise<ProjectMethodWorkerOutcome> => {
    const target = parsed.scope.targets[ordinal]!;
    const prepared = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (prepared.kind !== 'passed') throw new Error('Expected a candidate.');
    return { kind: 'candidate', record: await createMethodCandidateRecord(claim.job.id, ordinal, prepared.result, undefined, projectMethodTargetHead(target)) };
  };
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  // Photo 3 passes on its second worker; photo 5 fails on both and is skipped. Both needed another worker.
  await s.database.appendEvent(claim.job.id, claim.fence, { type: 'info', message: projectMethodWorkerRetryNote(3) });
  stubWorkers((ordinal, attempt) => (ordinal === 3 && attempt === 0) || ordinal === 5 ? 'throw' : candidate(ordinal));
  const append = vi.spyOn(s.database, 'appendEvent');

  expect(await applyProjectMethodItems({
    parsed, job: (await s.database.load(claim.job.id)).job!, fence: claim.fence, database: s.database, readProject: async () => s.project,
    browserWorker: { ensureReadPermission: async () => false }, capabilitySessions: new Map(), effectiveMarkSet: null,
    photoSetDigest: '0'.repeat(64), markCheckError: null, guard: { assertActive: () => undefined },
  })).toEqual({ stopped: false, markCheckError: null });

  await vi.waitFor(() => expect(append).toHaveBeenCalledTimes(1));
  await Promise.allSettled(append.mock.results.map(result => result.value));
  const { events } = await s.database.listEvents(claim.job.id);
  const noted = events.flatMap(event => event.payload.type === 'info' ? [projectMethodWorkerRetryOrdinal(event.payload.message)] : []);
  expect(noted.sort()).toEqual([3, 5]);
});
