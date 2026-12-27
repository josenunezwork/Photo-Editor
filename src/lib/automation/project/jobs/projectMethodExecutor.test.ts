import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as methodBrandMarks from '@/lib/automation/generalImage/methodBrandMarks';
import { pairedProjectMethodSam, projectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodSamConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import { catalogueSubjectPhoto, matchingShoes, shelfProducts } from '@/test/localMethodSamFixture';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { AUTOMATION_JOBS_STORE } from './database';
import { keepProjectMethodResults } from './projectMethodKeep';
import { AutomationJobCoordinator } from './coordinator';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createMethodCandidateRecord, validateMethodCandidate } from './projectMethodCandidate';
import { runProjectMethodJob } from './projectMethodExecutor';
import { createProjectMethodSubmission, methodJobJson } from './projectMethodPlan';
import { decodeProjectMethodScope, projectMethodSource } from './projectMethodTypes';
import { staleSampleTestLook, sampleTestProof, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { digestGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { buildMethodCapabilityBinding } from '@/lib/automation/generalImage/methodRecipeProtocol';
import { CAPABILITY_RUNTIME_DIGEST } from '@/lib/automation/generalImage/capability/capabilityProof';
import { openNodeCapabilitySandbox } from '@/../scripts/catalogue/capabilityNodeSandbox';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';

it('refuses new stale jobs and stops a persisted stale job before source intake or either subject model', async () => {
  const s = await methodJobTestSetup();
  const stale = await staleSampleTestLook(s.version, s.proof);
  const scope = s.submission.plan.projectMethod!;
  const targets = scope.targets.map(target => ({ documentRefId: target.documentRefId, source: projectMethodSource(target) }));
  await expect(createProjectMethodSubmission({ ...stale, dedupeKey: 'stale', project: s.project, targets })).rejects.toThrow(COPY.staleLook);
  const old = { ...s.submission, id: 'old-method-job', dedupeKey: 'old',
    plan: { ...s.submission.plan, projectMethod: { ...scope, versionJson: methodJobJson(stale.version), proofJson: methodJobJson(stale.proof) } } };
  await s.database.requestControl('method-job', 'cancel', 'tab');
  await s.database.submit(old);
  const getProject = vi.fn(async () => s.project);
  const subjectEvidence = vi.fn(), browserSubjectEvidence = vi.fn();
  const coordinator = new AutomationJobCoordinator({ database: s.database, ownerId: 'tab', getRuntime: () => null, getProject,
    projectMethod: { readSource: s.publication.readSource, subjectEvidence, browserSubjectEvidence } });
  await coordinator.runNext();
  expect((await s.database.load(old.id)).job).toMatchObject({ status: 'failed', outcome: { error: COPY.staleLook } });
  expect((await s.database.listItems(old.id)).items.every(item => item.startedAt === null)).toBe(true);
  expect(getProject).not.toHaveBeenCalled();
  expect(s.publication.readSource).not.toHaveBeenCalled();
  expect(subjectEvidence).not.toHaveBeenCalled();
  expect(browserSubjectEvidence).not.toHaveBeenCalled();
});

it('D4 refuses resuming an interrupted run from an earlier editor version with an honest message while leaving already-kept photos untouched', async () => {
  const s = await methodJobTestSetup();
  const scope = s.submission.plan.projectMethod!;
  const stale = await staleSampleTestLook(s.version, s.proof);

  // Run photo 0 only, pause before photo 1, and Keep photo 0.
  let reads = 0;
  const controlledRead = async (project: typeof s.project, id: string) => {
    reads++;
    const result = await s.publication.readSource(project, id);
    // While photo 1 is being made: its result is refused at its write and the run pauses with photo 0 stored.
    if (reads === 2) await s.database.requestControl('method-job', 'pause', 'tab');
    return result;
  };
  const firstRun = new AutomationJobCoordinator({
    database: s.database, ownerId: 'tab', getRuntime: () => null, getProject: async () => s.project,
    projectMethod: { readSource: controlledRead },
  });
  await firstRun.runNext();
  expect((await s.database.load('method-job')).job).toMatchObject({ status: 'paused', batchSummary: { completed: 1, nextOrdinal: 1 } });
  expect(await keepProjectMethodResults('method-job', [0], { database: s.database, ...s.publication })).toEqual(['kept']);
  const keptDocSnapshot = structuredClone(s.project.documents[0]);
  const keptItemSnapshot = structuredClone((await s.database.listItems('method-job')).items[0]);

  // Simulate upgrading the editor: the persisted job's look now carries an earlier catalog digest.
  await new Promise<void>((resolve, reject) => {
    const req = s.indexedDb.open(s.databaseName);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(AUTOMATION_JOBS_STORE, 'readwrite');
      const store = tx.objectStore(AUTOMATION_JOBS_STORE);
      const getReq = store.get('method-job');
      getReq.onsuccess = () => {
        const record = getReq.result;
        store.put({
          ...record,
          plan: {
            ...record.plan,
            projectMethod: {
              ...scope,
              versionJson: methodJobJson(stale.version),
              proofJson: methodJobJson(stale.proof),
            },
          },
        });
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });

  // Resuming the job after the editor upgrade must refuse honestly without reading any photo or touching kept photo 0.
  await s.database.requestControl('method-job', 'resume', 'tab');
  const afterUpgradeRead = vi.fn(s.publication.readSource);
  const resumed = new AutomationJobCoordinator({
    database: s.database, ownerId: 'tab-2', getRuntime: () => null, getProject: async () => s.project,
    projectMethod: { readSource: afterUpgradeRead },
  });
  await resumed.runNext();

  expect((await s.database.load('method-job')).job).toMatchObject({
    status: 'failed',
    outcome: { error: COPY.staleRun },
  });
  expect(afterUpgradeRead).not.toHaveBeenCalled();
  expect(s.project.documents[0]).toEqual(keptDocSnapshot);
  const afterItems = (await s.database.listItems('method-job')).items;
  expect(afterItems[0]).toEqual(keptItemSnapshot);
  expect(afterItems.slice(1).every(item => item.status === 'pending' && item.startedAt === null)).toBe(true);
});

it('chooses the older-run message from prior attempt history even when interrupted before photo 0 settles', async () => {
  const s = await methodJobTestSetup();
  const scope = s.submission.plan.projectMethod!;
  const stale = await staleSampleTestLook(s.version, s.proof);

  // Start the run and pause before photo 0 settles so completed and nextOrdinal remain 0.
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      await s.database.requestControl('method-job', 'pause', 'tab');
    },
  });
  const pausedJob = (await s.database.load('method-job')).job;
  expect(pausedJob).toMatchObject({
    status: 'paused',
    batchSummary: { completed: 0, nextOrdinal: 0 },
  });
  expect(pausedJob?.attempts.length).toBe(1);

  // Simulate upgrading the editor so the persisted run carries an earlier catalog digest.
  await new Promise<void>((resolve, reject) => {
    const req = s.indexedDb.open(s.databaseName);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(AUTOMATION_JOBS_STORE, 'readwrite');
      const store = tx.objectStore(AUTOMATION_JOBS_STORE);
      const getReq = store.get('method-job');
      getReq.onsuccess = () => {
        const record = getReq.result;
        store.put({
          ...record,
          plan: {
            ...record.plan,
            projectMethod: {
              ...scope,
              versionJson: methodJobJson(stale.version),
              proofJson: methodJobJson(stale.proof),
            },
          },
        });
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });

  await s.database.requestControl('method-job', 'resume', 'tab');
  const afterUpgradeRead = vi.fn(s.publication.readSource);
  const resumed = new AutomationJobCoordinator({
    database: s.database, ownerId: 'tab-2', getRuntime: () => null, getProject: async () => s.project,
    projectMethod: { readSource: afterUpgradeRead },
  });
  await resumed.runNext();

  expect((await s.database.load('method-job')).job).toMatchObject({
    status: 'failed',
    outcome: { error: COPY.staleRun },
  });
  expect(afterUpgradeRead).not.toHaveBeenCalled();
});

it('resolves a scoped run from durable browser-only metadata without calling the paired engine port', async () => {
  const s = await methodJobTestSetup();
  const target = s.submission.plan.projectMethod!.targets[1]!;
  const scoped = await createProjectMethodSubmission({ id: 'browser-only', dedupeKey: 'browser-only', project: s.project,
    version: s.version, proof: s.proof, targets: [{ documentRefId: target.documentRefId, source: projectMethodSource(target) }], browserOnly: true });
  await s.database.submit(scoped);
  const claimed = await s.database.claim('browser-only', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  const before = structuredClone(s.project.documents);
  const paired = vi.fn(async () => undefined);
  const browser = vi.fn(async () => undefined);
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource, subjectEvidence: paired, browserSubjectEvidence: browser,
  }, async () => s.project, { assertActive() {} });
  expect((await s.database.listItems('browser-only')).items).toEqual([expect.objectContaining({
    documentRefId: target.documentRefId, status: 'succeeded',
  })]);
  expect(browser).toHaveBeenCalledOnce();
  expect(paired).not.toHaveBeenCalled();
  expect(s.project.documents).toEqual(before);
  expect(s.commands()).toBe(0);
});

it('runs a persisted offline look without calling either external model connection', async () => {
  const s = await methodJobTestSetup();
  const target = s.submission.plan.projectMethod!.targets[1]!;
  const scoped = await createProjectMethodSubmission({ id: 'offline', dedupeKey: 'offline', project: s.project,
    version: s.version, proof: s.proof, targets: [{ documentRefId: target.documentRefId, source: projectMethodSource(target) }],
    browserOnly: true, offlineOnly: true });
  expect(decodeProjectMethodScope({ ...scoped.plan.projectMethod, browserOnly: undefined })).toBeNull();
  await s.database.submit(scoped);
  const claimed = await s.database.claim('offline', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing offline look');
  expect(claimed.job.plan.projectMethod?.offlineOnly).toBe(true);
  const paired = vi.fn(async () => undefined);
  const browser = vi.fn(async () => undefined);
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource, subjectEvidence: paired, browserSubjectEvidence: browser,
  }, async () => s.project, { assertActive() {} });
  expect((await s.database.listItems('offline')).items).toEqual([expect.objectContaining({
    documentRefId: target.documentRefId, status: 'succeeded',
  })]);
  expect(browser).not.toHaveBeenCalled();
  expect(paired).not.toHaveBeenCalled();
  expect(s.commands()).toBe(0);
});

const token = 'a'.repeat(64);
afterEach(() => { generalImageSessionSetup.clear(); vi.unstubAllGlobals(); });

