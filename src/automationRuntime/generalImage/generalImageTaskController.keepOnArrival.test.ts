import { GENERAL_IMAGE_QUALITY_REVIEW_COPY as QUALITY_COPY } from './generalImageQualityReviewCopy';
import type { createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn, generalImageTestImplementation } from '@/test/generalImageModelFixture';
import { describe, expect, it, vi } from 'vitest';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImageDeliveryGateResult,
  type GeneralImagePixels,
  type GeneralImageProposal,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';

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
  deliveryPolicy?: GeneralImageTaskControllerOptions['deliveryPolicy'];
  followups?: boolean;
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
  const createController = () => createGeneralImageTaskController(worker, canvas, {
    now: options.now,
    deliveryPolicy: options.deliveryPolicy,
    createTaskId: () => `task-${++sequence}`,
    createPreview: options.createPreview ?? (async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' })),
  });
  const controller = options.followups ? createGeneralImageFollowupController(createController, canvas) : createController();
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

const candidate = (bytes = [30, 20, 10, 255]) => ({ kind: 'candidate' as const, pixels: pixels(bytes), report: { summary: 'Candidate.', measurements: {} } });

describe('Keep on engine result arrival', () => {
  it.each([true, false])('shows the required Keep check before a pending model review ends (passes: %s)', async pass => {
    const check = deferred<GeneralImageDeliveryGateResult>();
    const { controller, worker, canvas, source } = fixture({
      followups: true, deliveryPolicy: { gateVetoesAccept: true, gate: () => check.promise },
    });
    const critic = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => critic.promise));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());
    const updates: unknown[] = [];
    const unsubscribe = controller.subscribe(() => { updates.push(controller.getSnapshot().selectedKeepCheck); });
    const started = controller.start(input(source));
    try {
      await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
      expect(controller.getSnapshot()).toMatchObject({ phase: 'reviewing', selectedKeepCheck: 'pending' });
      if (!pass) {
        generalImageFollowups(controller)!.strength(0.5);
        await expect(controller.keep('human')).resolves.toMatchObject({ status: 'invalid' });
        expect(controller.getSnapshot().selectedKeepCheck).toBe('pending');
        expect(canvas.publish).not.toHaveBeenCalled();
      }
      const updatesBeforeCheck = updates.length;
      check.resolve({ pass, failures: pass ? [] : ['product-hue'], measured: ['product-hue'] });
      await vi.waitFor(() => expect(updates.slice(updatesBeforeCheck)).toContain(pass ? undefined : 'failed'));
      expect(controller.getSnapshot().phase).toBe('reviewing');
      await expect(controller.keep('human')).resolves.toMatchObject({ status: pass ? 'published' : 'invalid' });
      expect(canvas.publish).toHaveBeenCalledTimes(pass ? 1 : 0);
      expect(worker.cancel).toHaveBeenCalledTimes(pass ? 1 : 0);
    } finally {
      unsubscribe();
      check.resolve({ pass, failures: pass ? [] : ['product-hue'], measured: ['product-hue'] });
      controller.dispose();
      critic.resolve({ kind: 'critique', verdict: 'reject', summary: 'A late concern.', issues: [] });
      await started;
    }
  });

  it('keeps the blind draft selected while its required local check settles', async () => {
    const check = deferred<GeneralImageDeliveryGateResult>();
    const gate = vi.fn(() => check.promise);
    const { controller, worker, canvas, source } = fixture({ deliveryPolicy: { gateVetoesAccept: true, gate } });
    vi.mocked(worker.propose).mockImplementationOnce(async request =>
      generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());
    const started = controller.start(input(source, [], { sharePreviews: false }));
    try {
      await vi.waitFor(() => expect(gate).toHaveBeenCalledOnce());
      expect(controller.getSnapshot()).toMatchObject({ selectedCandidateId: 'candidate-1', selectedKeepCheck: 'pending' });
      check.resolve({ pass: true, failures: [], measured: ['product-hue'] });
      await started;
      expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', selectedCandidateId: 'candidate-1' });
      expect(worker.propose).toHaveBeenCalledOnce();
      await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
      expect(canvas.publish).toHaveBeenCalledOnce();
    } finally {
      check.resolve({ pass: true, failures: [], measured: ['product-hue'] });
      controller.dispose();
      await started;
    }
  });

  it('cancels an in-flight review and publishes once without waiting for its reply', async () => {
    const { controller, worker, canvas, source } = fixture();
    const critic = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => critic.promise));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'reviewing', candidates: [{ review: 'pending', hardChecks: 'passed' }] });
    expect(canvas.publish).not.toHaveBeenCalled();
    const reserved = controller.getSnapshot().modelCostMicros;
    const keeping = controller.keep('human');
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    await expect(keeping).resolves.toMatchObject({ status: 'published' });
    expect(worker.cancel).toHaveBeenCalledExactlyOnceWith(controller.getSnapshot().taskId);
    expect(vi.mocked(worker.propose).mock.calls[1]![1].aborted).toBe(true);
    expect(canvas.publish).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'published', steps: [{ basis: 'human' }], modelCostMicros: reserved });
    critic.resolve({ kind: 'critique', verdict: 'reject', summary: 'A late concern.', issues: [] });
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'published', steps: [{ basis: 'human' }] });
    expect(controller.getSnapshot().summary).not.toBe('A late concern.');
    expect(worker.propose).toHaveBeenCalledTimes(2);
    controller.dispose();
  });

  it('retains a result through Stop, marks review incomplete, and publishes only on Keep', async () => {
    const { controller, worker, canvas, source } = fixture();
    const critic = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => critic.promise));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(2));
    await expect(controller.keep()).resolves.toEqual({ status: 'invalid' });
    expect(canvas.publish).not.toHaveBeenCalled();
    controller.stop();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [{ review: 'unreviewed', reviewSummary: QUALITY_COPY.stopped }] });
    expect(canvas.publish).not.toHaveBeenCalled();
    critic.resolve({ kind: 'critique', verdict: 'reject', summary: 'Late review.', issues: [] });
    await started;
    expect(controller.getSnapshot().candidates[0]?.reviewSummary).toBe(QUALITY_COPY.stopped);
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'published', steps: [{ basis: 'human' }] });
    controller.dispose();
  });

  it('does not retry an uncertain publication after Stop', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'uncertain' });
    await controller.start(input(source));
    await expect(controller.keep()).resolves.toEqual({ status: 'uncertain' });
    controller.stop();
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    expect(canvas.publish).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it.each(['accept', 'uncertain'] as const)('keeps after a %s review without giving the model publication authority', async verdict => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict, summary: verdict === 'accept' ? 'Looks right.' : 'The edge near the hair looks rough.', issues: [] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());
    await controller.start(input(source));
    expect(canvas.publish).not.toHaveBeenCalled();
    expect(controller.getSnapshot().candidates[0]?.reviewSummary).toContain(verdict === 'accept' ? 'Looks right.' : 'hair');
    await expect(controller.keep(verdict === 'accept' ? undefined : 'human')).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('refuses a result failing browser preservation checks while review is pending', async () => {
    const { controller, worker, canvas, source } = fixture();
    const next = deferred<GeneralImageProposal>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'experiment', program: 'edit', explanation: 'Edit.' }))
      .mockImplementationOnce(generalImageTestImplementation(() => next.promise));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate());
    const started = controller.start(input(source, [asset('mask', 'mask', [0, 0, 0, 0])]));
    await vi.waitFor(() => expect(controller.getSnapshot().candidates[0]?.hardChecks).toBe('failed'));
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    expect(canvas.publish).not.toHaveBeenCalled();
    controller.stop();
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    expect(canvas.publish).not.toHaveBeenCalled();
    next.resolve({ kind: 'finish', outcome: 'partial', summary: 'Stopped.', unmet: [] });
    await started;
    controller.dispose();
  });
});
