import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageTaskInput, type GeneralImageExperimentRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { createGeneralImageFollowupController, generalImageFollowups, pinGeneralImageFollowupWorker } from './generalImageFollowupController';
import { GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from './generalImageFollowupCopy';

function fixture(width = 2) {
  const sourceBytes = new Uint8Array(width * 4);
  for (let offset = 0; offset < sourceBytes.length; offset += 4) sourceBytes.set([10, 20, 30, 255], offset);
  const maskBytes = new Uint8Array(width * 4); maskBytes[3] = 255;
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, 1, sourceBytes)! };
  const mask: GeneralImageAsset = { ...source, id: 'mask', role: 'mask', ...encodeGeneralImagePixels(width, 1, maskBytes)! };
  const input: GeneralImageTaskInput = { goal: 'Add a balloon', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 2_000_000 };
  let current = source;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: vi.fn(async request => generalImageTestTurn(request, request.role === 'critic' ? { kind: 'critique', verdict: 'accept', summary: 'Done.', issues: [] } : { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Edit it.' })),
    experiment: vi.fn(async (request: GeneralImageExperimentRequest) => {
      const pixels = request.assets.find(asset => asset.role === 'source')!;
      const bytes = decodeGeneralImagePixels(pixels)!; bytes[0] = bytes[0]! + 40;
      return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(pixels.width, pixels.height, bytes)!, report: { summary: 'Changed.', measurements: {} } };
    }), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: current, binding: { ...input.binding!, revision: 2 }, sourceKey: 'new-key' })),
    publish: vi.fn(async publication => { current = { ...source, ...publication.pixels }; return { status: 'published' as const, historyEntryId: 'one-entry', layerId: 'one-layer', form: publication.form, binding: input.binding!, sourceKey: 'new-key' }; }),
  };
  let task = 0;
  const pinned = pinGeneralImageFollowupWorker(worker, { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(pinned, canvas, { createTaskId: () => `task-${++task}`, createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) }), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  return { controller, session: generalImageFollowups(controller)!, source, mask, input, worker, canvas };
}

