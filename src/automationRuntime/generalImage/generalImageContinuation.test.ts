import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn, generalImageTestImplementation, generalImageTestReconciliation } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION } from '@/lib/automation/generalImage/featureCapabilities';
import { describe, expect, it, vi } from 'vitest';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  GENERAL_IMAGE_VIEW_LIMITS,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImagePixels,
  type GeneralImageProposal,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { generalImageServiceAvailabilityFeedback } from './generalImageServiceAvailability';
import { GENERAL_IMAGE_BUDGET_DELIVERY_COPY } from './generalImageDeadlineReserve';
import { GENERAL_IMAGE_CRITERIA_RECONCILIATION_COPY } from './generalImageCriteriaReconciliationCopy';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));

function pixels(bytes: readonly number[], width = 1, height = 1): GeneralImagePixels {
  return { width, height, rgbaBase64: btoa(String.fromCharCode(...bytes)) };
}

function asset(id: string, role: GeneralImageAsset['role'], bytes = [10, 20, 30, 255]): GeneralImageAsset {
  return { id, name: `${id}.png`, role, ...pixels(bytes) };
}

function fixture(options: { now?: () => number } = {}) {
  const source = asset('source', 'source');
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: vi.fn(),
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn().mockResolvedValue({ binding: { documentId: 'doc-1', revision: 2, generation: 3 }, asset: source, sourceKey: null }),
    publish: vi.fn().mockImplementation(async () => ({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: { documentId: 'doc-1', revision: 2, generation: 3 }, sourceKey: null })),
  };
  let taskSequence = 0;
  const controller = createGeneralImageTaskController(worker, canvas, {
    now: options.now,
    createTaskId: () => `task-${++taskSequence}`,
    createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  return { controller, worker, canvas, source };
}

function input(source: GeneralImageAsset, options: { sharePreviews?: boolean; maxImageCostMicros?: number; extras?: readonly GeneralImageAsset[] } = {}) {
  return {
    goal: 'Improve this photo while preserving the requested details.',
    assets: [source, ...(options.extras ?? [])],
    binding: { documentId: 'doc-1', revision: 2, generation: 3 },
    sourceKey: null,
    sharePreviews: options.sharePreviews ?? true,
    maxImageCostMicros: options.maxImageCostMicros ?? 0, maxModelCostMicros: 5_000_000,
  } as const;
}

function plan(requirements: readonly string[]): GeneralImageProposal {
  return { kind: 'plan', requirements, summary: 'The request has been decomposed into bounded requirements.' };
}

function experiment(program: string, requirementIds?: readonly string[]): GeneralImageProposal {
  return { kind: 'experiment', program, explanation: `Run ${program}.`, requirementIds };
}

function critique(metRequirementIds: readonly string[], summary = 'The candidate passed the requested checks.'): GeneralImageProposal {
  return { kind: 'critique', verdict: 'accept', summary, issues: [], metRequirementIds };
}

function finish(summary = 'No more bounded work is available.'): GeneralImageProposal {
  return { kind: 'finish', outcome: 'partial', summary, unmet: ['Open requirements remain.'] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(next => { resolve = next; });
  return { promise, resolve };
}

describe('general image requirement continuation boundaries', () => {
  it('retains an incomparable accepted result without unioning requirement claims', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Warm the color.', 'Keep the background unchanged.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('warm', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-1'], 'Warmth is correct.')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('background', ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-2'], 'The background is unchanged.')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, finish()));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 20, 10, 255]), report: { summary: 'Warm candidate.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([10, 40, 30, 255]), report: { summary: 'Background candidate.', measurements: {} } });

    controller.setPace('until-complete');
    await controller.start(input(source));

    const view = controller.getSnapshot();
    expect(view.incumbentCandidateId).toBe('candidate-1');
    expect(view.candidates.map(candidate => candidate.metRequirementIds)).toEqual([['req-1'], ['req-2']]);
    expect(view.requirements.map(requirement => requirement.status)).toEqual(['met', 'open']);
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.candidates[1]).toMatchObject({ review: 'accepted', reviewRevision: view.intentRevision });
  });

  it('keeps the incumbent pinned while seven candidates pass through six retained slots', async () => {
    const { controller, worker, source } = fixture();
    const proposals: GeneralImageProposal[] = [
      plan(['Improve the color.', 'Preserve the composition.']),
      experiment('candidate-1', ['req-1']),
      critique(['req-1']),
    ];
    const results: ReturnType<typeof pixels>[] = [pixels([31, 20, 30, 255])];
    for (let index = 2; index <= 7; index += 1) {
      proposals.push(experiment(`candidate-${index}`, ['req-1']));
      proposals.push(critique(['req-1'], `Candidate ${index} is acceptable but does not cover the open requirement.`));
      results.push(pixels([30 + index, 20, 30, 255]));
    }
    proposals.push(finish());
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(async () => proposals.shift()!));
    vi.mocked(worker.experiment).mockImplementation(async () => ({ kind: 'candidate', pixels: results.shift()!, report: { summary: 'Bounded candidate.', measurements: {} } }));

    controller.setPace('until-complete');
    await controller.start(input(source));

    const view = controller.getSnapshot();
    expect(view.candidates).toHaveLength(GENERAL_IMAGE_LIMITS.maxCandidates);
    expect(view.candidates.map(candidate => candidate.id)).toEqual(['candidate-1', 'candidate-3', 'candidate-4', 'candidate-5', 'candidate-6', 'candidate-7']);
    expect(view.incumbentCandidateId).toBe('candidate-1');
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.candidates.every(candidate => candidate.requirementIds.includes('req-1'))).toBe(true);
    expect(view.candidates.some(candidate => candidate.id === 'candidate-2')).toBe(false);
  });

  it('does not leave a selected candidate dangling when a seventh hard-failed candidate is retained', async () => {
    const { controller, worker, source } = fixture();
    const proposals: GeneralImageProposal[] = [plan(['Improve the color.'])];
    for (let index = 1; index <= 6; index += 1) {
      proposals.push(experiment(`rejected-${index}`, ['req-1']));
      proposals.push({ kind: 'critique', verdict: 'reject', summary: 'Try a different candidate.', issues: ['The result is not suitable.'], unmetRequirementIds: ['req-1'] });
    }
    proposals.push(experiment('outside-mask', ['req-1']), finish());
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(async () => proposals.shift()!));
    const seventh = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.experiment).mockImplementation(async () => {
      const call = vi.mocked(worker.experiment).mock.calls.length;
      if (call === 7) return seventh.promise;
      return { kind: 'candidate', pixels: pixels([30 + call, 20, 30, 255, 10, 20, 30, 255], 2, 1), report: { summary: 'Rejected candidate.', measurements: {} } };
    });
    const wideSource = { ...source, ...pixels([10, 20, 30, 255, 10, 20, 30, 255], 2, 1) };
    const mask = { ...asset('mask', 'mask'), ...pixels([255, 255, 255, 255, 0, 0, 0, 0], 2, 1) };
    const started = controller.start(input(wideSource, { extras: [mask] }));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(7));
    controller.selectCandidate('candidate-1');
    seventh.resolve({ kind: 'candidate', pixels: pixels([40, 20, 30, 255, 250, 250, 250, 255], 2, 1), report: { summary: 'Protected pixels changed.', measurements: {} } });
    await started;

    const view = controller.getSnapshot();
    expect(view.candidates).toHaveLength(GENERAL_IMAGE_LIMITS.maxCandidates);
    expect(view.candidates.some(candidate => candidate.id === 'candidate-1')).toBe(false);
    expect(view.candidates.find(candidate => candidate.id === view.selectedCandidateId)).toBeDefined();
    expect(view.selectedCandidateId).toBe('candidate-6');
    expect(view.candidates.find(candidate => candidate.id === 'candidate-7')).toMatchObject({ hardChecks: 'failed', review: 'rejected' });
  });

  it('uses the kept candidate method after a later failed program and clears it for an image-service Keep', async () => {
    const local = fixture();
    vi.mocked(local.worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Warm the color.', 'Preserve the background.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('kept-local-method', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('failed-later-method', ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, finish()));
    vi.mocked(local.worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([32, 20, 30, 255]), report: { summary: 'Local accepted candidate.', measurements: {} } })
      .mockRejectedValueOnce(new Error('sandbox execution failed'));
    local.controller.setPace('until-complete');
    await local.controller.start(input(local.source));
    expect(local.controller.getSnapshot()).toMatchObject({ phase: 'partial', incumbentCandidateId: 'candidate-1' });
    await expect(local.controller.keep()).resolves.toMatchObject({ status: 'published' });
    await local.controller.continueAssignment(null);
    expect(vi.mocked(local.worker.propose).mock.calls.at(-1)![0]).toMatchObject({ role: 'planner', previousProgram: 'kept-local-method' });

    const service = fixture();
    vi.mocked(service.worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, generativeReview: { version: GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, executionRevision: GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, ready: true }, imageService: { executionRevision: 'fixture-image-v1', provider: 'image', model: 'image-model', maxCostMicrosPerCall: 10 } });
    vi.mocked(service.worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Warm the color.', 'Repair the logo.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('old-local-method', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Repair the logo.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the paired image service.', requirementIds: ['req-1', 'req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-1', 'req-2'], 'The service result covers both requirements.')));
    vi.mocked(service.worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([33, 20, 30, 255]), report: { summary: 'Local candidate.', measurements: {} } });
    vi.mocked(service.worker.imageEdit).mockResolvedValueOnce({ pixels: pixels([34, 21, 30, 255]), summary: 'Service candidate.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' });
    service.controller.setPace('until-complete');
    await service.controller.start(input(service.source, { maxImageCostMicros: 10 }));
    expect(service.controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-2' });
    expect(vi.mocked(service.worker.propose).mock.calls.filter(([request]) => request.role === 'critic').map(([request]) => request.routing.route)).toEqual(['critic', 'expert-critic']);
    await expect(service.controller.keep()).resolves.toMatchObject({ status: 'published' });
    await service.controller.continueAssignment(null);
    expect(vi.mocked(service.worker.propose).mock.calls.at(-1)![0]).toMatchObject({ role: 'planner', previousProgram: null, imageServicesAllowed: false, maxImageCostMicros: 0 });
    expect(vi.mocked(service.worker.propose).mock.calls.at(-1)![0].feedback).toContain(generalImageServiceAvailabilityFeedback('allowance-exhausted'));
  });

  it('forces a fresh critic for identical pixels after intent revision', async () => {
    const { controller, worker, source } = fixture();
    const same = pixels([40, 20, 30, 255]);
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('first-method', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'reject', summary: 'The first direction is wrong.', issues: ['Try again.'], unmetRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, finish('The rejected candidate needs a new direction.')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, generalImageTestReconciliation(request)))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('same-pixels-new-intent', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-1'], 'The revised intent has been reviewed.')));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: same, report: { summary: 'First pixels.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: same, report: { summary: 'Same pixels for the revised intent.', measurements: {} } });

    await controller.start(input(source));
    expect(controller.getSnapshot().phase).toBe('partial');
    await controller.correct('Apply the same pixels under the revised intent.');

    expect(worker.propose).toHaveBeenCalledTimes(6);
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(2);
    expect(controller.getSnapshot().candidates.at(-1)).toMatchObject({ review: 'accepted', reviewRevision: 1 });
    expect(controller.getSnapshot().attempts.some(attempt => attempt.outcome === 'repeat')).toBe(false);
  });

  it('forces a fresh critic when the same-intent requirement ledger gains a new entry', async () => {
    const { controller, worker, source } = fixture();
    const same = pixels([44, 20, 30, 255]);
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('before-plan')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'reject', summary: 'The first result needs a clearer requirement.', issues: ['Try again.'], unmetRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Preserve the background.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('same-pixels-after-plan', ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-2'], 'The appended requirement is now reviewed.')));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: same, report: { summary: 'First pixels.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: same, report: { summary: 'Same pixels after the ledger append.', measurements: {} } });

    await controller.start(input(source));

    const criticRequests = vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic');
    expect(criticRequests).toHaveLength(2);
    expect(controller.getSnapshot().requirements).toEqual([
      expect.objectContaining({ id: 'req-1', status: 'open' }),
      expect.objectContaining({ id: 'req-2', status: 'met' }),
    ]);
    expect(controller.getSnapshot().candidates.at(-1)).toMatchObject({ review: 'accepted', reviewRevision: 0, metRequirementIds: ['req-2'] });
    expect(controller.getSnapshot().attempts.some(attempt => attempt.outcome === 'repeat')).toBe(false);
  });

  it('ends a no-op locally with visual sharing off and sends no private ledger or pixel findings', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, experiment('noop-method', ['req-1'])));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: source, report: { summary: 'private-pixel-finding-sentinel', measurements: { hidden: 42 } } });

    await controller.start(input(source, { sharePreviews: false }));

    const request = vi.mocked(worker.propose).mock.calls[0]![0];
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(worker.experiment).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', attempts: [expect.objectContaining({ outcome: 'no-change', changedPixels: 0 })] });
    expect(request).toMatchObject({ previews: [], observations: [], journal: [], shareEvidence: false });
    expect(JSON.stringify(request)).not.toContain('private-pixel-finding-sentinel');
    expect(JSON.stringify(request)).not.toContain('hidden');
  });

  it('keeps the local no-change ledger out of the next planner request when sharing stays off', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('privacy-noop')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, generalImageTestReconciliation(request)))
      .mockImplementationOnce(async request => generalImageTestTurn(request, finish('The corrected intent is ready for another bounded pass.')));
    vi.mocked(worker.experiment).mockResolvedValueOnce({
      kind: 'candidate',
      pixels: source,
      report: { summary: 'OFF_LEDGER_REPORT_7654321', measurements: { changedPixels: 7654321 } },
    });

    await controller.start(input(source, { sharePreviews: false }));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', attempts: [expect.objectContaining({ outcome: 'no-change', changedPixels: 0 })] });
    await controller.correct('Make the next pass precise.');

    expect(worker.propose).toHaveBeenCalledTimes(3);
    const nextPlanner = vi.mocked(worker.propose).mock.calls[2]![0];
    expect(nextPlanner).toMatchObject({ role: 'planner', shareEvidence: false, previews: [], observations: [], previousProgram: 'privacy-noop' });
    expect(nextPlanner.feedback).toBe(`${generalImageServiceAvailabilityFeedback('not-opted-in')}\nCorrection: Make the next pass precise.\n${GENERAL_IMAGE_CRITERIA_RECONCILIATION_COPY.applied}`);
    expect(nextPlanner.feedback).not.toContain('0 changed pixels');
    expect(nextPlanner.feedback).not.toContain('no-change');
    expect(nextPlanner.feedback).not.toContain('OFF_LEDGER_REPORT_7654321');
    expect(JSON.stringify(nextPlanner)).not.toContain('7654321');
  });

  it('bounds shared attempt feedback and keeps attempt state out of critic and worker payloads', async () => {
    const { controller, worker, source } = fixture();
    const proposals: GeneralImageProposal[] = [];
    for (let index = 1; index <= GENERAL_IMAGE_LIMITS.maxExperiments; index += 1) proposals.push(experiment(`program-${index}`, ['req-1']));
    proposals.push(finish());
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(async () => proposals.shift()!));
    vi.mocked(worker.experiment).mockImplementation(async () => ({ kind: 'observation', report: { summary: 'private report text', measurements: { privateMetric: 7 } } }));

    await controller.start(input(source));

    const view = controller.getSnapshot();
    const plannerRequests = vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'planner');
    const latest = plannerRequests.at(-1)!;
    const lines = latest.feedback.split('\n').filter(Boolean);
    expect(view.attempts).toHaveLength(GENERAL_IMAGE_LIMITS.maxExperiments);
    expect(view.attempts.length).toBeLessThanOrEqual(GENERAL_IMAGE_VIEW_LIMITS.maxAttempts);
    expect(lines.length).toBeLessThanOrEqual(GENERAL_IMAGE_VIEW_LIMITS.maxAttemptFeedbackLines + 4);
    expect(latest.feedback.length).toBeLessThanOrEqual(16_000);
    expect(latest.feedback).not.toContain('program-');
    expect(latest.feedback).not.toContain('private report text');
    expect(latest.observations).toHaveLength(GENERAL_IMAGE_LIMITS.maxExperiments);
    expect(JSON.stringify(latest)).not.toContain('attempts');
    const nonPlannerPayloads = vi.mocked(worker.propose).mock.calls
      .map(([request]) => request)
      .filter(request => request.role !== 'planner');
    expect(nonPlannerPayloads.every(request => !JSON.stringify(request).includes('privateMetric'))).toBe(true);
  });

  it('rejects Proceed after the original deadline and after Stop without changing counters', async () => {
    let clock = 0;
    const { controller, worker, source } = fixture({ now: () => clock });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Warm the color.', 'Preserve the background.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('warm', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, finish()));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 20, 30, 255]), report: { summary: 'Warm candidate.', measurements: {} } });
    controller.setPace('until-complete');
    await controller.start(input(source));
    const before = controller.getSnapshot();
    expect(before.canProceed).toBe(true);
    clock = GENERAL_IMAGE_LIMITS.taskTimeoutMs + 1;
    await controller.proceed();
    expect(worker.propose).toHaveBeenCalledTimes(4);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelCalls: before.modelCalls, experiments: before.experiments });
    controller.stop();
    const stopped = controller.getSnapshot();
    await controller.proceed();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', modelCalls: stopped.modelCalls, experiments: stopped.experiments });
  });

  it('bounds local work and the image allowance without changing the deadline', async () => {
    const { controller, worker, source } = fixture();
    const imageStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, generativeReview: { version: GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA, executionRevision: GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, ready: true }, imageService: { executionRevision: 'fixture-image-v1', provider: 'image', model: 'image-model', maxCostMicrosPerCall: 1 } };
    vi.mocked(worker.status).mockResolvedValue(imageStatus);
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Warm the color.', 'Repair the logo.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('initial-local', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, finish('Hold the accepted result before the remaining work.')));
    for (let index = 0; index < 4; index += 1) {
      vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: `Service attempt ${index + 1}.`, sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the paired image service.', requirementIds: ['req-2'] }));
    }
    for (let index = 0; index < GENERAL_IMAGE_LIMITS.maxExperiments - 1; index += 1) vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, experiment(`local-observation-${index + 1}`, ['req-2'])));
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, finish('All bounded capacity is exhausted.')));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([45, 20, 30, 255]), report: { summary: 'Initial incumbent.', measurements: {} } });
    for (let index = 0; index < GENERAL_IMAGE_LIMITS.maxExperiments - 1; index += 1) vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'observation', report: { summary: `Observation ${index + 1}.`, measurements: {} } });
    vi.mocked(worker.imageEdit).mockRejectedValue(new Error('image service unavailable'));

    controller.setPace('until-complete');
    await controller.start(input(source, { maxImageCostMicros: 4 }));
    const before = controller.getSnapshot();
    expect(before).toMatchObject({ phase: 'partial', incumbentCandidateId: 'candidate-1', experiments: 1 });
    await controller.proceed();

    const after = controller.getSnapshot();
    const plannerRequests = vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'planner');
    expect(worker.imageEdit).toHaveBeenCalledTimes(4);
    // With fewer model calls left than another cycle needs, the accepted incumbent is delivered before the last local experiment.
    expect(worker.experiment).toHaveBeenCalledTimes(GENERAL_IMAGE_LIMITS.maxExperiments - 1);
    expect(after).toMatchObject({ phase: 'ready', terminalReason: 'accepted', summary: GENERAL_IMAGE_BUDGET_DELIVERY_COPY.accepted, experiments: GENERAL_IMAGE_LIMITS.maxExperiments - 1, imageCostMicros: 4, canProceed: true, deadlineAt: before.deadlineAt });
    expect(after.modelCalls).toBe(GENERAL_IMAGE_LIMITS.maxModelCalls - 2);
    expect(after.attempts).toHaveLength(GENERAL_IMAGE_VIEW_LIMITS.maxAttempts);
    expect(after.attempts.map(attempt => attempt.sequence)).toEqual(Array.from({ length: GENERAL_IMAGE_VIEW_LIMITS.maxAttempts }, (_, index) => index + 4));
    expect(plannerRequests.at(-1)).toMatchObject({ imageServicesAllowed: false, remainingExperiments: 2 });
    expect(plannerRequests.filter(request => request.imageServicesAllowed).length).toBeGreaterThanOrEqual(4);
    expect(plannerRequests.at(-1)?.maxImageCostMicros).toBe(4);
    expect(plannerRequests.at(-1)?.feedback).toContain(generalImageServiceAvailabilityFeedback('allowance-exhausted'));
  });
});
