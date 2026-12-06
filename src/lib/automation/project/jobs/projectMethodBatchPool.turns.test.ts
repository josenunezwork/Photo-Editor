import { afterEach, expect, it, vi } from 'vitest';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { ObjectSegmentationConnection } from '@/lib/segmentation/objectSegmentationPort';
import {
  ProjectMethodBatchPool, projectMethodWorkerDeadlineMs, ProjectMethodWorkerTimeoutError, runOrderedProjectMethodWindow,
} from './projectMethodBatchPool';
import type {
  ProjectMethodWorkerCall, ProjectMethodWorkerOutcome, ProjectMethodWorkerRequest, ProjectMethodWorkerResponse,
} from './projectMethodBatchProtocol';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** One task as a stand-in worker received it; the test plays the worker's side of the conversation. */
interface Attempt {
  readonly kind: string;
  readonly ordinal: number | undefined;
  readonly replies: number[];
  ask(service: 'capability' | 'model'): number;
  portsDone(): void;
  result(): void;
  fail(): void;
}

function stubWorkers() {
  const attempts: Attempt[] = [];
  const terminated: number[] = [];
  let created = 0;
  let callIds = 0;
  class TestWorker {
    readonly index = created++;
    onmessage?: (event: MessageEvent<ProjectMethodWorkerResponse>) => void;
    private readonly open = new Map<number, Attempt>();

    postMessage(message: ProjectMethodWorkerRequest) {
      if (message.kind === 'reply') { this.open.get(message.id)?.replies.push(message.callId); return; }
      if (message.kind !== 'task') return;
      const { id, task } = message;
      const ordinal = task.kind === 'prepare' ? task.ordinal : undefined;
      const emit = (data: ProjectMethodWorkerResponse) => this.onmessage?.({ data } as MessageEvent<ProjectMethodWorkerResponse>);
      const attempt: Attempt = {
        kind: task.kind, ordinal, replies: [],
        ask(service) {
          const callId = ++callIds;
          const call: ProjectMethodWorkerCall = service === 'model' ? { service }
            : { service, capabilityId: 'shared', photo: { ordinal } as never };
          emit({ kind: 'call', id, callId, call });
          return callId;
        },
        portsDone: () => emit({ kind: 'ports-done', id }),
        result: () => emit({ kind: 'result', id, result: { kind: 'skip', reason: `photo ${ordinal}` } }),
        fail: () => emit({ kind: 'failed', id, error: 'The worker met a photo it cannot read.' }),
      };
      this.open.set(id, attempt);
      attempts.push(attempt);
    }

    terminate() { terminated.push(this.index); }
  }
  vi.stubGlobal('Worker', TestWorker);
  const of = (ordinal: number) => attempts.filter(attempt => attempt.ordinal === ordinal);
  return { attempts, terminated, of };
}

/** The shared capability session: `started` lists the photos whose call reached it, in order. */
function sharedPorts() {
  const started: number[] = [];
  const answers: (() => void)[] = [];
  const handle = { setSummary: undefined, session: {
    executePhoto: (photo: { ordinal: number }) => new Promise(resolve => {
      started.push(photo.ordinal);
      answers.push(() => resolve({ result: null }));
    }),
    reduceSet: async () => { throw new Error('unused'); }, close: () => undefined,
  } } as unknown as LocalMethodCapabilitySessionHandle;
  return { started, answers, sessions: new Map([['shared', handle]]) };
}

function startPool(width: number) {
  const pool = new ProjectMethodBatchPool(width);
  pool.configure({ jobId: 'method-job', plan: {} as never, markSet: null, useBrowserSubject: false, capabilitySummaries: [] }, 0);
  return pool;
}

const source = (ordinal: number) => ({ kind: 'snapshot' as const, id: `photo-${ordinal}`, tileDocumentId: `head-${ordinal}` });
const settle = async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); };

it('lets the next photo use the shared services once the photo before it is done with them, before that photo is stored', async () => {
  const workers = stubWorkers();
  const ports = sharedPorts();
  const pool = startPool(2);
  const committed: number[] = [];
  let store!: () => void;
  const stored = new Promise<void>(resolve => { store = resolve; });
  const run = runOrderedProjectMethodWindow<ProjectMethodWorkerOutcome>({
    from: 0, end: 2, workers: 2, byteLimit: 1_000, estimateBytes: () => 1,
    prepare: ordinal => pool.prepare(ordinal, source(ordinal), undefined, ports.sessions),
    async commit(ordinal) {
      if (ordinal === 0) await stored;
      committed.push(ordinal);
      pool.completePorts(ordinal);
      return true;
    },
  });
  try {
    await settle();
    const [first] = workers.of(0);
    const [second] = workers.of(1);
    second!.ask('capability');
    await settle();
    expect(ports.started).toEqual([]);

    first!.portsDone();
    first!.result();
    await settle();
    // Photo 0 is prepared and its write has not finished; photo 1 is already at the shared session.
    expect(committed).toEqual([]);
    expect(ports.started).toEqual([1]);

    ports.answers[0]!();
    await settle();
    second!.portsDone();
    second!.result();
    store();
    await run;
    expect(committed).toEqual([0, 1]);
    expect(second!.replies).toHaveLength(1);
  } finally { pool.dispose(); }
});

