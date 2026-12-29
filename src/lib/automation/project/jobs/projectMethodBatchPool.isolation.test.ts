import { afterEach, expect, it, vi } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { primeDeviceMemoryFromHost, resetDeviceMemoryForTests } from '@/lib/platform/deviceMemoryBudget';
import { installPlatformHost, webPlatformHost, type PlatformMemorySection } from '@/lib/platform/host/platformHost';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { realPreparedOutcome } from './projectMethodBatchWorker.testFixture';
import {
  computeProjectBatchPoolLimits, projectBatchWorkerPeakBytes, ProjectMethodBatchPool, projectMethodWorkerDeadlineMs,
  ProjectMethodWorkerTimeoutError, runOrderedProjectMethodWindow, typicalProjectBatchPixels,
} from './projectMethodBatchPool';
import { applyProjectMethodItems } from './projectMethodApplyParallel';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { macWorkRoomBytes } from '@/lib/platform/workingRoom';
import { hostProjectWorkBudget, PROJECT_WORK_SLACK_BYTES, type ProjectWorkBudget } from './projectMethodMemoryBudget';
import { readProjectMethodPlan } from './projectMethodPlan';
import { projectMethodSource } from './projectMethodTypes';
import type { ProjectMethodWorkerOutcome, ProjectMethodWorkerRequest, ProjectMethodWorkerResponse } from './projectMethodBatchProtocol';

const stubbed = vi.hoisted(() => ({ budget: undefined as ProjectWorkBudget | undefined }));
vi.mock('./projectMethodMemoryBudget', async original => {
  const real = await original<typeof import('./projectMethodMemoryBudget')>();
  return { ...real, hostProjectWorkBudget: () => stubbed.budget ?? real.hostProjectWorkBudget() };
});

afterEach(() => {
  stubbed.budget = undefined;
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  installPlatformHost(webPlatformHost); resetDeviceMemoryForTests();
});

type Setup = Awaited<ReturnType<typeof methodJobTestSetup>>;
type Parsed = Awaited<ReturnType<typeof readProjectMethodPlan>>;
type Reply = ProjectMethodWorkerOutcome | 'throw' | 'silent' | 'ask-then-silent';

/** Stands in for the module worker: `answer` decides what each attempt at an ordinal does. */
function stubWorkers(answer: (ordinal: number, attempt: number, worker: number) => Reply | Promise<Reply>) {
  const attempts = new Map<number, number[]>();
  const terminated: number[] = [];
  const live: { emit(data: ProjectMethodWorkerResponse): void; id: number }[] = [];
  let created = 0;
  class TestWorker {
    readonly index = created++;
    id = 0;
    onmessage?: (event: MessageEvent<ProjectMethodWorkerResponse>) => void;

    constructor() { live.push(this); }

    emit(data: ProjectMethodWorkerResponse) { this.onmessage?.({ data } as MessageEvent<ProjectMethodWorkerResponse>); }

    postMessage(message: ProjectMethodWorkerRequest) {
      if (message.kind !== 'task' || message.task.kind !== 'prepare') return;
      const { id, task: { ordinal } } = message;
      this.id = id;
      const seen = attempts.get(ordinal) ?? [];
      attempts.set(ordinal, [...seen, this.index]);
      void Promise.resolve(answer(ordinal, seen.length, this.index)).then(reply => {
        if (reply === 'silent') return;
        if (reply === 'throw') this.emit({ kind: 'failed', id, error: 'The worker met a photo it cannot read.' });
        else if (reply === 'ask-then-silent') this.emit({ kind: 'call', id, callId: 1, call: { service: 'capability', capabilityId: 'slow', photo: {} as never } });
        else this.emit({ kind: 'result', id, result: reply });
      });
    }

    terminate() { terminated.push(this.index); }
  }
  vi.stubGlobal('Worker', TestWorker);
  return { attempts, terminated, live, created: () => created };
}

async function claimed(s: Setup) {
  const claim = await s.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  return { claim, parsed: await readProjectMethodPlan(claim.job.plan) };
}

