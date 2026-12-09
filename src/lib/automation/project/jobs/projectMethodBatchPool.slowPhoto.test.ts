import { afterEach, expect, it, vi } from 'vitest';
import { ProjectMethodBatchPool, projectMethodPoolProgress } from './projectMethodBatchPool';
import type { ProjectMethodWorkerConfig, ProjectMethodWorkerRequest, ProjectMethodWorkerResponse } from './projectMethodBatchProtocol';
import type { ProjectMethodSourceInput } from './projectMethodSourceReader';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type Reply = 'ok' | 'throw' | 'silent';

/** Stands in for the module worker; `answer` decides each attempt, and a silent one can be answered later. */
function stubWorkers(answer: (ordinal: number, attempt: number) => Reply) {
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
      const reply = answer(ordinal, attempt);
      if (reply === 'silent') silent.set(ordinal, ok);
      else void Promise.resolve().then(() => reply === 'throw' ? emit({ kind: 'failed', id, error: 'The worker failed.' }) : ok());
    }

    terminate() {}
  }
  vi.stubGlobal('Worker', TestWorker);
  return { attempts, finish: (ordinal: number) => silent.get(ordinal)?.() };
}

const source = (ordinal: number) => ({ kind: 'snapshot', id: `photo-${ordinal}`, tileDocumentId: `tile-${ordinal}` }) as ProjectMethodSourceInput;

function pool(jobId: string, width = 2) {
  const created = new ProjectMethodBatchPool(width);
  created.configure({ jobId } as ProjectMethodWorkerConfig, 0);
  return created;
}

it('reports a photo as pending from the moment its worker has it until the result arrives', async () => {
  const workers = stubWorkers(() => 'silent');
  vi.spyOn(Date, 'now').mockReturnValue(1_000);
  const running = pool('slow-job');
  const prepared = running.prepare(0, source(0), undefined, new Map());

  expect(projectMethodPoolProgress('slow-job')).toEqual({ pending: [{ ordinal: 0, startedAt: 1_000 }], retried: 0, retriedOrdinals: [] });

  workers.finish(0);
  await prepared;
  expect(projectMethodPoolProgress('slow-job')).toEqual({ pending: [], retried: 0, retriedOrdinals: [] });
  running.dispose();
});

it('counts a photo a worker problem sent to a second worker once, whether the second attempt passes or not', async () => {
  stubWorkers((ordinal, attempt) => ordinal === 1 || (ordinal === 0 && attempt === 0) ? 'throw' : 'ok');
  const running = pool('retry-job');
  await expect(running.prepare(0, source(0), undefined, new Map())).rejects.toThrow('The worker failed.');
  expect(projectMethodPoolProgress('retry-job')?.retried).toBe(0);
  await expect(running.prepare(0, source(0), undefined, new Map())).resolves.toEqual({ kind: 'skip', reason: 'done' });
  await expect(running.prepare(1, source(1), undefined, new Map())).rejects.toThrow('The worker failed.');
  await expect(running.prepare(1, source(1), undefined, new Map())).rejects.toThrow('The worker failed.');
  await running.prepare(2, source(2), undefined, new Map());

  expect(projectMethodPoolProgress('retry-job')).toEqual({ pending: [], retried: 2, retriedOrdinals: [0, 1] });
  running.dispose();
});

it('does not count a photo prepared again after a pause stopped its worker', async () => {
  stubWorkers(() => 'silent');
  const first = pool('pause-job');
  const stopped = first.prepare(0, source(0), undefined, new Map());
  first.dispose(new DOMException('Paused.', 'AbortError'));
  await expect(stopped).rejects.toThrow();
  expect(projectMethodPoolProgress('pause-job')).toEqual({ pending: [], retried: 0, retriedOrdinals: [] });

  const resumed = pool('pause-job');
  void resumed.prepare(0, source(0), undefined, new Map()).catch(() => undefined);
  expect(projectMethodPoolProgress('pause-job')?.retried).toBe(0);
  resumed.dispose();
});

it('keeps the count across a pause and Resume in the same tab, and forgets a failure once the photo commits', async () => {
  stubWorkers((_ordinal, attempt) => attempt === 0 ? 'throw' : 'ok');
  const first = pool('resume-job');
  await expect(first.prepare(0, source(0), undefined, new Map())).rejects.toThrow();
  await first.prepare(0, source(0), undefined, new Map());
  first.completePorts(0);
  first.dispose();

  const resumed = pool('resume-job');
  await expect(resumed.prepare(1, source(1), undefined, new Map())).rejects.toThrow();
  await resumed.prepare(1, source(1), undefined, new Map());
  expect(projectMethodPoolProgress('resume-job')?.retried).toBe(2);
  resumed.dispose();
});

it('has no progress for a job no worker has run in this tab', () => {
  expect(projectMethodPoolProgress('never-ran')).toBeNull();
});

it('keeps the pending entry a resumed pool set when a disposed pool of the same job settles late', async () => {
  stubWorkers(() => 'silent');
  vi.spyOn(Date, 'now').mockReturnValue(5_000);
  const first = pool('late-job');
  const stale = first.prepare(3, source(3), undefined, new Map());
  first.dispose(new DOMException('Paused.', 'AbortError'));
  const resumed = pool('late-job');
  void resumed.prepare(3, source(3), undefined, new Map()).catch(() => undefined);
  await expect(stale).rejects.toThrow();
  expect(projectMethodPoolProgress('late-job')?.pending).toEqual([{ ordinal: 3, startedAt: 5_000 }]);
  resumed.dispose();
});

it('leaves the shared progress alone when prepare is called on a pool that is already closed', async () => {
  stubWorkers(() => 'silent');
  vi.spyOn(Date, 'now').mockReturnValue(7_000);
  const first = pool('closed-job');
  first.dispose(new DOMException('Paused.', 'AbortError'));
  const resumed = pool('closed-job');
  void resumed.prepare(3, source(3), undefined, new Map()).catch(() => undefined);
  await expect(first.prepare(3, source(3), undefined, new Map())).rejects.toThrow();
  expect(projectMethodPoolProgress('closed-job')?.pending).toEqual([{ ordinal: 3, startedAt: 7_000 }]);
  resumed.dispose();
});

it('reports no retries in a tab where no pool of the job is live any more', async () => {
  stubWorkers((_ordinal, attempt) => attempt === 0 ? 'throw' : 'ok');
  const running = pool('gone-job');
  await expect(running.prepare(0, source(0), undefined, new Map())).rejects.toThrow();
  await running.prepare(0, source(0), undefined, new Map());
  expect(projectMethodPoolProgress('gone-job')?.retried).toBe(1);
  running.dispose();
  expect(projectMethodPoolProgress('gone-job')?.retried).toBe(0);
});

it('completePorts on a closed pool does not clear a failed mark the resumed pool set', async () => {
  stubWorkers((_ordinal, attempt) => attempt === 0 ? 'throw' : 'silent');
  const first = pool('late-commit-job');
  first.dispose(new DOMException('Paused.', 'AbortError'));
  const resumed = pool('late-commit-job');
  await expect(resumed.prepare(3, source(3), undefined, new Map())).rejects.toThrow('The worker failed.');
  first.completePorts(3);
  void resumed.prepare(3, source(3), undefined, new Map()).catch(() => undefined);
  expect(projectMethodPoolProgress('late-commit-job')?.retried).toBe(1);
  resumed.dispose();
});