describe('ephemeral engine follow-up chain', () => {
  it('bounds interactive previews while refinement and Keep retain full-size pixels', async () => {
    const { controller, session, input, canvas, worker } = fixture(2048);
    await controller.start(input);
    session.strength(0.5);
    expect(session.preview()!.width).toBe(1024);
    expect(session.pixels()!.width).toBe(2048);
    await session.send('more red');
    expect(vi.mocked(worker.experiment).mock.calls[1]![0].assets.find(asset => asset.role === 'source')!.width).toBe(2048);
    await controller.keep('human');
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].pixels.width).toBe(2048);
  });
  it('refuses a different recipient or price before the next provider turn', async () => {
    const { controller, session, input, worker } = fixture();
    await controller.start(input);
    const calls = vi.mocked(worker.propose).mock.calls.length;
    const status = await worker.status(new AbortController().signal);
    vi.mocked(worker.status).mockResolvedValue({ ...status, model: 'changed-model' });
    await session.send('more red');
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(session.snapshot().notice).toBe(COPY.unsupported);
  });
  it('latches invalid receipts before publication or another pass', async () => {
    const { controller, session, input, worker, canvas } = fixture();
    vi.mocked(worker.propose).mockImplementation(async request => {
      const turn = generalImageTestTurn(request, request.role === 'critic' ? { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] } : { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Edit it.' });
      return request.role === 'critic' ? { ...turn, receipt: { ...turn.receipt, taskId: 'wrong-task' } } : turn;
    });
    await controller.start({ ...input, sharePreviews: true });
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', terminalReason: 'invalid-receipt' });
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'invalid' });
    const calls = vi.mocked(worker.propose).mock.calls.length;
    await session.send('more red');
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(canvas.publish).not.toHaveBeenCalled();
  });
  it('latches uncertain publication and blocks Keep and further spending', async () => {
    const { controller, session, input, canvas, worker } = fixture();
    await controller.start(input);
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'uncertain' });
    await controller.keep('human');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', notice: { kind: 'publication-uncertain' } });
    await controller.keep('human');
    const calls = vi.mocked(worker.propose).mock.calls.length;
    await session.send('more red');
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(canvas.publish).toHaveBeenCalledTimes(1);
  });
  it('treats an exception during Keep as uncertain and prevents duplicate publication', async () => {
    const { controller, input, canvas } = fixture();
    await controller.start(input);
    vi.mocked(canvas.publish).mockRejectedValue(new Error('Connection lost during publication'));
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'uncertain' });
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'invalid' });
    expect(canvas.publish).toHaveBeenCalledOnce();
  });
  it('truncates a branch so Undo returns to its actual parent', async () => {
    const { controller, session, input } = fixture();
    await controller.start(input); await session.send('smaller');
    session.select(1); await Promise.resolve();
    await session.send('more red');
    expect(session.snapshot().count).toBe(2);
    await session.send('undo that');
    expect(session.snapshot().selected).toBe(1);
  });

  it('refines the previous pixels and request with the same mask and remaining allowance, publishing only on Keep', async () => {
    const { controller, session, input, worker, canvas, mask } = fixture();
    await controller.start(input);
    const first = controller.getSnapshot().candidates[0]!.pixels;
    const cost = controller.getSnapshot().modelCostMicros;
    await session.send('smaller');
    expect(session.snapshot()).toMatchObject({ count: 2, selected: 2 });
    const second = vi.mocked(worker.experiment).mock.calls[1]![0];
    expect(second.assets.find(asset => asset.role === 'source')).toMatchObject(first);
    expect(second.assets.find(asset => asset.role === 'mask')).toEqual(mask);
    expect(vi.mocked(worker.propose).mock.calls[1]![0].goal).toContain('Previous request: Add a balloon\nFollow-up: smaller');
    expect(controller.getSnapshot().modelCostMicros).toBe(cost * 2);
    expect(canvas.publish).not.toHaveBeenCalled();
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].binding).toEqual(input.binding);
    expect(decodeGeneralImagePixels(vi.mocked(canvas.publish).mock.calls[0]![0].pixels)![0]).toBe(90);
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'invalid' });
  });
  it('changes strength instantly without any worker call and keeps the shown blended step', async () => {
    const { controller, session, input, worker, canvas } = fixture();
    await controller.start(input);
    const calls = vi.mocked(worker.propose).mock.calls.length;
    await session.send('a bit less'); session.strength(0.5);
    const shown = session.pixels()!;
    expect(session.snapshot().strength).toBe(0.5);
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(worker.experiment).toHaveBeenCalledTimes(1);
    expect(canvas.publish).not.toHaveBeenCalled();
    await controller.keep('human');
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].pixels.rgbaBase64).not.toBe(input.assets[0]!.rgbaBase64);
    expect(decodeGeneralImagePixels(vi.mocked(canvas.publish).mock.calls[0]![0].pixels)![0]).toBe(decodeGeneralImagePixels(shown)![0]);
  });
  it('selects any earlier step, undoes to Original without publication, and retries from the same input', async () => {
    const { controller, session, input, worker, canvas } = fixture();
    await controller.start(input); await session.send('smaller');
    await session.send('undo that');
    expect(session.snapshot().selected).toBe(1);
    await session.send('try again');
    const attempts = vi.mocked(worker.experiment).mock.calls;
    expect(attempts[2]![0].assets).toEqual(attempts[0]![0].assets);
    expect(vi.mocked(worker.propose).mock.calls[2]![0].goal).toBe(input.goal);
    session.select(0); await Promise.resolve();
    expect(controller.getSnapshot().candidates[0]!.pixels).toEqual(input.assets[0]);
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'invalid' });
    expect(canvas.publish).not.toHaveBeenCalled();
  });
  it('clears every retained result on discard and ignores late calls', async () => {
    const { controller, session, input, canvas, worker } = fixture();
    await controller.start(input); await session.send('smaller');
    session.discard();
    expect(session.snapshot()).toMatchObject({ count: 0, selected: 0, goal: '' });
    expect(controller.getSnapshot()).toMatchObject({ source: null, candidates: [], selectedCandidateId: null, steps: [] });
    const calls = vi.mocked(worker.propose).mock.calls.length;
    await session.send('smaller'); await controller.keep('human');
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(canvas.publish).not.toHaveBeenCalled();
  });
  it('retains the shown result when a follow-up is unsupported', async () => {
    const { controller, session, input, worker } = fixture();
    await controller.start(input);
    const first = controller.getSnapshot().candidates[0]!.pixels;
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'unsupported', summary: 'Cannot do that.', unmet: [] }));
    await session.send('move it to the left');
    expect(session.snapshot().notice).toBe(COPY.unsupported);
    expect(controller.getSnapshot().candidates[0]!.pixels).toEqual(first);
    expect(controller.getSnapshot().phase).toBe('ready');
  });
  it('never replenishes a spent allowance for another pass', async () => {
    const { controller, session, input, worker } = fixture();
    await controller.start({ ...input, maxModelCostMicros: GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall });
    const calls = vi.mocked(worker.propose).mock.calls.length;
    await session.send('smaller');
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(session.snapshot().notice).toBe(COPY.limit);
  });
  it('continues after Keep from its pixels with a fresh binding without spending for local strength', async () => {
    const { controller, session, input, worker, canvas } = fixture();
    await controller.start(input); await controller.keep('human');
    const calls = vi.mocked(worker.propose).mock.calls.length;
    await session.send('a bit less');
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(canvas.capture).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().phase).toBe('ready');
    await controller.keep('human');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'published', terminalReason: 'accepted', notice: null, error: null });
    expect(vi.mocked(canvas.publish).mock.calls[1]![0].binding.revision).toBe(2);
    await session.send('more red');
    expect(session.snapshot().count).toBe(1);
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0].goal).toContain('Follow-up: more red');
  });
  it('preserves kept assignment steps and continues remaining requirements across compound passes', async () => {
    const { controller, input, worker, canvas } = fixture();
    let step = 0;
    vi.mocked(worker.propose).mockImplementation(async request => {
      if (request.role === 'planner') {
        step += 1;
        if (step === 1) return generalImageTestTurn(request, { kind: 'plan', requirements: ['First step.', 'Second step.'], summary: 'Two steps.' });
        return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Apply requirement.', requirementIds: [step === 2 ? 'req-1' : 'req-2'] });
      }
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [], metRequirementIds: request.step === 1 ? ['req-1'] : ['req-1', 'req-2'], unmetRequirementIds: request.step === 1 ? ['req-2'] : [] });
    });
    await controller.start({ ...input, sharePreviews: true });
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    expect(controller.getSnapshot().steps).toHaveLength(1);
    expect(controller.getSnapshot().canContinue).toBe(true);
    await controller.continueAssignment(null);
    expect(controller.getSnapshot().phase).toBe('ready');
    expect(controller.getSnapshot().steps).toHaveLength(1);
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    expect(controller.getSnapshot().steps).toHaveLength(2);
    expect(canvas.publish).toHaveBeenCalledTimes(2);
  });
  it('preserves pace chosen before start across start and follow-up passes', async () => {
    const { controller, session, input } = fixture();
    controller.setPace('until-complete');
    await controller.start({ ...input, sharePreviews: true });
    expect(controller.getSnapshot().pace).toBe('until-complete');
    await session.send('smaller');
    expect(controller.getSnapshot().pace).toBe('until-complete');
  });
  it('surfaces stopped phase when a post-Keep continuation is stopped before producing a new candidate', async () => {
    const { controller, input, worker } = fixture();
    let planners = 0;
    let releaseSecond!: () => void;
    vi.mocked(worker.propose).mockImplementation(async request => {
      if (request.role === 'planner') {
        planners += 1;
        if (planners === 1) return generalImageTestTurn(request, { kind: 'plan', requirements: ['Step 1.', 'Step 2.'], summary: 'Two steps.' });
        if (planners === 3) await new Promise<void>(resolve => { releaseSecond = resolve; });
        return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Edit.', requirementIds: ['req-1'] });
      }
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] });
    });
    await controller.start({ ...input, sharePreviews: true });
    await controller.keep('human');
    const continuing = controller.continueAssignment(null);
    await vi.waitFor(() => expect(planners).toBe(3));
    controller.stop();
    releaseSecond();
    await continuing;
    expect(controller.getSnapshot().phase).toBe('stopped');
  });
});