it('does not leave the next photo waiting when the photo before it fails on both workers', async () => {
  const workers = stubWorkers();
  const ports = sharedPorts();
  const pool = startPool(2);
  const committed: [number, ProjectMethodWorkerOutcome][] = [];
  let store!: () => void;
  const stored = new Promise<void>(resolve => { store = resolve; });
  const run = runOrderedProjectMethodWindow<ProjectMethodWorkerOutcome>({
    from: 0, end: 2, workers: 2, byteLimit: 1_000, estimateBytes: () => 1,
    prepare: ordinal => pool.prepare(ordinal, source(ordinal), undefined, ports.sessions),
    isolate: () => ({ kind: 'skip', reason: 'isolated' }),
    async commit(ordinal, outcome) {
      if (ordinal === 0) await stored;
      committed.push([ordinal, outcome]);
      pool.completePorts(ordinal);
      return true;
    },
  });
  try {
    await settle();
    workers.of(1)[0]!.ask('capability');
    await settle();
    expect(ports.started).toEqual([]);

    workers.of(0)[0]!.fail();
    await settle();
    expect(workers.of(0)).toHaveLength(2);
    workers.of(0)[1]!.fail();
    await settle();
    // Photo 0 is isolated and not yet recorded; its turn was given up when its worker failed.
    expect(committed).toEqual([]);
    expect(ports.started).toEqual([1]);

    ports.answers[0]!();
    await settle();
    workers.of(1)[0]!.portsDone();
    workers.of(1)[0]!.result();
    store();
    await run;
    expect(committed).toEqual([[0, { kind: 'skip', reason: 'isolated' }], [1, { kind: 'skip', reason: 'photo 1' }]]);
  } finally { pool.dispose(); }
});

it('gives the turn up when a worker holding the shared services goes silent', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const workers = stubWorkers();
  const ports = sharedPorts();
  const pool = startPool(2);
  try {
    const first = pool.prepare(0, source(0), undefined, ports.sessions, undefined, undefined, 5_000);
    const timedOut = expect(first).rejects.toBeInstanceOf(ProjectMethodWorkerTimeoutError);
    const second = pool.prepare(1, source(1), undefined, ports.sessions, undefined, undefined, 5_000);
    workers.of(0)[0]!.ask('capability');
    workers.of(1)[0]!.ask('capability');
    await vi.advanceTimersByTimeAsync(0);
    expect(ports.started).toEqual([0]);
    ports.answers[0]!();
    // Photo 0 has its answer and never speaks again.
    await vi.advanceTimersByTimeAsync(5_000);
    await timedOut;
    expect(ports.started).toEqual([0, 1]);

    ports.answers[1]!();
    await vi.advanceTimersByTimeAsync(0);
    workers.of(1)[0]!.portsDone();
    workers.of(1)[0]!.result();
    expect(await second).toEqual({ kind: 'skip', reason: 'photo 1' });
  } finally { pool.dispose(); }
  expect(vi.getTimerCount()).toBe(0);
});

it('lets a second attempt use the model after the first attempt finished with the shared services and then failed', async () => {
  const workers = stubWorkers();
  const ports = sharedPorts();
  const pool = startPool(2);
  const disconnect = vi.fn();
  const openModel = vi.fn(async (): Promise<ObjectSegmentationConnection> => ({ port: {} as MessagePort, disconnect }));
  try {
    const first = pool.prepare(0, source(0), undefined, ports.sessions, undefined, openModel);
    const failed = expect(first).rejects.toThrow('The worker met a photo it cannot read.');
    workers.of(0)[0]!.portsDone();
    workers.of(0)[0]!.fail();
    await failed;

    // Photo 1 now holds the shared services, so the second attempt at photo 0 waits for it.
    const next = pool.prepare(1, source(1), undefined, ports.sessions, undefined, openModel);
    workers.of(1)[0]!.ask('capability');
    await settle();
    expect(ports.started).toEqual([1]);
    const retry = pool.prepare(0, source(0), undefined, ports.sessions, undefined, openModel);
    workers.of(0)[1]!.ask('model');
    await settle();
    expect(openModel).not.toHaveBeenCalled();

    ports.answers[0]!();
    await settle();
    workers.of(1)[0]!.portsDone();
    await settle();
    expect(openModel).toHaveBeenCalledTimes(1);
    expect(workers.of(0)[1]!.replies).toHaveLength(1);

    workers.of(0)[1]!.portsDone();
    expect(disconnect).toHaveBeenCalledTimes(1);
    workers.of(0)[1]!.result();
    workers.of(1)[0]!.result();
    expect(await retry).toEqual({ kind: 'skip', reason: 'photo 0' });
    expect(await next).toEqual({ kind: 'skip', reason: 'photo 1' });
  } finally { pool.dispose(); }
});