async function candidate(s: Setup, jobId: string, ordinal: number): Promise<ProjectMethodWorkerOutcome> {
  const outcome = await realPreparedOutcome({ jobId, plan: (await s.database.load(jobId)).job!.plan, ordinal, source: s.sources[ordinal]! });
  if (outcome.kind !== 'candidate') throw new Error('Expected a candidate.');
  return outcome;
}

/** Records every item the run settles, in the order the database saw it. */
function commitOrder(s: Setup) {
  const order: number[] = [];
  const stage = s.database.stageNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => { order.push(args[2].ordinal); return stage(...args); });
  const skip = s.database.skipNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'skipNextMethodItem').mockImplementation(async (...args) => { order.push(args[2]); return skip(...args); });
  return order;
}

const apply = (s: Setup, claim: Awaited<ReturnType<typeof claimed>>['claim'], parsed: Parsed) => applyProjectMethodItems({
  parsed, job: claim.job, fence: claim.fence, database: s.database, readProject: async () => s.project,
  browserWorker: { ensureReadPermission: async () => false }, capabilitySessions: new Map(), effectiveMarkSet: null,
  photoSetDigest: '0'.repeat(64), markCheckError: null, guard: { assertActive: () => undefined },
});

async function eightPhotos() {
  const [sample] = await sampleTestSources(1);
  const extra = Array.from({ length: 5 }, (_, index) => ({ ...sample!, identity: `catalogue-photo-${index + 3}` }));
  return methodJobTestSetup(() => 1_000, false, extra);
}

it('retries a photo whose worker throws once on a new worker, then skips only that photo', async () => {
  const s = await eightPhotos();
  const { claim, parsed } = await claimed(s);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  const workers = stubWorkers(ordinal => ordinal === 3 ? 'throw' : candidate(s, claim.job.id, ordinal));
  const order = commitOrder(s);

  expect(await apply(s, claim, parsed)).toEqual({ stopped: false, markCheckError: null });

  const tries = workers.attempts.get(3)!;
  expect(tries).toHaveLength(2);
  expect(tries[1]).not.toBe(tries[0]);
  expect(workers.terminated).toContain(tries[0]);
  for (const ordinal of [0, 1, 2, 4, 5, 6, 7]) expect(workers.attempts.get(ordinal)).toHaveLength(1);
  expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  const { items } = await s.database.listItems(claim.job.id);
  expect(items.map(item => item.status)).toEqual(['succeeded', 'succeeded', 'succeeded', 'skipped', 'succeeded', 'succeeded', 'succeeded', 'succeeded']);
  expect(items[3]).toMatchObject({ needsCheck: true, skipReason: COPY.failedChecks });
  expect(JSON.parse(items[3]!.methodFailureJson!)).toEqual({ failures: ['internal-method-error'] });
  expect((await s.database.load(claim.job.id)).job).toMatchObject({ status: 'running', batchSummary: { nextOrdinal: 8, processed: 7, skipped: 1 } });
});

it('keeps a photo whose worker fails once and succeeds on the second worker', async () => {
  const s = await eightPhotos();
  const { claim, parsed } = await claimed(s);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  const workers = stubWorkers((ordinal, attempt) => ordinal === 3 && attempt === 0 ? 'throw' : candidate(s, claim.job.id, ordinal));
  const order = commitOrder(s);

  expect(await apply(s, claim, parsed)).toEqual({ stopped: false, markCheckError: null });

  expect(workers.attempts.get(3)).toHaveLength(2);
  expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect((await s.database.listItems(claim.job.id)).items.map(item => item.status)).toEqual(Array(8).fill('succeeded'));
});

