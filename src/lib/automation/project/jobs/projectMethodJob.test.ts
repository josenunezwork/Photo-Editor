import { expect, it, describe, vi } from 'vitest';
import { methodJobTestSetup as setup } from './projectMethodTestFixtures';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';
import { automationJobOutcomeLabel } from './jobOutcomeCopy';
import { runLocalMethod } from '@/lib/automation/generalImage/methodLocalRunner';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { decodeStoredCandidate, encodeStoredCandidate } from './projectMethodCandidateCodec';
import { AutomationJobCoordinator } from './coordinator';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { IDBObjectStore } from 'fake-indexeddb';
import { AUTOMATION_JOB_ITEMS_STORE } from './database';
describe('saved local method Jobs', () => {
  it('measures the preparation and Keep milestones at their durable boundaries', async () => {
    const s = await setup();
    const started = performance.now();
    await s.coordinator.runNext();
    await keepProjectMethodResults('method-job', [0, 1], { database: s.database, ...s.publication });
    const entries = performance.getEntriesByType('mark')
      .filter(entry => entry.startTime >= started && entry.name.startsWith('project-method:'));
    expect(entries.map(entry => entry.name)).toEqual([
      'project-method:prepare.start',
      'project-method:prepare.first-progress',
      'project-method:prepare.first-ready',
      'project-method:prepare.complete',
      'project-method:keep.start',
      'project-method:keep.first-committed',
      'project-method:keep.complete',
    ]);
    const measured = (phase: string) => performance.getEntriesByName(`project-method:${phase}`, 'measure')
      .filter(entry => entry.startTime >= started);
    expect(measured('prepare.source-read')).toHaveLength(3);
    expect(measured('prepare.stage')).toHaveLength(3);
    expect(measured('keep.source-revalidation')).toHaveLength(2);
    expect(measured('keep.journal-commit')).toHaveLength(2);
  });

  it('yields a fresh Apply Look before claiming and recovers an expired owner lease on the same runner path', async () => {
    let now = 1_000;
    const s = await setup(() => now);
    const peer = new AutomationJobCoordinator({ database: s.database, ownerId: 'peer', getProject: async () => s.project,
      getRuntime: () => null, projectMethod: { readSource: s.publication.readSource }, now: () => now,
      canClaim: job => now >= job.createdAt + 250 });
    const claim = vi.spyOn(s.database, 'claim');
    expect(await peer.runNext()).toMatchObject({ status: 'ineligible' });
    expect(claim).not.toHaveBeenCalled();

    // The visible owner takes the lease and then disappears without a heartbeat.
    expect(await s.database.claim('method-job', 'visible-owner', 12_000)).toMatchObject({ status: 'claimed' });
    now += 250;
    expect(await peer.runNext()).toMatchObject({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('running');
    now += 12_000;
    expect(await peer.runNext()).toMatchObject({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');

    await s.database.submit({ ...s.submission, id: 'unowned', dedupeKey: 'unowned' });
    expect(await peer.runNext()).toMatchObject({ status: 'ineligible' });
    now += 250;
    expect(await peer.runNext()).toMatchObject({ status: 'ran', jobId: 'unowned' });
  });

  it('stages frozen candidates without heads, versions, History or provider authority, then keeps only named results once', async () => {
    const s = await setup(); const before = structuredClone(s.project);
    Object.assign(s.version.definition, { name: 'Edited catalog name' });
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    expect(s.project).toEqual(before); expect(s.commands()).toBe(0);
    expect((await s.database.load('method-job')).job?.outcome).toEqual({ kind: 'succeeded', completedAt: expect.any(Number) });
    const items = await s.database.listItems('method-job');
    expect(items.items.map(item => item.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
    expect(items.items[0]!.methodResult).toBeDefined();
    expect(await keepProjectMethodResults('method-job', [0, 2], { database: s.database, ...s.publication })).toEqual(['kept', 'kept']);
    expect(s.commands()).toBe(2); expect(s.project.documents.map(ref => ref.versions?.length)).toEqual([1, 0, 1]);
    expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['already-kept']);
    expect(s.commands()).toBe(2);
    expect(await undoProjectMethodResult('method-job', 0, { database: s.database, ...s.publication })).toBe('undone');
    expect(s.project.documents[0]).toEqual(before.documents[0]);
  });
  it('stops multi-photo Keep cleanly between photos when shouldStop becomes true', async () => {
    const s = await setup();
    await s.coordinator.runNext();
    let stop = false;
    const seen: number[] = [];
    const outcomes = await keepProjectMethodResults(
      'method-job',
      [0, 1, 2],
      { database: s.database, ...s.publication },
      async (ordinal) => {
        seen.push(ordinal);
        stop = true;
      },
      'ready-only',
      () => stop,
    );
    expect(outcomes).toEqual(['kept']);
    expect(seen).toEqual([0]);
    expect(s.commands()).toBe(1);
    expect(s.project.documents.map(ref => ref.versions?.length)).toEqual([1, 0, 0]);
    // Untried photos remain Ready and keepable in a follow-up call.
    expect(await keepProjectMethodResults('method-job', [1, 2], { database: s.database, ...s.publication }, undefined, 'ready-only')).toEqual(['kept', 'kept']);
    expect(s.project.documents.map(ref => ref.versions?.length)).toEqual([1, 1, 1]);
  });
  it('settles only completed bulk Keeps together and acknowledges them after the batch commits', async () => {
    const s = await setup();
    await s.coordinator.runNext();
    const settle = vi.spyOn(s.database, 'settleMethodKeepJournals');
    const writes = vi.spyOn(s.database, 'writeMethodKeepJournal');
    let stop = false;
    const seen: number[] = [];
    const ports = { database: s.database, ...s.publication };
    const results = await keepProjectMethodResults('method-job', [0, 1, 2], ports, async ordinal => {
      expect((await s.database.loadItemWithJob('method-job', ordinal)).item?.methodKeep?.state).toBe('kept');
      seen.push(ordinal);
    }, 'ready-only', () => stop, done => { if (done === 2) stop = true; });

    expect(results).toEqual(['kept', 'kept']);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle.mock.calls[0]?.[1].map(write => write.ordinal)).toEqual([0, 1]);
    expect(writes.mock.calls.map(([, ordinal, , journal]) => [ordinal, journal.state])).toEqual([[0, 'intent'], [1, 'intent']]);
    expect(seen).toEqual([0, 1]);
    expect((await s.database.loadItemWithJob('method-job', 2)).item?.methodKeep).toBeUndefined();
    expect(s.project.documents.map(ref => ref.versions?.length)).toEqual([1, 1, 0]);
  });

  it('reads only the requested journal rows and verifies the same frozen plan once per Keep', async () => {
    const s = await setup();
    await s.coordinator.runNext();
    const list = vi.spyOn(s.database, 'listItems');
    const read = vi.spyOn(s.database, 'loadItemWithJob');
    const started = performance.now();
    const kept = await keepProjectMethodResults('method-job', [0, 2], { database: s.database, ...s.publication }, async ordinal => {
      if (ordinal === 0) s.sources[2]!.rgba[0] ^= 255;
    }, 'ready-only');
    expect(kept).toEqual(['kept', 'stale-source']);
    expect(list).not.toHaveBeenCalled();
    expect(read.mock.calls).toEqual([['method-job', 0], ['method-job', 2]]);
    expect(performance.getEntriesByName('project-method:keep.plan', 'measure').filter(entry => entry.startTime >= started)).toHaveLength(1);
    expect(s.commands()).toBe(1);
  });
  it('refuses stale sources before Keep and immediately before publication', async () => {
    const s = await setup(); await s.coordinator.runNext();
    s.sources[0]!.rgba[0] = 12;
    expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['stale-source']);
    expect(s.publication.publish).not.toHaveBeenCalled();
    s.publication.publish.mockImplementationOnce(async (request, start) => {
      expect(await start()).toBe(true);
      s.project.documents[1]!.revisionAtAdd = 2;
      if (!request.assertCurrent(s.project)) throw new Error('stale');
      throw new Error('publication fence was bypassed');
    });
    expect(await keepProjectMethodResults('method-job', [1], { database: s.database, ...s.publication })).toEqual(['uncertain']);
    expect(s.commands()).toBe(0);
  });
  it('hands each photo to the on-device subject evidence port and keeps the classical result when that port fails', async () => {
    const s = await setup();
    const subjectEvidence = vi.fn(async (_definition: unknown, source: (typeof s.sources)[number]) => {
      if (source.identity === s.sources[0]!.identity) throw new Error('model download failed');
      if (source.identity === s.sources[1]!.identity) return { width: source.width, height: source.height, pixelDigest: await sha256Bytes(source.rgba), refusalReason: 'model-refused' };
      return undefined;
    });
    const coordinator = new AutomationJobCoordinator({ database: s.database, ownerId: 'tab', getRuntime: () => null, getProject: async () => s.project,
      projectMethod: { readSource: s.publication.readSource, subjectEvidence } });
    await coordinator.runNext();
    expect(subjectEvidence).toHaveBeenCalledTimes(3);
    expect(subjectEvidence.mock.calls[0]![0]).toEqual(s.version.definition);
    const items = (await s.database.listItems('method-job')).items;
    expect(items.map(item => item.status)).toEqual(['succeeded', 'skipped', 'succeeded']);
    expect(JSON.stringify(items[1])).toContain('model-refused');
  });
  it('continues after a failed target and reports needs-check durably', async () => {
    const s = await setup(); s.sources[0]!.rgba.fill(255);
    await s.coordinator.runNext();
    const loaded = (await s.database.load('method-job')).job!;
    expect(loaded.status).toBe('succeeded');
    expect(loaded.batchSummary).toMatchObject({ processed: 2, skipped: 1, needsCheck: 1, exported: 0 });
    expect((await s.database.listItems('method-job')).items[0]).toMatchObject({ status: 'skipped', needsCheck: true });
    expect(automationJobOutcomeLabel(loaded)).toBe('Done: 2 results prepared, 1 needs a check');
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'idle' });
  });
  it('pauses with a sized quota warning when the draft receipt cannot commit after writing candidate bytes', async () => {
    const s = await setup();
    const before = structuredClone(s.project);
    const put = IDBObjectStore.prototype.put;
    const quota = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      const row = args[0] as { ordinal?: number; methodResult?: unknown };
      if (this.name === AUTOMATION_JOB_ITEMS_STORE && row.ordinal === 0 && row.methodResult) {
        throw new DOMException('Injected quota refusal.', 'QuotaExceededError');
      }
      return put.apply(this, args);
    });
    try { await s.coordinator.runNext(); } finally { quota.mockRestore(); }
    // The device had no room: the photo is not skipped. It and the rest wait, and the run says why.
    const items = (await s.database.listItems('method-job')).items;
    expect(items.map(row => row.status)).toEqual(['pending', 'pending', 'pending']);
    const item = items[0];
    expect(item?.methodResult).toBeUndefined();
    expect((await s.database.listEvents('method-job')).events.map(event => event.payload)).toContainEqual(
      { type: 'warning', message: expect.stringMatching(/this draft was not saved\. Your photo is unchanged\..*in Projects.*about [\d.]+ [KMG]?B needed/u) });
    expect((await s.database.load('method-job')).job).toMatchObject({ status: 'paused',
      batchSummary: { nextOrdinal: 0, skipped: 0, resumeSafety: 'safe' },
      methodHold: { kind: 'storage-full', ordinal: 0, heldByOtherJobs: null, neededBytes: expect.any(Number) } });
    expect(await s.database.readMethodCandidate('method-job', 0)).toBeNull();
    expect(s.project).toEqual(before);
    expect(s.commands()).toBe(0);
  });
  it('never repeats an uncertain Keep, even after a new coordinator resumes', async () => {
    const s = await setup(); await s.coordinator.runNext();
    s.publication.publish.mockImplementationOnce(async (_request, start) => {
      expect(await start()).toBe(true);
      throw new Error('write outcome unknown');
    });
    expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['uncertain']);
    expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['uncertain']);
    expect(s.publication.publish).toHaveBeenCalledTimes(1);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'idle' });
  });
  it('refuses a missing or corrupt staged payload and never replaces it during Keep', async () => {
    const s = await setup(); await s.coordinator.runNext();
    const read = vi.spyOn(s.database, 'readMethodCandidate').mockResolvedValueOnce(null);
    expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['storage-refused']);
    expect(s.publication.publish).not.toHaveBeenCalled(); read.mockRestore();
  });
});