it('lets a second attempt use the shared services at once when no later photo holds them', async () => {
  const workers = stubWorkers();
  const ports = sharedPorts();
  const pool = startPool(2);
  try {
    const first = pool.prepare(0, source(0), undefined, ports.sessions);
    const failed = expect(first).rejects.toThrow('The worker met a photo it cannot read.');
    workers.of(0)[0]!.portsDone();
    workers.of(0)[0]!.fail();
    await failed;

    const retry = pool.prepare(0, source(0), undefined, ports.sessions);
    workers.of(0)[1]!.ask('capability');
    await settle();
    expect(ports.started).toEqual([0]);
    // A later photo that asks meanwhile waits for the second attempt to finish.
    const next = pool.prepare(1, source(1), undefined, ports.sessions);
    workers.of(1)[0]!.ask('capability');
    await settle();
    expect(ports.started).toEqual([0]);
    ports.answers[0]!();
    await settle();
    workers.of(0)[1]!.portsDone();
    await settle();
    expect(ports.started).toEqual([0, 1]);

    ports.answers[1]!();
    await settle();
    workers.of(0)[1]!.result();
    workers.of(1)[0]!.portsDone();
    workers.of(1)[0]!.result();
    await Promise.all([retry, next]);
  } finally { pool.dispose(); }
});

it('never starts a photo at the shared services before every earlier photo is done with them', async () => {
  const workers = stubWorkers();
  const ports = sharedPorts();
  const pool = startPool(3);
  try {
    const runs = [0, 1, 2].map(ordinal => pool.prepare(ordinal, source(ordinal), undefined, ports.sessions));
    // The last photo asks first, and the first photo never needs the shared services.
    workers.of(2)[0]!.ask('capability');
    await settle();
    expect(ports.started).toEqual([]);
    workers.of(0)[0]!.portsDone();
    await settle();
    expect(ports.started).toEqual([]);

    workers.of(1)[0]!.ask('capability');
    await settle();
    expect(ports.started).toEqual([1]);
    ports.answers[0]!();
    await settle();
    // Photo 1 has its answer but has not said it is done: it may ask again.
    expect(ports.started).toEqual([1]);
    workers.of(1)[0]!.ask('capability');
    await settle();
    expect(ports.started).toEqual([1, 1]);
    ports.answers[1]!();
    await settle();
    expect(ports.started).toEqual([1, 1]);

    workers.of(1)[0]!.portsDone();
    await settle();
    expect(ports.started).toEqual([1, 1, 2]);
    ports.answers[2]!();
    await settle();
    for (const ordinal of [0, 1, 2]) {
      workers.of(ordinal)[0]!.portsDone();
      workers.of(ordinal)[0]!.result();
    }
    expect(await Promise.all(runs)).toEqual([0, 1, 2].map(ordinal => ({ kind: 'skip', reason: `photo ${ordinal}` })));
  } finally { pool.dispose(); }
});

it('ends a witness, brand summary or review raster request to a worker that never replies, and leaves no timer behind', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const workers = stubWorkers();
  const pool = new ProjectMethodBatchPool(3);
  const outcomes: unknown[] = [];
  const note = (index: number) => (error: unknown) => { outcomes[index] = error; };
  const record = { id: 'draft-0', nativePixels: null, candidate: { width: 1_000, height: 1_000, preview: {},
    source: { width: 2_000, height: 3_000 } } } as unknown as ProjectMethodCandidateRecord;
  try {
    pool.witness(source(0)).catch(note(0));
    pool.witness(source(1), 12_000_000).catch(note(1));
    pool.brandSummary(source(2), 2_000_000).catch(note(2));
    expect(vi.getTimerCount()).toBe(3);

    await vi.advanceTimersByTimeAsync(projectMethodWorkerDeadlineMs(0) - 1);
    expect(outcomes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(outcomes[0]).toBeInstanceOf(ProjectMethodWorkerTimeoutError);
    expect(workers.terminated).toEqual([0]);
    await vi.advanceTimersByTimeAsync(projectMethodWorkerDeadlineMs(2_000_000) - projectMethodWorkerDeadlineMs(0));
    expect(outcomes[2]).toBeInstanceOf(ProjectMethodWorkerTimeoutError);
    expect(outcomes[1]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(projectMethodWorkerDeadlineMs(12_000_000) - projectMethodWorkerDeadlineMs(2_000_000));
    expect(outcomes[1]).toBeInstanceOf(ProjectMethodWorkerTimeoutError);
    expect(workers.terminated).toEqual([0, 2, 1]);
    expect(vi.getTimerCount()).toBe(0);

    // A review raster is allowed the time of its larger side: here the 6 MP source, not the 1 MP result.
    pool.materialize({} as never, record).catch(note(3));
    await vi.advanceTimersByTimeAsync(projectMethodWorkerDeadlineMs(6_000_000) - 1);
    expect(outcomes[3]).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(outcomes[3]).toBeInstanceOf(ProjectMethodWorkerTimeoutError);

    pool.witness(source(4)).catch(note(4));
    expect(vi.getTimerCount()).toBe(1);
  } finally { pool.dispose(); }
  await vi.advanceTimersByTimeAsync(0);
  expect(outcomes[4]).toMatchObject({ name: 'AbortError' });
  expect(vi.getTimerCount()).toBe(0);
});