function photo(identity: string, parts: readonly Uint8Array[]): LocalMethodSource {
  return { ...catalogueSubjectPhoto(parts), identity, revision: '1', decoder: 'test-srgb', profile: 'srgb', orientation: 1, originalByteDigest: 'd'.repeat(64) };
}
function reply(request: MethodSamRequest, exclude: 'person' | 'animal' | null): MethodSamResponse {
  const answers = request.mode !== 'text' ? []
    : request.text === exclude ? matchingShoes
    : request.text === 'footwear' ? matchingShoes : [];
  return { version: request.version, requestId: request.requestId, sourceSha256: request.source.sha256,
    width: request.source.width, height: request.source.height, backend: 'mps', mode: request.mode,
    modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, hasMore: false, detectedCount: answers.length,
    elapsedMs: { encode: 0, decode: 0 }, masks: answers.map(mask => ({ alpha8Base64: Buffer.from(mask).toString('base64'), score: 0.95,
      scoreKind: request.mode === 'text' ? 'detector-confidence' : 'predicted-iou' })) };
}
function pairingAddress(pairingAddress: string) {
  generalImageSessionSetup.set({ pairingAddress, sharePreviews: false, maxModelCostMicros: 0,
    pace: 'each-candidate', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
}

it('stages the same pair as the local SAM pipe and refuses pets, people and shelves without sending any non-loopback request', async () => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const pair = photo('pair', matchingShoes);
  const person = photo('excluded', matchingShoes);
  const pet = photo('pet', matchingShoes);
  const shelf = photo('shelf', shelfProducts);
  const s = await methodJobTestSetup(undefined, false, [pair, person, pet, shelf]);
  const claimed = await s.database.claim('method-job', 'loopback', 100_000);
  if (claimed.status !== 'claimed' || s.version.definition.schema !== 'general-image-method-v6') throw new Error('Missing method job');
  const before = structuredClone(s.project.documents);
  pairingAddress(`${GENERAL_IMAGE_WORKER_ORIGIN}#${token}`);
  let exclude: 'person' | 'animal' | null = null;
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe(GENERAL_IMAGE_WORKER_ORIGIN + '/v1/sam/subject');
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', headers: { Authorization: 'Bearer ' + token } });
    return Response.json(reply(JSON.parse(init.body as string) as MethodSamRequest, exclude));
  });
  vi.stubGlobal('fetch', fetcher);
  const { evidence } = await resolveMethodSubject(s.version.definition.artifact, pair, { segmenter: { segment: async request => reply(request, null) } });
  const direct = await runLocalMethod(s.version.definition, { ...pair, evidence }, s.proof.parameters);
  expect(direct.status).toBe('checks-passed');
  if (direct.status !== 'checks-passed') throw new Error('No direct candidate');
  const candidate = await createMethodCandidateRecord('method-job', 3, direct);
  expect(await validateMethodCandidate(claimed.job.plan, candidate), JSON.stringify(direct.receipt)).toBe(true);
  const readSource = s.publication.readSource;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: async (project, id) => { exclude = id === person.identity ? 'person' : id === pet.identity ? 'animal' : null; return readSource(project, id); },
    subjectEvidence: projectMethodSubjectEvidence,
  }, async () => s.project, { assertActive() {} });
  const items = (await s.database.listItems('method-job')).items.slice(-4);
  expect(items.map(item => item.status), JSON.stringify(items)).toEqual(['succeeded', 'skipped', 'skipped', 'skipped']);
  expect(JSON.stringify(items[1])).toContain('person-or-animal');
  expect(JSON.stringify(items[2])).toContain('person-or-animal');
  expect(JSON.stringify(items[3])).toContain('more-than-one-product');
  const stored = await s.database.readMethodCandidate('method-job', items[0]!.ordinal);
  expect(stored?.receipt.maskDigest).toBe(direct.receipt.maskDigest);
  expect(stored?.receipt.outputPixelDigest).toBe(direct.receipt.outputPixelDigest);
  expect(s.project.documents).toEqual(before);
  expect(fetcher.mock.calls.some(([, init]) => (JSON.parse(init.body as string) as MethodSamRequest).mode === 'text')).toBe(true);
  expect(fetcher.mock.calls.every(([url]) => new URL(url).hostname === '127.0.0.1')).toBe(true);
});

it('does not send a saved-method raster to a non-loopback pairing address', async () => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  pairingAddress(`https://other.example/#${token}`);
  expect(await pairedProjectMethodSam()).toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
});

it('does not authorize a method SAM request with an unused pairing offer', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  generalImageSessionSetup.offer(token);
  expect(generalImageSessionSetup.getOffer()).toBe(token);
  expect(await pairedProjectMethodSam()).toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
});

it('stops an in-flight SAM request and dispatches no further prompts when the job is cancelled', async () => {
  const s = await methodJobTestSetup(undefined, false, [photo('pair', matchingShoes)]);
  let notifyEntered!: (signal: AbortSignal) => void;
  const entered = new Promise<AbortSignal>(resolve => { notifyEntered = resolve; });
  const segment = vi.fn((_request: MethodSamRequest, signal: AbortSignal) => new Promise<MethodSamResponse>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    notifyEntered(signal);
  }));
  const getObjectModel = vi.fn();
  const coordinator = new AutomationJobCoordinator({ database: s.database, ownerId: 'worker', heartbeatMs: 20,
    getRuntime: () => null, getProject: async () => s.project,
    projectMethod: { readSource: s.publication.readSource, async subjectEvidence(definition, source, signal) {
      if (definition.schema === 'general-image-method-v6') {
        return (await resolveMethodSubject(definition.artifact, source, { segmenter: { segment }, getObjectModel, signal })).evidence;
      }
    } },
  });
  const running = coordinator.runNext();
  const signal = await entered;
  // On plain paper the object model is asked before SAM; after the cancel nothing more is.
  const askedBefore = getObjectModel.mock.calls.length;
  expect((await s.database.requestControl('method-job', 'cancel', 'operator')).status).toBe('updated');
  await expect(running).resolves.toMatchObject({ status: 'ran' });
  expect(signal.aborted).toBe(true);
  expect(segment).toHaveBeenCalledOnce();
  expect(getObjectModel).toHaveBeenCalledTimes(askedBefore);
  expect((await s.database.load('method-job')).job?.status).toBe('cancelled');
});

it('learns brand marks once before any photo, fails closed with zero staged candidates including after resume, and passes photoSetDigest', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  const order: string[] = [];
  let capturedDigest = '';
  const learnBrandMarks = vi.fn(async (_project, _def, photoSetDigest: string) => {
    order.push('learn');
    capturedDigest = photoSetDigest;
    throw new Error('thumbnail decoder crashed during mark learning');
  });
  const readSource = vi.fn(async (proj: Parameters<typeof s.publication.readSource>[0], id: string) => {
    order.push(`read:${id}`);
    return s.publication.readSource(proj, id);
  });
  const subjectEvidence = vi.fn(async () => undefined);

  // Pause after item 0 so we also verify that resuming never resets the markCheckError latch.
  let pauseTriggered = false;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource,
    learnBrandMarks,
    subjectEvidence,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      if (!pauseTriggered) {
        const { items } = await s.database.listItems('method-job');
        if (items[0]?.status === 'skipped') {
          pauseTriggered = true;
          await s.database.requestControl('method-job', 'pause', 'operator');
        }
      }
    },
  });

  const pausedJob = (await s.database.load('method-job')).job;
  expect(pausedJob?.status).toBe('paused');
  expect(learnBrandMarks).toHaveBeenCalledOnce();
  expect(capturedDigest).toMatch(/^[a-f0-9]{64}$/);
  expect(order).toEqual(['learn']);
  expect(readSource).not.toHaveBeenCalled();

  // Resume the paused job: latch must persist from ledger without calling learnBrandMarks again or staging any candidate.
  await s.database.requestControl('method-job', 'resume', 'operator');
  const resumed = await s.database.claim('method-job', 'tab-2', 100_000);
  if (resumed.status !== 'claimed') throw new Error('Could not reclaim paused job');
  await runProjectMethodJob(resumed.job, resumed.fence, s.database, {
    readSource,
    learnBrandMarks,
    subjectEvidence,
  }, async () => s.project, { assertActive() {} });

  const { items } = await s.database.listItems('method-job');
  expect(items.length).toBeGreaterThanOrEqual(2);
  expect(items.every(item => item.status === 'skipped' && item.needsCheck === true)).toBe(true);
  expect(items.every(item => item.skipReason === COPY.markCheckFailed)).toBe(true);
  expect(items.every(item => item.methodResult === undefined)).toBe(true);
  expect(items.every(item => item.methodFailureJson?.includes('mark-check-failed'))).toBe(true);
  expect(learnBrandMarks).toHaveBeenCalledOnce();
  expect(readSource).not.toHaveBeenCalled();
  expect(subjectEvidence).not.toHaveBeenCalled();

  const loaded = (await s.database.load('method-job')).job;
  const report = loaded?.artifacts.find(a => a.kind === 'report');
  expect(report?.kind).toBe('report');
  if (report?.kind === 'report') {
    expect(report.summary).toContain(COPY.markCheckFailed);
    expect(report.summary).toContain('thumbnail decoder crashed during mark learning');
    expect(report.metrics?.skippedReasons?.[0]).toContain('thumbnail decoder crashed during mark learning');
  }
});

it('persists mark-learning failure before item 0 so pausing before the first skip never lets resume stage Ready candidates', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  let attempt = 0;
  const learnBrandMarks = vi.fn(async () => {
    attempt += 1;
    if (attempt === 1) throw new Error('initial mark learning failure');
    return { templates: [], photos: 3, distinctPhotos: 3 };
  });
  const readSource = vi.fn(s.publication.readSource);

  // Trigger pause on the second checkpoint (after learning has completed and been persisted, right before item 0 begins).
  let checkpoints = 0;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource,
    learnBrandMarks,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      checkpoints += 1;
      if (checkpoints === 2) {
        await s.database.requestControl('method-job', 'pause', 'operator');
      }
    },
  });

  const pausedJob = (await s.database.load('method-job')).job;
  expect(pausedJob?.status).toBe('paused');
  expect(pausedJob?.batchSummary?.nextOrdinal).toBe(0);
  expect((await s.database.listItems('method-job')).items.every(item => item.status === 'pending')).toBe(true);
  expect(learnBrandMarks).toHaveBeenCalledOnce();

  await s.database.requestControl('method-job', 'resume', 'operator');
  const resumed = await s.database.claim('method-job', 'tab-2', 100_000);
  if (resumed.status !== 'claimed') throw new Error('Could not reclaim paused job');
  await runProjectMethodJob(resumed.job, resumed.fence, s.database, {
    readSource,
    learnBrandMarks,
  }, async () => s.project, { assertActive() {} });

  const { items } = await s.database.listItems('method-job');
  expect(items.length).toBeGreaterThanOrEqual(2);
  expect(items.every(item => item.status === 'skipped' && item.needsCheck === true)).toBe(true);
  expect(items.every(item => item.skipReason === COPY.markCheckFailed)).toBe(true);
  expect(items.every(item => item.methodResult === undefined)).toBe(true);
  expect(learnBrandMarks).toHaveBeenCalledOnce();
  expect(readSource).not.toHaveBeenCalled();

  const loaded = (await s.database.load('method-job')).job;
  const report = loaded?.artifacts.find(a => a.kind === 'report');
  expect(report?.kind).toBe('report');
  if (report?.kind === 'report') {
    expect(report.summary).toContain(COPY.markCheckFailed);
    expect(report.summary).toContain('initial mark learning failure');
    expect(report.metrics?.skippedReasons?.[0]).toContain('initial mark learning failure');
  }
});

