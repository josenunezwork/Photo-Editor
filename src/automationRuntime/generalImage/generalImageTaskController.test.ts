import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImagePixels, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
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
  return { goal: 'Make this photo look warmer.', assets: [source, ...extras], binding: { documentId: 'doc-1', revision: 2, generation: 3 }, sourceKey: null, sharePreviews: false, maxImageCostMicros: 0 } as const;
}

describe('general image task controller', () => {
  it('takes a broad image request through experiment, browser check, critic, and one Keep', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Adjust the tone.' })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'The warmer candidate meets the request.', issues: [] });
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Adjusted warmth.', measurements: {} } });
    const task = { ...input(source), sharePreviews: true };
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: task.binding, sourceKey: null });

    await controller.start(task);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', experiments: 1, modelCalls: 2, selectedCandidateId: 'candidate-1' });
    expect(vi.mocked(worker.propose).mock.calls[0]![0]).toMatchObject({ role: 'planner', previews: [expect.objectContaining({ assetId: 'source' })] });
    expect(vi.mocked(worker.propose).mock.calls[1]![0]).toMatchObject({ role: 'critic', previews: expect.arrayContaining([expect.objectContaining({ assetId: 'source' }), expect.objectContaining({ assetId: 'candidate-1' })]), imageServicesAllowed: false, journal: [], observations: [], previousProgram: null });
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
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([10, 20, 240, 255]), report: { summary: 'Blue candidate.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 30, 20, 255]), report: { summary: 'Balanced candidate.', measurements: {} } });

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
    expect(vi.mocked(worker.propose).mock.calls[2]![0].observations).toEqual(expect.arrayContaining([expect.objectContaining({ report: expect.objectContaining({ summary: 'Blue candidate.' }) })]));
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
    expect(vi.mocked(worker.propose).mock.calls[1]![0].feedback).toContain('Previous clarification request: Should the background remain unchanged?');
  });

  it('rejects a result that changes protected mask pixels before the critic sees it', async () => {
    const { controller, worker, source } = fixture();
    const mask = asset('mask', 'mask', [0, 0, 0, 0]);
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'bad-mask', explanation: 'Try the edit.' })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'No mask-safe result was found.', unmet: ['Mask-safe candidate'] });
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([80, 20, 30, 255]), report: { summary: 'Changed outside mask.', measurements: { changedPixels: 0 } } });

    await controller.start(input(source, [mask]));
    expect(controller.getSnapshot().candidates[0]).toMatchObject({ review: 'rejected', measurement: { maxOutsideMaskDelta: 70 } });
    expect(worker.propose).toHaveBeenCalledTimes(2);
    expect(worker.propose).not.toHaveBeenCalledWith(expect.objectContaining({ role: 'critic' }), expect.anything());
    controller.selectCandidate('candidate-1');
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
  });

  it('skips the critic and selects a hard-valid candidate for explicit human Keep when evidence is not shared', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose).mockResolvedValue({ kind: 'experiment', program: 'candidate', explanation: 'Return a candidate.' });
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Candidate.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: input(source).binding, sourceKey: null });

    await controller.start(input(source));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', selectedCandidateId: 'candidate-1', candidates: [expect.objectContaining({ review: 'unreviewed', hardChecks: 'passed' })] });
    expect(worker.propose).toHaveBeenCalledTimes(1);
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
  });

  it('admits one bounded inspection and charges its continuation to the model-call budget', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'No candidate.', unmet: ['Candidate'] });

    await controller.start({ ...input(source), sharePreviews: true });
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', inspections: 1, modelCalls: 2 });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].previews).toEqual(expect.arrayContaining([expect.objectContaining({ assetId: 'source', crop: { x: 0, y: 0, width: 1, height: 1, sourceWidth: 1, sourceHeight: 1 } })]));
  });

  it('repairs one typed malformed planner turn and stops after a second malformed turn', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockRejectedValue(new GeneralImageModelTurnError('invalid-proposal'));

    await controller.start({ ...input(source), sharePreviews: true });
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', modelCalls: 2 });
    expect(worker.propose).toHaveBeenCalledTimes(2);
  });

  it('Stop aborts a pending planner call and ignores its late candidate', async () => {
    const { controller, worker, source } = fixture();
    let release: (proposal: Awaited<ReturnType<GeneralImageWorkerPort['propose']>>) => void = () => { throw new Error('Planner promise was not created.'); };
    vi.mocked(worker.propose).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const pending = controller.start(input(source));
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
    expect(worker.cancel).toHaveBeenCalledWith('task-1');
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'current-code', explanation: 'New task method.' })
      .mockResolvedValue({ kind: 'finish', outcome: 'partial', summary: 'Continue later.', unmet: [] });
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'observation', report: { summary: 'Local finding.', measurements: {} } });
    await controller.start({ ...input(source), goal: 'Start a fresh task.' });
    expect(vi.mocked(worker.propose).mock.calls[1]![0].previousProgram).toBeNull();
    release({ kind: 'experiment', program: 'late', explanation: 'Late result.' });
    await pending;
    await controller.correct('Continue the current method.');
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0].previousProgram).toBe('current-code');
    controller.dispose();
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
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([70, 80, 90, 255]), report: { summary: 'Local repair.', measurements: {} } });

    await controller.start({ ...input(source), sharePreviews: true, maxImageCostMicros: 10 });
    const experiment = vi.mocked(worker.experiment).mock.calls[0]![0];
    expect(experiment.assets.find((asset) => asset.id === 'source')).toEqual(source);
    expect(experiment.assets.find((asset) => asset.id === 'previous-candidate')).toMatchObject({ role: 'reference', rgbaBase64: pixels([40, 50, 60, 255]).rgbaBase64 });
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).toContain('“previous-candidate”');
    expect(vi.mocked(worker.propose).mock.calls[2]![0].assets).toEqual([{ id: 'source', name: 'source.png', role: 'source', width: 1, height: 1 }]);
    expect(vi.mocked(worker.propose).mock.calls[2]![0].previews).toEqual(expect.arrayContaining([expect.objectContaining({ assetId: 'previous-candidate' })]));
  });

  it.each([true, false])('returns a fixed diagnostic and prior method to the same planner with visual sharing %s', async (sharePreviews) => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'inspect pixels', explanation: 'Inspect the supplied pixels.' })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'No candidate was produced.', unmet: ['Candidate'] });
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 1 } });

    await controller.start({ ...input(source), sharePreviews });
    const repair = vi.mocked(worker.propose).mock.calls[1]![0];
    expect(repair.feedback).toContain('The local program was refused during execute: program-error.');
    expect(repair.previousProgram).toBe('inspect pixels');
    expect(repair.observations).toEqual([expect.objectContaining({ diagnostic: expect.objectContaining({ code: 'program-error' }) })]);
  });

  it('resends the full prior code without local findings or pixels and clears it on a new task', async () => {
    const { controller, worker, source } = fixture();
    const program = 'x'.repeat(32768);
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program, explanation: 'Inspect the input.' })
      .mockResolvedValue({ kind: 'finish', outcome: 'partial', summary: 'Need another direction.', unmet: [] });
    const report = { summary: 'withheld-report-sentinel', measurements: { privateMetric: 12345 } };
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'observation', report });
    await controller.start(input(source));
    const repair = vi.mocked(worker.propose).mock.calls[1]![0];
    expect(repair).toMatchObject({ role: 'planner', previousProgram: program, shareEvidence: false, previews: [], observations: [], journal: [] });
    expect(JSON.stringify(repair)).not.toContain(report.summary);
    expect(JSON.stringify(repair)).not.toContain('privateMetric');
    expect(JSON.stringify(repair)).not.toContain(source.rgbaBase64);
    expect(controller.getSnapshot().observations).toEqual([expect.objectContaining({ report })]);
    await controller.start({ ...input(source), goal: 'A different task.' });
    expect(vi.mocked(worker.propose).mock.calls[2]![0].previousProgram).toBeNull();
    controller.dispose();
  });

  it('keeps one deadline across a pending worker check and cancels the exact task when it expires', async () => {
    vi.useFakeTimers();
    const { controller, worker, source } = fixture();
    let resolveStatus: (status: Awaited<ReturnType<GeneralImageWorkerPort['status']>>) => void = () => { throw new Error('Status promise was not created.'); };
    vi.mocked(worker.status).mockImplementation(() => new Promise((resolve) => { resolveStatus = resolve; }));
    const pending = controller.start(input(source));
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'expired', summary: 'The task time limit was reached.' });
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
    expect(controller.getSnapshot().phase).toBe('expired');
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
    expect(controller.getSnapshot().phase).toBe('expired');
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
    expect(controller.getSnapshot().phase).toBe('expired');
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
    expect(controller.getSnapshot().phase).toBe('expired');
    expect(worker.status).toHaveBeenCalledTimes(1);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('allows only the first Keep while publication is pending', async () => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'experiment', program: 'candidate', explanation: 'Make a correction.' })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] });
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Candidate.', measurements: {} } });
    let release: (result: Awaited<ReturnType<GeneralImageCanvasPort['publish']>>) => void = () => { throw new Error('Publication promise was not created.'); };
    vi.mocked(canvas.publish).mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    await controller.start({ ...input(source), sharePreviews: true });
    const first = controller.keep();
    await expect(controller.keep()).resolves.toEqual({ status: 'invalid' });
    release({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: input(source).binding, sourceKey: null });
    await expect(first).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
  });
});