it('persists hard-check failures before continuing to the next target', async () => {
  const s = await setup();
  s.publication.readSource.mockImplementationOnce(async () => ({ ...s.sources[0]!, evidence: { width: s.sources[0]!.width, height: s.sources[0]!.height,
    pixelDigest: JSON.parse(s.submission.plan.projectMethod!.targets[0]!.sourceJson).pixelDigest, refusalReason: 'unresolved-glass' } }));
  await s.coordinator.runNext();
  const first = (await s.database.listItems('method-job')).items[0]!;
  expect(first).toMatchObject({ status: 'skipped', needsCheck: true });
  expect(JSON.parse(first.methodFailureJson!)).toMatchObject({ failures: ['unresolved-glass'] });
  expect((await s.database.listItems('method-job')).items[1]!.status).toBe('succeeded');
});

it('stages one point result only against the exact ambiguous row and keeps it through the normal publication path', async () => {
  const s = await setup();
  const source = s.sources[0]!;
  const { pixelDigest } = JSON.parse(s.submission.plan.projectMethod!.targets[0]!.sourceJson) as { pixelDigest: string };
  s.publication.readSource.mockResolvedValueOnce({ ...source, evidence: { width: source.width, height: source.height, pixelDigest, refusalReason: 'more-than-one-product' } });
  await s.coordinator.runNext();
  const before = structuredClone(s.project);
  const result = await runLocalMethod(s.version.definition, source, s.proof.parameters);
  if (result.status !== 'checks-passed' || !result.receipt.subject) throw new Error('Expected a fixture candidate');
  const autoCandidate = await createMethodCandidateRecord('method-job', 0, result);
  const clickCandidate = await createMethodCandidateRecord('method-job', 0, { ...result, receipt: {
    ...result.receipt, subject: { ...result.receipt.subject, route: 'product-click' },
  } });
  const failure = (await s.database.listItems('method-job')).items[0]!.methodFailureJson!;
  expect(await s.database.stageReviewedMethodCandidate('method-job', failure, autoCandidate)).toMatchObject({ status: 'invalid-transition' });
  expect(await s.database.stageReviewedMethodCandidate('method-job', failure + ' ', clickCandidate)).toMatchObject({ status: 'invalid-transition' });
  expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['unavailable']);
  expect(s.commands()).toBe(0);
  const settled = await Promise.all([s.database.stageReviewedMethodCandidate('method-job', failure, clickCandidate),
    s.database.stageReviewedMethodCandidate('method-job', failure, clickCandidate)]);
  expect(settled.map(value => value.status).sort()).toEqual(['invalid-transition', 'updated']);
  expect((await s.database.load('method-job')).job?.batchSummary).toMatchObject({ completed: 3, processed: 3, skipped: 0, needsCheck: 0, nextOrdinal: 3 });
  expect(s.project).toEqual(before);
  expect(s.commands()).toBe(0);
  expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['kept']);
  expect(s.commands()).toBe(1);
  expect(await undoProjectMethodResult('method-job', 0, { database: s.database, ...s.publication })).toBe('undone');
  expect(s.project.documents[0]).toEqual(before.documents[0]);
});
it('parks an uncertain target after a lost lease and refuses resume and external export', async () => {
  let now = 1000; const s = await setup(() => now);
  const claimed = await s.database.claim('method-job', 'worker', 100);
  if (claimed.status !== 'claimed') throw new Error('No claim');
  await s.database.updateStep('method-job', claimed.fence, 'run-batch', { status: 'running' });
  await s.database.beginItem('method-job', claimed.fence, 0);
  expect(await s.database.recordItemExport('method-job', claimed.fence, 0, null)).toMatchObject({ status: 'invalid-transition' });
  now = 1200; await s.database.recoverStaleRunning();
  expect((await s.database.listItems('method-job')).items[0]!.status).toBe('uncertain');
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'invalid-transition' });
  expect(await s.coordinator.runNext()).toMatchObject({ status: 'idle' });
  expect(s.publication.readSource).not.toHaveBeenCalled();
});