it('withdraws previously staged Ready candidates when mark learning fails on resume', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  let learnCalls = 0;
  const learnBrandMarks = vi.fn(async () => {
    learnCalls += 1;
    if (learnCalls === 1) return { templates: [], photos: 3, distinctPhotos: 3 };
    throw new Error('mark learning failed on resume');
  });

  // Pause right after item 0 succeeds and stages a Ready candidate.
  let pauseRequested = false;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      if (!pauseRequested) {
        const { items } = await s.database.listItems('method-job');
        if (items[0]?.status === 'succeeded') {
          pauseRequested = true;
          await s.database.requestControl('method-job', 'pause', 'operator');
        }
      }
    },
  });

  expect((await s.database.load('method-job')).job?.status).toBe('paused');
  expect((await s.database.listItems('method-job')).items[0]?.status).toBe('succeeded');
  expect(await s.database.readMethodCandidate('method-job', 0)).not.toBeNull();

  // Project photo set changes before resume, requiring re-learning which fails.
  const updatedProject = {
    ...s.project,
    documents: [...s.project.documents, { ...s.project.documents[0]!, id: 'added-photo-ref' }],
  };
  await s.database.requestControl('method-job', 'resume', 'operator');
  const resumed = await s.database.claim('method-job', 'tab-2', 100_000);
  if (resumed.status !== 'claimed') throw new Error('Could not reclaim paused job');
  await runProjectMethodJob(resumed.job, resumed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => updatedProject, { assertActive() {} });

  const { items } = await s.database.listItems('method-job');
  expect(learnBrandMarks).toHaveBeenCalledTimes(2);
  expect(items.every(item => item.status === 'skipped' && item.needsCheck === true)).toBe(true);
  expect(items.every(item => item.skipReason === COPY.markCheckFailed)).toBe(true);
  expect(items.every(item => item.methodResult === undefined)).toBe(true);
  expect(await s.database.readMethodCandidate('method-job', 0)).toBeNull();

  const loaded = (await s.database.load('method-job')).job;
  expect(loaded?.batchSummary).toMatchObject({ processed: 0, skipped: items.length, needsCheck: items.length });
  const report = loaded?.artifacts.find(a => a.kind === 'report');
  expect(report?.kind).toBe('report');
  if (report?.kind === 'report') {
    expect(report.summary).toContain('mark learning failed on resume');
    expect(report.metrics?.skippedReasons?.[0]).toContain('mark learning failed on resume');
  }
});

it('re-learns on resume when the photo set digest changes and discards candidates staged under a different learned set', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  let learnCalls = 0;
  const learnBrandMarks = vi.fn(async () => {
    learnCalls += 1;
    return learnCalls === 1
      ? { templates: [], photos: 3, distinctPhotos: 3 }
      : { templates: [], photos: 2, distinctPhotos: 2 };
  });
  const readSource = vi.fn(s.publication.readSource);

  let pauseRequested = false;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource,
    learnBrandMarks,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      if (!pauseRequested) {
        const { items } = await s.database.listItems('method-job');
        if (items[0]?.status === 'succeeded') {
          pauseRequested = true;
          await s.database.requestControl('method-job', 'pause', 'operator');
        }
      }
    },
  });

  // The pause is noticed when photo 1's result reaches its write, which is refused: photo 1 was read but stores nothing.
  expect(readSource).toHaveBeenCalledTimes(2);
  expect((await s.database.listItems('method-job')).items.map(item => item.status)).toEqual(['succeeded', 'pending', 'pending']);
  const firstCandidate = await s.database.readMethodCandidate('method-job', 0);
  expect(firstCandidate).not.toBeNull();
  const firstExec = JSON.parse(JSON.stringify(firstCandidate!.receipt)) as { derived?: { markAction?: string } };
  expect(firstExec.derived?.markAction).not.toBe('not-checked');

  const updatedProject = {
    ...s.project,
    documents: [...s.project.documents, { ...s.project.documents[0]!, id: 'added-photo-ref' }],
  };
  await s.database.requestControl('method-job', 'resume', 'operator');
  const resumed = await s.database.claim('method-job', 'tab-2', 100_000);
  if (resumed.status !== 'claimed') throw new Error('Could not reclaim paused job');
  await runProjectMethodJob(resumed.job, resumed.fence, s.database, {
    readSource,
    learnBrandMarks,
  }, async () => updatedProject, { assertActive() {} });

  expect(learnBrandMarks).toHaveBeenCalledTimes(2);
  // Photo 0 was discarded and re-processed under the new learned mark set (photos: 2 -> markAction: 'not-checked').
  expect(readSource.mock.calls.length).toBeGreaterThanOrEqual(5);
  const secondCandidate = await s.database.readMethodCandidate('method-job', 0);
  expect(secondCandidate).not.toBeNull();
  const secondExec = JSON.parse(JSON.stringify(secondCandidate!.receipt)) as { derived?: { markAction?: string } };
  expect(secondExec.derived?.markAction).toBe('not-checked');
});

it('does not re-learn brand marks on resume when the durable outcome is ok and the photo set digest is unchanged', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  const learnBrandMarks = vi.fn(async () => ({ templates: [], photos: 3, distinctPhotos: 3 }));

  let pauseRequested = false;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      if (!pauseRequested) {
        const { items } = await s.database.listItems('method-job');
        if (items[0]?.status === 'succeeded') {
          pauseRequested = true;
          await s.database.requestControl('method-job', 'pause', 'operator');
        }
      }
    },
  });

  expect(learnBrandMarks).toHaveBeenCalledOnce();
  await s.database.requestControl('method-job', 'resume', 'operator');
  const resumed = await s.database.claim('method-job', 'tab-2', 100_000);
  if (resumed.status !== 'claimed') throw new Error('Could not reclaim paused job');
  await runProjectMethodJob(resumed.job, resumed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, { assertActive() {} });

  expect(learnBrandMarks).toHaveBeenCalledOnce();
  expect((await s.database.load('method-job')).job?.status).toBe('succeeded');
});

it('withdraws photo 1 when mark evidence throws on photo 2 and marks every photo Need a check', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  const learnBrandMarks = vi.fn(async () => ({ templates: [], photos: 3, distinctPhotos: 3 }));
  let evidenceCalls = 0;
  const origBuild = methodBrandMarks.buildLocalMethodMarkEvidence;
  const evidenceSpy = vi.spyOn(methodBrandMarks, 'buildLocalMethodMarkEvidence').mockImplementation(async (...args) => {
    evidenceCalls += 1;
    if (evidenceCalls === 2) throw new Error('mark evidence crashed on photo two');
    return origBuild(...args);
  });
  try {
    await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
      readSource: s.publication.readSource,
      learnBrandMarks,
    }, async () => s.project, { assertActive() {} });
  } finally {
    evidenceSpy.mockRestore();
  }

  const { items } = await s.database.listItems('method-job');
  expect(items.length).toBeGreaterThanOrEqual(2);
  expect(items.every(item => item.status === 'skipped' && item.needsCheck === true)).toBe(true);
  expect(items.every(item => item.skipReason === COPY.markCheckFailed)).toBe(true);
  expect(items.every(item => item.methodResult === undefined)).toBe(true);
  expect(items.every(item => item.methodFailureJson?.includes('mark-check-failed'))).toBe(true);
  expect(await s.database.readMethodCandidate('method-job', 0)).toBeNull();

  const loaded = (await s.database.load('method-job')).job;
  expect(loaded?.batchSummary).toMatchObject({ processed: 0, skipped: items.length, needsCheck: items.length });
  const report = loaded?.artifacts.find(a => a.kind === 'report');
  expect(report?.kind).toBe('report');
  if (report?.kind === 'report') {
    expect(report.summary).toContain(COPY.markCheckFailed);
    expect(report.summary).toContain('mark evidence crashed on photo two');
    expect(report.metrics?.skippedReasons?.[0]).toContain('mark evidence crashed on photo two');
  }
});

it('propagates abort during mark learning without recording a mark-learning failure', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  const controller = new AbortController();
  const abortError = new DOMException('Aborted', 'AbortError');
  const learnBrandMarks = vi.fn(async (_project, _def, _digest, signal?: AbortSignal) => {
    controller.abort(abortError);
    signal?.throwIfAborted();
    return { templates: [], photos: 3, distinctPhotos: 3 };
  });

  await expect(runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, {
    signal: controller.signal,
    assertActive() { if (controller.signal.aborted) throw controller.signal.reason; },
  })).rejects.toBe(abortError);

  const loaded = (await s.database.load('method-job')).job;
  expect(loaded?.status).toBe('running');
  expect(loaded?.methodMarkLearning).toBeUndefined();
  expect((await s.database.listItems('method-job')).items.every(item => item.status === 'pending')).toBe(true);
});

it('learns brand marks once before photo 0 on a passing run and records not-checked when fewer than 3 photos are readable', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  const callOrder: string[] = [];
  const learnBrandMarks = vi.fn(async () => {
    callOrder.push('learn');
    return { templates: [], photos: 2, distinctPhotos: 2, unreadablePhotos: 2 };
  });
  const readSource = vi.fn(async (proj: Parameters<typeof s.publication.readSource>[0], id: string) => {
    callOrder.push(`read:${id}`);
    return s.publication.readSource(proj, id);
  });
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource,
    learnBrandMarks,
  }, async () => s.project, { assertActive() {} });

  expect(learnBrandMarks).toHaveBeenCalledOnce();
  expect(callOrder[0]).toBe('learn');
  const { items } = await s.database.listItems('method-job');
  const succeeded = items.filter(item => item.status === 'succeeded');
  expect(succeeded.length).toBeGreaterThanOrEqual(1);
  for (const item of succeeded) {
    const parsed = JSON.parse(item.methodResult!.executionJson) as { derived?: { markAction?: string; markNotCheckedReason?: string } };
    expect(parsed.derived?.markAction).toBe('not-checked');
    expect(parsed.derived?.markNotCheckedReason).toBe('too-few-photos');
  }
});

it('withdraws photo 1 and marks all 3 photos Need a check when photo 2 returns stale mark evidence on resume', async () => {
  const s = await methodJobTestSetup();
  expect(s.sources.length).toBeGreaterThanOrEqual(3);
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  const learnedSet = { templates: [], photos: 3, distinctPhotos: 3 };
  const learnBrandMarks = vi.fn(async () => learnedSet);

  // Pause after photo 1 succeeds and stages a Ready candidate.
  let pauseRequested = false;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      if (!pauseRequested) {
        const { items } = await s.database.listItems('method-job');
        if (items[0]?.status === 'succeeded') {
          pauseRequested = true;
          await s.database.requestControl('method-job', 'pause', 'operator');
        }
      }
    },
  });
  expect((await s.database.listItems('method-job')).items[0]?.status).toBe('succeeded');
  expect(await s.database.readMethodCandidate('method-job', 0)).not.toBeNull();

  // On resume, photo 2 RETURNS stale mark evidence (wrong pixelDigest, not thrown); photo 3 would otherwise pass.
  let resumedCalls = 0;
  const origBuild = methodBrandMarks.buildLocalMethodMarkEvidence;
  const evidenceSpy = vi.spyOn(methodBrandMarks, 'buildLocalMethodMarkEvidence').mockImplementation(async (...args) => {
    resumedCalls += 1;
    const ev = await origBuild(...args);
    if (resumedCalls === 1 && ev) return { ...ev, pixelDigest: '0'.repeat(64) };
    return ev;
  });
  try {
    await s.database.requestControl('method-job', 'resume', 'operator');
    const resumed = await s.database.claim('method-job', 'tab-2', 100_000);
    if (resumed.status !== 'claimed') throw new Error('Could not reclaim paused job');
    await runProjectMethodJob(resumed.job, resumed.fence, s.database, {
      readSource: s.publication.readSource,
      learnBrandMarks,
    }, async () => s.project, { assertActive() {} });
  } finally {
    evidenceSpy.mockRestore();
  }

  const { items } = await s.database.listItems('method-job');
  expect(items.length).toBeGreaterThanOrEqual(3);
  expect(items.every(item => item.status === 'skipped' && item.needsCheck === true)).toBe(true);
  expect(items.every(item => item.skipReason === COPY.markCheckFailed)).toBe(true);
  expect(items.every(item => item.methodResult === undefined)).toBe(true);
  expect(items.every(item => item.methodFailureJson?.includes('mark-check-failed'))).toBe(true);
  expect(await s.database.readMethodCandidate('method-job', 0)).toBeNull();
  const loaded = (await s.database.load('method-job')).job;
  expect(loaded?.methodMarkLearning?.status).toBe('failed');
  expect(loaded?.batchSummary).toMatchObject({ processed: 0, skipped: items.length, needsCheck: items.length });
});

