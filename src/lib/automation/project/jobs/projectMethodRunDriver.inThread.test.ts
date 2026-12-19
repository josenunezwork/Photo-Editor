import { afterEach, expect, it, vi } from 'vitest';
import { runProjectMethodJob, type ProjectMethodExecutionPorts } from './projectMethodExecutor';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { projectMethodWorkerRetryNote } from './projectMethodBatchPool';
import { encodeStoredCandidate } from './projectMethodCandidateCodec';
import { projectMethodInFlight, subscribeProjectMethodInFlight } from './projectMethodTypes';
import { realWorkerJobSetup, type ProjectMethodSnapshotPixels } from './projectMethodBatchWorker.testFixture';

const shared = vi.hoisted(() => ({ throws: new Map<string, number>(), markError: new Set<string>(), runs: new Map<string, number>() }));
// The real Method, except for the photos a case names: a throw (a number of times), or a mark error in the receipt.
vi.mock('@/lib/automation/generalImage/methodLocalRunner', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/methodLocalRunner')>();
  return { ...actual, runLocalMethod: vi.fn(async (...args: Parameters<typeof actual.runLocalMethod>) => {
    const { identity } = args[1];
    shared.runs.set(identity, (shared.runs.get(identity) ?? 0) + 1);
    const throws = shared.throws.get(identity) ?? 0;
    if (throws > 0) { shared.throws.set(identity, throws - 1); throw new Error('The method broke on this photo.'); }
    const result = await actual.runLocalMethod(...args);
    return shared.markError.has(identity)
      ? { status: 'needs-check' as const, receipt: { ...result.receipt, failures: ['stale-mark-evidence'] } } : result;
  }) };
});

// The real codec, recording how each candidate is compressed.
vi.mock('./projectMethodCandidateCodec', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodCandidateCodec')>();
  return { ...actual, encodeStoredCandidate: vi.fn(actual.encodeStoredCandidate) };
});

afterEach(() => { vi.restoreAllMocks(); shared.throws.clear(); shared.markError.clear(); shared.runs.clear(); });

/** A run with no `Worker` global, so the executor makes every photo on this thread. */
async function inThreadRun(setup: Awaited<ReturnType<typeof realWorkerJobSetup>>, ports: Partial<ProjectMethodExecutionPorts> = {}) {
  expect(typeof Worker).toBe('undefined');
  const claimed = await setup.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  let progress = 0;
  const run = runProjectMethodJob(claimed.job, claimed.fence, setup.database, { readSource: setup.publication.readSource, ...ports },
    async () => setup.project, { assertActive() {} }, { signal: new AbortController().signal, onProgress: () => { progress++; } });
  return { run, progress: () => progress };
}

const items = async (s: Awaited<ReturnType<typeof realWorkerJobSetup>>) => (await s.database.listItems('method-job')).items;

it('stores every photo through the run committer, one at a time, and reports progress and the photo being made', async () => {
  const s = await realWorkerJobSetup(new Map() as ProjectMethodSnapshotPixels);
  const claims = vi.spyOn(s.database, 'beginItem');
  const stages = vi.spyOn(s.database, 'stageNextMethodItem');
  // The photos being made, each time the tiles hear of a change: never more than one at a time.
  const inFlight: number[][] = [];
  const unsubscribe = subscribeProjectMethodInFlight(() => {
    const now = projectMethodInFlight('method-job');
    if (now) inFlight.push([...now.ordinals]);
  });
  // Photo N+1 is read only after photo N was stored.
  const storedAtRead: number[] = [];
  const read = s.publication.readSource.getMockImplementation()!;
  s.publication.readSource.mockImplementation(async (project, id) => {
    storedAtRead.push(stages.mock.calls.length);
    return read(project, id);
  });
  const { run, progress } = await inThreadRun(s);
  await run;
  unsubscribe();
  expect(claims).not.toHaveBeenCalled();
  expect(stages.mock.calls.map(call => call[2].ordinal)).toEqual([0, 1, 2, 3, 4]);
  // Each photo is compressed on this thread with waits between slices, never in one long task.
  expect(vi.mocked(encodeStoredCandidate).mock.calls.map(call => call[1])).toEqual(Array(5).fill({ yieldBetweenSlices: true }));
  expect(storedAtRead).toEqual([0, 1, 2, 3, 4]);
  expect(inFlight.every(ordinals => ordinals.length <= 1)).toBe(true);
  expect(inFlight.flat()).toEqual(expect.arrayContaining([0, 1, 2, 3, 4]));
  expect(progress()).toBe(5);
  expect((await items(s)).map(item => item.status)).toEqual(Array(5).fill('succeeded'));
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'succeeded', batchSummary: { activeOrdinal: null } });
}, 60_000);