it('fails the run with the cause when three photos in a row fail on every worker', async () => {
  const s = await eightPhotos();
  const { claim, parsed } = await claimed(s);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  const timeout = new ProjectMethodWorkerTimeoutError();
  const tried: number[] = [];
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async ordinal => {
    tried.push(ordinal);
    if (ordinal === 0) return { kind: 'skip', reason: 'Needs a closer look' };
    throw timeout;
  });
  const order = commitOrder(s);

  await expect(apply(s, claim, parsed)).rejects.toBe(timeout);

  expect(order).toEqual([0, 1, 2]);
  expect(tried.filter(ordinal => ordinal === 1)).toHaveLength(2);
  const { items } = await s.database.listItems(claim.job.id);
  expect(items.map(item => item.status)).toEqual(['skipped', 'skipped', 'skipped', 'pending', 'pending', 'pending', 'pending', 'pending']);
  expect(JSON.parse(items[1]!.methodFailureJson!)).toEqual({ failures: ['execution-time-limit'] });
});

it('replaces a worker that never replies, completes the window, and leaves no timer behind', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const workers = stubWorkers((ordinal, attempt) => ordinal === 2 && attempt === 0 ? 'silent' : { kind: 'skip', reason: `photo ${ordinal}` });
  const s = await methodJobTestSetup();
  const pool = new ProjectMethodBatchPool(2);
  pool.configure({ jobId: 'method-job', plan: s.submission.plan, markSet: null, useBrowserSubject: false, capabilitySummaries: [] }, 0);
  const committed: [number, ProjectMethodWorkerOutcome][] = [];
  const failures: unknown[] = [];
  const run = runOrderedProjectMethodWindow<ProjectMethodWorkerOutcome>({
    from: 0, end: 5, workers: 2, byteLimit: 1_000, estimateBytes: () => 1,
    prepare: ordinal => pool.prepare(ordinal, { kind: 'snapshot', id: `photo-${ordinal}`, tileDocumentId: `head-${ordinal}` },
      undefined, new Map(), undefined, undefined, 5_000),
    isolate(_ordinal, error) { failures.push(error); return { kind: 'skip', reason: 'isolated' }; },
    commit(ordinal, outcome) { committed.push([ordinal, outcome]); pool.completePorts(ordinal); return true; },
  });
  try {
    await vi.advanceTimersByTimeAsync(4_999);
    expect(committed.map(([ordinal]) => ordinal)).toEqual([0, 1]);
    expect(workers.terminated).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await run;
    const [first, second] = workers.attempts.get(2)!;
    expect(workers.terminated).toEqual([first]);
    expect(second).not.toBe(first);
    expect(failures).toEqual([]);
    expect(committed).toEqual([0, 1, 2, 3, 4].map(ordinal => [ordinal, { kind: 'skip', reason: `photo ${ordinal}` }]));
    expect(vi.getTimerCount()).toBe(0);
    // The lost worker's place is refilled when the pool next needs its full width.
    const again = [5, 6].map(ordinal => pool.prepare(ordinal, { kind: 'snapshot', id: `photo-${ordinal}`, tileDocumentId: `head-${ordinal}` },
      undefined, new Map(), undefined, undefined, 5_000));
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all(again);
    expect(workers.created()).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  } finally { pool.dispose(); }
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects with the typed timeout when both workers hang, and clears the watchdog on dispose', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const workers = stubWorkers(() => 'silent');
  const s = await methodJobTestSetup();
  const pool = new ProjectMethodBatchPool(1);
  pool.configure({ jobId: 'method-job', plan: s.submission.plan, markSet: null, useBrowserSubject: false, capabilitySummaries: [] }, 0);
  const source = { kind: 'snapshot' as const, id: 'photo-0', tileDocumentId: 'head-0' };
  const first = pool.prepare(0, source, undefined, new Map(), undefined, undefined, 5_000);
  const settled = expect(first).rejects.toBeInstanceOf(ProjectMethodWorkerTimeoutError);
  await vi.advanceTimersByTimeAsync(5_000);
  await settled;
  expect(workers.terminated).toEqual([0]);
  expect(vi.getTimerCount()).toBe(0);

  const second = pool.prepare(0, source, undefined, new Map(), undefined, undefined, 5_000);
  const aborted = expect(second).rejects.toMatchObject({ name: 'AbortError' });
  expect(vi.getTimerCount()).toBe(1);
  pool.dispose();
  await aborted;
  expect(vi.getTimerCount()).toBe(0);
  expect(workers.created()).toBe(2);
});