it('reuses the persisted learned mark set on a cold resume of an unchanged set without re-learning and keeps staged candidates valid', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  const learnedSet = { templates: [], photos: 3, distinctPhotos: 3 };
  const learnBrandMarks = vi.fn(async () => learnedSet);

  let pauseRequested = false;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      if (!pauseRequested) {
        const { items } = await s.database.listItems('method-job');
        if (items[0]?.status === 'succeeded') {
          pauseRequested = true;
          await s.database.requestControl('method-job', 'pause', 'operator');
        }
      }
    },
  });
  expect(learnBrandMarks).toHaveBeenCalledOnce();
  const beforeCandidate = await s.database.readMethodCandidate('method-job', 0);
  expect(beforeCandidate).not.toBeNull();

  // Simulate a cold resume (fresh module instance with an empty in-memory cache).
  vi.resetModules();
  const { runProjectMethodJob: coldRunProjectMethodJob } = await import('./projectMethodExecutor');
  await s.database.requestControl('method-job', 'resume', 'operator');
  const resumed = await s.database.claim('method-job', 'tab-2', 100_000);
  if (resumed.status !== 'claimed') throw new Error('Could not reclaim paused job');
  await coldRunProjectMethodJob(resumed.job, resumed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, { assertActive() {} });

  expect(learnBrandMarks).toHaveBeenCalledOnce();
  expect((await s.database.load('method-job')).job?.status).toBe('succeeded');
  const afterCandidate = await s.database.readMethodCandidate('method-job', 0);
  expect(afterCandidate?.payloadDigest).toBe(beforeCandidate!.payloadDigest);
  const { items } = await s.database.listItems('method-job');
  expect(items.every(item => item.status === 'succeeded')).toBe(true);
});

it('fails mark learning and withdraws staged candidates if a cold recompute on an unchanged photo set disagrees with the recorded digest', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing method job');
  let learnCalls = 0;
  const learnBrandMarks = vi.fn(async () => {
    learnCalls += 1;
    return learnCalls === 1
      ? { templates: [], photos: 3, distinctPhotos: 3 }
      : { templates: [], photos: 4, distinctPhotos: 4 };
  });

  let pauseRequested = false;
  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, {
    assertActive() {},
    async checkpoint() {
      if (!pauseRequested) {
        const { items } = await s.database.listItems('method-job');
        if (items[0]?.status === 'succeeded') {
          pauseRequested = true;
          await s.database.requestControl('method-job', 'pause', 'operator');
        }
      }
    },
  });
  expect(await s.database.readMethodCandidate('method-job', 0)).not.toBeNull();

  // Evict any persisted markset record from IDB so cold resume must recompute and verify its digest.
  await new Promise<void>((resolve, reject) => {
    const open = s.indexedDb.open(s.databaseName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('methodCandidates', 'readwrite');
      tx.objectStore('methodCandidates').delete('markset:method-job');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });

  vi.resetModules();
  const { runProjectMethodJob: coldRunProjectMethodJob } = await import('./projectMethodExecutor');
  await s.database.requestControl('method-job', 'resume', 'operator');
  const resumed = await s.database.claim('method-job', 'tab-2', 100_000);
  if (resumed.status !== 'claimed') throw new Error('Could not reclaim paused job');
  await coldRunProjectMethodJob(resumed.job, resumed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => s.project, { assertActive() {} });

  expect(learnBrandMarks).toHaveBeenCalledTimes(2);
  const { items } = await s.database.listItems('method-job');
  expect(items.every(item => item.status === 'skipped' && item.needsCheck === true)).toBe(true);
  expect(items.every(item => item.skipReason === COPY.markCheckFailed)).toBe(true);
  expect(items.every(item => item.methodResult === undefined)).toBe(true);
  expect(await s.database.readMethodCandidate('method-job', 0)).toBeNull();
  expect((await s.database.load('method-job')).job?.methodMarkLearning?.status).toBe('failed');
});

it('uses the proof scope learning set during the run when a look was proved on a scope', async () => {
  const s = await methodJobTestSetup();
  // Add an extra unrelated photo to the project that was NOT in the proof scope.
  const unrelatedRef = {
    ...s.project.documents[0]!,
    id: 'unrelated-project-photo',
    title: 'Unrelated photo',
    source: { kind: 'snapshot' as const, tileDocumentId: 'head-unrelated', fidelity: 'editable' as const },
  };
  const largerProject = { ...s.project, documents: [...s.project.documents, unrelatedRef] };
  const scope = s.submission.plan.projectMethod!;
  const proofScopeIds = s.project.documents.map(doc => doc.id);
  const targets = scope.targets.slice(0, 2).map(target => ({ documentRefId: target.documentRefId, source: projectMethodSource(target) }));
  const scopedSubmission = await createProjectMethodSubmission({
    id: 'scoped-mark-job',
    dedupeKey: 'scoped-mark-run',
    project: largerProject,
    version: s.version,
    proof: s.proof,
    targets,
    markLearningDocumentIds: proofScopeIds,
  });
  await s.database.requestControl('method-job', 'cancel', 'tab');
  await s.database.submit(scopedSubmission);

  const claimed = await s.database.claim('scoped-mark-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing scoped job');
  const seenDocIds: string[] = [];
  const learnBrandMarks = vi.fn(async (proj: import('@/lib/library/types').LibraryProject) => {
    seenDocIds.push(...proj.documents.map(doc => doc.id));
    return { templates: [], photos: proj.documents.length, distinctPhotos: proj.documents.length };
  });

  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks,
  }, async () => largerProject, { assertActive() {} });

  expect(learnBrandMarks).toHaveBeenCalledOnce();
  expect(seenDocIds).toEqual(proofScopeIds);
  expect(seenDocIds).not.toContain('unrelated-project-photo');
});

it('refuses silently running with an empty learned mark set when the look was proved with a learned logo', async () => {
  const s = await methodJobTestSetup();
  const scope = s.submission.plan.projectMethod!;
  const targets = scope.targets.map(target => ({ documentRefId: target.documentRefId, source: projectMethodSource(target) }));
  const logoProvedSubmission = await createProjectMethodSubmission({
    id: 'logo-proved-job',
    dedupeKey: 'logo-proved-run',
    project: s.project,
    version: s.version,
    proof: s.proof,
    targets,
    provedWithLearnedMarks: true,
  });
  await s.database.requestControl('method-job', 'cancel', 'tab');
  await s.database.submit(logoProvedSubmission);

  const claimed = await s.database.claim('logo-proved-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Missing logo-proved job');
  const readSource = vi.fn(s.publication.readSource);
  const learnBrandMarks = vi.fn(async () => ({ templates: [], photos: s.project.documents.length, distinctPhotos: s.project.documents.length }));

  await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
    readSource,
    learnBrandMarks,
  }, async () => s.project, { assertActive() {} });

  const { items } = await s.database.listItems('logo-proved-job');
  expect(items.length).toBeGreaterThanOrEqual(2);
  expect(items.every(item => item.status === 'skipped' && item.needsCheck === true)).toBe(true);
  expect(items.every(item => item.skipReason === COPY.markCheckFailed)).toBe(true);
  expect(items.every(item => item.methodResult === undefined)).toBe(true);
  expect(readSource).not.toHaveBeenCalled();
  expect((await s.database.load('logo-proved-job')).job?.methodMarkLearning?.status).toBe('failed');
});

it('computes an order-independent photoSetDigest from stored content identity (not names or thumbnails) within canonical JSON budget on 99+ photos', async () => {
  const s = await methodJobTestSetup();
  const largeThumbA = `data:image/webp;base64,${'A'.repeat(4096)}`;
  const largeThumbB = `data:image/webp;base64,${'B'.repeat(4096)}`;
  const baseDoc = s.project.documents[0]!;
  const makeHandle = (bytes: string, name: string) => ({
    kind: 'file' as const,
    name,
    queryPermission: async () => 'granted' as const,
    getFile: async () => new File([bytes], name, { lastModified: 1_700_000_000_000 }),
  } as unknown as FileSystemFileHandle);
  const extraDocs = Array.from({ length: 96 }, (_, i) => ({
    ...baseDoc,
    id: `extra-doc-${i}`,
    title: `Extra ${i}`,
    thumbnail: largeThumbA,
    source: i === 50
      ? { kind: 'handle' as const, handle: makeHandle('file-content-AAA', 'locker-50.jpg') }
      : { kind: 'snapshot' as const, tileDocumentId: `head-extra-${i}`, fidelity: 'editable' as const },
  }));
  const projectA = {
    ...s.project,
    documents: [
      ...s.project.documents.map(doc => ({ ...doc, thumbnail: largeThumbA })),
      ...extraDocs,
    ],
  };
  // Reordering documents (and targets) must yield the exact same digest.
  const projectReordered = {
    ...projectA,
    documents: [...projectA.documents].reverse(),
  };
  // Changing only thumbnail and title/handle display name (identical bytes) must yield the exact same digest.
  const projectThumbAndNameOnly = {
    ...projectA,
    documents: projectA.documents.map((doc, i) => (
      i === 53
        ? { ...doc, title: 'Renamed Photo', thumbnail: largeThumbB }
        : doc.source.kind === 'handle'
          ? { ...doc, thumbnail: largeThumbB, source: { kind: 'handle' as const, handle: makeHandle('file-content-AAA', 'renamed-50.jpg') } }
          : doc
    )),
  };
  // A different handle file under the SAME name, SAME byte length, SAME lastModified, and SAME thumbnail must yield a DIFFERENT digest.
  const projectDifferentHandleFile = {
    ...projectA,
    documents: projectA.documents.map(doc => (
      doc.source.kind === 'handle'
        ? { ...doc, source: { kind: 'handle' as const, handle: makeHandle('file-content-BBB', 'locker-50.jpg') } }
        : doc
    )),
  };
  // A different snapshot content identity (sourceByteHash / tileDocumentId) under the SAME name and thumbnail must yield a DIFFERENT digest.
  const projectDifferentSnapshot = {
    ...projectA,
    documents: projectA.documents.map((doc, i) => (
      i === 20
        ? { ...doc, source: { kind: 'snapshot' as const, tileDocumentId: 'head-extra-replacement', fidelity: 'editable' as const } }
        : doc
    )),
  };
  const scope = s.submission.plan.projectMethod!;
  const targets = scope.targets.map(target => ({ documentRefId: target.documentRefId, source: projectMethodSource(target) }));
  await s.database.requestControl('method-job', 'cancel', 'tab');

  const runWith = async (id: string, proj: typeof projectA, runTargets = targets) => {
    const sub = await createProjectMethodSubmission({
      id,
      dedupeKey: `run-${id}`,
      project: s.project,
      version: s.version,
      proof: s.proof,
      targets: runTargets,
    });
    await s.database.submit(sub);
    const claimed = await s.database.claim(id, 'tab', 100_000);
    if (claimed.status !== 'claimed') throw new Error(`Missing ${id}`);
    let capturedDigest = '';
    await runProjectMethodJob(claimed.job, claimed.fence, s.database, {
      readSource: s.publication.readSource,
      learnBrandMarks: async (_p, _d, photoSetDigest) => {
        capturedDigest = photoSetDigest;
        return { templates: [], photos: proj.documents.length, distinctPhotos: proj.documents.length };
      },
    }, async () => proj, { assertActive() {} });
    return capturedDigest;
  };

  const digestA = await runWith('set-id-a', projectA);
  const digestReordered = await runWith('set-id-reordered', projectReordered, [...targets].reverse());
  const digestThumbOnly = await runWith('set-id-thumb', projectThumbAndNameOnly);
  const digestDifferentHandle = await runWith('set-id-diff-handle', projectDifferentHandleFile);
  const digestDifferentSnapshot = await runWith('set-id-diff-snapshot', projectDifferentSnapshot);

  expect(digestA).toMatch(/^[a-f0-9]{64}$/);
  expect(digestReordered).toBe(digestA);
  expect(digestThumbOnly).toBe(digestA);
  expect(digestDifferentHandle).not.toBe(digestA);
  expect(digestDifferentSnapshot).not.toBe(digestA);
});