it('refuses an expired preparation fence before claiming a pending photo', async () => {
  let now = 1_000;
  const s = await setup(() => now);
  const claim = await s.database.claim('method-job', 'worker', 100);
  if (claim.status !== 'claimed') throw new Error('Expected a job claim');
  now = claim.job.lease!.expiresAt + 1;
  expect(await s.database.beginItem('method-job', claim.fence, 0)).toEqual({ status: 'fenced' });
  expect((await s.database.loadItemWithJob('method-job', 0)).item?.status).toBe('pending');
});

it('fences a late worker even when a new lease owns the same pending ordinal', async () => {
  let now = 1_000;
  const s = await setup(() => now);
  const older = await s.database.claim('method-job', 'first-tab', 100);
  if (older.status !== 'claimed') throw new Error('Expected the first claim');
  const result = await runLocalMethod(s.version.definition, s.sources[0]!, s.proof.parameters);
  if (result.status !== 'checks-passed') throw new Error('Expected a ready candidate');
  const candidate = await createMethodCandidateRecord('method-job', 0, result);
  now = older.job.lease!.expiresAt + 1;
  await s.database.recoverStaleRunning();
  await s.database.requestControl('method-job', 'resume', 'person');
  const current = await s.database.claim('method-job', 'second-tab', 100);
  if (current.status !== 'claimed') throw new Error('Expected a replacement claim');

  expect(await s.database.stageNextMethodItem('method-job', older.fence, candidate, older.job.plan)).toEqual({ status: 'fenced' });
  expect(await s.database.skipNextMethodItem('method-job', older.fence, 0, 'Needs a check.')).toEqual({ status: 'fenced' });
  expect((await s.database.loadItemWithJob('method-job', 0)).item?.status).toBe('pending');
  expect(await s.database.stageNextMethodItem('method-job', current.fence, candidate, current.job.plan)).toMatchObject({ status: 'updated' });
  expect((await s.database.load('method-job')).job?.batchSummary).toMatchObject({
    completed: 1, nextOrdinal: 1, activeOrdinal: null, resumeSafety: 'safe',
  });
  expect(await s.database.readMethodCandidate('method-job', 0)).toEqual(candidate);
  expect(s.commands()).toBe(0);
});

