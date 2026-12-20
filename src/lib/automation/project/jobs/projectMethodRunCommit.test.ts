import { afterEach, expect, it, vi } from 'vitest';
import { StorageFullError, STORAGE_FULL_OPERATION } from '@/lib/platform/storageFullCopy';
import { AUTOMATION_METHOD_CANDIDATES_STORE } from './database';
import type { ProjectMethodWorkerOutcome } from './projectMethodBatchProtocol';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { encodeStoredCandidate } from './projectMethodCandidateCodec';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { projectMethodTargetHead, readProjectMethodPlan } from './projectMethodPlan';
import { prepareProjectMethodItem } from './projectMethodPrepareItem';
import { createProjectMethodRunCommitter } from './projectMethodRunCommit';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { projectMethodSource } from './projectMethodTypes';

vi.mock('./projectMethodCandidateCodec', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodCandidateCodec')>();
  return { ...actual, encodeStoredCandidate: vi.fn(actual.encodeStoredCandidate) };
});
const encode = vi.mocked(encodeStoredCandidate);

afterEach(() => { vi.restoreAllMocks(); encode.mockClear(); });

type Setup = Awaited<ReturnType<typeof methodJobTestSetup>>;
const LIMIT = 4 * 1024 ** 3;
const DIGEST = '0'.repeat(64);