it('round-trips a multi-template high-resolution learned BrandMarkSet through serializeBrandMarkSet/deserializeBrandMarkSet', async () => {
  const { BRAND_MARK_PATCH, deserializeBrandMarkSet, serializeBrandMarkSet } = await import('@/lib/automation/generalImage/methodBrandMarks');
  const patchLen = BRAND_MARK_PATCH.width * BRAND_MARK_PATCH.height;
  // Five high-resolution 768 px-scale templates (~180x60 sample crops each) exceed the old 200k string budget.
  const templates = Array.from({ length: 5 }, (_, i) => ({
    id: `mark-${i + 1}-bottom-right`,
    corner: 'bottom-right' as const,
    witnesses: 10,
    members: 12,
    patchRgba: new Uint8Array(patchLen * 4).fill(180),
    patchInk: new Uint8Array(patchLen).fill(1),
    sample: { width: 180, height: 60, rgba: new Uint8Array(180 * 60 * 4).fill(200) },
    scaleAnchors: [{ widthFraction: 0.22, heightFraction: 0.06, insetXFraction: 0.02, insetYFraction: 0.02, count: 12 }],
  }));
  const json = serializeBrandMarkSet({ photos: 99, distinctPhotos: 99, templates });
  expect(json.length).toBeGreaterThan(200_000);
  const roundTripped = deserializeBrandMarkSet(json);
  expect(roundTripped).not.toBeNull();
  expect(roundTripped?.templates).toHaveLength(5);
  expect(roundTripped?.templates[0]?.sample.width).toBe(180);
});

it('enforces a hard 2.5 MB cap directly at detached mark-set storage', async () => {
  const s = await methodJobTestSetup();
  const claimed = await s.database.claim('method-job', 'tab', 100_000);
  if (claimed.status !== 'claimed') throw new Error('Expected claimed job');
  const { sha256Text } = await import('@/lib/automation/core/digest');
  const photoSetDigest = 'a'.repeat(64);

  // Reviewer construction: 2,500,001 bytes passed directly to storage with a valid digest must be refused.
  const oversized = 'x'.repeat(2_500_001);
  const oversizedDigest = await sha256Text(oversized);
  const refused = await s.database.recordProjectMethodMarkLearning(
    claimed.job.id,
    claimed.fence,
    { status: 'ok', photoSetDigest, markSetDigest: oversizedDigest },
    false,
    oversized,
  );
  expect(refused).toEqual({ status: 'invalid-transition' });
  expect(await s.database.readProjectMethodMarkSetJson(claimed.job.id)).toBeNull();

  // Exactly 2,500,000 bytes with matching digest is accepted and readable.
  const atCap = 'x'.repeat(2_500_000);
  const atCapDigest = await sha256Text(atCap);
  const accepted = await s.database.recordProjectMethodMarkLearning(
    claimed.job.id,
    claimed.fence,
    { status: 'ok', photoSetDigest, markSetDigest: atCapDigest },
    false,
    atCap,
  );
  expect(accepted.status).toBe('updated');
  expect(await s.database.readProjectMethodMarkSetJson(claimed.job.id)).toBe(atCap);
});