it('settles only the head of the queue and leaves pending rows untouched after Pause', async () => {
  const s = await setup();
  const claim = await s.database.claim('method-job', 'worker', 10_000);
  if (claim.status !== 'claimed') throw new Error('Expected a job claim');

  expect(await s.database.skipNextMethodItem('method-job', claim.fence, 1, 'Needs a check.')).toEqual({ status: 'invalid-transition' });
  expect(await s.database.skipNextMethodItem('method-job', claim.fence, 0, 'Needs a check.')).toMatchObject({ status: 'updated' });
  expect((await s.database.listItemsSince('method-job', 0, 1)).items.map(item => item.status)).toEqual(['skipped']);
  await s.database.requestControl('method-job', 'pause', 'person');
  expect(await s.database.skipNextMethodItem('method-job', claim.fence, 1, 'Needs a check.')).toEqual({ status: 'invalid-transition' });
  expect((await s.database.listItems('method-job')).items.map(item => item.status)).toEqual(['skipped', 'pending', 'pending']);
  expect((await s.database.load('method-job')).job?.batchSummary?.candidateStorageBytes).toBe(0);
});

it('resumes only proven pending photos after a safe pause', async () => {
  const s = await setup();
  const read = s.publication.readSource.getMockImplementation()!;
  // Paused while photo 1 is being made: its result is refused at its write, so it stays pending with photo 2.
  s.publication.readSource.mockImplementationOnce(read).mockImplementationOnce(async (project, id) => {
    await s.database.requestControl('method-job', 'pause', 'person'); return read(project, id);
  });
  await s.coordinator.runNext();
  expect((await s.database.load('method-job')).job?.status).toBe('paused');
  expect((await s.database.listItems('method-job')).items.map(row => row.status)).toEqual(['succeeded', 'pending', 'pending']);
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
  await s.coordinator.runNext();
  expect(s.publication.readSource).toHaveBeenCalledTimes(4);
  expect(s.publication.readSource.mock.calls.slice(2).map(call => call[1])).toEqual([s.sources[1]!.identity, s.sources[2]!.identity]);
  expect((await s.database.load('method-job')).job?.status).toBe('succeeded');
});
it('blocks duplicate concurrent Keep and refuses Undo over a later head', async () => {
  const s = await setup(); await s.coordinator.runNext();
  const results = await Promise.all([keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication }),
    keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })]);
  expect(results.flat().filter(r => r === 'kept')).toHaveLength(1); expect(s.commands()).toBe(1);
  s.project.documents[0]!.source = { kind: 'snapshot', tileDocumentId: 'later-edit' };
  expect(await undoProjectMethodResult('method-job', 0, { database: s.database, ...s.publication })).toBe('unavailable');
  expect(s.publication.undo).not.toHaveBeenCalled();
});
it('retains detached candidates and Keep receipts during ordinary Jobs garbage collection', async () => {
  let now = 1000; const s = await setup(() => now); await s.coordinator.runNext();
  now += 100 * 24 * 60 * 60 * 1000; await s.database.garbageCollect();
  expect((await s.database.load('method-job')).job).not.toBeNull();
  expect(await s.database.readMethodCandidate('method-job', 0)).not.toBeNull();
});