it('reports model and image balances separately before and after a follow-up', async () => {
  const { controller, session, input } = fixture();
  await controller.start({ ...input, maxImageCostMicros: 500_000 });
  expect(session.snapshot()).toMatchObject({ remainingModelCostMicros: 2_000_000 - controller.getSnapshot().modelCostMicros, remainingImageCostMicros: 500_000 });
  await session.send('more red');
  expect(session.snapshot().remainingImageCostMicros).toBe(500_000);
});

it('retains the source-changed cause when keeping a strength-adjusted follow-up fails', async () => {
  const { controller, session, input, canvas } = fixture();
  await controller.start(input);
  session.strength(0.5);
  vi.mocked(canvas.publish).mockResolvedValue({ status: 'stale' });
  await expect(controller.keep('human')).resolves.toEqual({ status: 'stale' });
  expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', terminalReason: 'source-changed' });
});

it('shows the whole-photo question instead of "couldn’t make that change" while a follow-up pass is waiting on it', async () => {
  const sourceBytes = new Uint8Array(2 * 4);
  for (let offset = 0; offset < sourceBytes.length; offset += 4) sourceBytes.set([10, 20, 30, 255], offset);
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(2, 1, sourceBytes)! };
  const imageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'fixed' };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService }),
    propose: vi.fn(async request => generalImageTestTurn(request, request.role === 'critic'
      ? { kind: 'critique', verdict: 'accept', summary: 'Done.', issues: [] }
      : { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: request.goal, explanation: 'Edit photo.' })),
    experiment: vi.fn(),
    imageEdit: vi.fn(async request => {
      const bytes = new Uint8Array(decodeGeneralImagePixels(request.source)!);
      bytes[0] = Math.min(255, bytes[0]! + 30);
      return { pixels: encodeGeneralImagePixels(request.source.width, request.source.height, bytes)!, summary: 'Edited.', measurements: {}, chargedMicros: 50_000, costStatus: 'actual' as const };
    }),
    authorizeWholePhoto: vi.fn(async request => ({ version: request.version, taskId: request.taskId, turnId: request.turnId, grantedBy: 'user-click' as const, expiresAt: Date.now() + 60_000 })),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(),
    publish: vi.fn(async publication => ({ status: 'published' as const, historyEntryId: 'h-1', layerId: 'l-1', form: publication.form, binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'k-1' })),
  };
  let task = 0;
  const controller = createGeneralImageFollowupController(
    () => createGeneralImageTaskController(worker, canvas, { createTaskId: () => `task-${++task}`, createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) }),
    canvas,
    GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall,
  );
  const session = generalImageFollowups(controller)!;

  // First turn: authorize whole photo and complete Step 1.
  await controller.start({ goal: 'Warm the scene', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'k-1', sharePreviews: false, maxImageCostMicros: 4_000_000, maxModelCostMicros: 2_000_000 });
  expect(controller.getSnapshot().phase).toBe('needs-input');
  expect(controller.getSnapshot().question?.canAuthorizeWholePhoto).toBe(true);
  await controller.authorizeWholePhoto!();
  expect(controller.getSnapshot().phase).toBe('ready');
  expect(session.snapshot().count).toBe(1);

  // Follow-up pass: inner pass pauses on whole-photo question -> wrapper must show the question, NOT COPY.unsupported!
  await session.send('make it warmer still');
  const waiting = controller.getSnapshot();
  expect(waiting.phase).toBe('needs-input');
  expect(waiting.question?.canAuthorizeWholePhoto).toBe(true);
  expect(session.snapshot().notice).toBeNull();

  // Clicking whole-photo completes Step 2 cleanly.
  await controller.authorizeWholePhoto!();
  expect(controller.getSnapshot().phase).toBe('ready');
  expect(session.snapshot().count).toBe(2);
  expect(session.snapshot().notice).toBeNull();
  controller.dispose();
});