it('stops the watchdog while the worker waits on the page, and restarts it when the page answers', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const workers = stubWorkers(() => 'ask-then-silent');
  const s = await methodJobTestSetup();
  const pool = new ProjectMethodBatchPool(1);
  pool.configure({ jobId: 'method-job', plan: s.submission.plan, markSet: null, useBrowserSubject: false, capabilitySummaries: [] }, 0);
  let answer!: () => void;
  const session = { setSummary: undefined, session: {
    executePhoto: () => new Promise<never>((_, reject) => { answer = () => reject(new Error('The page answered.')); }),
    reduceSet: async () => { throw new Error('unused'); }, close: () => undefined,
  } };
  const pending = pool.prepare(0, { kind: 'snapshot', id: 'photo-0', tileDocumentId: 'head-0' }, undefined,
    new Map([['slow', session as never]]), undefined, undefined, 5_000);
  const settled = expect(pending).rejects.toBeInstanceOf(ProjectMethodWorkerTimeoutError);
  try {
    // The page holds the worker's request for six deadlines: the worker is waiting, not hung.
    await vi.advanceTimersByTimeAsync(30_000);
    expect(workers.terminated).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    answer();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(workers.terminated).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await settled;
    expect(workers.terminated).toEqual([0]);
  } finally { pool.dispose(); }
  expect(vi.getTimerCount()).toBe(0);
});

it('sizes the pool for the typical photo and runs the one camera file alone', async () => {
  const s = await eightPhotos();
  const { claim, parsed } = await claimed(s);
  const LARGE = 3;
  const pixelsOf = (ordinal: number) => ordinal === LARGE ? 40_000_000 : 1_000_000;
  const scope = { ...parsed.scope, targets: parsed.scope.targets.map((target, ordinal) => ({ ...target,
    sourceJson: JSON.stringify({ ...projectMethodSource(target), width: pixelsOf(ordinal) / 1_000, height: 1_000 }) })) };
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  const budget = computeProjectBatchPoolLimits({ hardwareConcurrency: 8, deviceMemoryGiB: null, jsHeapLimitBytes: null,
    maxTargetPixels: 1_000_000, targetCount: 8 }).poolBudgetBytes;
  const active = new Set<number>();
  const deadlines = new Map<number, number | undefined>();
  let widest = 0;
  let beside = 0;
  let overBudget = 0;
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async (ordinal, ...rest) => {
    deadlines.set(ordinal, rest[5]);
    active.add(ordinal);
    widest = Math.max(widest, active.size);
    if (active.has(LARGE)) beside = Math.max(beside, active.size - 1);
    const bytes = [...active].reduce((sum, row) => sum + projectBatchWorkerPeakBytes(pixelsOf(row)), 0);
    if (active.size > 1 && bytes > budget) overBudget++;
    await new Promise(resolve => setTimeout(resolve, 5));
    active.delete(ordinal);
    return { kind: 'skip', reason: 'Needs a closer look' };
  });
  const order = commitOrder(s);

  expect(await apply(s, claim, { ...parsed, scope })).toEqual({ stopped: false, markCheckError: null });

  expect(widest).toBe(4);
  expect(beside).toBe(0);
  expect(overBudget).toBe(0);
  expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(deadlines.get(0)).toBe(projectMethodWorkerDeadlineMs(1_000_000));
  expect(deadlines.get(LARGE)).toBe(projectMethodWorkerDeadlineMs(40_000_000));
  expect(deadlines.get(LARGE)!).toBeGreaterThan(deadlines.get(0)!);
});