it('detects changed detached pixels on read before publication', async () => {
  const s = await setup(); await s.coordinator.runNext();
  const candidateStore = <T,>(mode: IDBTransactionMode, run: (store: globalThis.IDBObjectStore) => IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const tx = db.transaction('methodCandidates', mode); const request = run(tx.objectStore('methodCandidates'));
      tx.oncomplete = () => { db.close(); resolve(request.result); }; tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
  // Rows are stored compressed: tamper with the decoded pixels and write the row back in the stored shape.
  const record = (await decodeStoredCandidate(await candidateStore('readonly', store => store.get('method:method-job:0'))))!;
  record.candidate.preview.rgba[0] = record.candidate.preview.rgba[0]! ^ 255;
  const { row } = await encodeStoredCandidate(record);
  await candidateStore('readwrite', store => store.put(row));
  expect(await s.database.readMethodCandidate('method-job', 0)).toBeNull();
  expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['storage-refused']);
  expect(s.publication.publish).not.toHaveBeenCalled();
});

it('keeps method jobs inert without a local source adapter and refuses missing checkpoint summaries', async () => {
  const { AutomationJobCoordinator } = await import('./coordinator');
  const { decodeAutomationJobRecord } = await import('./types');
  const s = await setup();
  const reader = new AutomationJobCoordinator({ database: s.database, ownerId: 'reader', getProject: async () => s.project, getRuntime: () => null });
  expect(await reader.runNext()).toMatchObject({ status: 'idle' });
  const job = (await s.database.load('method-job')).job!;
  expect(job.status).toBe('queued');
  const { batchSummary: _summary, ...withoutSummary } = job;
  expect(decodeAutomationJobRecord(withoutSummary)).toBeNull();
});

