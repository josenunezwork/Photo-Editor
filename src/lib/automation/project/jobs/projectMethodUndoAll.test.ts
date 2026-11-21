import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { projectPhotoLockKey } from '@/lib/library/projectPhotoOpenLock';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from '@/lib/platform/resourceScope';
import { AUTOMATION_JOBS_STORE } from './database';
import { readProjectMethodCoverage } from './projectMethodCoverage';
import { keepProjectMethodResults, reconcileProjectMethodUndo, type ProjectMethodKeepPorts } from './projectMethodKeep';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { undoProjectMethodResults } from './projectMethodUndoAll';

afterEach(() => { vi.restoreAllMocks(); });

const ALL = [0, 1, 2, 3, 4, 5, 6];

/** Seven photos, every result kept through the real per-photo Keep. */
async function keptRun() {
  const s = await methodJobTestSetup(undefined, false, (await sampleTestSources(7)).slice(3));
  await s.coordinator.runNext();
  const originals = structuredClone(s.project.documents);
  const ports = { database: s.database, ...s.publication };
  expect(await keepProjectMethodResults('method-job', ALL, ports)).toEqual(ALL.map(() => 'kept'));
  const kept = structuredClone(s.project.documents);
  const journals = async () => new Map((await s.database.listItems('method-job')).items.map(item => [item.ordinal, item.methodKeep]));
  // The fixture's restore only answers yes or no; these tests also make it refuse with a reason.
  const undo = s.publication.undo as unknown as Mock<ProjectMethodKeepPorts['undo']>;
  return { ...s, ports, undo, originals, kept, keptJournals: await journals(), journals };
}

const itemLockName = (ordinal: number) => `${scopedResourceName(PROCESS_RESOURCE_NAMES.methodKeepItem)}:${JSON.stringify(['method-job', ordinal])}`;

it('puts back every kept photo in order through the per-photo Undo, and coverage follows', async () => {
  const s = await keptRun();
  const coverage = async () => (await readProjectMethodCoverage(s.project, [s.version.methodId], s.database)).get(s.version.methodId);
  expect(await coverage()).toMatchObject({ kept: ALL.length, total: ALL.length });
  const seen: [number, string, number, number][] = [];
  const prefetch = vi.spyOn(s.database, 'loadItemsWithJob');
  const readOne = vi.spyOn(s.database, 'loadItemWithJob');
  const settle = vi.spyOn(s.database, 'settleMethodKeepJournals');
  const progress: number[] = [];
  const report = await undoProjectMethodResults('method-job', ALL, s.ports, {
    onProgress: done => { progress.push(done); },
    onResult: async (result, done, total) => {
      expect((await s.journals()).get(result.ordinal)?.state).toBe('undone');
      seen.push([result.ordinal, result.outcome, done, total]);
    },
  });
  expect(report).toEqual({ results: ALL.map(ordinal => ({ ordinal, outcome: 'undone' })), notTried: [] });
  expect(prefetch.mock.calls).toEqual([['method-job', ALL]]);
  expect(readOne).not.toHaveBeenCalled();
  expect(progress).toEqual(ALL.map(ordinal => ordinal + 1));
  expect(settle).toHaveBeenCalledExactlyOnceWith('method-job', ALL.map(ordinal => ({
    ordinal, expected: { ...s.keptJournals.get(ordinal), state: 'undo-intent' },
    journal: { ...s.keptJournals.get(ordinal), state: 'undone' },
  })));
  expect(seen).toEqual(ALL.map((ordinal, i) => [ordinal, 'undone', i + 1, ALL.length]));
  expect(s.publication.undo.mock.calls.map(([request]) => request.documentRefId)).toEqual(s.originals.map(ref => ref.id));
  expect(s.project.documents).toEqual(s.originals);
  for (const journal of (await s.journals()).values()) expect(journal?.state).toBe('undone');
  expect(await coverage())
    .toEqual({ kept: 0, prepared: 0, total: ALL.length, newPhotoIds: [] });
});