it('R4 cold-resumes a main-era run with the exact same learned-set digest when detached mark-set payload is unavailable', async () => {
  const { sha256Bytes, sha256Text } = await import('@/lib/automation/core/digest');
  const { downsamplePixelBuffer } = await import('@/lib/library/projectDocuments');
  const { BRAND_MARK_LEARN_MAX_EDGE, createBrandMarkLearner, serializeBrandMarkSet } = methodBrandMarks;

  // Build 3 distinct 1000x1000 studio product photos with a shared corner mark (non-integer 1000 -> 768 downscale).
  const paintBox = (rgba: Uint8Array, w: number, x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]) => {
    for (let y = y0; y < y0 + rh; y++) {
      for (let x = x0; x < x0 + rw; x++) {
        const p = (y * w + x) * 4;
        rgba[p] = rgb[0]; rgba[p + 1] = rgb[1]; rgba[p + 2] = rgb[2]; rgba[p + 3] = 255;
      }
    }
  };
  const productShapes = [
    { x: 240, y: 80, w: 320, h: 720, rgb: [52, 74, 118] as const },
    { x: 220, y: 140, w: 660, h: 520, rgb: [148, 86, 54] as const },
    { x: 390, y: 120, w: 280, h: 660, rgb: [44, 128, 82] as const },
  ];
  const makePhoto = async (idx: number): Promise<LocalMethodSource> => {
    const w = 1000, h = 1000;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    const sh = productShapes[idx]!;
    paintBox(rgba, w, sh.x, sh.y, sh.w, sh.h, sh.rgb);
    // Shared corner wordmark with fine 3-px strokes on white (sensitive to 1000->768 resampling filter choice).
    for (let k = 0; k < 8; k++) {
      paintBox(rgba, w, 30 + k * 24, 902, 14, 24, [28, 46, 84]);
      paintBox(rgba, w, 34 + k * 24, 907, 6, 14, [255, 255, 255]);
    }
    paintBox(rgba, w, 30, 932, 186, 4, [28, 46, 84]);
    for (let k = 0; k < 14; k++) {
      paintBox(rgba, w, 30 + k * 13, 942, 7, 10, [110, 118, 130]);
    }
    const digest = await sha256Bytes(rgba);
    return {
      width: w, height: h, rgba, identity: `cold-${idx}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
      originalByteDigest: digest, originalByteLength: rgba.byteLength,
    };
  };
  const mainPushBin = (src: { width: number; height: number; data: Uint8Array }, maxEdge: number) => {
    const scale = maxEdge / Math.max(src.width, src.height);
    const dstW = Math.round(src.width * scale), dstH = Math.round(src.height * scale);
    const dstCount = dstW * dstH;
    const accR = new Uint32Array(dstCount), accG = new Uint32Array(dstCount), accB = new Uint32Array(dstCount), accA = new Uint32Array(dstCount), accN = new Uint32Array(dstCount);
    for (let sy = 0; sy < src.height; sy++) {
      const dyOff = Math.min(dstH - 1, Math.floor((sy * dstH) / src.height)) * dstW;
      for (let sx = 0; sx < src.width; sx++) {
        const dx = Math.min(dstW - 1, Math.floor((sx * dstW) / src.width));
        const sp = (sy * src.width + sx) * 4, d = dyOff + dx, a = src.data[sp + 3]!;
        if (a > 0) { accR[d] = accR[d]! + src.data[sp]! * a; accG[d] = accG[d]! + src.data[sp + 1]! * a; accB[d] = accB[d]! + src.data[sp + 2]! * a; accA[d] = accA[d]! + a; }
        accN[d] = accN[d]! + 1;
      }
    }
    const out = new Uint8Array(dstCount * 4);
    for (let i = 0; i < dstCount; i++) {
      const ta = accA[i]!, n = accN[i]!;
      if (!ta || !n) continue;
      out[i * 4] = Math.round(accR[i]! / ta); out[i * 4 + 1] = Math.round(accG[i]! / ta);
      out[i * 4 + 2] = Math.round(accB[i]! / ta); out[i * 4 + 3] = Math.round(ta / n);
    }
    return { width: dstW, height: dstH, rgba: out };
  };

  const photos = await Promise.all([0, 1, 2].map(makePhoto));
  const s = await methodJobTestSetup();
  const { handBuiltMethodVersion } = await import('@/ui/projects/project-methods-lazy/projectMethodHandBuilt');
  const { acceptMethodSampleTrial, createMethodSampleProof, runMethodSampleTrial } = await import('@/lib/automation/generalImage/methodSampleProof');
  const base = await handBuiltMethodVersion({
    name: 'Cold Resume 1000', request: 'White square 1000', margin: 0.05, background: '#ffffff', shadow: 'keep',
    size: { width: 1000, height: 1000 }, maxEnlargement: 1.5, logos: { policy: 'remove' },
  });

  // Compute the exact main-era learned-set digest from main's 768 px push-binning downsampler.
  const mainLearner = createBrandMarkLearner();
  for (const p of photos) mainLearner.add(mainPushBin({ width: p.width, height: p.height, data: p.rgba }, BRAND_MARK_LEARN_MAX_EDGE));
  const mainSet = mainLearner.finish();
  expect(mainSet.templates.length).toBeGreaterThanOrEqual(1);
  const mainSetDigest = await sha256Text(serializeBrandMarkSet(mainSet));

  const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');
  const witnesses = await Promise.all(photos.map(async p => (await methodSampleWitness(p.identity, p))!));
  const proofTrials = await Promise.all(photos.map(async (p, idx) => {
    const ev = await methodBrandMarks.buildLocalMethodMarkEvidence(p, mainSet);
    const trial = await runMethodSampleTrial(base, witnesses[idx]!, { ...p, markEvidence: ev }, {});
    if (!trial || !await acceptMethodSampleTrial(trial)) {
      throw new Error(`Unexpected proof trial failure for ${p.identity}: ${trial?.result.receipt.failures.join(',')}`);
    }
    return trial;
  }));
  const removeProof = await createMethodSampleProof(
    { version: base, parameters: {}, samples: witnesses },
    proofTrials,
  );
  if (!removeProof) throw new Error('Expected proof');
  const targets = witnesses.map(witness => ({ documentRefId: witness.id, source: witness }));
  const proj = {
    ...s.project,
    documents: photos.map((p, idx) => ({
      thumbnail: null, id: p.identity, title: `Photo ${idx}`, addedAt: 1, width: p.width, height: p.height, layerCount: 1,
      revisionAtAdd: 1, source: { kind: 'snapshot' as const, tileDocumentId: `cold-tile-${idx}`, fidelity: 'editable' as const }, versions: [],
    })),
  };
  const sub = await createProjectMethodSubmission({
    id: 'cold-resume-job', dedupeKey: 'cold-resume', project: proj, version: base, proof: removeProof, targets,
  });
  await s.database.submit(sub);

  const firstClaim = await s.database.claim('cold-resume-job', 'tab-1', 100_000);
  if (firstClaim.status !== 'claimed') throw new Error('Expected claim');
  let learnedCalls = 0;
  let capturedPhotoSetDigest = '';
  const readPhoto = async (_p: typeof s.project, id: string) => photos.find(p => p.identity === id)!;
  let pausedOnce = false;
  await runProjectMethodJob(firstClaim.job, firstClaim.fence, s.database, {
    readSource: readPhoto,
    learnBrandMarks: async (_p, _d, photoSetDigest) => {
      learnedCalls++;
      capturedPhotoSetDigest = photoSetDigest;
      const learner = createBrandMarkLearner();
      for (const p of photos) {
        const fitted = downsamplePixelBuffer({ width: p.width, height: p.height, data: p.rgba }, BRAND_MARK_LEARN_MAX_EDGE);
        learner.add({ width: fitted.width, height: fitted.height, rgba: fitted.data });
      }
      return learner.finish();
    },
  }, async () => proj, {
    assertActive() {},
    checkpoint: async () => {
      if (!pausedOnce) {
        const cur = (await s.database.load('cold-resume-job')).job;
        if ((cur?.batchSummary?.nextOrdinal ?? 0) >= 1) {
          pausedOnce = true;
          await s.database.requestControl('cold-resume-job', 'pause', 'tab-1');
        }
      }
    },
  });
  expect(learnedCalls).toBe(1);
  const pausedJob = (await s.database.load('cold-resume-job')).job!;
  expect(pausedJob.status).toBe('paused');
  expect(pausedJob.methodMarkLearning).toEqual({ status: 'ok', photoSetDigest: capturedPhotoSetDigest, markSetDigest: mainSetDigest });
  expect((await s.database.listItems('cold-resume-job')).items[0]!.status).toBe('succeeded');

  // Now simulate a true cold resume of a job stored on main: main's markSetDigest is recorded on the job,
  // detached markSet payload is unavailable, and item 0 is already staged from before the reload.
  const coldDb = new Proxy(s.database, {
    get(target, prop, receiver) {
      if (prop === 'readProjectMethodMarkSetJson') return async () => null;
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  // Evict any in-memory entry by using a fresh job with mainSetDigest recorded directly and no detached payload.
  const coldSub = await createProjectMethodSubmission({
    id: 'cold-resume-job-2', dedupeKey: 'cold-resume-2', project: proj, version: base, proof: removeProof, targets,
  });
  await s.database.submit(coldSub);
  const coldClaim = await s.database.claim('cold-resume-job-2', 'tab-cold', 100_000);
  if (coldClaim.status !== 'claimed') throw new Error('Expected cold claim');
  expect(await s.database.recordProjectMethodMarkLearning(
    'cold-resume-job-2',
    coldClaim.fence,
    { status: 'ok', photoSetDigest: capturedPhotoSetDigest, markSetDigest: mainSetDigest },
    false,
    null,
  )).toMatchObject({ status: 'updated' });
  // Stage item 0 before cold resume so we verify it is NOT withdrawn on resume.
  await s.database.beginItem('cold-resume-job-2', coldClaim.fence, 0);
  const ev0 = await methodBrandMarks.buildLocalMethodMarkEvidence(photos[0]!, mainSet);
  const res0 = await runLocalMethod(base.definition, { ...photos[0]!, markEvidence: ev0 }, removeProof.parameters);
  if (res0.status !== 'checks-passed') throw new Error(`Expected photo 0 checks-passed, got ${res0.receipt.failures.join(',')}`);
  const rec0 = await createMethodCandidateRecord('cold-resume-job-2', 0, res0);
  expect(await s.database.stageMethodCandidate('cold-resume-job-2', coldClaim.fence, rec0)).toMatchObject({ status: 'updated' });

  let coldLearnCalls = 0;
  const refreshedCold = (await s.database.load('cold-resume-job-2')).job!;
  await runProjectMethodJob(refreshedCold, coldClaim.fence, coldDb, {
    readSource: readPhoto,
    learnBrandMarks: async () => {
      coldLearnCalls++;
      const learner = createBrandMarkLearner();
      for (const p of photos) {
        const fitted = downsamplePixelBuffer({ width: p.width, height: p.height, data: p.rgba }, BRAND_MARK_LEARN_MAX_EDGE);
        learner.add({ width: fitted.width, height: fitted.height, rgba: fitted.data });
      }
      return learner.finish();
    },
  }, async () => proj, { assertActive() {} });

  expect(coldLearnCalls).toBe(1);
  const finalJob = (await s.database.load('cold-resume-job-2')).job!;
  expect(finalJob.methodMarkLearning).toEqual({ status: 'ok', photoSetDigest: capturedPhotoSetDigest, markSetDigest: mainSetDigest });
  const finalItems = (await s.database.listItems('cold-resume-job-2')).items;
  expect(finalItems.map(item => item.status)).toEqual(['succeeded', 'succeeded', 'succeeded']);
  expect(await s.database.readMethodCandidate('cold-resume-job-2', 0)).not.toBeNull();
}, 90_000); // Measured up to 22.3 s in taskpolicy -b; 90 s leaves headroom under heavy parallel load.

describe('Ruling 5: opens one sandbox session per capability per batch job, records verdict name on fail, and closes sessions in finally on completion, pause, or error', () => {
  let IDBFactoryCtor: typeof import('fake-indexeddb').IDBFactory;
  let AutomationJobsDatabaseCtor: typeof import('./database').AutomationJobsDatabase;
  let baseVersion: Awaited<ReturnType<typeof sampleTestVersion>>;
  let capVersion: Awaited<ReturnType<typeof sampleTestVersion>>;
  let proof: Awaited<ReturnType<typeof sampleTestProof>>['proof'];
  let project: import('@/lib/library/types').LibraryProject;
  let targets: Parameters<typeof createProjectMethodSubmission>[0]['targets'];
  let readSource: (_project: import('@/lib/library/types').LibraryProject, id: string) => Promise<LocalMethodSource>;
  // Protocol ceiling (1000 ms) so sandbox startup under load gets a 4 s init-timeout instead of 2 s.
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 1_000 };

  beforeAll(async () => {
    const [{ IDBFactory }, { sha256Bytes }, { methodSampleWitness }, { AutomationJobsDatabase }] = await Promise.all([
      import('fake-indexeddb'),
      import('@/lib/automation/core/digest'),
      import('@/lib/automation/generalImage/methodSampleProof'),
      import('./database'),
    ]);
    IDBFactoryCtor = IDBFactory;
    AutomationJobsDatabaseCtor = AutomationJobsDatabase;

    baseVersion = await sampleTestVersion();
    if (baseVersion.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');

    // Verdict capability passes for the 3 sample photos (widths 80, 90, 100) and fails on the 4th batch photo (width 120).
    const verdictCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-verdict-110',
      name: 'Hold Wide Photo',
      sentence: 'Holds photos wider than 110 px for manual check.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: 'function run(photo, std, summary) { const o = std.u8(2); if (photo.width >= 110) { o[0] = 0; o[1] = 4; } else { o[0] = 1; o[1] = 0; } return o; }',
      proofDigest: '1'.repeat(64),
    });
    const measureCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-measure-width',
      name: 'Measure Width',
      sentence: 'Measures photo width.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'measurement',
      measurementSpec: { count: 1, min: 0, max: 10000 },
      limits,
      source: 'function run(photo, std, summary) { const o = std.f64(1); o[0] = photo.width; return o; }',
      proofDigest: '2'.repeat(64),
    });

    const capDef = {
      ...baseVersion.definition,
      artifact: { ...baseVersion.definition.artifact, capabilities: [measureCap, verdictCap] },
    };
    capVersion = {
      ...baseVersion,
      definition: capDef,
      contentDigest: await digestGeneralImageMethodDefinition(capDef),
    };
    const proven = await sampleTestProof(capVersion, 3, {
      openCapabilitySandbox: def => openNodeCapabilitySandbox(def),
    });
    proof = proven.proof;

    const makeWide = async (): Promise<LocalMethodSource> => {
      const width = 120, height = 80;
      const rgba = new Uint8Array(width * height * 4);
      for (let y = 20; y < 60; y++) for (let x = 30; x < 90; x++) rgba.set([95, 100, 120, 255], (y * width + x) * 4);
      return {
        width, height, rgba, identity: 'photo-wide', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
        originalByteDigest: await sha256Bytes(rgba),
      };
    };
    const allSources = [...proven.sources, await makeWide()];
    project = {
      id: 'cap-project',
      name: 'Cap Photos',
      createdAt: 1,
      updatedAt: 1,
      documents: allSources.map((source, index) => ({
        thumbnail: null,
        id: source.identity,
        title: `Photo ${index}`,
        addedAt: 1,
        width: source.width,
        height: source.height,
        layerCount: 1,
        revisionAtAdd: 1,
        source: { kind: 'snapshot' as const, tileDocumentId: `head-${index}`, fidelity: 'editable' as const },
        versions: [],
      })),
    };
    const witnesses = await Promise.all(allSources.map(src => methodSampleWitness(src.identity, src)));
    targets = witnesses.map((src, i) => ({ documentRefId: allSources[i]!.identity, source: src! }));
    readSource = async (_project, id) => allSources.find(src => src.identity === id)!;
  }, 30_000);

  it('opens and closes one session per capability across the batch and holds failing verdicts by name', async () => {
    const openCalls: string[] = [];
    const closeCalls: string[] = [];
    const executeCounts = new Map<string, number>();
    const trackedOpen = async (def: Parameters<typeof openNodeCapabilitySandbox>[0]) => {
      openCalls.push(def.capabilityId);
      const real = openNodeCapabilitySandbox(def);
      return {
        reduceSet: real.reduceSet.bind(real),
        executePhoto: async (photo: Parameters<typeof real.executePhoto>[0], summary?: Uint8Array) => {
          executeCounts.set(def.capabilityId, (executeCounts.get(def.capabilityId) ?? 0) + 1);
          return real.executePhoto(photo, summary);
        },
        close: async () => {
          closeCalls.push(def.capabilityId);
          await real.close();
        },
      };
    };

    const db1 = new AutomationJobsDatabaseCtor({ indexedDb: new IDBFactoryCtor(), databaseName: `cap-${crypto.randomUUID()}`, readProject: async () => project });
    const sub1 = await createProjectMethodSubmission({ id: 'cap-job-1', dedupeKey: 'cap-1', project, version: capVersion, proof, targets });
    await db1.submit(sub1);
    const coord1 = new AutomationJobCoordinator({
      database: db1,
      ownerId: 'tab',
      getRuntime: () => null,
      getProject: async () => project,
      projectMethod: { readSource, openCapabilitySandbox: trackedOpen },
    });
    await coord1.runNext();

    expect((await db1.load('cap-job-1')).job?.status).toBe('succeeded');
    expect(openCalls).toEqual(['cap-measure-width', 'cap-verdict-110']);
    expect(closeCalls).toEqual(['cap-measure-width', 'cap-verdict-110']);
    expect(executeCounts.get('cap-measure-width')).toBe(4);
    expect(executeCounts.get('cap-verdict-110')).toBe(4);

    const items1 = (await db1.listItems('cap-job-1')).items;
    expect(items1.map(i => i.status)).toEqual(['succeeded', 'succeeded', 'succeeded', 'skipped']);
    expect(items1[3]?.skipReason).toBe('Hold Wide Photo');
  });

  it('closes earlier capability sessions in finally when a later capability fails to open', async () => {
    const openCalls2: string[] = [];
    const closeCalls2: string[] = [];
    const partialFailOpen = async (def: Parameters<typeof openNodeCapabilitySandbox>[0]) => {
      openCalls2.push(def.capabilityId);
      if (def.capabilityId === 'cap-verdict-110') throw new Error('sandbox-boot-failed');
      const real = openNodeCapabilitySandbox(def);
      return {
        reduceSet: real.reduceSet.bind(real),
        executePhoto: real.executePhoto.bind(real),
        close: async () => {
          closeCalls2.push(def.capabilityId);
          await real.close();
        },
      };
    };
    const db2 = new AutomationJobsDatabaseCtor({ indexedDb: new IDBFactoryCtor(), databaseName: `cap-${crypto.randomUUID()}`, readProject: async () => project });
    const sub2 = await createProjectMethodSubmission({ id: 'cap-job-2', dedupeKey: 'cap-2', project, version: capVersion, proof, targets });
    await db2.submit(sub2);
    const coord2 = new AutomationJobCoordinator({
      database: db2,
      ownerId: 'tab',
      getRuntime: () => null,
      getProject: async () => project,
      projectMethod: { readSource, openCapabilitySandbox: partialFailOpen },
    });
    await coord2.runNext();
    expect((await db2.load('cap-job-2')).job?.status).toBe('failed');
    expect(openCalls2).toEqual(['cap-measure-width', 'cap-verdict-110']);
    expect(closeCalls2).toEqual(['cap-measure-width']);
  });

  it('closes every opened capability session in finally when paused mid-batch', async () => {
    const closeCalls3: string[] = [];
    let reads3 = 0;
    const db3 = new AutomationJobsDatabaseCtor({ indexedDb: new IDBFactoryCtor(), databaseName: `cap-${crypto.randomUUID()}`, readProject: async () => project });
    const sub3 = await createProjectMethodSubmission({ id: 'cap-job-3', dedupeKey: 'cap-3', project, version: capVersion, proof, targets });
    await db3.submit(sub3);
    const coord3 = new AutomationJobCoordinator({
      database: db3,
      ownerId: 'tab',
      getRuntime: () => null,
      getProject: async () => project,
      projectMethod: {
        readSource: async (p, id) => {
          reads3++;
          const src = await readSource(p, id);
          if (reads3 === 1) await db3.requestControl('cap-job-3', 'pause', 'tab');
          return src;
        },
        openCapabilitySandbox: async def => {
          const real = openNodeCapabilitySandbox(def);
          return {
            reduceSet: real.reduceSet.bind(real),
            executePhoto: real.executePhoto.bind(real),
            close: async () => {
              closeCalls3.push(def.capabilityId);
              await real.close();
            },
          };
        },
      },
    });
    await coord3.runNext();
    expect((await db3.load('cap-job-3')).job?.status).toBe('paused');
    expect(closeCalls3).toEqual(['cap-measure-width', 'cap-verdict-110']);
  });

  it('stops a persisted job with a stale capability runtimeDigest before opening sandboxes or reading photos', async () => {
    if (baseVersion.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
    const staleCap = await buildMethodCapabilityBinding({
      capabilityId: 'cap-verdict-110',
      name: 'Hold Wide Photo',
      sentence: 'Holds photos wider than 110 px.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: 'f'.repeat(64),
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits,
      source: 'function run(photo, std, summary) { return { pass: photo.width <= 110, score: photo.width <= 110 ? 1 : 0, reasonText: "wide" }; }',
      proofDigest: '1'.repeat(64),
    });
    const staleCapDef = { ...baseVersion.definition, artifact: { ...baseVersion.definition.artifact, capabilities: [staleCap] } };
    const staleCapVersion = {
      ...baseVersion,
      definition: staleCapDef,
      contentDigest: await digestGeneralImageMethodDefinition(staleCapDef),
    };
    const sub1 = await createProjectMethodSubmission({ id: 'cap-job-1', dedupeKey: 'cap-1', project, version: capVersion, proof, targets });
    const staleScope = sub1.plan.projectMethod!;
    const staleSub = {
      ...sub1,
      id: 'cap-job-stale',
      dedupeKey: 'cap-stale',
      plan: {
        ...sub1.plan,
        projectMethod: {
          ...staleScope,
          versionJson: methodJobJson(staleCapVersion),
          proofJson: methodJobJson({ ...proof, methodContentDigest: staleCapVersion.contentDigest }),
        },
      },
    };
    const openCalls4 = vi.fn();
    const readSource4 = vi.fn(readSource);
    const db4 = new AutomationJobsDatabaseCtor({ indexedDb: new IDBFactoryCtor(), databaseName: `cap-${crypto.randomUUID()}`, readProject: async () => project });
    await db4.submit(staleSub);
    const coord4 = new AutomationJobCoordinator({
      database: db4,
      ownerId: 'tab',
      getRuntime: () => null,
      getProject: async () => project,
      projectMethod: { readSource: readSource4, openCapabilitySandbox: openCalls4 },
    });
    await coord4.runNext();
    expect((await db4.load('cap-job-stale')).job).toMatchObject({ status: 'failed', outcome: { error: COPY.staleLook } });
    expect(openCalls4).not.toHaveBeenCalled();
    expect(readSource4).not.toHaveBeenCalled();
  });
});

it('wires batch capabilitySessions into production subjectEvidence ports for pre-subject and post-subject capabilities', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  const { AutomationJobsDatabase } = await import('./database');
  const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');
  const { browserProjectMethodSubjectEvidence } = await import('@/ui/projects/project-methods-lazy/projectMethodBrowserSubject');
  const { projectMethodSubjectEvidence } = await import('@/ui/projects/project-methods-lazy/projectMethodSamConnection');

  const baseVersion = await sampleTestVersion();
  if (baseVersion.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;

  const preCap = await buildMethodCapabilityBinding({
    capabilityId: 'cap-pre-edge-tag',
    name: 'Remove Edge Tag',
    sentence: 'Excludes a small tag touching the photo border before subject separation.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-subject',
    inputKind: 'photo-rgba8',
    outputKind: 'exclusion-mask',
    regionBound: { scope: 'border-band', maxChangedFraction: 0.15 },
    limits,
    source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }',
    proofDigest: '3'.repeat(64),
  });
  const postCap = await buildMethodCapabilityBinding({
    capabilityId: 'cap-post-subject',
    name: 'Refine Product Mask',
    sentence: 'Provides a refined product mask after subject separation.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'post-subject',
    inputKind: 'photo-rgba8',
    outputKind: 'subject-mask',
    regionBound: { scope: 'full-frame', maxChangedFraction: 0.7 },
    limits,
    source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }',
    proofDigest: '4'.repeat(64),
  });

  const capDef = {
    ...baseVersion.definition,
    artifact: { ...baseVersion.definition.artifact, capabilities: [preCap, postCap] },
  };
  const capVersion = {
    ...baseVersion,
    definition: capDef,
    contentDigest: await digestGeneralImageMethodDefinition(capDef),
  };
  const { proof: baseProof, sources } = await sampleTestProof(baseVersion);
  const capProof = { ...baseProof, methodContentDigest: capVersion.contentDigest };

  // Build a photo with a dark product in the center and a small dark mark touching the top-left border
  // (0..9, 0..3 — 40 px, below the 64-px second-product floor, yet 12.5% top-edge contact) so without
  // pre-subject exclusion in resolveMethodSubject, classical separation refuses with 'cropped-at-source-frame'.
  const photo0 = { ...sources[0]!, rgba: sources[0]!.rgba.slice() };
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 10; x++) {
      const p = (y * photo0.width + x) * 4;
      photo0.rgba[p] = 20;
      photo0.rgba[p + 1] = 20;
      photo0.rgba[p + 2] = 20;
      photo0.rgba[p + 3] = 255;
    }
  }
  const project: import('@/lib/library/types').LibraryProject = {
    id: 'proj-cap-subject',
    name: 'Subject Cap Wiring',
    createdAt: 1,
    updatedAt: 1,
    documents: [{
      id: photo0.identity,
      title: 'Edge Tag Photo',
      width: photo0.width,
      height: photo0.height,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 1,
      source: { kind: 'snapshot', tileDocumentId: 'head-0', fidelity: 'editable' },
      versions: [],
    }],
  };
  const witness0 = (await methodSampleWitness(photo0.identity, photo0))!;
  const sub = await createProjectMethodSubmission({
    id: 'cap-subject-job',
    dedupeKey: 'cap-subject-job',
    project,
    version: capVersion,
    proof: capProof,
    targets: [{ documentRefId: photo0.identity, source: witness0 }],
    browserOnly: true,
  });

  const preExecCalls: string[] = [];
  const postExecCalls: string[] = [];
  const openCapabilitySandbox = vi.fn(async (def: { readonly capabilityId: string }) => ({
    reduceSet: async () => { throw new Error('unused'); },
    executePhoto: async (photo: { readonly width: number; readonly height: number }) => {
      if (def.capabilityId === preCap.capabilityId) {
        preExecCalls.push(def.capabilityId);
        const mask = new Uint8Array(photo.width * photo.height);
        for (let y = 0; y < 4; y++) {
          for (let x = 0; x < 10; x++) mask[y * photo.width + x] = 255;
        }
        return {
          result: { kind: 'exclusion-mask' as const, mask, nonZeroPixels: 40, changedFraction: 40 / mask.length },
          elapsedMs: 1,
          usedBytes: mask.byteLength,
          fuelRemaining: 100,
        };
      }
      postExecCalls.push(def.capabilityId);
      const empty = new Uint8Array(photo.width * photo.height);
      return {
        result: { kind: 'subject-mask' as const, mask: empty, nonZeroPixels: 0, changedFraction: 0 },
        elapsedMs: 1,
        usedBytes: empty.byteLength,
        fuelRemaining: 100,
      };
    },
    close: async () => {},
  }));

  const db = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `cap-subj-${crypto.randomUUID()}`, readProject: async () => project });
  await db.submit(sub);
  const browserSpy = vi.fn(browserProjectMethodSubjectEvidence);
  const coord = new AutomationJobCoordinator({
    database: db,
    ownerId: 'tab',
    getRuntime: () => null,
    getProject: async () => project,
    projectMethod: {
      readSource: async () => photo0,
      browserSubjectEvidence: browserSpy,
      subjectEvidence: projectMethodSubjectEvidence,
      openCapabilitySandbox,
    },
  });
  await coord.runNext();

  expect(browserSpy).toHaveBeenCalledTimes(1);
  // Pre-subject exclusion must have executed inside browserProjectMethodSubjectEvidence -> resolveMethodSubject
  // using the batch capabilitySessions so the border tag did not trigger 'cropped-at-source-frame'.
  const item0 = (await db.listItems('cap-subject-job')).items[0]!;
  expect(item0.status).toBe('succeeded');
  // Post-subject capability also ran inside resolveMethodSubject (using the same session, no extra opens).
  expect(openCapabilitySandbox).toHaveBeenCalledTimes(2);
  expect(preExecCalls.length).toBeGreaterThanOrEqual(1);
  expect(postExecCalls.length).toBeGreaterThanOrEqual(2);
});

it('computes photo-and-set-summary rasters from the whole project photo set even on a single-photo scoped job', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  const { AutomationJobsDatabase } = await import('./database');
  const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');

  const baseVersion = await sampleTestVersion();
  if (baseVersion.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
  const setCap = await buildMethodCapabilityBinding({
    capabilityId: 'cap-project-set-consensus',
    name: 'Project Set Consensus',
    sentence: 'Checks a set summary computed over the whole project photo set.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-and-set-summary',
    outputKind: 'verdict',
    limits,
    setReducerSource: 'function reduceSet(rasters, std) { const o = std.u8(2); o[0] = rasters.count >= 3 ? 1 : 0; o[1] = rasters.count; return o; }',
    source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = summary && summary[0] === 1 ? 1 : 0; o[1] = o[0] ? 0 : 1; return o; }',
    proofDigest: '5'.repeat(64),
  });
  const capDef = { ...baseVersion.definition, artifact: { ...baseVersion.definition.artifact, capabilities: [setCap] } };
  const capVersion = { ...baseVersion, definition: capDef, contentDigest: await digestGeneralImageMethodDefinition(capDef) };
  const { proof: baseProof, sources } = await sampleTestProof(baseVersion);
  const capProof = { ...baseProof, methodContentDigest: capVersion.contentDigest };

  // Project has 3 photos, but the job targets ONLY 1 photo (as in "Apply to 1 New Photo" / "Retry Photo").
  const project: import('@/lib/library/types').LibraryProject = {
    id: 'proj-set-scope',
    name: 'Scoped Set Summary',
    createdAt: 1,
    updatedAt: 1,
    documents: sources.map((source, index) => ({
      id: source.identity,
      title: `Photo ${index}`,
      width: source.width,
      height: source.height,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `head-${index}`, fidelity: 'editable' as const },
      versions: [],
    })),
  };
  const witness0 = (await methodSampleWitness(sources[0]!.identity, sources[0]!))!;
  const sub = await createProjectMethodSubmission({
    id: 'scoped-set-job',
    dedupeKey: 'scoped-set-job',
    project,
    version: capVersion,
    proof: capProof,
    targets: [{ documentRefId: sources[0]!.identity, source: witness0 }],
  });

  const observedCounts: number[] = [];
  const openCapabilitySandbox = vi.fn(async () => ({
    reduceSet: async (rasters: { readonly count: number }) => {
      observedCounts.push(rasters.count);
      const summary = new Uint8Array([rasters.count >= 3 ? 1 : 0, rasters.count]);
      return { summary, elapsedMs: 1, usedBytes: 2, fuelRemaining: 100 };
    },
    executePhoto: async (_photo: unknown, summary?: Uint8Array) => {
      const ok = Boolean(summary && summary[0] === 1);
      return {
        result: { kind: 'verdict' as const, pass: ok, reasonCode: ok ? 0 : 1, reasonText: ok ? '' : 'too-few' },
        elapsedMs: 1,
        usedBytes: 2,
        fuelRemaining: 100,
      };
    },
    close: async () => {},
  }));

  const db = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `set-scope-${crypto.randomUUID()}`, readProject: async () => project });
  await db.submit(sub);
  const coord = new AutomationJobCoordinator({
    database: db,
    ownerId: 'tab',
    getRuntime: () => null,
    getProject: async () => project,
    projectMethod: {
      readSource: async (_proj, id) => sources.find(s => s.identity === id)!,
      openCapabilitySandbox,
    },
  });
  await coord.runNext();

  expect(observedCounts).toEqual([3]);
  expect((await db.listItems('scoped-set-job')).items[0]?.status).toBe('succeeded');
});

it('records failedCapability and appliedCapabilities in batch job receipts and skips disabled capabilities without opening sandboxes', async () => {
  const { IDBFactory } = await import('fake-indexeddb');
  const { AutomationJobsDatabase } = await import('./database');
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { methodSampleWitness } = await import('@/lib/automation/generalImage/methodSampleProof');
  const { sampleTestProof, sampleTestVersion } = await import('@/lib/automation/generalImage/methodSampleTestFixtures');

  const base = await sampleTestVersion();
  if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 };
  const disabledCap = await buildMethodCapabilityBinding({
    capabilityId: 'cap-disabled-step',
    name: 'Disabled hold',
    sentence: 'Would hold every photo if enabled.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 0; o[1] = 2; return o; }',
    proofDigest: '1'.repeat(64),
    enabled: false,
  });
  const activeCap = await buildMethodCapabilityBinding({
    capabilityId: 'cap-active-check',
    name: 'Check photo quality',
    sentence: 'Passes clean photos and holds wide ones.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }',
    proofDigest: '2'.repeat(64),
  });
  const { proof: baseProof, sources } = await sampleTestProof(base);
  const project = {
    id: 'prov-proj',
    name: 'Provenance',
    createdAt: 1,
    updatedAt: 1,
    documents: sources.map((source, index) => ({
      id: source.identity,
      title: `Photo ${index}`,
      width: source.width,
      height: source.height,
      layerCount: 1,
      thumbnail: null,
      addedAt: 1,
      revisionAtAdd: 1,
      source: { kind: 'snapshot' as const, tileDocumentId: `head-${index}`, fidelity: 'editable' as const },
      versions: [],
    })),
  };
  const witness0 = (await methodSampleWitness(sources[0]!.identity, sources[0]!))!;
  const witness1 = (await methodSampleWitness(sources[1]!.identity, sources[1]!))!;

  // 1. All-disabled look opens zero sandboxes and passes.
  const disabledDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [disabledCap] } };
  const disabledVersion = { ...base, definition: disabledDef, contentDigest: await digestGeneralImageMethodDefinition(disabledDef) };
  const disabledSub = await createProjectMethodSubmission({
    id: 'disabled-cap-job',
    dedupeKey: 'disabled-cap-job',
    project,
    version: disabledVersion,
    proof: { ...baseProof, methodContentDigest: disabledVersion.contentDigest },
    targets: [{ documentRefId: sources[0]!.identity, source: witness0 }],
  });
  const openSpyDisabled = vi.fn();
  const dbDisabled = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `dis-${crypto.randomUUID()}`, readProject: async () => project });
  await dbDisabled.submit(disabledSub);
  const coordDisabled = new AutomationJobCoordinator({
    database: dbDisabled,
    ownerId: 'tab',
    getRuntime: () => null,
    getProject: async () => project,
    projectMethod: { readSource: async (_proj, id) => sources.find(s => s.identity === id)!, openCapabilitySandbox: openSpyDisabled },
  });
  await coordDisabled.runNext();
  expect(openSpyDisabled).not.toHaveBeenCalled();
  expect((await dbDisabled.listItems('disabled-cap-job')).items[0]?.status).toBe('succeeded');

  // 2. Active step records `appliedCapabilities` on passing item and `failedCapability` on held item.
  const activeDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [activeCap] } };
  const activeVersion = { ...base, definition: activeDef, contentDigest: await digestGeneralImageMethodDefinition(activeDef) };
  const activeSub = await createProjectMethodSubmission({
    id: 'active-cap-job',
    dedupeKey: 'active-cap-job',
    project,
    version: activeVersion,
    proof: { ...baseProof, methodContentDigest: activeVersion.contentDigest },
    targets: [
      { documentRefId: sources[0]!.identity, source: witness0 },
      { documentRefId: sources[1]!.identity, source: witness1 },
    ],
  });
  let callIndex = 0;
  const dbActive = new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `act-${crypto.randomUUID()}`, readProject: async () => project });
  await dbActive.submit(activeSub);
  const coordActive = new AutomationJobCoordinator({
    database: dbActive,
    ownerId: 'tab',
    getRuntime: () => null,
    getProject: async () => project,
    projectMethod: {
      readSource: async (_proj, id) => sources.find(s => s.identity === id)!,
      openCapabilitySandbox: async () => ({
        reduceSet: async () => { throw new Error('unused'); },
        executePhoto: async () => {
          const pass = callIndex++ === 0;
          return {
            result: {
              kind: 'verdict' as const,
              pass,
              reasonCode: pass ? 0 : 3,
              reasonText: pass ? 'Passed check.' : 'Sheet of labels or repeated items.',
            },
            elapsedMs: 1,
            usedBytes: 2,
            fuelRemaining: 100,
          };
        },
        close: async () => {},
      }),
    },
  });
  await coordActive.runNext();
  const activeItems = (await dbActive.listItems('active-cap-job')).items;
  const passedReceipt = JSON.parse(activeItems[0]!.methodResult!.executionJson) as { appliedCapabilities?: unknown };
  expect(passedReceipt.appliedCapabilities).toEqual([
    { capabilityId: 'cap-active-check', name: 'Check photo quality', outputKind: 'verdict', acted: true },
  ]);
  expect(activeItems[1]!.status).toBe('skipped');
  expect(activeItems[1]!.skipReason).toBe('Check photo quality');
  const failedReceipt = JSON.parse(activeItems[1]!.methodFailureJson!) as { failedCapability?: unknown };
  expect(failedReceipt.failedCapability).toEqual({
    capabilityId: 'cap-active-check',
    name: 'Check photo quality',
    outputKind: 'verdict',
    code: 'capability-verdict',
    reasonCode: 3,
    reasonText: 'Sheet of labels or repeated items.',
  });
});

it('reuses fresh targetWitness byte digest for handle files on first attempt (0 arrayBuffer reads) with identical photoSetDigest to resume', async () => {
  const s = await methodJobTestSetup();
  await s.database.requestControl('method-job', 'cancel', 'tab');
  const { sha256Bytes } = await import('@/lib/automation/core/digest');
  const payload = new TextEncoder().encode('handle-photo-bytes-01');
  const expectedDigest = await sha256Bytes(payload);
  const lastModified = 1_700_000_000_123;
  let arrayBufferCalls = 0;
  const makeTrackedHandle = (name: string) => ({
    kind: 'file' as const,
    name,
    queryPermission: async () => 'granted' as const,
    getFile: async () => {
      const file = new File([payload], name, { lastModified });
      const origArrayBuffer = file.arrayBuffer.bind(file);
      file.arrayBuffer = async () => {
        arrayBufferCalls++;
        return origArrayBuffer();
      };
      return file;
    },
  } as unknown as FileSystemFileHandle);

  const handleDocs = s.project.documents.map((doc, i) => ({
    ...doc,
    source: { kind: 'handle' as const, handle: makeTrackedHandle(`photo-${i}.jpg`) },
  }));
  const handleProject = { ...s.project, documents: handleDocs };
  const scope = s.submission.plan.projectMethod!;
  const targets = scope.targets.map((target, i) => {
    const baseSource = projectMethodSource(target);
    return {
      documentRefId: handleDocs[i]!.id,
      source: {
        ...baseSource,
        revision: `file:${lastModified}:${payload.byteLength}`,
        originalByteDigest: expectedDigest,
      },
    };
  });

  const sub = await createProjectMethodSubmission({
    id: 'handle-witness-reuse',
    dedupeKey: 'handle-witness-reuse',
    project: handleProject,
    version: s.version,
    proof: s.proof,
    targets,
  });
  await s.database.submit(sub);

  // Attempt 1 (fresh submission): reuses targetWitness without calling file.arrayBuffer().
  const firstClaim = await s.database.claim('handle-witness-reuse', 'tab', 100_000);
  if (firstClaim.status !== 'claimed') throw new Error('Expected first claim.');
  let firstDigest = '';
  await runProjectMethodJob(firstClaim.job, firstClaim.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks: async (_p, _d, photoSetDigest) => {
      firstDigest = photoSetDigest;
      await s.database.requestControl('handle-witness-reuse', 'pause', 'tab');
      return { templates: [], photos: handleDocs.length, distinctPhotos: handleDocs.length };
    },
  }, async () => handleProject, { assertActive() {} });
  expect(arrayBufferCalls).toBe(0);

  // Attempt 2 (resumed after pause): re-reads handle bytes and produces the exact same photoSetDigest.
  await s.database.requestControl('handle-witness-reuse', 'resume', 'operator');
  const secondClaim = await s.database.claim('handle-witness-reuse', 'tab-2', 100_000);
  if (secondClaim.status !== 'claimed') throw new Error('Expected second claim.');
  await runProjectMethodJob(secondClaim.job, secondClaim.fence, s.database, {
    readSource: s.publication.readSource,
    learnBrandMarks: async () => ({ templates: [], photos: handleDocs.length, distinctPhotos: handleDocs.length }),
  }, async () => handleProject, { assertActive() {} });
  expect(arrayBufferCalls).toBe(handleDocs.length);
  const finishedJob = (await s.database.load('handle-witness-reuse')).job;
  expect(finishedJob?.methodMarkLearning?.photoSetDigest).toBe(firstDigest);
});
