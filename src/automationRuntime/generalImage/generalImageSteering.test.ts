import type { createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn, generalImageTestImplementation, generalImageTestReconciliation } from '@/test/generalImageModelFixture';
import { describe, expect, it, vi } from 'vitest';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImagePixels,
  type GeneralImageProposal,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';

function pixels(bytes: readonly number[], width = 1, height = 1): GeneralImagePixels {
  return { width, height, rgbaBase64: btoa(String.fromCharCode(...bytes)) };
}

function asset(id: string, role: GeneralImageAsset['role'], bytes = [10, 20, 30, 255]): GeneralImageAsset {
  return { id, name: `${id}.png`, role, ...pixels(bytes) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function fixture(options: {
  now?: () => number;
  createPreview?: typeof createGeneralImagePreview;
} = {}) {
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
    publish: vi.fn().mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: { documentId: 'doc-1', revision: 2, generation: 3 }, sourceKey: null }),
  };
  let sequence = 0;
  const controller = createGeneralImageTaskController(worker, canvas, {
    now: options.now,
    createTaskId: () => `task-${++sequence}`,
    createPreview: options.createPreview ?? (async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' })),
  });
  return { controller, worker, canvas, source };
}

function input(source: GeneralImageAsset, extras: readonly GeneralImageAsset[] = [], options: { sharePreviews?: boolean; maxImageCostMicros?: number } = {}) {
  return {
    goal: 'Make this photo look warmer.',
    assets: [source, ...extras],
    binding: { documentId: 'doc-1', revision: 2, generation: 3 },
    sourceKey: null,
    sharePreviews: options.sharePreviews ?? true,
    maxImageCostMicros: options.maxImageCostMicros ?? 0, maxModelCostMicros: 5_000_000,
  } as const;
}

const statusWithImageService = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'worker',
  runtime: 'ready' as const,
  provider: 'openai',
  model: 'test-model',
  providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
  imageService: { executionRevision: 'fixture-image-v1', provider: 'image', model: 'image-model', maxCostMicrosPerCall: 10 },
};

const candidate = (bytes = [30, 20, 10, 255]) => ({ kind: 'candidate' as const, pixels: pixels(bytes), report: { summary: 'Candidate.', measurements: {} } });