// 8 GiB keeps the browser's own numbers; the others are what one budget of an eighth of RAM (6 GiB at most) holds.
it.each([[null, 1], [8, 1], [16, 2], [32, 4], [64, 6]])('makes 12 MP photos side by side as a Mac with %s GiB allows', async (ramGiB, atOnce) => {
  const s = await eightPhotos();
  const { claim, parsed } = await claimed(s);
  const scope = { ...parsed.scope, targets: parsed.scope.targets.map(target => ({ ...target,
    sourceJson: JSON.stringify({ ...projectMethodSource(target), width: 4032, height: 3024 }) })) };
  vi.stubGlobal('navigator', { hardwareConcurrency: 18, deviceMemory: 32 });
  if (ramGiB !== null) {
    const limits: PlatformMemorySection['limits'] = async () => ({ ok: true, value: { deviceMemoryBytes: ramGiB * 1024 ** 3, heapLimitBytes: 4 * 1024 ** 3 } });
    installPlatformHost({ ...webPlatformHost, memory: { limits } });
    await primeDeviceMemoryFromHost();
  }
  let active = 0;
  let widest = 0;
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async () => {
    widest = Math.max(widest, ++active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    return { kind: 'skip', reason: 'Needs a closer look' };
  });
  const order = commitOrder(s);
  expect(await apply(s, claim, { ...parsed, scope })).toEqual({ stopped: false, markCheckError: null });
  expect(widest).toBe(atOnce);
  expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});

it('makes a photo again with nothing beside it when the shared budget ran short or its worker failed', async () => {
  const active = new Set<number>();
  const made: string[] = [];
  const committed: string[] = [];
  let room = true;
  let widest = 0;
  await runOrderedProjectMethodWindow<string>({
    from: 0, end: 9, workers: 9, byteLimit: Infinity, estimateBytes: () => 1, estimateRunningBytes: () => 1,
    shared: { byteLimit: 8, hasRoom: () => room },
    async prepare(ordinal) {
      active.add(ordinal);
      widest = Math.max(widest, active.size);
      const alone = active.size === 1;
      await new Promise(resolve => setTimeout(resolve, ordinal === 3 ? 12 : 1 + ordinal % 3));
      const shared = !alone || active.size > 1;
      active.delete(ordinal);
      made.push(`${ordinal}:${shared ? 'beside' : 'alone'}`);
      // Photo 1 loses its worker; photo 2 settles for a worse answer because an allocation it can do without failed.
      if (ordinal === 1 && shared) throw new RangeError('Array buffer allocation failed');
      // The shortage is seen as photo 2 ends and is over before photo 3, made beside it, does.
      room = !(ordinal === 2 && shared);
      return [2, 3].includes(ordinal) && shared ? 'worse' : `photo ${ordinal}`;
    },
    isolate: () => 'lost',
    commit(_ordinal, value) { committed.push(value); return true; },
  });
  expect(widest).toBe(4);
  expect(made).toContain('1:alone');
  expect(made).toContain('2:alone');
  expect(made).toContain('3:alone');
  expect(committed).toEqual(Array.from({ length: 9 }, (_, ordinal) => `photo ${ordinal}`));
});

it('starts the attempt made alone only after the photo beside it has ended', async () => {
  const log: string[] = [];
  let endSecond = () => {};
  const second = new Promise<void>(resolve => { endSecond = resolve; });
  let firstAttempts = 0;
  const run = runOrderedProjectMethodWindow<string>({
    from: 0, end: 2, workers: 2, byteLimit: Infinity, estimateBytes: () => 1, estimateRunningBytes: () => 1,
    shared: { byteLimit: 8, hasRoom: () => true },
    async prepare(ordinal) {
      log.push(`start ${ordinal}`);
      if (ordinal === 0 && ++firstAttempts === 1) throw new RangeError('Array buffer allocation failed');
      if (ordinal === 1) await second;
      log.push(`end ${ordinal}`);
      return `photo ${ordinal}`;
    },
    isolate: () => 'lost',
    commit(_ordinal, value) { log.push(value); return true; },
  });
  // Every step but photo 1's own end is a microtask, so one timer turn is enough for a repeat that does not wait.
  await new Promise(resolve => setTimeout(resolve));
  endSecond();
  await run;
  expect(log).toEqual(['start 0', 'start 1', 'end 1', 'start 0', 'end 0', 'photo 0', 'photo 1']);
});

