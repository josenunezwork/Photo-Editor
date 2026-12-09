import { afterEach, expect, it, vi } from 'vitest';
import { applyProjectMethodItems } from './projectMethodApplyParallel';
import { ProjectMethodBatchPool } from './projectMethodBatchPool';
import { readProjectMethodPlan } from './projectMethodPlan';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodInFlight, subscribeProjectMethodInFlight } from './projectMethodTypes';

const projectMethodInFlightOrdinals = (jobId: string) => projectMethodInFlight(jobId)?.ordinals;

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function claimedRun() {
  const s = await methodJobTestSetup(() => 1_000);
  const claim = await s.database.claim('method-job', 'tab', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected a claim.');
  const stop = new AbortController();
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
  const run = async () => applyProjectMethodItems({
    parsed: await readProjectMethodPlan(claim.job.plan), job: claim.job, fence: claim.fence, database: s.database,
    readProject: async () => s.project, browserWorker: { ensureReadPermission: async () => false },
    capabilitySessions: new Map(), effectiveMarkSet: null, photoSetDigest: '0'.repeat(64), markCheckError: null,
    guard: { assertActive: () => undefined }, workerSignal: stop.signal,
  });
  return { s, run, stop };
}

/** Holds each photo's worker open until the test lets it finish. */
function gatedWorkers() {
  const started: number[] = [];
  const gates = new Map<number, () => void>();
  let onStart: (() => void) | null = null;
  vi.spyOn(ProjectMethodBatchPool.prototype, 'prepare').mockImplementation(async ordinal => {
    started.push(ordinal);
    onStart?.();
    await new Promise<void>(resolve => gates.set(ordinal, resolve));
    return { kind: 'skip', reason: 'Needs a closer look' };
  });
  const startedCount = (count: number) => new Promise<void>(resolve => {
    const check = () => { if (started.length >= count) { onStart = null; resolve(); } };
    onStart = check; check();
  });
  const finish = (ordinal: number) => gates.get(ordinal)!();
  return { started, startedCount, finish };
}

it('publishes every photo being made at once, drops each as it settles and clears when the run ends', async () => {
  const { run } = await claimedRun();
  const workers = gatedWorkers();
  const seen: (readonly number[] | undefined)[] = [];
  const unsubscribe = subscribeProjectMethodInFlight(() => seen.push(projectMethodInFlightOrdinals('method-job')));
  try {
    const running = run();
    await workers.startedCount(3);
    expect(projectMethodInFlight('method-job')).toEqual({ nextOrdinal: 0, ordinals: [0, 1, 2] });
    // Photo 1 finishes first but commits only after photo 0, so it is still being made as far as the ledger goes.
    workers.finish(1);
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(projectMethodInFlightOrdinals('method-job')).toEqual([0, 1, 2]);
    workers.finish(0);
    await vi.waitFor(() => expect(projectMethodInFlight('method-job')).toEqual({ nextOrdinal: 2, ordinals: [2] }));
    workers.finish(2);
    await expect(running).resolves.toMatchObject({ stopped: false });
    expect(projectMethodInFlightOrdinals('method-job')).toBeUndefined();
    expect(seen.at(-1)).toBeUndefined();
  } finally { unsubscribe(); }
});

it.each(['pause', 'cancel'] as const)('clears the photos being made on %s mid-run, and a resumed run starts from none', async action => {
  const { s, run, stop } = await claimedRun();
  const workers = gatedWorkers();
  const running = run();
  await workers.startedCount(3);
  expect(projectMethodInFlightOrdinals('method-job')).toEqual([0, 1, 2]);
  expect(await s.database.requestControl('method-job', action, 'person')).toMatchObject({ status: 'updated' });
  stop.abort();
  await expect(running).resolves.toMatchObject({ stopped: true });
  expect(projectMethodInFlightOrdinals('method-job')).toBeUndefined();
  for (const ordinal of workers.started) workers.finish(ordinal);
  expect(projectMethodInFlightOrdinals('method-job')).toBeUndefined();
});

it('clears the photos being made when the run fails', async () => {
  const { s, run } = await claimedRun();
  const workers = gatedWorkers();
  vi.spyOn(s.database, 'skipNextMethodItem').mockRejectedValue(new Error('disk gone'));
  const running = run();
  await workers.startedCount(3);
  workers.finish(0);
  await expect(running).rejects.toThrow('disk gone');
  expect(projectMethodInFlightOrdinals('method-job')).toBeUndefined();
});