it('refuses Keep with stale-look when a staged candidate was computed under an older capability runtime or proof digest', async () => {
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
  const { methodJobJson, createProjectMethodSubmission } = await import('./projectMethodPlan');
  const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');
  const { IDBFactory } = await import('fake-indexeddb');
  const { AutomationJobsDatabase } = await import('./database');

  const s = await setup();
  if (s.version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
  const sourceCode = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
  const passSandbox = async () => ({
    reduceSet: async () => { throw new Error('unused'); },
    executePhoto: async () => ({ result: { kind: 'verdict' as const, pass: true, reasonCode: 0, reasonText: '' }, elapsedMs: 1, usedBytes: 8, fuelRemaining: 100 }),
    close: async () => {},
  });

  // 1. Staged candidate computed under an older capability runtimeDigest ('f'.repeat(64) != CAPABILITY_RUNTIME_DIGEST).
  const oldRuntimeDigest = 'f'.repeat(64);
  const oldRuntimeBinding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-check',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: oldRuntimeDigest,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '1'.repeat(64),
  });
  const oldRuntimeDef = { ...s.version.definition, artifact: { ...s.version.definition.artifact, capabilities: [oldRuntimeBinding] } };
  const oldRuntimeVersion = {
    ...s.version,
    definition: oldRuntimeDef,
    contentDigest: await digestGeneralImageMethodDefinition(oldRuntimeDef),
  };
  const oldRuntimeProof = { ...s.proof, methodContentDigest: oldRuntimeVersion.contentDigest };
  const staleResult = await runLocalMethod(oldRuntimeDef, s.sources[0]!, oldRuntimeProof.parameters, undefined, {
    expectedCapabilityRuntimeDigest: oldRuntimeDigest,
    openCapabilitySandbox: passSandbox,
  });
  if (staleResult.status !== 'checks-passed') throw new Error('Expected passing fixture candidate under old runtime');
  const staleScope = s.submission.plan.projectMethod!;
  const staleSub = {
    ...s.submission,
    id: 'stale-runtime-job',
    dedupeKey: 'stale-runtime-job',
    plan: {
      ...s.submission.plan,
      projectMethod: {
        ...staleScope,
        targets: [staleScope.targets[0]!],
        versionJson: methodJobJson(oldRuntimeVersion),
        proofJson: methodJobJson(oldRuntimeProof),
      },
      attachments: [s.submission.plan.attachments[0]!],
    },
  };
  const dbOld = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `stale-rt-${crypto.randomUUID()}`, readProject: async () => s.project });
  await dbOld.submit(staleSub);
  const claimed = await dbOld.claim('stale-runtime-job', 'worker', 60_000);
  if (claimed.status !== 'claimed') throw new Error('Expected claim');
  await dbOld.updateStep('stale-runtime-job', claimed.fence, 'run-batch', { status: 'running' });
  await dbOld.beginItem('stale-runtime-job', claimed.fence, 0);
  const cand = await createMethodCandidateRecord('stale-runtime-job', 0, staleResult);
  expect((await dbOld.stageMethodCandidate('stale-runtime-job', claimed.fence, cand)).status).toBe('updated');
  await dbOld.updateStep('stale-runtime-job', claimed.fence, 'run-batch', { status: 'succeeded' });
  await dbOld.updateStep('stale-runtime-job', claimed.fence, 'record-report', { status: 'running' });
  await dbOld.updateStep('stale-runtime-job', claimed.fence, 'record-report', { status: 'succeeded' });
  expect((await dbOld.transition('stale-runtime-job', claimed.fence, { status: 'succeeded' })).status).toBe('updated');
  expect((await dbOld.load('stale-runtime-job')).job?.status).toBe('succeeded');
  expect((await dbOld.listItems('stale-runtime-job')).items[0]?.status).toBe('succeeded');

  const runtimeKeepOutcomes = await keepProjectMethodResults('stale-runtime-job', [0], { database: dbOld, ...s.publication });
  expect(runtimeKeepOutcomes).toEqual(['stale-look']);
  expect(s.publication.publish).not.toHaveBeenCalled();

  // 2. Staged candidate computed under an older capability proofDigest after v2 re-proved the capability.
  const v1Binding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-check',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '1'.repeat(64),
  });
  const v1Def = { ...s.version.definition, artifact: { ...s.version.definition.artifact, capabilities: [v1Binding] } };
  const v1Version = {
    ...s.version,
    version: 1,
    definition: v1Def,
    contentDigest: await digestGeneralImageMethodDefinition(v1Def),
  };
  const v1Proof = { ...s.proof, version: 1, methodContentDigest: v1Version.contentDigest };
  const witness0 = (await methodSampleWitness(s.sources[0]!.identity, s.sources[0]!))!;
  const v1Sub = await createProjectMethodSubmission({
    id: 'old-proof-job',
    dedupeKey: 'old-proof-job',
    project: s.project,
    version: v1Version,
    proof: v1Proof,
    targets: [{ documentRefId: s.sources[0]!.identity, source: witness0 }],
  });
  const dbProof = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `stale-pf-${crypto.randomUUID()}`, readProject: async () => s.project });
  await dbProof.submit(v1Sub);
  const coordProof = new AutomationJobCoordinator({
    database: dbProof,
    ownerId: 'tab',
    getRuntime: () => null,
    getProject: async () => s.project,
    projectMethod: { readSource: s.publication.readSource, openCapabilitySandbox: passSandbox },
  });
  await coordProof.runNext();
  expect((await dbProof.load('old-proof-job')).job?.status).toBe('succeeded');

  const v2Binding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-check',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '2'.repeat(64),
  });
  const v2Def = { ...s.version.definition, artifact: { ...s.version.definition.artifact, capabilities: [v2Binding] } };
  const v2Version = {
    ...v1Version,
    version: 2,
    parentDigest: v1Version.contentDigest,
    definition: v2Def,
    contentDigest: await digestGeneralImageMethodDefinition(v2Def),
  };
  const proofKeepOutcomes = await keepProjectMethodResults('old-proof-job', [0], {
    database: dbProof,
    ...s.publication,
    currentLookVersion: async () => v2Version,
  });
  expect(proofKeepOutcomes).toEqual(['stale-look']);
  expect(s.publication.publish).not.toHaveBeenCalled();
});