describe('general image steering runtime', () => {
  it('holds at boundary A before the next planner call without consuming a call or cancelling work', async () => {
    const { controller, worker, source } = fixture();
    const status = deferred<Awaited<ReturnType<GeneralImageWorkerPort['status']>>>();
    vi.mocked(worker.status).mockImplementationOnce(() => status.promise);
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Held task finished.', unmet: [] }));
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.status).toHaveBeenCalledTimes(1));
    expect(controller.hold()).toBe(true);
    status.resolve({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-planner', modelCalls: 0, experiments: 0 }));
    expect(worker.propose).not.toHaveBeenCalled();
    expect(worker.cancel).not.toHaveBeenCalled();
    await controller.resume();
    await started;
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().phase).toBe('partial');
  });

  it('holds at boundary B for each-candidate pace, then delivers a held direction exactly once to the critic', async () => {
    const { controller, worker, source } = fixture();
    const critic = deferred<GeneralImageProposal>();
    const experiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => critic.promise))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'New assignment.', unmet: [] }));
    vi.mocked(worker.experiment).mockImplementationOnce(() => experiment.promise);
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    controller.setPace('each-candidate');
    experiment.resolve(candidate());
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic', modelCalls: 1, experiments: 1 }));
    expect(worker.cancel).not.toHaveBeenCalled();
    const before = controller.getSnapshot();
    expect(controller.steer('Keep the highlights soft.')).toBe('queued');
    expect(controller.getSnapshot().intentRevision).toBe(before.intentRevision + 1);
    await controller.resume();
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ role: 'critic', userDirections: ['Keep the highlights soft.'] });
    critic.resolve({ kind: 'critique', verdict: 'accept', summary: 'Accepted with direction.', issues: [] });
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', holdPoint: null, pendingDirection: null, modelCalls: 2, experiments: 1 });
    await controller.start({ ...input(source), goal: 'Start without the old direction.' });
    expect(vi.mocked(worker.propose).mock.calls[2]![0]).toMatchObject({ role: 'planner', userDirections: [] });
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).not.toContain('Keep the highlights soft.');
  });

  it('does not replan after a resumed held critic request fails', async () => {
    const { controller, worker, source } = fixture();
    const critic = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => critic.promise));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());
    controller.setPace('each-candidate');
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
    expect(controller.steer('Keep the original background.')).toBe('queued');
    await controller.resume();
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    critic.reject(new Error('critic unavailable'));
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', activeRequest: null, pendingDirection: null });
    expect(worker.propose).toHaveBeenCalledTimes(2);
  });

  it('holds before an image-service dispatch without reserving allowance or cancelling the planner task', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ ...statusWithImageService, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true } });
    const proposal = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose).mockImplementationOnce(generalImageTestImplementation(() => proposal.promise));
    vi.mocked(worker.imageEdit).mockResolvedValue({ pixels: pixels([40, 30, 20, 255]), summary: 'Service candidate.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' });
    const started = controller.start(input(source, [], { maxImageCostMicros: 20 }));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    expect(controller.hold()).toBe(true);
    proposal.resolve({ kind: 'image-edit', prompt: 'Warm it.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the image service.' });
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-image-edit', imageCostMicros: 0, modelCalls: 1 }));
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(worker.cancel).not.toHaveBeenCalled();
    await controller.resume();
    await started;
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().imageCostMicros).toBe(10);
  });

  it('delivers a critic-seen direction once in the next planner feedback', async () => {
    const { controller, worker, source } = fixture();
    const critic = deferred<GeneralImageProposal>();
    const experiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => critic.promise))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction addressed.', unmet: [] }));
    vi.mocked(worker.experiment).mockImplementationOnce(() => experiment.promise);
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    controller.setPace('each-candidate');
    experiment.resolve(candidate());
    await vi.waitFor(() => expect(controller.getSnapshot().holdPoint).toBe('before-critic'));
    expect(controller.steer('Keep the original texture.')).toBe('queued');
    await controller.resume();
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    critic.resolve({ kind: 'critique', verdict: 'revise', summary: 'Adjust the result.', issues: ['Preserve texture.'] });
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(3));
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).toContain('User direction for this planner turn: Keep the original texture.');
    await started;
  });

  it('re-plans a held image-service proposal when steering arrives before dispatch', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue(statusWithImageService);
    const proposal = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(generalImageTestImplementation(() => proposal.promise))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction handled.', unmet: [] }));
    vi.mocked(worker.imageEdit).mockResolvedValue({ pixels: pixels([40, 30, 20, 255]), summary: 'Service candidate.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' });
    const started = controller.start(input(source, [], { maxImageCostMicros: 20 }));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    expect(controller.hold()).toBe(true);
    proposal.resolve({ kind: 'image-edit', prompt: 'Warm it.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the image service.' });
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-image-edit' }));
    expect(controller.steer('Preserve the original background.')).toBe('queued');
    await controller.resume();
    await started;
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(worker.propose).toHaveBeenCalledTimes(2);
    expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ userDirections: ['Preserve the original background.'] });
  });

  it('publishes a sparse overlay payload with transparent unchanged pixels', async () => {
    const { controller, worker, canvas } = fixture();
    const source = { ...asset('source', 'source'), ...pixels([10, 20, 30, 255, 10, 20, 30, 255], 2, 1) };
    const edited = pixels([30, 20, 10, 255, 10, 20, 30, 255], 2, 1);
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit one pixel.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: edited, report: { summary: 'Changed one pixel.', measurements: {} } });
    await controller.start(input(source));
    await expect(controller.keep()).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledWith(expect.objectContaining({ form: 'overlay', pixels: pixels([30, 20, 10, 255, 0, 0, 0, 0], 2, 1) }));
  });

  it('reopens a model-accepted candidate when ready is corrected, so the old acceptance cannot be kept', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [], metRequirementIds: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, generalImageTestReconciliation(request)))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Needs another pass.', unmet: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValue(candidate());
    await controller.start(input(source));
    expect(controller.getSnapshot().requirements[0]).toMatchObject({ status: 'met', basis: 'model' });
    const oldRevision = controller.getSnapshot().intentRevision;
    await controller.correct('Keep the background unchanged.');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', intentRevision: oldRevision + 1 });
    expect(controller.getSnapshot().requirements[0]).toMatchObject({ status: 'declined' });
    await expect(controller.keep()).resolves.toEqual({ status: 'invalid' });
  });

  it('refuses human Keep while a held candidate has an undelivered direction', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    const experiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.experiment).mockImplementationOnce(() => experiment.promise);
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    expect(controller.hold()).toBe(true);
    experiment.resolve(candidate());
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    expect(controller.steer('Do not change the background.')).toBe('queued');
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic', pendingDirection: { text: 'Do not change the background.' } });
    controller.withdrawDirection();
    const kept = await controller.keep('human');
    expect(kept.status).toBe('published');
    await started;
  });

  it('blocks Resume during a held Keep publication and resumes the original waiter only after commit', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    const experiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.experiment).mockImplementationOnce(() => experiment.promise);
    const publication = deferred<Awaited<ReturnType<GeneralImageCanvasPort['publish']>>>();
    vi.mocked(canvas.publish).mockImplementationOnce(() => publication.promise);
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    expect(controller.hold()).toBe(true);
    experiment.resolve(candidate());
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    const keeping = controller.keep('human');
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'publishing', transitionPending: true }));
    await controller.resume();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'publishing', transitionPending: true });
    publication.resolve({ status: 'published', historyEntryId: 'history-keep', layerId: 'layer-keep', form: 'replacement', binding: input(source).binding, sourceKey: null });
    await expect(keeping).resolves.toMatchObject({ status: 'published' });
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'published', holdPoint: null });
  });

  it.each(['stale', 'uncertain'] as const)('releases the held waiter on %s publication without starting more work', async status => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    const experiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.experiment).mockImplementationOnce(() => experiment.promise);
    vi.mocked(canvas.publish).mockResolvedValueOnce({ status });
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    expect(controller.hold()).toBe(true);
    experiment.resolve(candidate());
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    await expect(controller.keep('human')).resolves.toMatchObject({ status });
    await expect(Promise.race([started.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 100))])).resolves.toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', holdPoint: null, modelCalls: 1, experiments: 1 });
    expect(worker.propose).toHaveBeenCalledTimes(1);
  });

  it('releases the held start promise on Stop and expiry without resuming planner work', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    const experiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.experiment).mockImplementationOnce(() => experiment.promise);
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    expect(controller.hold()).toBe(true);
    experiment.resolve(candidate());
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    controller.stop();
    await started;
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(worker.propose).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    try {
      let clock = 0;
      const expiring = fixture({ now: () => clock });
      vi.mocked(expiring.worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
      const expiringExperiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
      vi.mocked(expiring.worker.experiment).mockImplementationOnce(() => expiringExperiment.promise);
      const expiringStart = expiring.controller.start(input(expiring.source));
      await vi.waitFor(() => expect(expiring.worker.experiment).toHaveBeenCalledTimes(1));
      expect(expiring.controller.hold()).toBe(true);
      expiringExperiment.resolve(candidate());
      await vi.waitFor(() => expect(expiring.controller.getSnapshot().phase).toBe('held'));
      clock = GENERAL_IMAGE_LIMITS.taskTimeoutMs;
      vi.advanceTimersByTime(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      await expiringStart;
      expect(expiring.controller.getSnapshot().phase).toBe('expired');
      expect(expiring.worker.propose).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not deliver a queued direction after the last model call is exhausted', async () => {
    const { controller, worker, source } = fixture();
    const lastProposal = deferred<GeneralImageProposal>();
    const invalidImageEdit: GeneralImageProposal = { kind: 'image-edit', prompt: 'Unavailable service.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Try service.' };
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation((_request) => vi.mocked(worker.propose).mock.calls.length >= GENERAL_IMAGE_LIMITS.maxModelCalls
      ? lastProposal.promise
      : Promise.resolve(invalidImageEdit)));
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(GENERAL_IMAGE_LIMITS.maxModelCalls));
    expect(controller.steer('Preserve the original background.')).toBe('queued');
    lastProposal.resolve({ kind: 'finish', outcome: 'partial', summary: 'Budget exhausted.', unmet: ['direction'] });
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls, pendingDirection: { text: 'Preserve the original background.' } });
    expect(worker.propose).toHaveBeenCalledTimes(GENERAL_IMAGE_LIMITS.maxModelCalls);
    const before = controller.getSnapshot();
    expect(controller.steer('Keep the subject sharp.')).toBe('refused');
    await controller.correct('Keep the subject sharp.');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', intentRevision: before.intentRevision, pendingDirection: before.pendingDirection, modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls });
    expect(worker.propose).toHaveBeenCalledTimes(GENERAL_IMAGE_LIMITS.maxModelCalls);
    expect(worker.status).toHaveBeenCalledTimes(1);
  });

  it('expires a late result-phase direction through correction admission instead of reporting started', async () => {
    let clock = 0;
    const { controller, worker, source } = fixture({ now: () => clock });
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Ready.', unmet: [] }));
    await controller.start(input(source));
    const before = controller.getSnapshot();
    clock = GENERAL_IMAGE_LIMITS.taskTimeoutMs;
    expect(controller.steer('Late result direction.')).toBe('refused');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'expired', pendingDirection: null, intentRevision: before.intentRevision });
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(worker.status).toHaveBeenCalledTimes(1);
  });

  it('refuses late active and held directions without queueing, cancelling or clearing the pending one', async () => {
    vi.useFakeTimers();
    try {
      let clock = 0;
      const active = fixture({ now: () => clock });
      const proposal = deferred<GeneralImageProposal>();
      vi.mocked(active.worker.propose).mockImplementationOnce(generalImageTestImplementation(() => proposal.promise));
      const activeStart = active.controller.start(input(active.source));
      await vi.waitFor(() => expect(active.worker.propose).toHaveBeenCalledTimes(1));
      expect(active.controller.steer('Keep the subject sharp.')).toBe('queued');
      clock = GENERAL_IMAGE_LIMITS.taskTimeoutMs - 1;
      expect(active.controller.steer('Keep the subject sharper.')).toBe('replaced');
      const activeBefore = active.controller.getSnapshot();
      clock = GENERAL_IMAGE_LIMITS.taskTimeoutMs;
      expect(active.controller.steer('Late active direction.')).toBe('refused');
      expect(active.controller.getSnapshot()).toMatchObject({ phase: activeBefore.phase, pendingDirection: activeBefore.pendingDirection, intentRevision: activeBefore.intentRevision, modelCalls: activeBefore.modelCalls });
      expect(active.worker.cancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      expect(active.controller.getSnapshot().phase).toBe('expired');
      proposal.resolve({ kind: 'finish', outcome: 'partial', summary: 'Late.', unmet: [] });
      await activeStart;
      expect(active.controller.getSnapshot()).toMatchObject({ phase: 'expired', intentRevision: activeBefore.intentRevision });
      expect(active.worker.propose).toHaveBeenCalledTimes(1);

      clock = 0;
      const held = fixture({ now: () => clock });
      const heldStatus = deferred<Awaited<ReturnType<GeneralImageWorkerPort['status']>>>();
      vi.mocked(held.worker.status).mockImplementationOnce(() => heldStatus.promise);
      const heldStart = held.controller.start(input(held.source));
      await vi.waitFor(() => expect(held.worker.status).toHaveBeenCalledTimes(1));
      expect(held.controller.hold()).toBe(true);
      heldStatus.resolve({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
      await vi.waitFor(() => expect(held.controller.getSnapshot().phase).toBe('held'));
      expect(held.controller.steer('Keep the subject sharp.')).toBe('queued');
      const heldBefore = held.controller.getSnapshot();
      clock = GENERAL_IMAGE_LIMITS.taskTimeoutMs;
      expect(held.controller.steer('Late held direction.')).toBe('refused');
      expect(held.controller.getSnapshot()).toMatchObject({ phase: 'held', pendingDirection: heldBefore.pendingDirection, intentRevision: heldBefore.intentRevision, modelCalls: heldBefore.modelCalls });
      expect(held.worker.cancel).not.toHaveBeenCalled();
      vi.advanceTimersByTime(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      await heldStart;
      expect(held.controller.getSnapshot()).toMatchObject({ phase: 'expired', intentRevision: heldBefore.intentRevision });
      expect(held.worker.propose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('resets direction delivery state across a new assignment and carries only the new continuation direction once', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    vi.mocked(worker.experiment).mockResolvedValue(candidate());
    const first = controller.start(input(source, [], { sharePreviews: false }));
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('ready'));
    await controller.keep('human');
    await controller.continueAssignment('Continue with the new direction.');
    const planner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(planner.userDirections).toEqual(['Continue with the new direction.']);
    expect(controller.getSnapshot().pendingDirection).toBeNull();
    await first;
    expect(canvas.capture).toHaveBeenCalledTimes(1);
  });

  it('keeps an old operation from clearing the active request or summary of a new task', async () => {
    const { controller, worker, source } = fixture();
    const oldProposal = deferred<GeneralImageProposal>();
    const newProposal = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(generalImageTestImplementation(() => oldProposal.promise))
      .mockImplementationOnce(generalImageTestImplementation(() => newProposal.promise));
    const oldStart = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop();
    const newStart = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(controller.getSnapshot().activeRequest?.kind).toBe('planner');
    oldProposal.resolve({ kind: 'finish', outcome: 'partial', summary: 'OLD SUMMARY', unmet: [] });
    await oldStart;
    expect(controller.getSnapshot().activeRequest?.kind).toBe('planner');
    expect(controller.getSnapshot().summary).not.toBe('OLD SUMMARY');
    newProposal.resolve({ kind: 'finish', outcome: 'partial', summary: 'NEW SUMMARY', unmet: [] });
    await newStart;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', summary: 'NEW SUMMARY' });
  });

  it('auto-continues a shareEvidence-off experiment when a direction arrives during the deferred experiment', async () => {
    const { controller, worker, source } = fixture();
    const experiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'first', explanation: 'First edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction handled.', unmet: [] }));
    vi.mocked(worker.experiment).mockImplementationOnce(() => experiment.promise);
    const started = controller.start(input(source, [], { sharePreviews: false }));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    expect(controller.steer('Keep the background unchanged.')).toBe('queued');
    experiment.resolve(candidate());
    await started;
    expect(worker.propose).toHaveBeenCalledTimes(2);
    expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ shareEvidence: false, userDirections: ['Keep the background unchanged.'] });
    expect(controller.getSnapshot().pendingDirection).toBeNull();
  });

  it('replans an undelivered direction when candidate preview preparation fails before critic dispatch', async () => {
    let rejectCandidatePreview = false;
    const { controller, worker, source } = fixture({
      createPreview: async (image, assetId, role) => {
        if (rejectCandidatePreview && role === 'candidate') throw new Error('preview encoder failed');
        return { assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' };
      },
    });
    const experiment = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    vi.mocked(worker.experiment).mockImplementationOnce(() => experiment.promise);
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    expect(controller.steer('Preserve the original background.')).toBe('queued');
    rejectCandidatePreview = true;
    experiment.resolve(candidate());
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', pendingDirection: null });
    expect(worker.propose).toHaveBeenCalledTimes(2);
  });

  it('does not dispatch a stale critic after direction arrives during candidate preview preparation', async () => {
    const candidatePreview = deferred<Awaited<ReturnType<typeof createGeneralImagePreview>>>();
    const createPreview = vi.fn<typeof createGeneralImagePreview>(async (image, assetId, role) => {
      if (role === 'candidate') return candidatePreview.promise;
      return { assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' };
    });
    const { controller, worker, source } = fixture({ createPreview });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction recorded.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());

    const started = controller.start(input(source));
    await vi.waitFor(() => expect(createPreview).toHaveBeenCalledWith(expect.anything(), 'candidate-1', 'candidate'));
    expect(controller.steer('Preserve the background.')).toBe('queued');
    candidatePreview.resolve({ assetId: 'candidate-1', role: 'candidate', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' });
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ role: 'planner', userDirections: ['Preserve the background.'] });
    await started;

    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', pendingDirection: null, activeRequest: null });
  });

  it('keeps the loop steerable while a queued direction replans after critic failure', async () => {
    const { controller, worker, source } = fixture();
    const critic = deferred<GeneralImageProposal>();
    const replanner = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => critic.promise))
      .mockImplementationOnce(generalImageTestImplementation(() => replanner.promise));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());

    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(controller.steer('Preserve the fine detail.')).toBe('queued');
    critic.reject(new Error('critic unavailable'));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(3));
    expect(controller.hold()).toBe(true);
    expect(controller.steer('Keep the texture too.')).toBe('queued');
    controller.stop();
    replanner.resolve({ kind: 'finish', outcome: 'partial', summary: 'Direction recorded.', unmet: [] });
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', activeRequest: null });
  });

  it('keeps four maximum-length corrections parseable through a malformed planner repair', async () => {
    const { controller, worker, source } = fixture();
    const planner = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(() => {
      const call = vi.mocked(worker.propose).mock.calls.length;
      if (call <= 4) return Promise.resolve({ kind: 'question', question: 'Which adjustment should continue?', options: [] });
      if (call === 5) return Promise.reject(new GeneralImageModelTurnError('invalid-proposal'));
      return planner.promise;
    }));
    const directions = Array.from({ length: 4 }, (_, index) => `${index}:${index === 3 ? 'issue-sentinel-' : ''}${'d'.repeat(index === 3 ? 3983 : 3998)}`);
    const started = controller.start(input(source));

    for (const [index, direction] of directions.entries()) {
      await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('needs-input'));
      if (index === directions.length - 1) void controller.correct(direction);
      else await controller.correct(direction);
    }
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(6));
    const request = vi.mocked(worker.propose).mock.calls[5]![0];
    expect(request.userDirections).toEqual(directions);
    expect(request.feedback.length).toBeLessThanOrEqual(16_000);
    expect(request.feedback).toContain('issue-sentinel-');
    expect(parseGeneralImageModelRequest(request)).not.toBeNull();
    planner.resolve({ kind: 'finish', outcome: 'partial', summary: 'Directions retained.', unmet: [] });
    await started;
  });

  it('clears activeRequest when worker status rejects', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockRejectedValueOnce(new Error('status unavailable'));
    await controller.start(input(source));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', activeRequest: null });
  });

  it('clears activeRequest when an image-service request rejects at the deadline', async () => {
    let clock = 0;
    const { controller, worker, source } = fixture({ now: () => clock });
    vi.mocked(worker.status).mockResolvedValue(statusWithImageService);
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Warm it.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use image service.' }));
    vi.mocked(worker.imageEdit).mockImplementationOnce(() => {
      clock = GENERAL_IMAGE_LIMITS.taskTimeoutMs;
      return Promise.reject(new Error('image service unavailable'));
    });
    await controller.start(input(source, [], { maxImageCostMicros: 20 }));
    expect(controller.getSnapshot()).toMatchObject({ activeRequest: null });
  });

  it('records a matching-task late result once without changing the continuation task summary', async () => {
    const { controller, worker, source } = fixture();
    const oldProposal = deferred<GeneralImageProposal>();
    const newProposal = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(generalImageTestImplementation(() => oldProposal.promise))
      .mockImplementationOnce(generalImageTestImplementation(() => newProposal.promise));
    const oldStart = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop();
    expect(controller.getSnapshot().tasks).toHaveLength(1);
    const continuation = controller.continueAssignment(null);
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    oldProposal.resolve({ kind: 'finish', outcome: 'partial', summary: 'Old late result.', unmet: [] });
    await oldStart;
    await vi.waitFor(() => expect(controller.getSnapshot().tasks[0]?.lateResultsIgnored).toBe(1), { timeout: 250, interval: 10 });
    expect(controller.getSnapshot().activeRequest?.kind).toBe('planner');
    newProposal.resolve({ kind: 'finish', outcome: 'partial', summary: 'Current task.', unmet: [] });
    await continuation;
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('partial'));
    expect(controller.getSnapshot().tasks.filter(task => task.lateResultsIgnored > 0)).toHaveLength(1);
    expect(controller.getSnapshot().tasks.at(-1)).toMatchObject({ step: 2, lateResultsIgnored: 0 });
  });

  it('clears a critic-time Hold when default pace reaches its ready boundary', async () => {
    const { controller, worker, source } = fixture();
    const critic = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => critic.promise));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());

    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(controller.hold()).toBe(true);
    critic.resolve({ kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [], metRequirementIds: ['req-1'] });
    await started;

    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', holdRequested: false, canProceed: false });
  });
});
