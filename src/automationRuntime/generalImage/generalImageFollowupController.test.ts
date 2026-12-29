import { bindCompositeProductPreview } from '@/lib/automation/generalImage/compositeProductProtection';
import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageTaskInput, type GeneralImageCandidate, type GeneralImageTaskView, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { initialGeneralImageTaskView } from './generalImageTaskView';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { withSimulatedWholePhotoHoldYes } from '@/test/generalImageWholePhotoHoldTestHelper';

/**
 * For a test whose marked-area plan sends the whole photo: the controller, with the person's yes to the whole-photo
 * stop given after Start. Tests that never reach that stop use `createGeneralImageTaskController` itself.
 */
const createControllerWithWholePhotoYes: typeof createGeneralImageTaskController = (...args) => withSimulatedWholePhotoHoldYes(createGeneralImageTaskController(...args));
import { createGeneralImageFollowupController, generalImageFollowups, pinGeneralImageFollowupWorker } from './generalImageFollowupController';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/generalImageLimits';
import { FOLLOWUP_LIMIT_COPY, GENERAL_IMAGE_FOLLOWUP_COPY as COPY } from './generalImageFollowupCopy';

function fixture(width = 2, composite = false) {
  const sourceBytes = new Uint8Array(width * 4);
  for (let offset = 0; offset < sourceBytes.length; offset += 4) sourceBytes.set([10, 20, 30, 255], offset);
  const maskBytes = new Uint8Array(width * 4);
  for (let i = 0; i < Math.max(1, Math.floor(width / 2)); i += 1) maskBytes[i * 4 + 3] = 255;
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, 1, sourceBytes)! };
  const mask: GeneralImageAsset = { ...source, id: 'mask', role: 'mask', ...encodeGeneralImagePixels(width, 1, maskBytes)! };
  const input: GeneralImageTaskInput = { goal: 'Add a balloon', assets: [source, mask], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 2_000_000 };
  let current = source;
  let published = false;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
      }
      if (request.layerProgram?.mode === 'diff') {
        const diffId = `l-diff-${vi.mocked(worker.propose).mock.calls.length}`;
        return generalImageTestTurn(request, {
          kind: 'layer-program-diff',
          intent: [
            ...(request.layerProgram.currentProgram?.intent ?? []),
            { id: `int-${diffId}`, say: 'Refine it.', layerId: diffId },
          ],
          queries: [],
          removeLayerIds: [],
          upsertPre: [{
            id: diffId,
            kind: 'adjust',
            where: { part: 'whole-photo' },
            node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 },
          }],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: 'Refined via program diff.',
        });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Edit it.', layerId: 'l-1' }],
        queries: [],
        pre: [composite ? {
          id: 'l-1', kind: 'patch', source: { op: 'ground-composite', params: {
            left: 5000, top: 0, right: 10000, bottom: 10000,
            floorLeft: 0, floorTop: 0, floorRight: 5000, floorBottom: 10000,
          } },
          where: { part: 'whole-photo' }, detail: 'none',
        } : {
          id: 'l-1',
          kind: 'adjust',
          where: { part: 'whole-photo' },
          node: { type: 'exposure', params: { exposure: 1.0 }, opacity: 1 },
        }],
        reframe: null,
        post: [],
        summary: 'Edit it.',
      });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: current, binding: { ...input.binding!, revision: published ? 2 : 1 }, sourceKey: published ? 'new-key' : 'key' })),
    registerCanonicalRegion: vi.fn(async () => 'fixture-canonical'),
    publish: vi.fn(async publication => { published = true; current = { ...source, ...publication.pixels }; return { status: 'published' as const, historyEntryId: 'one-entry', layerId: 'one-layer', form: publication.form, binding: input.binding!, sourceKey: 'new-key' }; }),
  };
  let task = 0;
  const pinned = pinGeneralImageFollowupWorker(worker, { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null });
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(pinned, canvas, {
    createTaskId: () => `task-${++task}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    ...(composite ? {
      layerProgramHooks: {
        buildSceneAndAtlas: async () => ({
          scene: { native: { width, height: 1 }, working: { width, height: 1 }, backdrop: 'plain' as const,
            subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
            parts: [{ id: 'whole-photo', kind: 'custom', label: 'Whole photo', reliable: true,
              box: { left: 0, top: 0, right: 10000, bottom: 10000 } }],
            localSkills: 'evaluation' as const, localSkillSegmentation: true as const },
          atlas: {
            workingSize: { width, height: 1 },
            nativeSize: { width, height: 1 },
            getMask: (ref: import('@/lib/automation/generalImage/layerProgramTypes').PartRef) => 'part' in ref && ref.part === 'product'
              ? Uint8Array.from({ length: width }, (_, i) => i >= width / 2 ? 255 : 0)
              : new Uint8Array(width).fill(255),
            isReliable: () => true, listPicks: () => [], listParts: () => ['product', 'whole-photo'],
          },
        }),
        runSource: (_source, crop) => ({ ...crop, data: Uint8Array.from(crop.data, (value, i) => i % 4 === 3 ? value : 110) }),
      },
    } : {}),
  }), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  return { controller, session: generalImageFollowups(controller)!, source, mask, input, worker, canvas };
}

describe('ephemeral engine follow-up chain', () => {
  it('refuses Keep if an older displayed local option cannot be reselected by its owner', async () => {
    const { input, source, canvas, worker } = fixture();
    const oldPixels = encodeGeneralImagePixels(2, 1, new Uint8Array([40, 20, 30, 255, 10, 20, 30, 255]))!;
    const newPixels = encodeGeneralImagePixels(2, 1, new Uint8Array([80, 20, 30, 255, 10, 20, 30, 255]))!;
    const older: GeneralImageCandidate = {
      id: 'runner-up', pixels: oldPixels, hardChecks: 'passed', layerProgram: true, localVariant: { winnerId: 'winner', option: 'donor' },
      summary: 'Earlier edit', measurement: { changedPixels: 1, totalPixels: 2, meanAbsoluteDelta: 1, maxOutsideMaskDelta: 0, opaquePixels: 2 },
      review: 'unreviewed', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [],
    };
    const newer: GeneralImageCandidate = { ...older, id: 'refined', pixels: newPixels, localVariant: undefined, reviewRevision: 1 };
    const base = { ...initialGeneralImageTaskView(), taskId: 't', assignmentId: 'a', source, phase: 'ready' as const };
    const ownerKeep = vi.fn(async () => ({ status: 'invalid' as const }));
    const select = vi.fn();
    const wrapper = createGeneralImageFollowupController(() => {
      let view: GeneralImageTaskView = initialGeneralImageTaskView();
      let listener: () => void = () => {};
      return {
        ...createGeneralImageTaskController(worker, canvas),
        getSnapshot: () => view, subscribe: next => { listener = next; return () => { listener = () => {}; }; },
        async start() { view = { ...base, candidates: [older], selectedCandidateId: older.id }; listener(); },
        async correct() { view = { ...base, candidates: [older, newer], selectedCandidateId: newer.id, intentRevision: 1 }; listener(); },
        selectCandidate: select, keep: ownerKeep,
      };
    }, canvas);
    try {
      await wrapper.start(input);
      await wrapper.correct('Make it darker');
      const session = generalImageFollowups(wrapper)!;
      session.select(1);
      await vi.waitFor(() => expect(wrapper.getSnapshot().selectedCandidateId).toBe(older.id));
      expect(wrapper.getSnapshot().selectedKeepCheck).toBe('failed');
      await expect(wrapper.keep('human')).resolves.toEqual({ status: 'invalid' });
      expect(ownerKeep).not.toHaveBeenCalled();
      expect(canvas.publish).not.toHaveBeenCalled();
    } finally { wrapper.dispose(); }
  });

  it('shows, refines and keeps the same full-size pixels', async () => {
    const { controller, session, input, canvas, worker } = fixture(2048);
    await controller.start(input);
    await session.strength(0.5);
    const shown = session.pixels()!;
    expect(shown.width).toBe(2048);
    expect(session.pixels()).toBe(shown);
    await session.send('more red');
    expect(vi.mocked(worker.propose).mock.calls[1]![0].layerProgram?.scene.native.width).toBe(2048);
    expect(session.pixels()!.width).toBe(2048);
    await controller.keep('human');
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].pixels.width).toBe(2048);
  });
  it('hands out the capture it reads again after a Keep, and none before', async () => {
    const { controller, session, input, canvas } = fixture();
    await controller.start(input);
    expect(session.capture()).toBeNull();
    await controller.keep('human');
    await session.send('more red');
    const retaken = await vi.mocked(canvas.capture).mock.results.at(-1)!.value as Awaited<ReturnType<GeneralImageCanvasPort['capture']>>;
    expect(session.capture()).toBe(retaken);
    expect(session.capture()!.binding.revision).toBe(2);
    await controller.start(input);
    expect(session.capture()).toBeNull();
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
      const turn = generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Edit it.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1.0 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Edit it.',
      });
      return { ...turn, receipt: { ...turn.receipt, taskId: 'wrong-task' } };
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
  it.each([false, true])('treats an exception during Keep as uncertain and prevents duplicate publication (Stop pressed first: %s)', async stopped => {
    const { controller, input, canvas } = fixture();
    await controller.start(input);
    vi.mocked(canvas.publish).mockImplementation(async () => { if (stopped) controller.stop(); throw new Error('Connection lost during publication'); });
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'uncertain' });
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'uncertain' });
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
    const { controller, session, input, worker, canvas } = fixture();
    await controller.start(input);
    const first = controller.getSnapshot().candidates[0]!.pixels;
    const firstRed = decodeGeneralImagePixels(first)![0]!;
    const cost = controller.getSnapshot().modelCostMicros;
    await session.send('smaller');
    expect(session.snapshot()).toMatchObject({ count: 2, selected: 2 });
    const secondCall = vi.mocked(worker.propose).mock.calls[1]![0];
    expect(secondCall.layerProgram?.scene.hasUserMask).toBe(true);
    expect(secondCall.layerProgram?.mode).toBe('diff');
    expect(secondCall.userDirections).toContain('smaller');
    expect(controller.getSnapshot().modelCostMicros).toBe(cost * 2);
    expect(canvas.publish).not.toHaveBeenCalled();
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].binding).toEqual(input.binding);
    const publication = vi.mocked(canvas.publish).mock.calls[0]![0];
    const keptBytes = decodeGeneralImagePixels(publication.pixels)!;
    expect(keptBytes[0]!).toBeGreaterThan(firstRed);
    expect(keptBytes.subarray(4)).toEqual(decodeGeneralImagePixels(input.assets[0]!)!.subarray(4));
    expect(publication).toMatchObject({ areaEdit: true, canonicalRegionKey: 'fixture-canonical' });
    const edits = publication.frameKeep?.operationRaster?.programSteps;
    expect(edits).toHaveLength(2);
    expect(edits?.every(step => step.kind === 'adjust' && step.adjustment.mask?.[0] === 255 && step.adjustment.mask[1] === 0)).toBe(true);
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'already-kept' });
  });
  it('keeps a protected composite through its native owner when generic strength is requested', async () => {
    const { controller, session, input, canvas } = fixture();
    await controller.start(input);
    const pixels = session.pixels()!;
    bindCompositeProductPreview(pixels, { size: { width: 2, height: 1 }, alpha: Uint8Array.of(255, 0) });
    await session.strength(0.5);
    expect(session.snapshot()).toMatchObject({ strength: 1, strengthAvailable: false });
    expect(session.pixels()).toBe(pixels);
    expect(await controller.keep('human')).toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledTimes(1);
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].frameKeep?.operationRaster?.programSteps).toHaveLength(1);
  });
  it('keeps the currently accepted composite through its normal owner', async () => {
    const { controller, input, canvas, source } = fixture(20, true);
    await controller.start({ ...input, assets: [source], sharePreviews: true, goal: 'Ground the product in this scene.' });
    const candidate = controller.getSnapshot().candidates[0];
    expect(candidate?.review).toBe('accepted');
    await expect(controller.keep()).resolves.toMatchObject({ status: 'published' });
    expect(canvas.publish).toHaveBeenCalledOnce();
    expect(vi.mocked(canvas.publish).mock.calls[0]?.[0].pixels).toBe(candidate?.pixels);
    controller.dispose();
  });

  it.each(['undo that', 'select'])('keeps the first composite receipt after a local program diff and %s', async undo => {
    const { controller, session, input, canvas, source } = fixture(20, true);
    vi.mocked(canvas.publish).mockImplementation(async publication => {
      if (!publication.localProgramKeep || !publication.frameKeep?.operationRaster?.productInterior) return { status: 'invalid' };
      return { status: 'published', historyEntryId: 'keep-one', layerId: 'one-layer', form: publication.form,
        binding: publication.binding, sourceKey: 'after-keep' };
    });
    await controller.start({ ...input, goal: 'Ground the product in this scene.', assets: [source] });
    const { phase, terminalReason, error, summary, unmet } = controller.getSnapshot();
    expect(phase, JSON.stringify({ terminalReason, error, summary, unmet })).toBe('ready');
    const first = session.pixels()!;
    expect(first).not.toBeNull();
    await session.send('a little darker on the floor');
    expect(session.snapshot()).toMatchObject({ count: 2, selected: 2 });
    expect(session.pixels()?.rgbaBase64).not.toBe(first.rgbaBase64);
    if (undo === 'select') { session.select(1); await Promise.resolve(); }
    else await session.send(undo);
    expect(session.snapshot().selected).toBe(1);
    expect(session.pixels()).toBe(first);
    expect(controller.getSnapshot().selectedKeepCheck).toBeUndefined();
    expect(canvas.publish).not.toHaveBeenCalled();
    await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published', historyEntryId: 'keep-one' });
    expect(canvas.publish).toHaveBeenCalledOnce();
    const kept = vi.mocked(canvas.publish).mock.calls[0]![0];
    expect(kept.pixels).toBe(first);
    expect(kept.frameKeep?.operationRaster?.programSteps).toHaveLength(1);
    controller.dispose();
  });

  it('scales the source adjustment locally and retains it for native Keep', async () => {
    const { controller, session, input, worker, canvas } = fixture();
    await controller.start(input);
    const calls = vi.mocked(worker.propose).mock.calls.length;
    const initial = session.pixels()!;
    await session.strength(0.6);
    await session.strength(1);
    expect(session.pixels()!.rgbaBase64).toBe(initial.rgbaBase64);
    await session.strength(0.5);
    const shown = session.pixels()!;
    expect(session.snapshot().strength).toBe(0.5);
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(canvas.publish).not.toHaveBeenCalled();
    await controller.keep('human');
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].pixels.rgbaBase64).not.toBe(input.assets[0]!.rgbaBase64);
    expect(decodeGeneralImagePixels(vi.mocked(canvas.publish).mock.calls[0]![0].pixels)![0]).toBe(decodeGeneralImagePixels(shown)![0]);
    expect(vi.mocked(canvas.publish).mock.calls[0]![0].frameKeep?.operationRaster?.programSteps)
      .toEqual([expect.objectContaining({ kind: 'adjust' })]);
  });
  it('selects any earlier step, undoes to Original without publication, and retries from the same input', async () => {
    const { controller, session, input, worker, canvas } = fixture();
    await controller.start(input); await session.send('smaller');
    await session.send('undo that');
    expect(session.snapshot().selected).toBe(1);
    await session.send('try again');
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
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, {
      kind: 'layer-program-cannot-meet',
      layerId: null,
      reason: 'Cannot do that.',
      deliverBestDraft: false,
      summary: 'Cannot do that.',
    }));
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
    expect(session.snapshot().notice).toBe(FOLLOWUP_LIMIT_COPY.spending);
  });
  it('says the passes are used up, not the money, and a new request takes passes again', async () => {
    const { controller, session, input, worker } = fixture();
    await controller.start(input);
    for (let pass = 1; pass < GENERAL_IMAGE_LIMITS.maxAssignmentTasks; pass += 1) await session.send(pass % 2 ? 'smaller' : 'larger');
    expect(session.snapshot().notice).not.toBe(FOLLOWUP_LIMIT_COPY.passes);
    const calls = vi.mocked(worker.propose).mock.calls.length;
    await session.send('smaller');
    expect(worker.propose).toHaveBeenCalledTimes(calls);
    expect(session.snapshot()).toMatchObject({ notice: FOLLOWUP_LIMIT_COPY.passes, failureCause: 'limit' });
    await controller.keep('human');
    await controller.start(input);
    await session.send('smaller');
    expect(session.snapshot().notice).toBeNull();
    expect(session.snapshot().count).toBe(2);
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
  it('preserves pace chosen before start across start and follow-up passes', async () => {
    const { controller, session, input } = fixture();
    controller.setPace('until-complete');
    await controller.start({ ...input, sharePreviews: true });
    expect(controller.getSnapshot().pace).toBe('until-complete');
    await session.send('smaller');
    expect(controller.getSnapshot().pace).toBe('until-complete');
  });
  it('surfaces stopped phase when a stopped continuation is interrupted before producing a new candidate', async () => {
    const { controller, input, worker } = fixture();
    let planners = 0;
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    vi.mocked(worker.propose).mockImplementation(async request => {
      planners += 1;
      if (planners === 1) await new Promise<void>(resolve => { releaseFirst = resolve; });
      if (planners === 2) await new Promise<void>(resolve => { releaseSecond = resolve; });
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Edit.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1.0 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Edit.',
      });
    });
    const firstRun = controller.start({ ...input, sharePreviews: true });
    await vi.waitFor(() => expect(planners).toBe(1));
    controller.stop();
    releaseFirst();
    await firstRun;
    expect(controller.getSnapshot().phase).toBe('stopped');
    expect(controller.getSnapshot().canContinue).toBe(true);
    const continuing = controller.continueAssignment(null);
    await vi.waitFor(() => expect(planners).toBe(2));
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
  await session.strength(0.5);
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
    propose: vi.fn(async request => generalImageTestTurn(request, request.layerProgram?.mode === 'review'
      ? { kind: 'layer-program-review', findings: [], summary: 'Done.' }
      : request.layerProgram?.mode === 'diff'
        ? {
            kind: 'layer-program-diff',
            intent: [
              ...(request.layerProgram.currentProgram?.intent ?? []),
              { id: 'int-2', say: request.userDirections.at(-1) ?? request.goal, layerId: 'l-2' },
            ],
            queries: [],
            removeLayerIds: [],
            upsertPre: [{ id: 'l-2', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: request.userDirections.at(-1) ?? request.goal, refs: [] } }, detail: 'none' }],
            reframe: null,
            keepReframe: true,
            upsertPost: [],
            summary: 'Refined photo.',
          }
        : {
            kind: 'layer-program-plan',
            intent: [{ id: 'int-1', say: request.goal, layerId: 'l-1' }],
            queries: [],
            pre: [{ id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: request.goal, refs: [] } }, detail: 'none' }],
            reframe: null,
            post: [],
            summary: 'Edit photo.',
          })),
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
  await controller.start({ goal: 'Use the image model to warm the scene', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'k-1', sharePreviews: false, maxImageCostMicros: 4_000_000, maxModelCostMicros: 2_000_000 });
  expect(controller.getSnapshot().phase).toBe('needs-input');
  expect(controller.getSnapshot().question?.canAuthorizeWholePhoto).toBe(true);
  await controller.authorizeWholePhoto!();
  expect(controller.getSnapshot().phase).toBe('ready');
  expect(session.snapshot().count).toBe(1);

  // Follow-up pass: inner pass pauses on whole-photo question -> wrapper must show the question, NOT COPY.unsupported!
  await session.send('Use the image model to make it warmer still');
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
    propose: vi.fn(async request => generalImageTestTurn(request, request.layerProgram?.mode === 'review'
      ? { kind: 'layer-program-review', findings: [], summary: 'Done.' }
      : request.layerProgram?.mode === 'diff'
        ? {
            kind: 'layer-program-diff',
            intent: [
              ...(request.layerProgram.currentProgram?.intent ?? []),
              { id: 'int-2', say: request.userDirections.at(-1) ?? request.goal, layerId: 'l-2' },
            ],
            queries: [],
            removeLayerIds: [],
            upsertPre: [{ id: 'l-2', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: request.userDirections.at(-1) ?? request.goal, refs: [] } }, detail: 'none' }],
            reframe: null,
            keepReframe: true,
            upsertPost: [],
            summary: 'Refined photo.',
          }
        : {
            kind: 'layer-program-plan',
            intent: [{ id: 'int-1', say: request.goal, layerId: 'l-1' }],
            queries: [],
            pre: [{ id: 'l-1', kind: 'patch', where: { part: 'whole-photo' }, source: { generative: { prompt: request.goal, refs: [] } }, detail: 'none' }],
            reframe: null,
            post: [],
            summary: 'Edit photo.',
          })),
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
    () => createControllerWithWholePhotoYes(worker, canvas, { createTaskId: () => `task-${++task}`, createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }) }),
    canvas,
    GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall,
  );
  const session = generalImageFollowups(controller)!;

  try {
    await controller.start({ goal: 'Use the image model to warm the area', assets: [source, mask], areaEdit: true, areaOrigin: 'person', binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'k-1', sharePreviews: false, maxImageCostMicros: 4_000_000, maxModelCostMicros: 2_000_000 });
    expect(controller.getSnapshot().phase).toBe('ready');
    expect(controller.getSnapshot().imageCostMicros).toBe(47_000);

    const pass2 = session.send('Use the image model to make it warmer still');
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

it('issues native detail-transfer frameKeep on patch-only drafts and preserves live adjustment layers across unkept multi-step follow-ups', async () => {
  const width = 32, height = 32;
  const sourceBytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const isBadge = x >= 22 && x < 30 && y >= 22 && y < 30;
      sourceBytes.set(isBadge ? [210, 30, 30, 255] : [235, 235, 235, 255], p);
    }
  }
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, height, sourceBytes)! };
  const publishSpy = vi.fn<GeneralImageCanvasPort['publish']>(async publication => ({
    status: 'published' as const,
    historyEntryId: 'h-lp',
    layerId: 'l-lp',
    form: publication.form,
    binding: publication.binding,
    sourceKey: 'k-after',
  }));
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: source, binding: { documentId: 'doc-lp', revision: 1, generation: 1 }, sourceKey: 'k-before' })),
    publish: publishSpy,
  };

  // 1) Patch-only LayerProgram (preserve-hf) must issue frameKeep with operationRaster masked-patch steps.
  const patchWorker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'patch-w', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: vi.fn(async request => generalImageTestTurn(request, {
      kind: 'layer-program-plan',
      intent: [{ id: 'int-patch', say: 'Remove badge.', layerId: 'patch-1' }],
      queries: [],
      pre: [{ id: 'patch-1', kind: 'patch', where: { part: 'badge' }, source: { fill: [235, 235, 235] }, detail: 'preserve-hf' }],
      reframe: null,
      post: [],
      summary: 'Remove badge.',
    })),
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  const badgeAlpha = new Uint8Array(width * height);
  for (let y = 22; y < 30; y += 1) for (let x = 22; x < 30; x += 1) badgeAlpha[y * width + x] = 255;
  const patchCtrl = createGeneralImageTaskController(patchWorker, canvas, {
    createTaskId: () => 'task-patch-only',
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({
        scene: {
          native: { width: 4000, height: 4000 },
          working: { width, height },
          backdrop: 'plain',
          subject: null,
          tilt: null,
          corners: ['bottom-right'],
          logoReference: false,
          upscale: false,
          parts: [{ pick: 1, id: 'badge', kind: 'mark', label: 'Badge', box: { left: 6875, top: 6875, right: 9375, bottom: 9375 }, reliable: true }],
        },
        atlas: {
          workingSize: { width, height },
          nativeSize: { width: 4000, height: 4000 },
          getMask: () => badgeAlpha,
          isReliable: () => true,
          listPicks: () => [1],
          listParts: () => ['badge'],
        },
      }),
    },
  });
  await patchCtrl.start({
    goal: 'Remove the badge',
    assets: [source],
    nativeSourceSize: { width: 4000, height: 4000 },
    binding: { documentId: 'doc-lp', revision: 1, generation: 1 },
    sourceKey: 'k-before',
    sharePreviews: false,
    maxImageCostMicros: 0,
    maxModelCostMicros: 2_000_000,
  });
  expect(patchCtrl.getSnapshot().phase).toBe('ready');
  await expect(patchCtrl.keep('human')).resolves.toMatchObject({ status: 'published' });
  const patchPublish = publishSpy.mock.calls[0]![0];
  expect(patchPublish.frameKeep?.requestedSize).toEqual({ width: 4000, height: 4000 });
  expect(patchPublish.frameKeep?.operationRaster?.steps).toHaveLength(1);
  expect(patchPublish.frameKeep?.operationRaster?.steps[0]).toMatchObject({ kind: 'masked-patch', patch: { detail: 'preserve-hf' } });
  patchCtrl.dispose();

  // 2) Unkept multi-step LayerProgram follow-up without reframe must keep via owner and retain live adjustment layers.
  publishSpy.mockClear();
  let proposeCalls = 0;
  const followupWorker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fu-w', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: vi.fn(async request => {
      proposeCalls += 1;
      if (request.layerProgram?.mode === 'diff') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-diff',
          intent: [
            ...(request.layerProgram.currentProgram?.intent ?? []),
            { id: 'int-2', say: 'Warm highlights.', layerId: 'adj-2' },
          ],
          queries: [],
          removeLayerIds: [],
          upsertPre: [{ id: 'adj-2', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'color-temperature', params: { temperature: 0.25, tint: 0 }, opacity: 1 } }],
          reframe: null,
          keepReframe: true,
          upsertPost: [],
          summary: 'Warmed highlights.',
        });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Brighten photo.', layerId: 'adj-1' }],
        queries: [],
        pre: [{ id: 'adj-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.5 }, opacity: 1 } }],
        reframe: null,
        post: [],
        summary: 'Brightened photo.',
      });
    }),
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  let taskIdx = 0;
  const fuCtrl = createGeneralImageFollowupController(
    () => createGeneralImageTaskController(followupWorker, canvas, {
      createTaskId: () => `task-fu-${++taskIdx}`,
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    }),
    canvas,
    GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall,
  );
  const fuSession = generalImageFollowups(fuCtrl)!;
  await fuCtrl.start({
    goal: 'Brighten photo',
    assets: [source],
    binding: { documentId: 'doc-lp', revision: 1, generation: 1 },
    sourceKey: 'k-before',
    sharePreviews: false,
    maxImageCostMicros: 0,
    maxModelCostMicros: 2_000_000,
  });
  await fuSession.send('add warm sunset tint');
  expect(proposeCalls).toBe(2);
  expect(fuSession.snapshot()).toMatchObject({ count: 2, selected: 2 });
  await expect(fuCtrl.keep('human')).resolves.toMatchObject({ status: 'published' });
  expect(publishSpy).toHaveBeenCalledTimes(1);
  const fuPublish = publishSpy.mock.calls[0]![0];
  expect(fuPublish.frameKeep?.operationRaster?.adjustments?.map(a => a.id)).toEqual(['adj-1', 'adj-2']);
  fuCtrl.dispose();
});

it('steers LayerProgram controls at zero tokens, advances steerEpoch, updates pixels, and keeps steered params', async () => {
  const width = 16, height = 16;
  const sourceBytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) sourceBytes.set([80, 90, 100, 255], i * 4);
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, height, sourceBytes)! };
  const publishSpy = vi.fn<GeneralImageCanvasPort['publish']>(async publication => ({
    status: 'published' as const,
    historyEntryId: 'h-steer',
    layerId: 'l-steer',
    form: publication.form,
    binding: publication.binding,
    sourceKey: 'k-steer',
  }));
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: source, binding: { documentId: 'doc-s', revision: 1, generation: 1 }, sourceKey: 'k-0' })),
    publish: publishSpy,
  };
  const proposeSpy = vi.fn(async (request: Parameters<GeneralImageWorkerPort['propose']>[0]) => generalImageTestTurn(request, {
    kind: 'layer-program-plan',
    intent: [{ id: 'int-1', say: 'Brighten photo.', layerId: 'adj-1' }],
    queries: [],
    pre: [{ id: 'adj-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { blackLevel: 0, exposure: 0.4 }, opacity: 1 } }],
    reframe: null,
    post: [],
    summary: 'Brightened photo.',
  }));
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'steer-w', runtime: 'ready', provider: 'openai', model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: proposeSpy,
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
  };
  const controller = createGeneralImageFollowupController(
    () => createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => 'task-steer',
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    }),
    canvas,
    GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall,
  );
  await controller.start({
    goal: 'Brighten photo',
    assets: [source],
    binding: { documentId: 'doc-s', revision: 1, generation: 1 },
    sourceKey: 'k-0',
    sharePreviews: false,
    maxImageCostMicros: 0,
    maxModelCostMicros: 2_000_000,
  });
  expect(proposeSpy).toHaveBeenCalledTimes(1);
  const beforeSnap = controller.getSnapshot();
  const beforeSelected = beforeSnap.candidates.find(c => c.id === beforeSnap.selectedCandidateId)!;
  const beforeR = decodeGeneralImagePixels(beforeSelected.pixels)![0]!;

  const steeredOk = await controller.steerLayerProgram!({ kind: 'adjust-param', layerId: 'adj-1', paramName: 'exposure', value: 1.5 });
  expect(steeredOk).toBe(true);
  expect(proposeSpy).toHaveBeenCalledTimes(1); // 0 extra model calls!
  const afterSnap = controller.getSnapshot();
  expect(afterSnap.steerEpoch).toBe(1);
  const afterSelected = afterSnap.candidates.find(c => c.id === afterSnap.selectedCandidateId)!;
  const afterR = decodeGeneralImagePixels(afterSelected.pixels)![0]!;
  expect(afterR).toBeGreaterThan(beforeR);

  await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published' });
  expect(publishSpy).toHaveBeenCalledTimes(1);
  expect(publishSpy.mock.calls[0]![0].frameKeep?.operationRaster?.adjustments?.[0]?.node.params.exposure).toBe(1.5);
  controller.dispose();
});