it('goes on one photo at a time while the window has no room for two', async () => {
  let active = 0;
  let widest = 0;
  const committed: number[] = [];
  await runOrderedProjectMethodWindow<number>({
    from: 0, end: 5, workers: 5, byteLimit: Infinity, estimateBytes: () => 1, estimateRunningBytes: () => 1,
    shared: { byteLimit: 100, hasRoom: () => false },
    async prepare(ordinal) {
      widest = Math.max(widest, ++active);
      await Promise.resolve();
      active--;
      return ordinal;
    },
    commit(ordinal) { committed.push(ordinal); return true; },
  });
  expect(widest).toBe(1);
  expect(committed).toEqual([0, 1, 2, 3, 4]);
});

/** Eight photos of 300 ms, four at once; one made at any time while `short` holds comes back worse, as an absorbed failure does. */
async function runThroughShortages(short: (ms: number) => boolean) {
  vi.useFakeTimers();
  const began = Date.now();
  const isShort = () => short(Date.now() - began);
  const committed: string[] = [];
  const makeRoom = vi.fn();
  const run = runOrderedProjectMethodWindow<string>({
    from: 0, end: 8, workers: 4, byteLimit: Infinity, estimateBytes: () => 1, estimateRunningBytes: () => 1,
    shared: { byteLimit: 8, hasRoom: () => !isShort() }, makeRoom,
    async prepare(ordinal) {
      let worse = isShort();
      for (let step = 0; step < 30; step++) { await new Promise(resolve => setTimeout(resolve, 10)); worse ||= isShort(); }
      return worse ? 'worse' : `photo ${ordinal}`;
    },
    commit(_ordinal, value) { committed.push(value); return true; },
  });
  await vi.runAllTimersAsync();
  await run;
  return { committed, makeRoom, tookMs: Date.now() - began };
}
const EIGHT = Array.from({ length: 8 }, (_, ordinal) => `photo ${ordinal}`);

it.each([
  ['one that outlasts several attempts', (ms: number) => ms >= 150 && ms < 2_000],
  ['several, some of them during an attempt made alone', (ms: number) => ms >= 150 && ms < 5_000 && ms % 700 < 350],
  // No photo ends while it lasts, so only the clock can see it.
  ['one that is over before any photo ends', (ms: number) => ms >= 50 && ms < 220],
])('keeps every result through a shortage: %s', async (_name, short) => {
  const { committed, makeRoom } = await runThroughShortages(short);
  expect(committed).toEqual(EIGHT);
  expect(makeRoom.mock.calls.length > 0).toBe(short(299) || short(500));
  expect(vi.getTimerCount()).toBe(0);
});

it('ends a run whose shortage never ends, after one bounded wait', async () => {
  const { committed, makeRoom, tookMs } = await runThroughShortages(ms => ms >= 150);
  expect(committed).toHaveLength(8);
  expect(makeRoom).toHaveBeenCalled();
  expect(tookMs).toBeLessThan(40_000);
});

it('finishes when a photo that never reached a worker is made again while the one beside it waits for its turn', async () => {
  const s = await eightPhotos();
  const { claim, parsed } = await claimed(s);
  const missing = parsed.scope.targets[1]!.documentRefId;
  const project = { ...s.project, documents: s.project.documents.filter(({ id }) => id !== missing) };
  vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
  // Only the first look, at the end of the missing photo, finds the window short.
  let looks = 0;
  stubbed.budget = { byteLimit: 6 * 1024 ** 3, hasRoom: bytes => bytes > PROJECT_WORK_SLACK_BYTES || ++looks > 1 };
  const workers = stubWorkers(ordinal => ordinal === 2 ? 'ask-then-silent' : { kind: 'skip', reason: 'held' });
  let asked = 0;
  const session = { setSummary: undefined, session: { async executePhoto() {
    asked++;
    // The worker answers once the page has.
    setTimeout(() => { for (const worker of workers.live) worker.emit({ kind: 'result', id: worker.id, result: { kind: 'skip', reason: 'held' } }); });
    return {};
  }, reduceSet: async () => ({}), close: () => undefined } };
  const order = commitOrder(s);
  await applyProjectMethodItems({
    parsed, job: claim.job, fence: claim.fence, database: s.database, readProject: async () => project,
    browserWorker: { ensureReadPermission: async () => false }, capabilitySessions: new Map([['slow', session as never]]), effectiveMarkSet: null,
    photoSetDigest: '0'.repeat(64), markCheckError: null, guard: { assertActive: () => undefined },
  });
  expect(asked).toBe(2);
  expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});

