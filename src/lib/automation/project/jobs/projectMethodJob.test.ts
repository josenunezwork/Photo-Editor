import { expect, it, describe, vi } from 'vitest';
import { methodJobTestSetup as setup } from './projectMethodTestFixtures';
import { keepProjectMethodResults, undoProjectMethodResult } from './projectMethodKeep';
import { automationJobOutcomeLabel } from './jobOutcomeCopy';
import { runLocalMethod } from '@/lib/automation/generalImage/methodLocalRunner';
import { createMethodCandidateRecord } from './projectMethodCandidate';
import { AutomationJobCoordinator } from './coordinator';
import { sha256Bytes } from '@/lib/automation/core/digest';
describe('saved local method Jobs', () => {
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
it('resumes only proven pending photos after a safe pause', async () => {
  const s = await setup();
  const read = s.publication.readSource.getMockImplementation()!;
  s.publication.readSource.mockImplementationOnce(async (project, id) => {
    await s.database.requestControl('method-job', 'pause', 'person'); return read(project, id);
  });
  await s.coordinator.runNext();
  expect((await s.database.load('method-job')).job?.status).toBe('paused');
  expect((await s.database.listItems('method-job')).items.map(row => row.status)).toEqual(['succeeded', 'pending', 'pending']);
  expect(await s.database.requestControl('method-job', 'resume', 'person')).toMatchObject({ status: 'updated' });
  await s.coordinator.runNext();
  expect(s.publication.readSource).toHaveBeenCalledTimes(3);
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
  await new Promise<void>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result; const tx = db.transaction('methodCandidates', 'readwrite'); const store = tx.objectStore('methodCandidates');
      const get = store.get('method:method-job:0');
      get.onsuccess = () => { const record = get.result as import('./projectMethodTypes').ProjectMethodCandidateRecord;
        record.candidate.preview.rgba[0] = record.candidate.preview.rgba[0]! ^ 255; store.put(record); };
      tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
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