/** Stands in for other runs of the project that already hold prepared results. */
function holdElsewhere(s: Setup, bytes: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(AUTOMATION_METHOD_CANDIDATES_STORE, 'readwrite');
      tx.objectStore(AUTOMATION_METHOD_CANDIDATES_STORE).put({ id: 'method-candidate-storage-total-v1', bytes });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

/** A claimed three-photo run and its committer, with the notes and the guard recorded. */
async function committed() {
  const s = await methodJobTestSetup(() => 1_000);
  const claim = await s.database.claim('method-job', 'tab', 100_000);
  if (claim.status !== 'claimed') throw new Error('Missing method job');
  const parsed = await readProjectMethodPlan(claim.job.plan);
  const notes = { held: vi.fn(), released: vi.fn(), settle: async () => undefined };
  const checkpoints = vi.fn(async () => undefined);
  const committer = createProjectMethodRunCommitter({ parsed, job: claim.job, fence: claim.fence, database: s.database,
    photoSetDigest: DIGEST, markCheckError: null, guard: { assertActive: () => undefined, checkpoint: checkpoints },
    contextNotes: notes });
  const candidate = async (ordinal: number): Promise<ProjectMethodWorkerOutcome> => {
    const target = parsed.scope.targets[ordinal]!;
    const result = await prepareProjectMethodItem({ source: s.sources[ordinal]!, expected: projectMethodSource(target),
      definition: s.version.definition, parameters: s.proof.parameters, markSet: null, assertActive: () => undefined });
    if (result.kind !== 'passed') throw new Error('Expected a candidate.');
    const record = await createMethodCandidateRecord('method-job', ordinal, result.result, undefined, projectMethodTargetHead(target));
    return { kind: 'candidate', record, context: { scene: 'packshot' } as never };
  };
  const current = async () => s.project;
  const items = async () => (await s.database.listItems('method-job')).items;
  const job = async () => (await s.database.load('method-job')).job!;
  return { s, committer, notes, checkpoints, candidate, current, items, job };
}

it('stages a candidate, renews the lease first and records the scene after the write', async () => {
  const { committer, notes, checkpoints, candidate, current, items } = await committed();
  const outcome = await candidate(0);
  expect(await committer.commit(0, outcome, current)).toBe(true);
  expect(checkpoints).toHaveBeenCalledOnce();
  expect((await items())[0]).toMatchObject({ status: 'succeeded' });
  expect(notes.released).toHaveBeenCalledWith(0, { scene: 'packshot' });
  expect(notes.held).not.toHaveBeenCalled();
  expect(committer).toMatchObject({ stopped: false, hold: null, markCheckError: null });
});

it('stores the row the worker compressed without compressing the draft again', async () => {
  const { committer, candidate, current, items } = await committed();
  const outcome = await candidate(0);
  if (outcome.kind !== 'candidate') throw new Error('Expected a candidate.');
  const stored = structuredClone(await encodeStoredCandidate(outcome.record));
  encode.mockClear();
  expect(await committer.commit(0, { ...outcome, stored }, current)).toBe(true);
  expect(encode).not.toHaveBeenCalled();
  expect((await items())[0]).toMatchObject({ status: 'succeeded' });
});

it('skips a held photo with its reason and failure receipt, and records its note after the write', async () => {
  const { committer, notes, current, items } = await committed();
  const held = { kind: 'skip', reason: COPY.failedChecks, failureJson: '{"failures":["x"]}', context: { held: true } as never } as const;
  expect(await committer.commit(0, held, current)).toBe(true);
  expect((await items())[0]).toMatchObject({ status: 'skipped', skipReason: COPY.failedChecks });
  expect(notes.held).toHaveBeenCalledWith(0, { held: true });
  expect(notes.released).not.toHaveBeenCalled();
});

it('skips a photo replaced while it was made, whatever its outcome', async () => {
  const { s, committer, notes, candidate, items } = await committed();
  const replaced = { ...s.project, documents: s.project.documents.map((ref, index) => index === 0 ? { ...ref, revisionAtAdd: 2 } : ref) };
  const stage = vi.spyOn(s.database, 'stageNextMethodItem');
  expect(await committer.commit(0, await candidate(0), async () => replaced)).toBe(true);
  expect(stage).not.toHaveBeenCalled();
  expect((await items())[0]).toMatchObject({ status: 'skipped', skipReason: COPY.staleSource });
  expect(notes.held).toHaveBeenCalledWith(0, undefined);
});

it('fails the mark check on a mark error, then skips every later photo as failing it', async () => {
  const { committer, current, items } = await committed();
  expect(await committer.commit(0, { kind: 'mark-error', error: 'no mark found' }, current)).toBe(true);
  expect(committer.markCheckError).toBe('no mark found');
  const progress = vi.fn();
  expect(await committer.skipAfterMarkError(1, progress)).toBe(true);
  expect(progress).toHaveBeenCalledTimes(2);
  const stored = await items();
  expect(stored.map(item => item.status)).toEqual(['skipped', 'skipped', 'skipped']);
  expect(stored.map(item => item.skipReason)).toEqual(Array(3).fill(COPY.markCheckFailed));
  expect(stored.map(item => JSON.parse(item.methodFailureJson ?? 'null'))).toEqual(Array(3).fill({ failures: ['mark-check-failed'] }));
});

it('honours a waiting pause when its write is refused, and stops at that photo', async () => {
  const { s, committer, notes, current, items, job } = await committed();
  expect(await s.database.requestControl('method-job', 'pause', 'person')).toMatchObject({ status: 'updated' });
  expect(await committer.commit(0, { kind: 'skip', reason: COPY.unavailableSource }, current)).toBe(false);
  expect(committer.stopped).toBe(true);
  expect(committer.hold).toBeNull();
  expect((await job()).status).toBe('paused');
  expect((await items())[0]).toMatchObject({ status: 'pending' });
  expect(notes.held).not.toHaveBeenCalled();
});

it('pauses with a storage hold when other runs fill the prepared-results limit and leaves the photo pending', async () => {
  const { s, committer, notes, candidate, current, items, job } = await committed();
  await holdElsewhere(s, LIMIT - 1);
  expect(await committer.commit(0, await candidate(0), current)).toBe(false);
  expect(committer.stopped).toBe(true);
  expect(committer.hold).toEqual({ kind: 'storage-full', ordinal: 0, reason: COPY.storageLimit(LIMIT - 1), heldByOtherJobs: LIMIT - 1,
    neededBytes: expect.any(Number) });
  // Another run's results caused this refusal: it pauses and never latches the skip-the-rest path.
  expect(committer.storageExhaustedReason).toBeNull();
  expect((await job()).status).toBe('paused');
  expect((await items())[0]).toMatchObject({ status: 'pending' });
  const { events } = await s.database.listEvents('method-job');
  expect(events.map(event => event.payload)).toContainEqual({ type: 'warning', message: COPY.storageLimit(LIMIT - 1) });
  expect(notes.released).not.toHaveBeenCalled();
});

it('skips a photo the limit refuses when no other run holds results, so Resume would never fit it', async () => {
  const { s, committer, candidate, current, items } = await committed();
  vi.spyOn(s.database, 'stageNextMethodItem').mockResolvedValue({ status: 'storage-full', neededBytes: 10, heldByOtherJobs: 0 });
  expect(await committer.commit(0, await candidate(0), current)).toBe(true);
  expect(committer.hold).toBeNull();
  expect(committer.storageExhaustedReason).toBe(COPY.storageLimit(0));
  expect((await items())[0]).toMatchObject({ status: 'skipped', skipReason: COPY.storageLimit(0) });
});

it('latches storage exhaustion on an own-limit refusal and skips every remaining photo without preparing it', async () => {
  const { s, committer, candidate, current, items } = await committed();
  vi.spyOn(s.database, 'stageNextMethodItem').mockResolvedValue({ status: 'storage-full', neededBytes: 10, heldByOtherJobs: 0 });
  expect(await committer.commit(0, await candidate(0), current)).toBe(true);
  expect(committer.storageExhaustedReason).toBe(COPY.storageLimit(0));
  const progress = vi.fn();
  expect(await committer.skipAfterStorageExhausted(1, progress)).toBe(true);
  expect(progress).toHaveBeenCalledTimes(2);
  const stored = await items();
  expect(stored.map(item => item.status)).toEqual(['skipped', 'skipped', 'skipped']);
  expect(stored.map(item => item.skipReason)).toEqual(Array(3).fill(COPY.storageLimit(0)));
  expect(stored.every(item => item.methodFailureJson === undefined)).toBe(true);
});

it('latches storage exhaustion when own bytes plus needed exceed the limit even with a small other-run share, but not for a single oversized photo', async () => {
  // Single oversized photo (neededBytes >= LIMIT) while this run already holds bytes and another run holds space: skip only that photo.
  const oversized = await committed();
  expect(await oversized.committer.commit(0, await oversized.candidate(0), oversized.current)).toBe(true);
  vi.spyOn(oversized.s.database, 'stageNextMethodItem').mockResolvedValue({ status: 'storage-full', neededBytes: LIMIT, heldByOtherJobs: 1024 ** 3 });
  expect(await oversized.committer.commit(1, await oversized.candidate(1), oversized.current)).toBe(true);
  expect(oversized.committer.storageExhaustedReason).toBeNull();

  // Normal-sized photo refused because own results already fill nearly the entire limit while another run holds 1 KiB.
  const ownFull = await committed();
  expect(await ownFull.committer.commit(0, await ownFull.candidate(0), ownFull.current)).toBe(true);
  const originalLoad = ownFull.s.database.load.bind(ownFull.s.database);
  vi.spyOn(ownFull.s.database, 'load').mockImplementation(async id => {
    const loaded = await originalLoad(id);
    return loaded.job ? { ...loaded, job: { ...loaded.job, batchSummary: { ...loaded.job.batchSummary!, candidateStorageBytes: LIMIT - 2_000 } } } : loaded;
  });
  vi.spyOn(ownFull.s.database, 'stageNextMethodItem').mockResolvedValue({ status: 'storage-full', neededBytes: 5_000, heldByOtherJobs: 1_000 });
  expect(await ownFull.committer.commit(1, await ownFull.candidate(1), ownFull.current)).toBe(true);
  expect(ownFull.committer.storageExhaustedReason).toBe(COPY.storageLimit(1_000));
});

it('honours a waiting pause during skipAfterStorageExhausted and leaves remaining photos pending', async () => {
  const { s, committer, candidate, current, items, job } = await committed();
  vi.spyOn(s.database, 'stageNextMethodItem').mockResolvedValue({ status: 'storage-full', neededBytes: 10, heldByOtherJobs: 0 });
  expect(await committer.commit(0, await candidate(0), current)).toBe(true);
  expect(await s.database.requestControl('method-job', 'pause', 'person')).toMatchObject({ status: 'updated' });
  expect(await committer.skipAfterStorageExhausted(1)).toBe(false);
  expect(committer.stopped).toBe(true);
  expect((await job()).status).toBe('paused');
  expect((await items()).map(item => item.status)).toEqual(['skipped', 'pending', 'pending']);
});

it('skips a photo whose stage was refused as storage refused', async () => {
  const { s, committer, candidate, current, items } = await committed();
  vi.spyOn(s.database, 'stageNextMethodItem').mockResolvedValue({ status: 'invalid-transition' });
  expect(await committer.commit(0, await candidate(0), current)).toBe(true);
  expect((await items())[0]).toMatchObject({ status: 'skipped', skipReason: COPY.storageRefused });
});

it('pauses when the device is full, and fails with the storage error when the pause cannot be written', async () => {
  const full = new StorageFullError(STORAGE_FULL_OPERATION.draft, 4_096);
  const paused = await committed();
  vi.spyOn(paused.s.database, 'stageNextMethodItem').mockRejectedValue(full);
  expect(await paused.committer.commit(0, await paused.candidate(0), paused.current)).toBe(false);
  expect(paused.committer.hold).toEqual({ kind: 'storage-full', ordinal: 0, reason: full.message, heldByOtherJobs: null, neededBytes: 4_096 });
  expect((await paused.job()).status).toBe('paused');

  const failed = await committed();
  vi.spyOn(failed.s.database, 'stageNextMethodItem').mockRejectedValue(full);
  vi.spyOn(failed.s.database, 'requestControl').mockRejectedValue(new Error('The device is full.'));
  await expect(failed.committer.commit(0, await failed.candidate(0), failed.current)).rejects.toBe(full);
  expect(failed.committer.hold).toBeNull();
});

it('marks the photo uncertain when its stage fails for any other reason, and fails the run', async () => {
  const { s, committer, candidate, current, items } = await committed();
  const broken = new Error('disk gone');
  vi.spyOn(s.database, 'stageNextMethodItem').mockRejectedValue(broken);
  const uncertain = vi.spyOn(s.database, 'markItemUncertain');
  await expect(committer.commit(0, await candidate(0), current)).rejects.toBe(broken);
  expect(uncertain).toHaveBeenCalledWith('method-job', expect.anything(), 0, COPY.uncertainStorage, true);
  expect((await items())[0]!.status).not.toBe('succeeded');
});

it('labels a failed photo by its cause and fails the run on the third failed photo in a row', async () => {
  const { committer, current, items } = await committed();
  const cause = new Error('worker cannot start');
  const first = committer.photoFailed(0, cause, false);
  expect(first).toEqual({ kind: 'skip', reason: COPY.failedChecks, failureJson: JSON.stringify({ failures: ['internal-method-error'] }) });
  expect(committer.photoFailed(1, cause, true)).toMatchObject({ failureJson: JSON.stringify({ failures: ['execution-time-limit'] }) });
  const third = committer.photoFailed(2, cause, false);
  expect(await committer.commit(0, first, current)).toBe(true);
  expect(await committer.commit(1, committer.photoFailed(1, cause, true), current)).toBe(true);
  await expect(committer.commit(2, third, current)).rejects.toBe(cause);
  expect((await items()).map(item => item.status)).toEqual(['skipped', 'skipped', 'pending']);
});