it('ends the idle workers of a run once it has no room for a photo beside another', async () => {
  const s = await eightPhotos();
  const { claim, parsed } = await claimed(s);
  vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
  let room = true;
  // Only the asks for a photo's own bytes are refused: the looks find room, so no photo is made again.
  stubbed.budget = { byteLimit: 6 * 1024 ** 3, hasRoom: bytes => bytes <= PROJECT_WORK_SLACK_BYTES || room };
  let before = 0;
  let live = 0;
  const workers = stubWorkers(ordinal => {
    if (ordinal === 1) { room = false; before = workers.created(); }
    // Read during the run: its end terminates every worker.
    if (ordinal === 7) live = workers.created() - workers.terminated.length;
    return { kind: 'skip', reason: 'held' };
  });
  expect(await apply(s, claim, parsed)).toEqual({ stopped: false, markCheckError: null });
  expect(before).toBeGreaterThan(1);
  expect(live).toBe(1);
});

it('gives idle workers back when memory is short and keeps the one the next photo gets', async () => {
  const workers = stubWorkers(ordinal => ({ kind: 'skip', reason: `photo ${ordinal}` }));
  const s = await methodJobTestSetup();
  const pool = new ProjectMethodBatchPool(3);
  pool.configure({ jobId: 'method-job', plan: s.submission.plan, markSet: null, useBrowserSubject: false, capabilitySummaries: [] }, 0);
  const prepare = (ordinal: number) => pool.prepare(ordinal, { kind: 'snapshot', id: `photo-${ordinal}`, tileDocumentId: `head-${ordinal}` }, undefined, new Map());
  try {
    await Promise.all([0, 1, 2].map(prepare));
    pool.dropIdleWorkers();
    expect(workers.terminated).toEqual([1, 2]);
    await prepare(3);
    expect(workers.attempts.get(3)).toEqual([0]);
    await Promise.all([4, 5, 6].map(prepare));
    expect(workers.created()).toBe(5);
  } finally { pool.dispose(); }
});

it('gives the Mac app a budget from 16 GB of RAM up, and Review the same workers with it as without', () => {
  const GIB = 1024 ** 3;
  expect([null, 8, 15.9, 16, 32, 64].map(ram => macWorkRoomBytes(ram === null ? null : ram * GIB)))
    .toEqual([null, null, null, 2 * GIB, 4 * GIB, 6 * GIB]);
  const input = { hardwareConcurrency: 18, deviceMemoryGiB: 32, jsHeapLimitBytes: null, maxTargetPixels: 12_000_000, targetCount: 12 };
  const shared = computeProjectBatchPoolLimits({ ...input, shared: { byteLimit: 6 * GIB, hasRoom: () => true } });
  expect(shared.applyWorkers).toBeGreaterThan(1);
  expect(shared.keepWorkers).toBe(computeProjectBatchPoolLimits(input).keepWorkers);
});

it('asks the allocator for room and gives all of it back', async () => {
  const GIB = 1024 ** 3;
  installPlatformHost({ ...webPlatformHost, memory: { limits: async () => ({ ok: true, value: { deviceMemoryBytes: 32 * GIB, heapLimitBytes: 4 * GIB } }) } });
  await primeDeviceMemoryFromHost();
  const { hasRoom } = hostProjectWorkBudget()!;
  let held = 0;
  vi.stubGlobal('ArrayBuffer', class {
    constructor(readonly size: number) {
      if (held + size > GIB) throw new RangeError('Array buffer allocation failed');
      held += size;
    }

    transfer() { held -= this.size; }
  });
  expect(hasRoom(GIB)).toBe(true);
  expect(held).toBe(0);
  expect(hasRoom(GIB + 1)).toBe(false);
  expect(held).toBe(0);
});