it('refuses an Undo All intent when the prefetched project target no longer matches the live job', async () => {
  const s = await keptRun();
  const read = s.database.loadItemsWithJob.bind(s.database);
  vi.spyOn(s.database, 'loadItemsWithJob').mockImplementationOnce(async (...args) => {
    const result = await read(...args);
    const job = result.job!;
    const scope = job.plan.projectMethod!;
    const alteredTarget = { ...scope.targets[0]!, versionCount: scope.targets[0]!.versionCount + 1 };
    await new Promise<void>((resolve, reject) => {
      const open = s.indexedDb.open(s.databaseName);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(AUTOMATION_JOBS_STORE, 'readwrite');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
        tx.objectStore(AUTOMATION_JOBS_STORE).put({ ...job, plan: {
          ...job.plan, projectMethod: { ...scope, targets: [alteredTarget, ...scope.targets.slice(1)] },
        } });
      };
    });
    return result;
  });
  expect((await undoProjectMethodResults('method-job', [0, 1], s.ports)).results)
    .toEqual([{ ordinal: 0, outcome: 'uncertain' }, { ordinal: 1, outcome: 'undone' }]);
  expect(s.project.documents[0]).toEqual(s.kept[0]);
  expect((await s.journals()).get(0)).toEqual(s.keptJournals.get(0));
});

it('leaves each refused photo kept with its own reason and writes nothing for it, while the rest are put back', async () => {
  const s = await keptRun();
  const refs = s.project.documents;
  // Photo 1: edited in the editor after Keep (the History check refuses before any journal write).
  // Photo 4: the restore could not be saved (the intent is withdrawn and the photo stays kept).
  const undo = s.undo.getMockImplementation()!;
  s.undo.mockImplementation(async (request, start) => {
    if (request.documentRefId === refs[1]!.id) return 'edited';
    if (request.documentRefId === refs[4]!.id) return await start() ? 'storage-refused' : false;
    return undo(request, start);
  });
  // Photo 2: open in another tab.
  const foreign = { name: `${scopedResourceName(PROCESS_RESOURCE_NAMES.projectPhotoOpen)}:${projectPhotoLockKey(s.project.id, refs[2]!.id)}`,
    mode: 'shared' as const, clientId: 'another-browser-tab' };
  const query = navigator.locks.query.bind(navigator.locks);
  vi.spyOn(navigator.locks, 'query').mockImplementation(async () => {
    const snapshot = await query();
    return { ...snapshot, held: [...(snapshot.held ?? []), foreign] };
  });
  // Photo 3: another tab is keeping, undoing or recovering this exact result.
  let releasePeer!: () => void;
  let peerHolds!: () => void;
  const held = new Promise<void>(resolve => { peerHolds = resolve; });
  const peer = navigator.locks.request(itemLockName(3), () => { peerHolds(); return new Promise<void>(resolve => { releasePeer = resolve; }); });
  await held;
  // Photo 5: a later version replaced the kept result in the project.
  refs[5]!.source = { kind: 'snapshot', tileDocumentId: 'later-edit', fidelity: 'editable' };
  const laterRef = structuredClone(refs[5]);
  const writes = vi.spyOn(s.database, 'writeMethodKeepJournal');
  try {
    const report = await undoProjectMethodResults('method-job', ALL, s.ports);
    expect(report.results.map(result => result.outcome)).toEqual(['undone', 'edited', 'open-in-other-tab', 'editor-busy', 'storage-refused', 'unavailable', 'undone']);
    expect(report.notTried).toEqual([]);
  } finally { releasePeer(); await peer; }
  const journals = await s.journals();
  expect(refs[0]).toEqual(s.originals[0]);
  expect(refs[6]).toEqual(s.originals[6]);
  for (const ordinal of [1, 2, 3, 4]) {
    expect(refs[ordinal]).toEqual(s.kept[ordinal]);
    expect(journals.get(ordinal)).toEqual(s.keptJournals.get(ordinal));
  }
  expect(refs[5]).toEqual(laterRef);
  expect(journals.get(5)).toEqual(s.keptJournals.get(5));
  const written = new Set(writes.mock.calls.map(([, ordinal]) => ordinal));
  for (const ordinal of [1, 2, 3, 5]) expect(written.has(ordinal)).toBe(false);
  // The photo whose restore failed only crossed into its intent and back.
  expect(writes.mock.calls.filter(([, ordinal]) => ordinal === 4).map(([, , from, to]) => [from?.state, to.state])).toEqual([['kept', 'undo-intent'], ['undo-intent', 'kept']]);
  // Refused photos can be retried once the reason is gone.
  vi.mocked(navigator.locks.query).mockRestore();
  s.undo.mockImplementation(undo);
  expect((await undoProjectMethodResults('method-job', [1, 2, 3, 4], s.ports)).results.map(result => result.outcome)).toEqual(['undone', 'undone', 'undone', 'undone']);
  expect(refs.slice(1, 5)).toEqual(s.originals.slice(1, 5));
});

