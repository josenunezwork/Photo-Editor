import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';

function pixels(bytes: readonly number[], width = 1, height = 1): GeneralImagePixels {
  return { width, height, rgbaBase64: btoa(String.fromCharCode(...bytes)) };
}

function asset(id: string, role: GeneralImageAsset['role'], bytes = [10, 20, 30, 255]): GeneralImageAsset {
  return { id, name: `${id}.png`, role, ...pixels(bytes) };
}

function fixture() {
  const source = asset('source', 'source');
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'test', model: 'test-model', providerReady: true, imageService: null }),
    propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
  const controller = createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => 'task-1',
    createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  return { controller, worker, canvas, source };
}

function input(source: GeneralImageAsset, extras: readonly GeneralImageAsset[] = []) {
  return { goal: 'Make this photo look warmer.', assets: [source, ...extras], binding: { documentId: 'doc-1', revision: 2, generation: 3 }, sharePreviews: false, maxImageCostMicros: 0 } as const;
}

describe('general image task controller', () => {
  it('takes a broad image request through experiment, browser check, critic, and one Keep', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Adjust the tone.' })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'The warmer candidate meets the request.', issues: [] });
    vi.mocked(worker.experiment).mockResolvedValue({ pixels: pixels([30, 40, 50, 255]), summary: 'Adjusted warmth.', measurements: {} });
    const task = input(source);
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', binding: task.binding });

    await controller.start(task);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', experiments: 1, modelCalls: 2, selectedCandidateId: 'candidate-1' });
    expect(vi.mocked(worker.propose).mock.calls[0]![0]).toMatchObject({ role: 'planner', previews: [] });
    expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ role: 'critic', previews: [], imageServicesAllowed: false });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].feedback).not.toContain('Adjusted warmth.');

    await expect(controller.keep()).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].binding).toBe(task.binding);
    expect(controller.getSnapshot().phase).toBe('published');
  });

  it('keeps a rejected candidate as evidence and repairs after an independent critic response', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'first', explanation: 'First attempt.' })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'revise', summary: 'The first result is too blue.', issues: ['Reduce blue.'] })
      .mockResolvedValueOnce({ kind: 'experiment', program: 'second', explanation: 'Repair the color balance.' })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'The correction is balanced.', issues: [] });
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ pixels: pixels([10, 20, 240, 255]), summary: 'Blue candidate.', measurements: {} })
      .mockResolvedValueOnce({ pixels: pixels([40, 30, 20, 255]), summary: 'Balanced candidate.', measurements: {} });

    await controller.start({ ...input(source), sharePreviews: true });
    const state = controller.getSnapshot();
    expect(state.phase).toBe('ready');
    expect(state.candidates.map((candidate) => candidate.review)).toEqual(['revise', 'accepted']);
    expect(state.experiments).toBe(2);
    expect(state.modelCalls).toBe(4);
    expect(vi.mocked(worker.propose).mock.calls[2]![0]).toMatchObject({
      role: 'planner',
      previews: expect.arrayContaining([expect.objectContaining({ role: 'candidate' })]),
    });
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).toContain('Previous bounded method:\nfirst');
  });

  it('pauses for clarification without resetting the task budget', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'question', question: 'Should the background remain unchanged?', options: ['Yes', 'No'] })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'I need a source reference before continuing.', unmet: ['Reference image'] });

    await controller.start(input(source));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'needs-input', modelCalls: 1, question: { text: 'Should the background remain unchanged?' } });
    await controller.answer('Yes, preserve the background.');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelCalls: 2, experiments: 0 });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].feedback).toContain('Yes, preserve the background.');
  });

  it('rejects a result that changes protected mask pixels before the critic sees it', async () => {
    const { controller, worker, source } = fixture();
    const mask = asset('mask', 'mask', [0, 0, 0, 0]);
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'bad-mask', explanation: 'Try the edit.' })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'No mask-safe result was found.', unmet: ['Mask-safe candidate'] });
    vi.mocked(worker.experiment).mockResolvedValue({ pixels: pixels([80, 20, 30, 255]), summary: 'Changed outside mask.', measurements: { changedPixels: 0 } });

    await controller.start(input(source, [mask]));
    expect(controller.getSnapshot().candidates[0]).toMatchObject({ review: 'rejected', measurement: { maxOutsideMaskDelta: 70 } });
    expect(worker.propose).toHaveBeenCalledTimes(2);
    expect(worker.propose).not.toHaveBeenCalledWith(expect.objectContaining({ role: 'critic' }), expect.anything());
  });

  it('Stop aborts a pending planner call and ignores its late candidate', async () => {
    const { controller, worker, source } = fixture();
    let release: (proposal: Awaited<ReturnType<GeneralImageWorkerPort['propose']>>) => void = () => { throw new Error('Planner promise was not created.'); };
    vi.mocked(worker.propose).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const pending = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop();
    release({ kind: 'experiment', program: 'late', explanation: 'Late result.' });
    await pending;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
  });

  it('does not dispatch an image-service call when the remaining allowance is below its disclosed ceiling', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'test', model: 'test-model', providerReady: true, imageService: { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10 } });
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'image-edit', prompt: 'Improve the shadows.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use image editing.' })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'The allowance is too small.', unmet: ['Image-service allowance'] });

    await controller.start({ ...input(source), maxImageCostMicros: 9 });
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', imageCostMicros: 0 });
  });

  it('chains a revised image-service candidate into the next local experiment without replacing the original source', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'test', model: 'test-model', providerReady: true, imageService: { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10 } });
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'image-edit', prompt: 'Repair the logo area.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the admitted image service.' })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'revise', summary: 'Use the service result as a basis for a local repair.', issues: [] })
      .mockResolvedValueOnce({ kind: 'experiment', program: 'paste reference', explanation: 'Refine the service result locally.' })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] });
    vi.mocked(worker.imageEdit).mockResolvedValue({ pixels: pixels([40, 50, 60, 255]), summary: 'Service result.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' });
    vi.mocked(worker.experiment).mockResolvedValue({ pixels: pixels([70, 80, 90, 255]), summary: 'Local repair.', measurements: {} });

    await controller.start({ ...input(source), sharePreviews: true, maxImageCostMicros: 10 });
    const experiment = vi.mocked(worker.experiment).mock.calls[0]![0];
    expect(experiment.assets.find((asset) => asset.id === 'source')).toEqual(source);
    expect(experiment.assets.find((asset) => asset.id === 'previous-candidate')).toMatchObject({ role: 'reference', rgbaBase64: pixels([40, 50, 60, 255]).rgbaBase64 });
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).toContain('“previous-candidate”');
  });

  it('keeps one deadline across a pending worker check and cancels the exact task when it expires', async () => {
    vi.useFakeTimers();
    const { controller, worker, source } = fixture();
    let resolveStatus: (status: Awaited<ReturnType<GeneralImageWorkerPort['status']>>) => void = () => { throw new Error('Status promise was not created.'); };
    vi.mocked(worker.status).mockImplementation(() => new Promise((resolve) => { resolveStatus = resolve; }));
    const pending = controller.start(input(source));
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', summary: 'The task time limit was reached.' });
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    resolveStatus({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'test', model: 'test-model', providerReady: true, imageService: null });
    await pending;
    vi.useRealTimers();
  });

  it('keeps the original deadline while a clarification answer starts a new planner turn', async () => {
    vi.useFakeTimers();
    const { controller, worker, source } = fixture();
    let release: (proposal: Awaited<ReturnType<GeneralImageWorkerPort['propose']>>) => void = () => { throw new Error('Planner promise was not created.'); };
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'question', question: 'Keep the existing shadows?', options: ['Yes', 'No'] })
      .mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    await controller.start(input(source));
    const pending = controller.answer('Yes.');
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.propose).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(controller.getSnapshot().phase).toBe('partial');
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    release({ kind: 'finish', outcome: 'partial', summary: 'Late.', unmet: [] });
    await pending;
    vi.useRealTimers();
  });

  it('keeps the original deadline while a correction starts a new planner turn', async () => {
    vi.useFakeTimers();
    const { controller, worker, source } = fixture();
    let release: (proposal: Awaited<ReturnType<GeneralImageWorkerPort['propose']>>) => void = () => { throw new Error('Planner promise was not created.'); };
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'Need a refinement.', unmet: ['Refinement'] })
      .mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    await controller.start(input(source));
    const pending = controller.correct('Make the highlights softer.');
    await vi.advanceTimersByTimeAsync(0);
    expect(worker.propose).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(controller.getSnapshot().phase).toBe('partial');
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    release({ kind: 'finish', outcome: 'partial', summary: 'Late.', unmet: [] });
    await pending;
    vi.useRealTimers();
  });

  it('settles an expired clarification without starting another worker turn', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-25T00:00:00.000Z'));
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockResolvedValueOnce({ kind: 'question', question: 'Preserve the background?', options: ['Yes', 'No'] });
    await controller.start(input(source));
    vi.setSystemTime(new Date('2026-10-25T00:10:00.000Z'));
    await controller.answer('Yes.');
    expect(controller.getSnapshot().phase).toBe('partial');
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('settles an expired correction without starting another worker turn', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-25T00:00:00.000Z'));
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'Need a refinement.', unmet: ['Refinement'] });
    await controller.start(input(source));
    vi.setSystemTime(new Date('2026-10-25T00:10:00.000Z'));
    await controller.correct('Make the highlights softer.');
    expect(controller.getSnapshot().phase).toBe('partial');
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('allows only the first Keep while publication is pending', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'candidate', explanation: 'Make a correction.' })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] });
    vi.mocked(worker.experiment).mockResolvedValue({ pixels: pixels([30, 40, 50, 255]), summary: 'Candidate.', measurements: {} });
    let release: (result: Awaited<ReturnType<GeneralImageCanvasPort['publish']>>) => void = () => { throw new Error('Publication promise was not created.'); };
    vi.mocked(canvas.publish).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    await controller.start(input(source));
    const first = controller.keep();
    await expect(controller.keep()).resolves.toEqual({ status: 'invalid' });
    release({ status: 'published', historyEntryId: 'history-1', binding: input(source).binding });
    await expect(first).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
  });
});