it('records a mark error a photo raises, withdraws the photos stored before it, and makes no later photo', async () => {
  const s = await realWorkerJobSetup(new Map() as ProjectMethodSnapshotPixels);
  shared.markError.add(s.sources[2]!.identity);
  const failed = vi.spyOn(s.database, 'failProjectMethodMarkLearning');
  const { run } = await inThreadRun(s);
  await run;
  expect(failed.mock.calls.map(call => call[6])).toEqual([2]);
  const rows = await items(s);
  expect(rows.map(item => item.status)).toEqual(Array(5).fill('skipped'));
  expect(rows.every(item => item.skipReason === COPY.markCheckFailed && !item.methodResult)).toBe(true);
  expect(shared.runs.get(s.sources[3]!.identity)).toBeUndefined();
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'succeeded', methodMarkLearning: { status: 'failed' } });
}, 60_000);

it('tries a photo that throws once more, saves the retry note, and holds it with the failure receipt when it throws again', async () => {
  const s = await realWorkerJobSetup(new Map() as ProjectMethodSnapshotPixels);
  shared.throws.set(s.sources[1]!.identity, 1);
  shared.throws.set(s.sources[3]!.identity, 2);
  const { run } = await inThreadRun(s);
  await run;
  expect(shared.runs.get(s.sources[1]!.identity)).toBe(2);
  expect(shared.runs.get(s.sources[3]!.identity)).toBe(2);
  const rows = await items(s);
  expect(rows.map(item => item.status)).toEqual(['succeeded', 'succeeded', 'succeeded', 'skipped', 'succeeded']);
  expect(rows[3]).toMatchObject({ needsCheck: true, skipReason: COPY.failedChecks, methodFailureJson: '{"failures":["internal-method-error"]}' });
  const notes = (await s.database.listEvents('method-job')).events.map(event => event.payload);
  expect(notes).toEqual(expect.arrayContaining([{ type: 'info', message: projectMethodWorkerRetryNote(1) },
    { type: 'info', message: projectMethodWorkerRetryNote(3) }]));
}, 60_000);

it('marks the photo uncertain and fails the run when its stage write rejects for a reason other than a full device', async () => {
  const s = await realWorkerJobSetup(new Map() as ProjectMethodSnapshotPixels);
  const stage = s.database.stageNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) => {
    if (args[2].ordinal === 1) throw new Error('The write outcome is unknown.');
    return stage(...args);
  });
  const { run } = await inThreadRun(s);
  await expect(run).rejects.toThrow('The write outcome is unknown.');
  const rows = await items(s);
  expect(rows.map(item => item.status)).toEqual(['succeeded', 'uncertain', 'pending', 'pending', 'pending']);
  expect(rows[1]).toMatchObject({ skipReason: COPY.uncertainStorage });
}, 60_000);

it('stores review drafts when the plan asks for them', async () => {
  const s = await realWorkerJobSetup(new Map() as ProjectMethodSnapshotPixels, { total: 1, reviewDrafts: true, targetEdge: 660, sourceScale: 14 });
  const { run } = await inThreadRun(s);
  await run;
  const stored = await s.database.readMethodCandidate('method-job', 0);
  expect(stored?.candidate.deferredRaster).toBeDefined();
}, 60_000);

it('skips as storage refused a photo whose stage write is refused with no control waiting, and goes on', async () => {
  const s = await realWorkerJobSetup(new Map() as ProjectMethodSnapshotPixels);
  const stage = s.database.stageNextMethodItem.bind(s.database);
  vi.spyOn(s.database, 'stageNextMethodItem').mockImplementation(async (...args) =>
    args[2].ordinal === 1 ? { status: 'invalid-transition' } : stage(...args));
  const { run } = await inThreadRun(s);
  await run;
  const rows = await items(s);
  expect(rows.map(item => item.status)).toEqual(['succeeded', 'skipped', 'succeeded', 'succeeded', 'succeeded']);
  expect(rows[1]).toMatchObject({ needsCheck: true, skipReason: COPY.storageRefused });
}, 60_000);
