import { afterEach, expect, it, vi } from 'vitest';
import { pairedProjectMethodSam, projectMethodSubjectEvidence } from '@/ui/projects/project-methods-lazy/projectMethodSamConnection';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';
import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { resolveMethodSubject } from '@/lib/automation/generalImage/methodLocalSam';
import { catalogueSubjectPhoto, matchingShoes, shelfProducts } from '@/test/localMethodSamFixture';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import type { MethodSamRequest, MethodSamResponse } from '@/lib/automation/generalImage/methodSamProtocol';
import { AutomationJobCoordinator } from './coordinator';
import { methodJobTestSetup } from './projectMethodTestFixtures';
import { createMethodCandidateRecord, validateMethodCandidate } from './projectMethodCandidate';
import { runProjectMethodJob } from './projectMethodExecutor';
import { createProjectMethodSubmission, methodJobJson } from './projectMethodPlan';
import { decodeProjectMethodScope, projectMethodSource } from './projectMethodTypes';
import { staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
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
  expect((await s.database.requestControl('method-job', 'cancel', 'operator')).status).toBe('updated');
  await expect(running).resolves.toMatchObject({ status: 'ran' });
  expect(signal.aborted).toBe(true);
  expect(segment).toHaveBeenCalledOnce();
  expect(getObjectModel).not.toHaveBeenCalled();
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
  }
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