it('S5: preserves phase stopped, stopSettlement with combined spend, canContinue, and the prior result when a follow-up pass is stopped', async () => {
  const sourceBytes = new Uint8Array(4 * 2 * 4).fill(120);
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(4, 2, sourceBytes)! };
  const maskBytes = new Uint8Array(4 * 2 * 4);
  for (let i = 0; i < 4; i += 1) maskBytes.set([255, 255, 255, 255], i * 4);
  const mask: GeneralImageAsset = { id: 'mask', name: 'area', role: 'mask', ...encodeGeneralImagePixels(4, 2, maskBytes)! };
  const imageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'fixed' };
  let passNumber = 0;
  let resolveSecond!: (result: import('@/lib/automation/generalImage/types').GeneralImageServiceResult) => void;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService }),
    propose: vi.fn(async request => generalImageTestTurn(request, request.role === 'critic'
      ? { kind: 'critique', verdict: 'accept', summary: 'Done.', issues: [] }
      : { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: 'mask', prompt: request.goal, explanation: 'Edit photo.' })),
    experiment: vi.fn(),
    imageEdit: vi.fn<GeneralImageWorkerPort['imageEdit']>(async request => {
      passNumber += 1;
      const bytes = new Uint8Array(decodeGeneralImagePixels(request.source)!);
      bytes[0] = Math.min(255, bytes[0]! + 20 * passNumber);
      const reply: Awaited<ReturnType<GeneralImageWorkerPort['imageEdit']>> = { pixels: encodeGeneralImagePixels(request.source.width, request.source.height, bytes)!, summary: `Edited pass ${passNumber}.`, measurements: {}, chargedMicros: 47_000, costStatus: 'actual' as const, reservedMicros: 1_500_000 };
      if (passNumber === 1) return reply;
      return new Promise<Awaited<ReturnType<GeneralImageWorkerPort['imageEdit']>>>(resolve => { resolveSecond = resolve; });
    }),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(),
    publish: vi.fn(),
  };
  let task = 0;
  const controller = createGeneralImageFollowupController(
    () => createGeneralImageTaskController(worker, canvas, { createTaskId: () => `task-${++task}`, createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) }),
    canvas,
    GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall,
  );
  const session = generalImageFollowups(controller)!;

  try {
    await controller.start({ goal: 'Warm the area', assets: [source, mask], areaEdit: true, areaOrigin: 'person', binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'k-1', sharePreviews: false, maxImageCostMicros: 4_000_000, maxModelCostMicros: 2_000_000 });
    expect(controller.getSnapshot().phase).toBe('ready');
    expect(controller.getSnapshot().imageCostMicros).toBe(47_000);

    const pass2 = session.send('make it warmer still');
    await vi.waitFor(() => expect(worker.imageEdit).toHaveBeenCalledTimes(2));

    controller.stop();
    const stoppedWhileSettling = controller.getSnapshot();
    expect(stoppedWhileSettling.phase).toBe('stopped');
    expect(stoppedWhileSettling.stopSettlement?.status).toBe('settling');
    expect(stoppedWhileSettling.candidates).toHaveLength(1);

    resolveSecond({
      pixels: encodeGeneralImagePixels(4, 2, sourceBytes)!,
      summary: 'Late pass 2',
      measurements: {},
      chargedMicros: 47_000,
      costStatus: 'actual',
      reservedMicros: 1_500_000,
    });
    await pass2;

    const finalView = controller.getSnapshot();
    expect(finalView.phase).toBe('stopped');
    expect(finalView.canContinue).toBe(true);
    expect(finalView.imageCostMicros).toBe(94_000);
    expect(finalView.imageHeldMicros).toBe(0);
    expect(finalView.stopSettlement).toMatchObject({
      status: 'settled',
      totalSpentMicros: 94_000,
      stoppedCallMicros: 47_000,
      heldMicros: 0,
    });
    // Earlier pass 1 result is still preserved as the last result.
    expect(finalView.candidates).toHaveLength(1);
    expect(finalView.selectedCandidateId).toBe(finalView.candidates[0]!.id);
  } finally {
    controller.dispose();
  }
});