it('takes the upper median as the typical photo and leaves a uniform set sized exactly as before', () => {
  expect(typicalProjectBatchPixels([])).toBe(0);
  expect(typicalProjectBatchPixels([40_000_000, 1_000_000, 1_000_000])).toBe(1_000_000);
  expect(typicalProjectBatchPixels([1_000_000, 12_000_000])).toBe(12_000_000);
  expect(typicalProjectBatchPixels(Array(300).fill(2_680_000))).toBe(2_680_000);
  expect(projectBatchWorkerPeakBytes(1_000_000)).toBe(64 * 1024 ** 2 + 64_000_000);
  expect(projectMethodWorkerDeadlineMs(1_000_000)).toBe(140_000);
  expect(projectMethodWorkerDeadlineMs(40_000_000)).toBe(920_000);
});

it('ends the window on an abort without a second attempt, and throws as before without isolation', async () => {
  const abort = new AbortController();
  const tried: number[] = [];
  const isolate = vi.fn(() => 0);
  const stoppedRun = runOrderedProjectMethodWindow<number>({
    from: 0, end: 3, workers: 1, byteLimit: 100, estimateBytes: () => 1,
    async prepare(ordinal) { tried.push(ordinal); abort.abort(); throw abort.signal.reason; },
    commit: () => true, isolate, signal: abort.signal,
  });
  await expect(stoppedRun).rejects.toMatchObject({ name: 'AbortError' });
  expect(tried).toEqual([0]);
  expect(isolate).not.toHaveBeenCalled();

  const failure = new Error('The photo could not be prepared.');
  const plain: number[] = [];
  await expect(runOrderedProjectMethodWindow<number>({
    from: 0, end: 3, workers: 1, byteLimit: 100, estimateBytes: () => 1,
    async prepare(ordinal) { plain.push(ordinal); throw failure; },
    commit: () => true,
  })).rejects.toBe(failure);
  expect(plain.filter(ordinal => ordinal === 0)).toEqual([0]);
});

it('moves the retry to another worker at once when the task cannot be posted', async () => {
  const workers = stubWorkers(ordinal => ({ kind: 'skip', reason: `photo ${ordinal}` }));
  const Stub = (globalThis as unknown as { Worker: { prototype: { postMessage(message: ProjectMethodWorkerRequest): void } } }).Worker;
  const post = Stub.prototype.postMessage;
  let refusals = 1;
  Stub.prototype.postMessage = function (message) {
    if (message.kind === 'task' && refusals-- > 0) throw new DOMException('The task could not be cloned.', 'DataCloneError');
    post.call(this, message);
  };
  const s = await methodJobTestSetup();
  const pool = new ProjectMethodBatchPool(1);
  pool.configure({ jobId: 'method-job', plan: s.submission.plan, markSet: null, useBrowserSubject: false, capabilitySummaries: [] }, 0);
  const committed: [number, ProjectMethodWorkerOutcome][] = [];
  try {
    // The allowance is far longer than the test's own timeout: only an immediate move to a new worker finishes.
    await runOrderedProjectMethodWindow<ProjectMethodWorkerOutcome>({
      from: 0, end: 1, workers: 1, byteLimit: 1_000, estimateBytes: () => 1,
      prepare: ordinal => pool.prepare(ordinal, { kind: 'snapshot', id: 'photo-0', tileDocumentId: 'head-0' },
        undefined, new Map(), undefined, undefined, 600_000),
      isolate: () => ({ kind: 'skip', reason: 'isolated' }),
      commit(ordinal, outcome) { committed.push([ordinal, outcome]); return true; },
    });
    expect(committed).toEqual([[0, { kind: 'skip', reason: 'photo 0' }]]);
    expect(workers.terminated).toEqual([0]);
    expect(workers.created()).toBe(2);
  } finally { pool.dispose(); }
}, 5_000);
