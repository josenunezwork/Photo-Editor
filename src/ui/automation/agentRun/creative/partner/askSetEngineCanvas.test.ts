import { describe, expect, it, vi } from 'vitest';
import { issueGeneralImageFrameKeep, verifyGeneralImageFrameKeep } from '@/lib/automation/generalImage/framing';
import { planGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { issueLayerProgramFrameKeep } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { createCanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImageCapture, GeneralImageSourceBinding } from '@/lib/automation/generalImage/types';
import { issueGeneralImageUpscaleKeep, verifyGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import { useEditorStore } from '@/state/editorStore';
import { createLargeDocumentHost } from '@/test/generalImageNativeCanvasFixture';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { askSetEngineWorker, createAskSetEngineCanvas } from './askSetEngineCanvas';

const capture: GeneralImageCapture = {
  binding: { documentId: 'photo', revision: 1, generation: 1 }, sourceKey: null,
  asset: { id: 'source', name: 'photo', role: 'source', width: 1, height: 1, rgbaBase64: 'AAAA/w==' },
};
const target = { documentId: 'photo', revision: 1 };
const options = { selection: 'ignore', areaEdit: false } as const;
const request = { binding: capture.binding, pixels: capture.asset, name: 'Draft', form: 'replacement' as const, signal: new AbortController().signal };

function subject(host: GeneralImageCanvasPort, sourceCurrent = async () => true, reopen = () => {}) {
  const visit = async <T,>(action: (canvas: GeneralImageCanvasPort, target: Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>, isActive: () => boolean) => Promise<T>) => {
    reopen();
    return action(host, target, () => true);
  };
  return createAskSetEngineCanvas({
    captured: capture, captureOptions: options, previewSignal: request.signal,
    withPreviewSource: visit, withKeepTarget: visit, sourceCurrent,
  });
}

it('sends no model or image call of a task whose allowance the set has continued from', async () => {
  const worker = { propose: vi.fn(async () => ({})), imageEdit: vi.fn(async () => ({})) } as unknown as GeneralImageWorkerPort;
  let closed = true;
  const guarded = askSetEngineWorker(worker, async () => true, () => closed);
  const signal = new AbortController().signal;
  await expect(guarded.propose({} as never, signal)).rejects.toMatchObject({ reason: 'model-allowance-unconfirmed' });
  await expect(guarded.imageEdit({} as never, signal)).rejects.toMatchObject({ reason: 'model-allowance-unconfirmed' });
  expect(worker.propose).not.toHaveBeenCalled();
  expect(worker.imageEdit).not.toHaveBeenCalled();
  closed = false;
  await guarded.propose({} as never, signal);
  expect(worker.propose).toHaveBeenCalledOnce();
});

describe('Ask set engine canvas', () => {
  it('recaptures an identical source and publishes with the live binding', async () => {
    const current = { ...capture, binding: { ...capture.binding, generation: 2 } };
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue(current), publish: vi.fn().mockResolvedValue({ status: 'published' }) };
    const canvas = subject(host);
    expect(host.publish).not.toHaveBeenCalled();
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'published' });
    expect(host.capture).toHaveBeenCalledWith(request.signal, options);
    expect(host.publish).toHaveBeenCalledWith(expect.objectContaining({ binding: current.binding }));
    expect(vi.mocked(host.publish).mock.calls[0]?.[0]).not.toHaveProperty('canonicalRegionKey');
  });

  it('publishes the last kept result again on a fresh binding, and refuses it once the photo or the outcome is in doubt', async () => {
    let generation = 2;
    let asset = capture.asset;
    const host: GeneralImageCanvasPort = {
      capture: vi.fn(async () => ({ ...capture, asset, binding: { ...capture.binding, generation: generation++ } })),
      publish: vi.fn().mockResolvedValue({ status: 'published' }),
    };
    const canvas = subject(host);
    const signal = new AbortController().signal;
    expect(canvas.canPublishAgain()).toBe(false);
    await expect(canvas.publishAgain(signal)).resolves.toEqual({ status: 'stale' });
    const pixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
    await canvas.publish({ ...request, pixels, upscaleKeep: issueGeneralImageUpscaleKeep(capture.binding, capture.asset, pixels) });
    expect(canvas.canPublishAgain()).toBe(true);

    await expect(canvas.publishAgain(signal)).resolves.toEqual({ status: 'published' });
    const [first, again] = vi.mocked(host.publish).mock.calls.map(([input]) => input);
    expect(again!.pixels).toBe(first!.pixels);
    expect(again!.binding).not.toBe(first!.binding);
    expect(verifyGeneralImageUpscaleKeep(again!.upscaleKeep!, again!.binding, capture.asset, pixels)).toBe(true);

    asset = { ...capture.asset, rgbaBase64: 'AQAA/w==' };
    await expect(canvas.publishAgain(signal)).resolves.toEqual({ status: 'stale' });
    expect(host.publish).toHaveBeenCalledTimes(2);
    expect(canvas.canPublishAgain()).toBe(true);

    asset = capture.asset;
    vi.mocked(host.publish).mockResolvedValueOnce({ status: 'uncertain' });
    await expect(canvas.publishAgain(signal)).resolves.toEqual({ status: 'uncertain' });
    expect(canvas.canPublishAgain()).toBe(false);
  });

  it('rebinds only an issued enlargement receipt to the identical recaptured source', async () => {
    const current = { ...capture, binding: { ...capture.binding, generation: 2 } };
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue(current), publish: vi.fn().mockResolvedValue({ status: 'published' }) };
    const canvas = subject(host);
    const pixels = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))!;
    const receipt = issueGeneralImageUpscaleKeep(capture.binding, capture.asset, pixels);

    await expect(canvas.publish({ ...request, pixels, upscaleKeep: { ...receipt } })).resolves.toEqual({ status: 'invalid' });
    expect(host.publish).not.toHaveBeenCalled();

    await expect(canvas.publish({ ...request, pixels, upscaleKeep: receipt })).resolves.toEqual({ status: 'published' });
    const committed = vi.mocked(host.publish).mock.calls[0]![0];
    expect(committed.binding).toBe(current.binding);
    expect(verifyGeneralImageUpscaleKeep(committed.upscaleKeep!, current.binding, current.asset, pixels)).toBe(true);
  });

  it('rebinds an issued frame receipt to a reopened photo whose fresh capture has a new binding', async () => {
    // A closed project photo reopens as a new document for Keep, so its capture is a new binding with the same bytes.
    const framed: GeneralImageCapture = {
      binding: { documentId: 'photo', revision: 1, generation: 1 }, sourceKey: null,
      asset: { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(6, 4, new Uint8Array(6 * 4 * 4).fill(90))! },
    };
    const reopened = { ...framed, binding: { documentId: 'photo', revision: 1, generation: 1 } };
    const output = { width: 4, height: 3 };
    const transform = planGeneralImageFrame({ width: 6, height: 4 }, output, { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 }, null)!;
    const pixels = Object.freeze(encodeGeneralImagePixels(4, 3, new Uint8Array(4 * 3 * 4).fill(120))!);
    const receipt = issueGeneralImageFrameKeep({ binding: framed.binding, source: framed.asset, pixels, transform, requestedSize: output, subjectMask: null });
    expect(verifyGeneralImageFrameKeep(receipt, framed.binding, framed.asset, pixels)).toBe(true);
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue(reopened), publish: vi.fn().mockResolvedValue({ status: 'published' }) };
    const visit = async <T,>(action: (canvas: GeneralImageCanvasPort, target: Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>, isActive: () => boolean) => Promise<T>) =>
      action(host, target, () => true);
    const canvas = createAskSetEngineCanvas({ captured: framed, captureOptions: options, previewSignal: request.signal,
      withPreviewSource: visit, withKeepTarget: visit, sourceCurrent: async () => true });
    const framedRequest = { ...request, binding: framed.binding, pixels };

    // A copy was never issued: refused before the host sees it.
    await expect(canvas.publish({ ...framedRequest, frameKeep: { ...receipt } })).resolves.toEqual({ status: 'invalid' });
    expect(host.publish).not.toHaveBeenCalled();

    await expect(canvas.publish({ ...framedRequest, frameKeep: receipt })).resolves.toEqual({ status: 'published' });
    const committed = vi.mocked(host.publish).mock.calls[0]![0];
    expect(committed.binding).toBe(reopened.binding);
    // The host checks the receipt against the binding it is handed; the Run's binding would fail it.
    expect(verifyGeneralImageFrameKeep(committed.frameKeep!, reopened.binding, reopened.asset, pixels)).toBe(true);
    expect(verifyGeneralImageFrameKeep(committed.frameKeep!, framed.binding, framed.asset, pixels)).toBe(false);
    expect(committed.frameKeep).toMatchObject({ transform, requestedSize: output, subjectMask: null });
  });

  it('rebinds the generative region scope of a frame receipt to the region key Keep restores', async () => {
    const keepBinding = { ...capture.binding, generation: 3 };
    const restore = vi.fn(async () => 'keep-region');
    const host: GeneralImageCanvasPort = {
      capture: vi.fn().mockResolvedValue({ ...capture, binding: keepBinding }),
      registerCanonicalRegion: vi.fn().mockResolvedValueOnce('preview-region').mockResolvedValueOnce('other-region'),
      deferCanonicalRegion: vi.fn(async () => restore),
      publish: vi.fn().mockResolvedValue({ status: 'published' }),
    };
    const canvas = subject(host);
    const region = await createCanonicalApprovedRegion(Uint8Array.of(255), 1, 1);
    const key = (await canvas.registerCanonicalRegion!({ binding: capture.binding, region, origin: 'engine' }))!;
    const other = (await canvas.registerCanonicalRegion!({ binding: capture.binding, region, origin: 'engine' }))!;
    const transform = planGeneralImageFrame({ width: 1, height: 1 }, { width: 1, height: 1 }, { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 }, null)!;
    const pixels = Object.freeze(encodeGeneralImagePixels(1, 1, Uint8Array.of(9, 9, 9, 255))!);
    const issue = (canonicalRegionKey: string, requiresWholePhotoGrant: boolean) => issueGeneralImageFrameKeep({
      binding: capture.binding, source: capture.asset, pixels, transform, requestedSize: null, subjectMask: null,
      generativeRegionScope: { canonicalRegionKey, requiresWholePhotoGrant } });
    const keep = (frameKeep: ReturnType<typeof issue>) => canvas.publish({ ...request, pixels, areaEdit: true, canonicalRegionKey: key, frameKeep });

    for (const requiresWholePhotoGrant of [false, true]) {
      vi.mocked(host.publish).mockClear();
      await expect(keep(issue(key, requiresWholePhotoGrant))).resolves.toEqual({ status: 'published' });
      const committed = vi.mocked(host.publish).mock.calls[0]![0];
      // The host applies the scope only when it names the region it is handed.
      expect(committed.canonicalRegionKey).toBe('keep-region');
      expect(committed.frameKeep!.generativeRegionScope).toEqual({ canonicalRegionKey: 'keep-region', requiresWholePhotoGrant });
      expect(verifyGeneralImageFrameKeep(committed.frameKeep!, keepBinding, capture.asset, pixels)).toBe(true);
    }

    // A scope for another region is never moved onto the kept one: the host falls back to its own measurement.
    vi.mocked(host.publish).mockClear();
    await expect(keep(issue(other, false))).resolves.toEqual({ status: 'published' });
    expect(vi.mocked(host.publish).mock.calls[0]![0].frameKeep).not.toHaveProperty('generativeRegionScope');

    // An unissued copy carrying a scope is refused before the host sees it.
    vi.mocked(host.publish).mockClear();
    await expect(keep({ ...issue(key, false) })).resolves.toEqual({ status: 'invalid' });
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('keeps a region draft on the real canvas host when its generative scope needs no whole-photo permission', async () => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: null });
    const width = 320, height = 240;
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let p = 0; p < data.length; p += 4) data[p] = data[p + 1] = data[p + 2] = (p / 4) % width < 100 ? 145 : 48;
    const { port } = createLargeDocumentHost(width, height, data);
    const signal = new AbortController().signal;
    const run = (await port.capture(signal, options))!;
    const document = useEditorStore.getState().document!;
    const visit = async <T,>(action: (canvas: GeneralImageCanvasPort, target: Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>, isActive: () => boolean) => Promise<T>) =>
      action(port, { documentId: document.id, revision: document.revision }, () => true);
    const canvas = createAskSetEngineCanvas({ captured: run, captureOptions: options, previewSignal: signal,
      withPreviewSource: visit, withKeepTarget: visit, sourceCurrent: async () => true });

    // The pixel-lock witness covers every step, so it is the whole photo; the generative part of the draft is not.
    const working = { width: run.asset.width, height: run.asset.height };
    const region = await createCanonicalApprovedRegion(new Uint8Array(working.width * working.height).fill(255), working.width, working.height);
    const key = (await canvas.registerCanonicalRegion!({ binding: run.binding, region, origin: 'engine', workingCoordinates: true }))!;
    expect(key).toBeTruthy();
    const alpha = Uint8Array.from({ length: working.width * working.height }, (_, i) => i % working.width >= 100 ? 255 : 0);
    const atlas: PartAtlas = { workingSize: working, nativeSize: { width, height }, getMask: () => null,
      isReliable: () => true, listParts: () => ['bar'], listPicks: () => [] };
    const program: LayerProgram = { programId: 'scope-keep', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], post: [], attempts: [], reframe: null,
      pre: [{ id: 'lift', kind: 'adjust', where: { part: 'bar' }, node: { type: 'exposure', params: { exposure: 1 } } }] };
    const execution = await executeLayerProgram({ program, atlas, target: 'preview', cache: createLayerRenderCache(),
      workingSource: { ...working, data: decodeGeneralImagePixels(run.asset)! }, runSource: vi.fn(),
      resolveMatte: () => ({ roi: { x: 0, y: 0, ...working }, alpha, band: new Uint8Array(alpha.length), reliable: true }), signal });
    const issued = issueLayerProgramFrameKeep({ binding: run.binding, sourcePixels: run.asset, execution, nativeSize: { width, height } })!;
    const keep = (scope: { canonicalRegionKey: string; requiresWholePhotoGrant: boolean } | null) => canvas.publish({
      binding: run.binding, pixels: issued.pixels, name: 'Lift', form: 'replacement', areaEdit: true, canonicalRegionKey: key, signal,
      frameKeep: issueGeneralImageFrameKeep({ ...issued.frameKeep, ...(scope ? { generativeRegionScope: scope } : {}) }) });

    // Without a scope, and with one that asks for it, the whole-photo region still needs the person's permission.
    expect(await keep(null)).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });
    expect(await keep({ canonicalRegionKey: key, requiresWholePhotoGrant: true })).toEqual({ status: 'invalid', reason: PIXEL_LOCK_COPY.wholePhotoGrantRequired });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    expect(await keep({ canonicalRegionKey: key, requiresWholePhotoGrant: false })).toMatchObject({ status: 'published' });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  }, 30_000);

  it('stores the fresh binding and source key on the kept step without any later reader comparing them to the Run capture', async () => {
    // A closed project photo: the Run captured it as one document, Keep reopens it as another with the same bytes.
    const size = 400;
    const rgba = new Uint8Array(size * size * 4);
    for (let p = 0; p < rgba.length; p += 4) rgba.set((p / 4) % size < 120 ? [40, 65, 110, 255] : [208, 212, 220, 255], p);
    const run: GeneralImageCapture = {
      binding: Object.freeze({ documentId: 'run-document', revision: 1, generation: 1 }), sourceKey: 'general-image-source-1',
      asset: { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(size, size, rgba)! },
    };
    const reopened: GeneralImageCapture = { ...run, sourceKey: 'general-image-source-7',
      binding: Object.freeze({ documentId: 'reopened-document', revision: 4, generation: 2 }) };
    const host = {
      capture: vi.fn<GeneralImageCanvasPort['capture']>(async () => reopened),
      publish: vi.fn<GeneralImageCanvasPort['publish']>(async () => ({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1',
        form: 'replacement', binding: reopened.binding, sourceKey: 'general-image-source-8' })),
    };
    const visit = async <T,>(action: (canvas: GeneralImageCanvasPort, target: Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>, isActive: () => boolean) => Promise<T>) =>
      action(host, { documentId: reopened.binding.documentId, revision: reopened.binding.revision }, () => true);
    const canvas = createAskSetEngineCanvas({ captured: run, captureOptions: options, previewSignal: request.signal,
      withPreviewSource: visit, withKeepTarget: visit, sourceCurrent: async () => true });
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const,
        provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } })),
      propose: vi.fn(), imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async () => {}),
      spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, assignment: null, unconfirmed: [] })),
    };
    const controller = createGeneralImageTaskController(worker, canvas);
    try {
      await controller.start({ goal: 'Resize to 200 × 200', assets: [run.asset], binding: run.binding, sourceKey: run.sourceKey,
        sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 0 });
      expect(controller.getSnapshot().candidates).toHaveLength(1);

      // Keep presents the Run's binding; the set canvas alone turns it into the reopened photo's.
      await expect(controller.keep('human')).resolves.toMatchObject({ status: 'published', binding: reopened.binding });
      expect(host.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ binding: reopened.binding }));
      const step = controller.getSnapshot().steps.at(-1)!;
      expect(step.binding).toBe(reopened.binding);
      expect(step.sourceKey).toBe('general-image-source-8');
      expect(step.binding).not.toEqual(run.binding);

      // A second Keep of the kept result is refused by its candidate, before any capture or publication.
      host.capture.mockClear();
      await expect(controller.keep('human')).resolves.toEqual({ status: 'already-kept' });
      expect(host.capture).not.toHaveBeenCalled();
      expect(host.publish).toHaveBeenCalledOnce();

      // The one reader that compares a kept step with a new capture is the task's continuation. The set canvas hands
      // the task no capture, so a follow-up neither refuses on the changed binding nor carries on against it.
      await expect(canvas.capture(request.signal)).resolves.toBeNull();
      await controller.continueAssignment('Make it warmer');
      expect(host.capture).not.toHaveBeenCalled();
      expect(host.publish).toHaveBeenCalledOnce();
      expect(worker.propose).not.toHaveBeenCalled();
      expect(controller.getSnapshot()).toMatchObject({ phase: 'published', notice: null });
      expect(controller.getSnapshot().steps).toEqual([step]);
    } finally { controller.dispose(); }
  });

  it('refuses a changed source before publication', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue({ ...capture, asset: { ...capture.asset, rgbaBase64: 'AQAA/w==' } }), publish: vi.fn() };
    const canvas = subject(host);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('refuses a stale source witness without reopening or publishing', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const reopen = vi.fn();
    const canvas = subject(host, async () => false, reopen);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(reopen).not.toHaveBeenCalled();
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('refuses identical pixels captured from another document', async () => {
    const host: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue({ ...capture, binding: { ...capture.binding, documentId: 'other' } }), publish: vi.fn() };
    const canvas = subject(host);
    await expect(canvas.publish(request)).resolves.toEqual({ status: 'stale' });
    expect(host.publish).not.toHaveBeenCalled();
  });

  it('translates a registered canonical key across the stage and Keep captures and refuses unknown keys', async () => {
    const registerBinding = { ...capture.binding, generation: 2 };
    const keepBinding = { ...capture.binding, generation: 3 };
    const restore = vi.fn(async () => 'keep-region');
    const host: GeneralImageCanvasPort = {
      capture: vi.fn().mockResolvedValueOnce({ ...capture, binding: registerBinding }).mockResolvedValue({ ...capture, binding: keepBinding }),
      registerCanonicalRegion: vi.fn(async () => 'preview-region'),
      deferCanonicalRegion: vi.fn(async () => restore),
      publish: vi.fn().mockResolvedValue({ status: 'published' }),
    };
    const canvas = subject(host);
    const region = await createCanonicalApprovedRegion(Uint8Array.of(255), 1, 1);
    const key = await canvas.registerCanonicalRegion!({ binding: capture.binding, region, origin: 'engine' });
    expect(host.registerCanonicalRegion).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ binding: registerBinding, region }));
    expect(host.deferCanonicalRegion).toHaveBeenCalledExactlyOnceWith(registerBinding, 'preview-region');
    expect(host.publish).not.toHaveBeenCalled();
    await expect(canvas.publish({ ...request, areaEdit: true, canonicalRegionKey: 'other-photo' })).resolves.toEqual({ status: 'stale' });
    expect(host.publish).not.toHaveBeenCalled();
    await expect(canvas.publish({ ...request, areaEdit: true, canonicalRegionKey: key })).resolves.toEqual({ status: 'published' });
    expect(restore).toHaveBeenCalledExactlyOnceWith(keepBinding, request.signal);
    expect(host.publish).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ binding: keepBinding, canonicalRegionKey: 'keep-region' }));
  });

  it('publishes a restored native stage through the composition port and releases its temporary resources', async () => {
    const stagedBinding = { ...capture.binding, generation: 2 };
    const keepBinding = { ...capture.binding, generation: 3 };
    const restore = vi.fn(async () => 'keep-stage');
    const host: GeneralImageCanvasPort = {
      capture: vi.fn().mockResolvedValueOnce({ ...capture, binding: stagedBinding }).mockResolvedValue({ ...capture, binding: keepBinding }),
      stageNativeAdjustmentStep: vi.fn(async ({ step }) => ({ stagedId: 'preview-stage', pixels: capture.asset, step })),
      deferComposition: vi.fn(async () => restore),
      releaseComposition: vi.fn(async () => {}),
      publishComposition: vi.fn().mockResolvedValue({ status: 'published' }),
      publish: vi.fn().mockResolvedValue({ status: 'published' }),
    };
    const canvas = subject(host);
    const stage = await canvas.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset,
      step: { base: 'ORIGINAL', operations: [{ kind: 'masked-adjustment', regionId: 'panel', adjustment: 'brightness-contrast',
        name: 'Panel', values: { brightness: 0.1, contrast: 0 } }] },
      regions: [], protectionMask: null, base: null, signal: request.signal });
    expect(stage?.stagedId).toBe('preview-stage');
    expect(host.stageNativeAdjustmentStep).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ binding: stagedBinding }));
    expect(host.publishComposition).not.toHaveBeenCalled();
    await canvas.publish(request);
    expect(canvas.canPublishAgain()).toBe(true);
    await expect(canvas.publishComposition!({ stagedId: 'preview-stage', signal: request.signal })).resolves.toEqual({ status: 'published' });
    // The layered Keep is the newest one now: the older result must not be put back in its place.
    expect(canvas.canPublishAgain()).toBe(false);
    expect(host.publish).toHaveBeenCalledOnce();
    expect(restore).toHaveBeenCalledExactlyOnceWith(keepBinding, request.signal);
    expect(host.publishComposition).toHaveBeenCalledExactlyOnceWith({ stagedId: 'keep-stage', signal: request.signal });
    expect(host.releaseComposition).toHaveBeenCalledExactlyOnceWith('keep-stage');
    await expect(canvas.publishComposition!({ stagedId: 'preview-stage', signal: request.signal })).resolves.toEqual({ status: 'stale' });
  });
});