it('marks unkept results stale on 0 -> 1, 1 -> 0, and enabled toggles while keeping Kept photos intact and undoable', async () => {
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const {
    buildMethodCapabilityBinding,
    setMethodCapabilityBindingEnabled,
  } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');
  const { createProjectMethodSubmission } = await import('./projectMethodPlan');
  const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');
  const { IDBFactory } = await import('fake-indexeddb');
  const { AutomationJobsDatabase } = await import('./database');

  const s = await setup();
  if (s.version.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
  const sourceCode = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';
  const passSandbox = async () => ({
    reduceSet: async () => { throw new Error('unused'); },
    executePhoto: async () => ({ result: { kind: 'verdict' as const, pass: true, reasonCode: 0, reasonText: '' }, elapsedMs: 1, usedBytes: 8, fuelRemaining: 100 }),
    close: async () => {},
  });

  // Run v1 (0 capabilities) across 2 photos; keep photo 0, leave photo 1 unkept.
  await s.coordinator.runNext();
  expect(await keepProjectMethodResults('method-job', [0], {
    database: s.database,
    ...s.publication,
    currentLookVersion: async () => s.version,
  })).toEqual(['kept']);

  // Add first step (0 -> 1) in v2: unkept photo 1 refuses Keep with 'stale-look', while kept photo 0 stays undoable!
  const stepOn = await buildMethodCapabilityBinding({
    capabilityId: 'cap-first-step',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '1'.repeat(64),
  });
  const v2Def = { ...s.version.definition, artifact: { ...s.version.definition.artifact, capabilities: [stepOn] } };
  const v2Version = {
    ...s.version,
    version: 2,
    parentDigest: s.version.contentDigest,
    definition: v2Def,
    contentDigest: await digestGeneralImageMethodDefinition(v2Def),
  };

  expect(await keepProjectMethodResults('method-job', [1], {
    database: s.database,
    ...s.publication,
    currentLookVersion: async () => v2Version,
  })).toEqual(['stale-look']);
  expect(await undoProjectMethodResult('method-job', 0, {
    database: s.database,
    ...s.publication,
    currentLookVersion: async () => v2Version,
  })).toBe('undone');

  // Run v2 (stepOn) on photo 0, then toggle off (enabled: false) in v3 and remove (1 -> 0) in v4.
  const { sampleTestProof } = await import('@/lib/automation/generalImage/methodSampleTestFixtures');
  const { proof: v2Proof } = await sampleTestProof(v2Version, 3, { openCapabilitySandbox: passSandbox });
  const witness0 = (await methodSampleWitness(s.sources[0]!.identity, s.sources[0]!))!;
  const v2Sub = await createProjectMethodSubmission({
    id: 'v2-cap-job',
    dedupeKey: 'v2-cap-job',
    project: s.project,
    version: v2Version,
    proof: v2Proof,
    targets: [{ documentRefId: s.sources[0]!.identity, source: witness0 }],
  });
  const dbV2 = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `toggle-${crypto.randomUUID()}`, readProject: async () => s.project });
  await dbV2.submit(v2Sub);
  const coordV2 = new AutomationJobCoordinator({
    database: dbV2,
    ownerId: 'tab',
    getRuntime: () => null,
    getProject: async () => s.project,
    projectMethod: { readSource: s.publication.readSource, openCapabilitySandbox: passSandbox },
  });
  await coordV2.runNext();

  const stepOff = await setMethodCapabilityBindingEnabled(stepOn, false);
  const v3Def = { ...s.version.definition, artifact: { ...s.version.definition.artifact, capabilities: [stepOff] } };
  const v3Version = {
    ...v2Version,
    version: 3,
    parentDigest: v2Version.contentDigest,
    definition: v3Def,
    contentDigest: await digestGeneralImageMethodDefinition(v3Def),
  };
  const v4Def = { ...s.version.definition };
  const v4Version = {
    ...v3Version,
    version: 4,
    parentDigest: v3Version.contentDigest,
    definition: v4Def,
    contentDigest: await digestGeneralImageMethodDefinition(v4Def),
  };

  expect(await keepProjectMethodResults('v2-cap-job', [0], {
    database: dbV2,
    ...s.publication,
    currentLookVersion: async () => v3Version,
  })).toEqual(['stale-look']);
  expect(await keepProjectMethodResults('v2-cap-job', [0], {
    database: dbV2,
    ...s.publication,
    currentLookVersion: async () => v4Version,
  })).toEqual(['stale-look']);
});