it('Stop halts before the next photo and leaves the untried ones kept and unread for writing', async () => {
  const s = await keptRun();
  let stop = false;
  const writes = vi.spyOn(s.database, 'writeMethodKeepJournal');
  const report = await undoProjectMethodResults('method-job', ALL, s.ports, {
    shouldStop: () => stop,
    onProgress: done => { if (done === 3) stop = true; },
  });
  expect(report.results.map(result => result.ordinal)).toEqual([0, 1, 2]);
  expect(report.notTried).toEqual([3, 4, 5, 6]);
  expect(s.publication.undo).toHaveBeenCalledTimes(3);
  expect(writes.mock.calls.map(([, ordinal, , journal]) => [ordinal, journal.state]))
    .toEqual([[0, 'undo-intent'], [1, 'undo-intent'], [2, 'undo-intent']]);
  expect(s.project.documents.slice(0, 3)).toEqual(s.originals.slice(0, 3));
  expect(s.project.documents.slice(3)).toEqual(s.kept.slice(3));
  const journals = await s.journals();
  for (const ordinal of [3, 4, 5, 6]) expect(journals.get(ordinal)).toEqual(s.keptJournals.get(ordinal));
});

it('a failure on one photo does not stop the rest and leaves that photo’s journal recoverable', async () => {
  const s = await keptRun();
  const failing = s.project.documents[2]!.id;
  const undo = s.undo.getMockImplementation()!;
  s.undo.mockImplementation(async (request, start) => {
    if (request.documentRefId !== failing) return undo(request, start);
    await start();
    throw new Error('The device stopped mid-restore');
  });
  const progress = vi.fn(() => { throw new Error('The review could not repaint'); });
  const report = await undoProjectMethodResults('method-job', ALL, s.ports, { onResult: progress });
  expect(report.results.map(result => result.outcome)).toEqual(['undone', 'undone', 'uncertain', 'undone', 'undone', 'undone', 'undone']);
  expect(progress).toHaveBeenCalledTimes(ALL.length);
  expect(s.project.documents[2]).toEqual(s.kept[2]);
  // The intent still names the exact kept result, so reopening the review settles it from the stored head.
  const item = (await s.database.listItems('method-job')).items.find(row => row.ordinal === 2)!;
  expect(item.methodKeep).toEqual({ ...s.keptJournals.get(2), state: 'undo-intent' });
  expect(await reconcileProjectMethodUndo('method-job', item, s.ports, 'review')).toBe('kept');
  expect((await s.journals()).get(2)).toEqual(s.keptJournals.get(2));
});

it('recovers a finished Undo batch when the settlement write is lost', async () => {
  const s = await keptRun();
  vi.spyOn(s.database, 'settleMethodKeepJournals').mockRejectedValueOnce(new Error('Lost the connection before journal settlement'));
  const report = await undoProjectMethodResults('method-job', [0, 1], s.ports, { onProgress: () => undefined });
  expect(report.results.map(result => result.outcome)).toEqual(['uncertain', 'uncertain']);
  expect(s.project.documents.slice(0, 2)).toEqual(s.originals.slice(0, 2));
  for (const item of (await s.database.listItems('method-job')).items.slice(0, 2)) {
    expect(item.methodKeep?.state).toBe('undo-intent');
    expect(await reconcileProjectMethodUndo('method-job', item, s.ports)).toBe('undone');
  }
});

it('leaves a mismatched journal intact while settling the other rows', async () => {
  const s = await keptRun();
  const settle = s.database.settleMethodKeepJournals.bind(s.database);
  vi.spyOn(s.database, 'settleMethodKeepJournals').mockImplementationOnce((jobId, [first, second]) =>
    settle(jobId, [{ ...first!, expected: first!.journal }, second!]));
  const report = await undoProjectMethodResults('method-job', [0, 1], s.ports, { onProgress: () => undefined });
  expect(report.results.map(result => result.outcome)).toEqual(['uncertain', 'undone']);
  const journals = await s.journals();
  expect(journals.get(0)?.state).toBe('undo-intent');
  expect(journals.get(1)?.state).toBe('undone');
});

it('refuses a malformed request without touching any photo', async () => {
  const s = await keptRun();
  expect(await undoProjectMethodResults('method-job', [0, 0], s.ports)).toEqual({ results: [], notTried: [0, 0] });
  expect(await undoProjectMethodResults('method-job', [-1], s.ports)).toEqual({ results: [], notTried: [-1] });
  expect(s.publication.undo).not.toHaveBeenCalled();
  expect(s.project.documents).toEqual(s.kept);
});