it('version pruning never deletes a version referenced by a staged job or a kept photo Undo', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  const { saveProject } = await import('@/lib/library/libraryDb');
  const { listProjectMethods } = await import('@/lib/automation/generalImage/methodLibrary');
  const { editMethodVersion } = await import('@/lib/automation/generalImage/methodVersionModel');
  const { sampleTestProof } = await import('@/lib/automation/generalImage/methodSampleTestFixtures');
  const { createProjectMethodSubmission } = await import('./projectMethodPlan');
  const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');
  const { readReferencedProjectMethodDigests } = await import('./projectMethodCoverage');
  const { saveProvenProjectMethod } = await import('@/ui/projects/project-methods-lazy/projectMethodFlow');
  const { GENERAL_IMAGE_METHOD_LIMITS } = await import('@/lib/automation/generalImage/methodTypes');

  vi.stubGlobal('indexedDB', new IDBFactory());
  const s = await setup();
  await saveProject(s.project);

  // Save v1, v2, v3 of the same look.
  const v1 = s.version;
  const v1Sample = await sampleTestProof(v1);
  expect(await saveProvenProjectMethod(s.project.id, v1Sample.context, v1Sample.proof, { jobsDatabase: s.database })).toBe('saved');

  // Run v1 job and Keep photo 0 so v1 is needed for Undo! Kept while v1 is the saved look: a later version refuses it.
  await s.coordinator.runNext();
  expect(await keepProjectMethodResults('method-job', [0], {
    database: s.database,
    ...s.publication,
    currentLookVersion: async () => v1,
  })).toEqual(['kept']);

  const v2 = (await editMethodVersion(v1, [v1], { parameters: { margin: 0.11 } }))!;
  const v2Sample = await sampleTestProof(v2);
  expect(await saveProvenProjectMethod(s.project.id, v2Sample.context, v2Sample.proof, { jobsDatabase: s.database })).toBe('saved');

  const v3 = (await editMethodVersion(v2, [v1, v2], { parameters: { margin: 0.12 } }))!;
  const v3Sample = await sampleTestProof(v3);
  expect(await saveProvenProjectMethod(s.project.id, v3Sample.context, v3Sample.proof, { jobsDatabase: s.database })).toBe('saved');

  // Fill the look to its version limit; the versions after v2 are held by unfinished runs below, so only v1 and v2
  // decide what may be dropped.
  const saved = [v1, v2, v3];
  while (saved.length < GENERAL_IMAGE_METHOD_LIMITS.projectVersions) {
    const next = (await editMethodVersion(saved.at(-1)!, saved, { parameters: { margin: 0.118 + saved.length * 0.001 } }))!;
    const nextSample = await sampleTestProof(next);
    expect(await saveProvenProjectMethod(s.project.id, nextSample.context, nextSample.proof, { jobsDatabase: s.database })).toBe('saved');
    saved.push(next);
  }
  const newest = saved.at(-1)!;
  const methodJob = async () => (await s.database.load('method-job')).job!;
  const heldByRuns = async () => Promise.all(saved.slice(2, -1).map(async (version, index) => {
    const job = structuredClone(await methodJob());
    return { ...job, id: `held-${index}`, status: 'running' as const,
      plan: { ...job.plan, projectMethod: { ...job.plan.projectMethod!, versionJson: JSON.stringify(version) } } } as typeof job;
  }));

  // Stage a v2 job (unkept Ready candidate) so v2 is ALSO referenced!
  const witness1 = (await methodSampleWitness(s.sources[1]!.identity, s.sources[1]!))!;
  const v2Sub = await createProjectMethodSubmission({
    id: 'v2-staged-job',
    dedupeKey: 'v2-staged-job',
    project: s.project,
    version: v2,
    proof: v2Sample.proof,
    targets: [{ documentRefId: s.sources[1]!.identity, source: witness1 }],
  });
  await s.database.submit(v2Sub);
  await s.coordinator.runNext();
  expect((await s.database.load('v2-staged-job')).job?.status).toBe('succeeded');

  const referencedBoth = await readReferencedProjectMethodDigests(s.project.id, v1.methodId, s.database);
  expect(referencedBoth).toEqual([v1.contentDigest, v2.contentDigest].sort());

  // Attempting to save the next version (parent = the newest) MUST return 'quota' because v1 (kept Undo), v2 (staged
  // job), the held versions and the parent are all needed!
  const v4 = (await editMethodVersion(newest, saved, { parameters: { margin: 0.13 } }))!;
  const v4Sample = await sampleTestProof(v4);
  const allHeldDb = {
    list: async () => { const listed = await s.database.list(); return { ...listed, jobs: [...listed.jobs, ...await heldByRuns()] }; },
    listItems: (jobId: string) => s.database.listItems(jobId),
  };
  expect(await saveProvenProjectMethod(s.project.id, v4Sample.context, v4Sample.proof, { jobsDatabase: allHeldDb })).toBe('quota');
  const stillAll = await listProjectMethods(s.project.id);
  expect(stillAll.status === 'ready' && stillAll.methods.map(v => v.version).sort((a, b) => a - b)).toEqual(saved.map(v => v.version));

  // Now simulate only v1 (and the held versions) being referenced (v2 has no staged job or kept photo): saving the next
  // version prunes v2, retaining the rest, and Undo on the kept photo from v1 still works!
  const onlyV1Db = {
    list: async () => ({ jobs: [await methodJob(), ...await heldByRuns()], corruptCount: 0 }),
    listItems: (jobId: string) => s.database.listItems(jobId),
  };
  expect(await saveProvenProjectMethod(s.project.id, v4Sample.context, v4Sample.proof, { jobsDatabase: onlyV1Db })).toBe('saved');
  const afterPrune = await listProjectMethods(s.project.id);
  expect(afterPrune.status === 'ready' && afterPrune.methods.map(v => v.version).sort((a, b) => a - b))
    .toEqual([1, ...saved.slice(2).map(v => v.version), v4.version]);
  expect(await undoProjectMethodResult('method-job', 0, {
    database: s.database,
    ...s.publication,
    currentLookVersion: async () => v4,
  })).toBe('undone');
});
